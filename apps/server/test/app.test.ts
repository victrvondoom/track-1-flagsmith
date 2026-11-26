import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { JsonlPlanStore } from '../src/lib/planStore.js';
import { LAB_KEY, fakeExperiments, fakeSwarm, makeApp } from './helpers.js';

const validPlan = { name: 'CTA', baselineRate: 0.05, dailyVisitors: 500, arms: 2, targetLift: 0.2, deadlineDays: 4, threshold: 0.95 };
let open: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});
async function app(opts?: Parameters<typeof makeApp>[0]) {
  const r = await makeApp(opts);
  open.push(r.app);
  return r;
}

describe('config & health', () => {
  it('returns browser-safe runtime config without secrets', async () => {
    const { app: a } = await app({ env: { FLAGSMITH_ADMIN_TOKEN: 'super-secret-admin' } });
    const res = await a.inject('/api/config');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ configured: true, labWritable: true, flagsmith: { environmentKey: 'env_main' } });
    expect(res.body).not.toContain(LAB_KEY);
    expect(res.body).not.toContain('super-secret-admin');
  });

  it('boots unconfigured and says so', async () => {
    const { app: a } = await app({ env: { FLAGSMITH_ENVIRONMENT_KEY: '', LAB_ADMIN_KEY: '' } });
    expect((await a.inject('/api/config')).json()).toMatchObject({ configured: false, labWritable: false });
    expect((await a.inject('/api/health')).json()).toMatchObject({ ok: true, configured: false });
  });

  it('rejects invalid env config', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ FLAGSMITH_API_URL: 'ftp://x' })).toThrow(/FLAGSMITH_API_URL/);
  });

  it('sets security headers with Flagsmith origins in connect-src', async () => {
    const { app: a } = await app({ env: { FLAGSMITH_API_URL: 'http://localhost:8000/api/v1/', FLAGSMITH_EVENTS_URL: 'http://localhost:8000/api/' } });
    const res = await a.inject('/api/health');
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('connect-src \'self\' http://localhost:8000');
    expect(csp).not.toContain('*.flagsmith.com');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('404s unknown api routes as JSON', async () => {
    const { app: a } = await app();
    const res = await a.inject('/api/nope');
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('not_found');
  });
});

