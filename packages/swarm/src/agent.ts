/**
 * One persona agent = one fresh browser context = one Flagsmith identity. It loads the real app, perceives the
 * rendered first screen, decides (variant-blind), acts with real typing and clicks, flushes the app's buffered
 * Flagsmith events, and only then reads the served variant for telemetry.
 */
import type { Browser, BrowserContext, Page } from 'playwright';
import {
  ACTIONS, FLUSH_HOOK, PERCEPTION, SWARM_QUERY, VARIANT_DATASET_KEY,
  type AgentEvent, type AgentStage, type Perception, type VariantValue,
} from '@splitlab/experiment';
import { perceive } from './perception.js';
import { decideEngage, pCustomize, pExport, pGuess, pKnows, patienceBudget } from './decide.js';
import type { PersonaSpec } from './personas.js';
import type { Rng } from './rng.js';
import { formatField, isFieldName, ownPlan, roughGuess, type FieldName } from './values.js';

export interface AgentOptions {
  runId: string;
  agentId: string;
  persona: PersonaSpec;
  targetUrl: string;
  timeScale: number;
  rng: Rng;
  signal: AbortSignal;
  emit: (e: AgentEvent) => void;
  /** Max real ms to wait for the app to mark itself ready. */
  readyTimeoutMs?: number;
}

export interface AgentOutcome {
  created: boolean;
  customized: boolean;
  exported: boolean;
  abandoned: boolean;
  variant?: VariantValue;
  error?: string;
}

class Abandon extends Error {}
class Stopped extends Error {}

const sel = (attr: string, value?: string) => (value === undefined ? `[${attr}]` : `[${attr}="${value}"]`);
const ACTION = (a: string) => sel(PERCEPTION.action, a);

export function agentUrl(target: string, runId: string, agentId: string, persona: string): string {
  const u = new URL(target);
  u.searchParams.set(SWARM_QUERY.agent, agentId);
  u.searchParams.set(SWARM_QUERY.persona, persona);
  u.searchParams.set(SWARM_QUERY.run, runId);
  return u.toString();
}

