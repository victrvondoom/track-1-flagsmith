/**
 * Runs a population of persona agents against a target URL with a bounded concurrency pool and Poisson-process
 * arrivals. One Chromium for the run; one fresh BrowserContext (cookies, storage, identity) per agent.
 */
import { chromium, type Browser } from 'playwright';
import type { AgentEvent, SwarmRunConfig, SwarmStatus } from '@splitlab/experiment';
import { runAgent } from './agent.js';
import { PERSONAS, type PersonaSpec } from './personas.js';
import { childSeed, exponential, mulberry32, pickWeighted } from './rng.js';
import { StatusAggregator } from './status.js';

export interface SwarmController {
  start(cfg: SwarmRunConfig, onEvent?: (e: AgentEvent) => void): Promise<string>;
  stop(): Promise<void>;
  status(): SwarmStatus;
  subscribe(fn: (e: AgentEvent) => void): () => void;
  /** Resolves when the current run (if any) has finished. */
  whenIdle(): Promise<void>;
}

export const LIMITS = { maxAgents: 5000, maxConcurrency: 16, minTimeScale: 0, maxTimeScale: 2 } as const;

export function normaliseConfig(cfg: SwarmRunConfig): SwarmRunConfig {
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
  new URL(cfg.targetUrl); // throws on an invalid URL
  return {
    ...cfg,
    agents: Math.round(clamp(cfg.agents, 1, LIMITS.maxAgents)),
    concurrency: Math.round(clamp(cfg.concurrency, 1, LIMITS.maxConcurrency)),
    timeScale: clamp(cfg.timeScale, LIMITS.minTimeScale, LIMITS.maxTimeScale),
  };
}

export function personaPool(mix?: Record<string, number>): PersonaSpec[] {
  const pool = PERSONAS.map((p) => ({ ...p, weight: mix && p.key in mix ? Math.max(0, Number(mix[p.key]) || 0) : p.weight }));
  if (!pool.some((p) => p.weight > 0)) throw new Error('persona mix has no positive weights');
  return pool;
}

export function createSwarm(opts: { launch?: () => Promise<Browser> } = {}): SwarmController {
  const launch = opts.launch ?? (() => chromium.launch());
  const agg = new StatusAggregator();
  const listeners = new Set<(e: AgentEvent) => void>();
  let abort: AbortController | null = null;
  let running: Promise<void> | null = null;

  const emit = (e: AgentEvent) => {
    agg.apply(e);
    for (const fn of listeners) { try { fn(e); } catch { /* a bad listener must not kill the run */ } }
  };

  async function run(cfg: SwarmRunConfig, runId: string, browser: Browser, signal: AbortSignal) {
    const seed = cfg.seed ?? Date.now() >>> 0;
    const pool = personaPool(cfg.mix);
    const arrivals = mulberry32(childSeed(seed, 'arrivals'));
    const meanGapMs = 1500 * cfg.timeScale;
    let next = 0;
    const worker = async () => {
      while (!signal.aborted) {
        const i = next++;
        if (i >= cfg.agents) return;
        const gap = exponential(arrivals, meanGapMs);
        if (gap >= 1) await new Promise((r) => setTimeout(r, Math.min(gap, 10_000)));
        if (signal.aborted) return;
        const rng = mulberry32(childSeed(seed, `agent-${i}`));
        const persona = pickWeighted(rng, pool, (p) => p.weight);
        const agentId = `${runId}-${i.toString(36)}-${Math.floor(rng() * 36 ** 4).toString(36)}`;
        try {
          await runAgent(browser, { runId, agentId, persona, targetUrl: cfg.targetUrl, timeScale: cfg.timeScale, rng, signal, emit });
        } catch (err) {
          emit({ runId, agentId, persona: persona.key, stage: 'error', at: Date.now(), note: err instanceof Error ? err.message : String(err) });
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: cfg.concurrency }, worker));
    } finally {
      await browser.close().catch(() => {});
      agg.finish();
    }
  }

  return {
    async start(raw, onEvent) {
      if (running) throw new Error('a swarm run is already in progress');
      const cfg = normaliseConfig(raw);
      const runId = `r${Date.now().toString(36)}`;
      const browser = await launch();
      abort = new AbortController();
      agg.reset(runId, cfg);
      let unsub: (() => void) | undefined;
      if (onEvent) { listeners.add(onEvent); unsub = () => listeners.delete(onEvent); }
      running = run(cfg, runId, browser, abort.signal).finally(() => { unsub?.(); running = null; abort = null; });
      return runId;
    },
    async stop() {
      abort?.abort();
      await running;
    },
    status: () => structuredClone(agg.status),
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    whenIdle: () => running ?? Promise.resolve(),
  };
}
