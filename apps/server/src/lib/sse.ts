import type { ServerResponse } from 'node:http';
import type { AgentEvent, SwarmStatus } from '@splitlab/experiment';

export function writeSse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Fan-out hub between the swarm and SSE clients. Keeps the last N agent events so a newly opened Lab shows
 * recent activity immediately; throttles status snapshots so a fast swarm cannot flood browsers.
 */
export class SwarmEventHub {
  private clients = new Set<ServerResponse>();
  private ring: AgentEvent[] = [];
  private lastStatusAt = 0;
  private statusTimer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout;

  constructor(
    private getStatus: () => SwarmStatus,
    private opts: { ringSize?: number; heartbeatMs?: number; statusThrottleMs?: number } = {},
  ) {
    this.heartbeat = setInterval(() => {
      for (const c of this.clients) c.write(': keep-alive\n\n');
    }, opts.heartbeatMs ?? 15_000);
    this.heartbeat.unref();
  }

  get clientCount(): number {
    return this.clients.size;
  }

  recent(): readonly AgentEvent[] {
    return this.ring;
  }

  publish(e: AgentEvent): void {
    this.ring.push(e);
    const max = this.opts.ringSize ?? 200;
    if (this.ring.length > max) this.ring.splice(0, this.ring.length - max);
    for (const c of this.clients) writeSse(c, 'agent', e);
    this.scheduleStatus();
  }

  /** Broadcast status now (e.g. after start/stop) instead of waiting for the throttle. */
  pushStatus(): void {
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.lastStatusAt = Date.now();
    const s = this.getStatus();
    for (const c of this.clients) writeSse(c, 'status', s);
  }

  private scheduleStatus() {
    if (this.statusTimer) return;
    const throttle = this.opts.statusThrottleMs ?? 1000;
    const wait = Math.max(0, this.lastStatusAt + throttle - Date.now());
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.pushStatus();
    }, wait);
    this.statusTimer.unref();
  }

  attach(res: ServerResponse): () => void {
    this.clients.add(res);
    writeSse(res, 'status', this.getStatus());
    for (const e of this.ring) writeSse(res, 'agent', e);
    const detach = () => {
      this.clients.delete(res);
    };
    res.on('close', detach);
    return detach;
  }

  close(): void {
    clearInterval(this.heartbeat);
    if (this.statusTimer) clearTimeout(this.statusTimer);
    for (const c of this.clients) c.end();
    this.clients.clear();
  }
}