export async function runAgent(browser: Browser, o: AgentOptions): Promise<AgentOutcome> {
  const t = o.persona.traits;
  const started = Date.now();
  const out: AgentOutcome = { created: false, customized: false, exported: false, abandoned: false };
  const emit = (stage: AgentStage, extra: Partial<AgentEvent> = {}) =>
    o.emit({ runId: o.runId, agentId: o.agentId, persona: o.persona.key, stage, at: Date.now(), ...extra });

  let simSec = 0; // simulated human seconds spent so far
  const budget = patienceBudget(t);
  const checkStop = () => { if (o.signal.aborted) throw new Stopped('stopped by operator'); };
  const spend = async (page: Page, sec: number, what: string) => {
    checkStop();
    simSec += sec;
    if (simSec > budget) throw new Abandon(`patience ran out after ~${Math.round(simSec)}s (${what})`);
    const ms = sec * 1000 * o.timeScale;
    if (ms >= 1) await page.waitForTimeout(Math.min(ms, 30_000));
  };

  const ctx: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  let page: Page | undefined;
  try {
    const url = agentUrl(o.targetUrl, o.runId, o.agentId, o.persona.key);
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin }).catch(() => {});
    page = await ctx.newPage();
    emit('spawned');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`${sel(PERCEPTION.screen)}${sel(PERCEPTION.ready, 'true')}`, { timeout: o.readyTimeoutMs ?? 20_000 });
    emit('loaded');

    const seen: Perception = await perceive(page);
    const d = decideEngage(seen, t);
    emit('perceived', { perception: seen, pEngage: d.pEngage, note: d.note });
    await spend(page, (seen.wordsToRead / t.readingWpm) * 60 * 0.5, 'reading');
    if (o.rng() >= d.pEngage) throw new Abandon(`bounced: ${d.note}`);
    emit('engaged', { pEngage: d.pEngage, note: d.note });

    const plan = ownPlan(t, o.rng);
    let typedOwn = false;

    // Guided steps: pick an answer, advance. Re-perceive each step (steps may render one at a time).
    for (let i = 0; i < 12; i++) {
      const choices = page.locator(`${sel(PERCEPTION.step)}:visible ${sel(PERCEPTION.choice)}:visible`);
      const n = await choices.count();
      if (n === 0) break;
      await spend(page, 3 / (t.guidanceAffinity + 0.5), `guided step ${i + 1}`);
      await choices.nth(Math.floor(o.rng() * n)).click();
      typedOwn = true;
      const next = page.locator(`${ACTION(ACTIONS.nextStep)}:visible`);
      if ((await next.count()) > 0) await next.first().click();
      await page.waitForTimeout(50);
    }

    // Inputs: fill empty ones (or abandon when a number is unknown and guessing feels wrong).
    const fill = async (field: FieldName, value: string) => {
      const el = page!.locator(`${sel(PERCEPTION.field, field)}:visible`).first();
      if ((await el.count()) === 0) return;
      const tag = await el.evaluate('(e) => e.tagName');
      await spend(page!, value.length / t.typingCps + 0.8, `typing ${field}`);
      if (tag === 'SELECT') {
        await el.selectOption(value).catch(async () => el.selectOption({ index: 0 }));
      } else {
        await el.fill('');
        await el.pressSequentially(value, { delay: Math.max(0, (1000 / t.typingCps) * o.timeScale) });
        await el.dispatchEvent('change');
      }
    };
    const fields = page.locator(`${sel(PERCEPTION.field)}:visible`);
    const count = await fields.count();
    const prefilled: FieldName[] = [];
    for (let i = 0; i < count; i++) {
      const el = fields.nth(i);
      const name = await el.getAttribute(PERCEPTION.field);
      if (!isFieldName(name)) continue;
      const value = ((await el.inputValue().catch(() => '')) ?? '').trim();
      if (value !== '') { prefilled.push(name); continue; }
      let text = formatField(name, plan);
      if ((await el.getAttribute(PERCEPTION.needsKnowledge)) === 'true' && o.rng() >= pKnows(t)) {
        await spend(page, 22 * (1 - t.expertise), `working out ${name}`);
        if (o.rng() >= pGuess(t)) throw new Abandon(`didn't know its ${name} and wouldn't guess`);
        text = roughGuess(name, o.rng);
      }
      await fill(name, text);
      typedOwn = true;
    }

    // Pre-filled example: maybe replace the numbers that matter with its own.
    if (prefilled.length > 0 && o.rng() < pCustomize(t)) {
      for (const name of (['baselineRate', 'dailyVisitors', 'targetLift'] as FieldName[]).filter((f) => prefilled.includes(f))) {
        if (o.rng() < 0.75) { await fill(name, formatField(name, plan)); typedOwn = true; }
      }
    }

    const create = page.locator(`${ACTION(ACTIONS.createPlan)}:visible`);
    if ((await create.count()) === 0) throw new Abandon('found no way to create a plan');
    await spend(page, 1.5, 'clicking create');
    await create.first().click();
    await page.waitForSelector(`${sel(PERCEPTION.planResult)}`, { timeout: 10_000 }).catch(() => {});
    out.created = true;
    emit('created', { note: typedOwn ? 'created a plan with its own numbers' : 'created the example plan as-is' });
    if (typedOwn) { out.customized = true; emit('customized'); }

    if (o.rng() < pExport(t)) {
      const which = o.rng() < 0.6 ? ACTIONS.exportCli : ACTIONS.copyLink;
      const btn = page.locator(`${ACTION(which)}:visible, ${ACTION(which === ACTIONS.exportCli ? ACTIONS.copyLink : ACTIONS.exportCli)}:visible`);
      if ((await btn.count()) > 0) {
        await spend(page, 4, 'reading the plan');
        await btn.first().click();
        out.exported = true;
        emit('exported', { note: which === ACTIONS.exportCli ? 'copied the Flagsmith setup commands' : 'copied the share link' });
      }
    }
  } catch (err) {
    if (err instanceof Abandon) {
      out.abandoned = true;
      emit('abandoned', { note: err.message });
    } else if (err instanceof Stopped) {
      out.error = err.message;
    } else {
      out.error = err instanceof Error ? err.message.split('\n')[0] : String(err);
      emit('error', { note: out.error });
    }
  } finally {
    if (page && !page.isClosed()) {
      // Send what the app buffered before the context dies, exactly as the app does on pagehide.
      await page.evaluate(`(async () => { const f = window[${JSON.stringify(FLUSH_HOOK)}]; if (typeof f === 'function') await f(); })()`).catch(() => {});
      // Telemetry only, after every decision is made.
      const v = await page.evaluate(`document.documentElement.dataset[${JSON.stringify(VARIANT_DATASET_KEY)}] || null`).catch(() => null);
      if (typeof v === 'string') out.variant = v as VariantValue;
    }
    await ctx.close().catch(() => {});
    emit('done', { variant: out.variant, durationMs: Date.now() - started, note: out.error });
  }
  return out;
}
