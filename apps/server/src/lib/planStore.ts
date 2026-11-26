import { randomInt } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { PlanInputs, SavedPlan } from '@splitlab/experiment';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const PLAN_ID_RE = /^[0-9A-Za-z]{8}$/;

export const PlanInputsSchema = z
  .object({
    name: z.string().trim().max(120).default(''),
    baselineRate: z.number().gt(0).lt(1),
    dailyVisitors: z.number().int().min(1).max(10_000_000),
    arms: z.number().int().min(2).max(5),
    targetLift: z.number().min(0.001).max(10),
    deadlineDays: z.number().min(0.5).max(365),
    threshold: z.number().min(0.5).max(0.999),
  })
  .strict();

export function newPlanId(): string {
  let id = '';
  for (let i = 0; i < 8; i++) id += ALPHABET[randomInt(ALPHABET.length)];
  return id;
}

export interface PlanStore {
  save(inputs: PlanInputs): Promise<SavedPlan>;
  get(id: string): Promise<SavedPlan | undefined>;
}

/** Append-only JSONL file, indexed in memory. Survives restarts; one line per plan. */
export class JsonlPlanStore implements PlanStore {
  private plans = new Map<string, SavedPlan>();
  private ready: Promise<void>;
  private file: string;

  constructor(private dir: string) {
    this.file = join(dir, 'plans.jsonl');
    this.ready = this.load();
  }

  private async load() {
    let text = '';
    try {
      text = await readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const plan = JSON.parse(line) as SavedPlan;
        if (PLAN_ID_RE.test(plan.id)) this.plans.set(plan.id, plan);
      } catch {
        // A torn final line (crash mid-write) is skipped rather than failing startup.
      }
    }
  }

  async save(inputs: PlanInputs): Promise<SavedPlan> {
    await this.ready;
    let id = newPlanId();
    while (this.plans.has(id)) id = newPlanId();
    const plan: SavedPlan = { id, inputs, createdAt: new Date().toISOString() };
    await mkdir(this.dir, { recursive: true });
    await appendFile(this.file, JSON.stringify(plan) + '\n', 'utf8');
    this.plans.set(id, plan);
    return plan;
  }

  async get(id: string): Promise<SavedPlan | undefined> {
    await this.ready;
    return this.plans.get(id);
  }
}