describe('experiment', () => {
  it('returns and caches the snapshot', async () => {
    const fx = fakeExperiments();
    const { app: a } = await app({ experiments: fx.svc });
    const r1 = await a.inject('/api/experiment');
    expect(r1.statusCode).toBe(200);
    expect(r1.json().experiment.id).toBe(7);
    await a.inject('/api/experiment?slot=main');
    expect(fx.calls.getSnapshot).toBe(1);
  });

  it('validates slot and missing configuration', async () => {
    const { app: a } = await app();
    expect((await a.inject('/api/experiment?slot=bogus')).statusCode).toBe(400);
    expect((await a.inject('/api/experiment?slot=swarm')).json().error).toBe('slot_not_configured');
    const { app: b } = await app({ experiments: null });
    expect((await b.inject('/api/experiment')).statusCode).toBe(503);
  });

  it('maps upstream failure to 502 without leaking details', async () => {
    const fx = fakeExperiments({ getSnapshot: async () => { throw new Error('token abc leaked?'); } });
    const { app: a } = await app({ experiments: fx.svc });
    const res = await a.inject('/api/experiment');
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('abc');
  });

  it('refresh requires the lab key and reports rate limits', async () => {
    const fx = fakeExperiments({ refresh: async () => ({ ok: false, retryAfterMs: 120000, message: 'wait' }) });
    const { app: a } = await app({ experiments: fx.svc });
    expect((await a.inject({ method: 'POST', url: '/api/experiment/refresh' })).statusCode).toBe(403);
    expect((await a.inject({ method: 'POST', url: '/api/experiment/refresh', headers: { 'x-lab-key': 'wrong' } })).json().error).toBe('lab_key_invalid');
    const res = await a.inject({ method: 'POST', url: '/api/experiment/refresh', headers: { 'x-lab-key': LAB_KEY } });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ retryAfterMs: 120000 });
  });

  it('lab endpoints are disabled when no LAB_ADMIN_KEY', async () => {
    const { app: a } = await app({ env: { LAB_ADMIN_KEY: '' } });
    const res = await a.inject({ method: 'POST', url: '/api/experiment/refresh', headers: { 'x-lab-key': 'anything' } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('lab_disabled');
  });

  it('ship requires exact confirmation and calls Flagsmith', async () => {
    const fx = fakeExperiments();
    const { app: a } = await app({ experiments: fx.svc });
    const h = { 'x-lab-key': LAB_KEY };
    const bad = await a.inject({ method: 'POST', url: '/api/experiment/ship', headers: h, payload: { slot: 'main', variant: 'sample', confirm: 'SHIP guided' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('confirm_mismatch');
    const invalid = await a.inject({ method: 'POST', url: '/api/experiment/ship', headers: h, payload: { variant: 'nope', confirm: 'SHIP nope' } });
    expect(invalid.json().error).toBe('invalid_body');
    expect(fx.calls.ship).toHaveLength(0);
    const ok = await a.inject({ method: 'POST', url: '/api/experiment/ship', headers: h, payload: { slot: 'main', variant: 'sample', confirm: 'SHIP sample' } });
    expect(ok.statusCode).toBe(200);
    expect(fx.calls.ship).toEqual([{ envKey: 'env_main', id: 7, variant: 'sample' }]);
  });
});

describe('swarm', () => {
  it('lists personas and idle status', async () => {
    const { app: a } = await app({ swarm: null });
    expect((await a.inject('/api/swarm/personas')).json()).toEqual([{ key: 'novice' }]);
    expect((await a.inject('/api/swarm/status')).json()).toMatchObject({ running: false, counts: { created: 0 } });
    expect((await a.inject({ method: 'POST', url: '/api/swarm/start', headers: { 'x-lab-key': LAB_KEY }, payload: {} })).statusCode).toBe(503);
  });

  it('start clamps config, ignores client targetUrl, refuses double start', async () => {
    const fs = fakeSwarm();
    const { app: a } = await app({ swarm: fs.swarm, env: { SWARM_TARGET_URL: 'http://localhost:3000' } });
    const h = { 'x-lab-key': LAB_KEY };
    expect((await a.inject({ method: 'POST', url: '/api/swarm/start', payload: {} })).statusCode).toBe(403);
    const evil = await a.inject({ method: 'POST', url: '/api/swarm/start', headers: h, payload: { targetUrl: 'http://169.254.169.254' } });
    expect(evil.statusCode).toBe(400);
    const res = await a.inject({ method: 'POST', url: '/api/swarm/start', headers: h, payload: { agents: 99999, concurrency: 99, timeScale: 5 } });
    expect(res.statusCode).toBe(200);
    expect(fs.started[0]).toMatchObject({ agents: 2000, concurrency: 16, timeScale: 1, targetUrl: 'http://localhost:3000' });
    expect((await a.inject({ method: 'POST', url: '/api/swarm/start', headers: h, payload: {} })).statusCode).toBe(409);
    const stop = await a.inject({ method: 'POST', url: '/api/swarm/stop', headers: h });
    expect(stop.json().running).toBe(false);
  });

  it('streams SSE with status + ring-buffer replay', async () => {
    const fs = fakeSwarm();
    const { app: a } = await app({ swarm: fs.swarm });
    for (let i = 0; i < 205; i++) fs.emit({ runId: 'r', agentId: `a${i}`, persona: 'novice', stage: 'spawned', at: i });
    await a.listen({ port: 0, host: '127.0.0.1' });
    const port = (a.server.address() as { port: number }).port;
    const text = await new Promise<{ headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/swarm/stream' }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => {
          body += c;
          if (body.includes('"agentId":"a204"')) {
            fs.emit({ runId: 'r', agentId: 'live', persona: 'novice', stage: 'created', at: 999 });
          }
          if (body.includes('"agentId":"live"')) {
            resolve({ headers: res.headers, body });
            req.destroy();
          }
        });
      });
      req.on('error', reject);
      req.end();
    });
    expect(text.headers['content-type']).toContain('text/event-stream');
    expect(text.body).toContain('event: status');
    expect(text.body).not.toContain('"agentId":"a4"'); // dropped from the 200-event ring
    expect(text.body).toContain('"agentId":"a5"');
    expect(text.body).toContain('event: agent');
  });
});

describe('plans', () => {
  it('round-trips a plan and persists across store instances', async () => {
    const { app: a, dataDir } = await app();
    const res = await a.inject({ method: 'POST', url: '/api/plans', payload: validPlan });
    expect(res.statusCode).toBe(201);
    const { id } = res.json();
    expect(id).toMatch(/^[0-9A-Za-z]{8}$/);
    expect((await a.inject(`/api/plans/${id}`)).json().inputs).toEqual(validPlan);
    expect((await new JsonlPlanStore(dataDir).get(id))?.inputs).toEqual(validPlan);
  });

  it('validates plans and ids', async () => {
    const { app: a } = await app();
    const bad = await a.inject({ method: 'POST', url: '/api/plans', payload: { ...validPlan, baselineRate: 2, extra: 1 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('invalid_plan');
    expect((await a.inject('/api/plans/../../etc')).statusCode).toBe(404);
    expect((await a.inject('/api/plans/ZZZZZZZZ')).statusCode).toBe(404);
  });

  it('rejects oversized bodies and rate-limits saves', async () => {
    const { app: a } = await app();
    const big = await a.inject({ method: 'POST', url: '/api/plans', payload: { ...validPlan, name: 'x'.repeat(20000) } });
    expect(big.statusCode).toBe(413);
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await a.inject({ method: 'POST', url: '/api/plans', payload: validPlan })).statusCode;
    expect(last).toBe(429);
  });
});

describe('static web', () => {
  it('serves the SPA shell for client routes and real files directly', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'splitlab-web-'));
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
    const { app: a } = await app({ webDist: dist });
    const lab = await a.inject('/lab');
    expect(lab.statusCode).toBe(200);
    expect(lab.body).toContain('id="root"');
    const asset = await a.inject('/assets/app.js');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect((await a.inject('/api/unknown')).headers['content-type']).toContain('application/json');
  });
});
