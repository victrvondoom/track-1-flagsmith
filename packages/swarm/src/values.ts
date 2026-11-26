/**
 * What an agent would type. Each agent carries its own (persona-plausible) experiment in mind; experts type it
 * precisely, novices type rough round-number guesses. Rates are typed as percentages ("4.2" means 4.2%), which is
 * the input format the web app's planner must accept (see .agent/findings.md "## swarm").
 */
import type { PlanInputs } from '@splitlab/experiment';
import type { PersonaTraits } from './personas.js';
import { between, type Rng } from './rng.js';

export type FieldName = keyof PlanInputs;

const NAMES = ['Signup CTA copy', 'Pricing page order', 'Onboarding checklist', 'Hero headline', 'Demo button colour',
  'Two-step checkout', 'Trial length', 'Empty-state illustration', 'Docs search box', 'Invite teammates prompt'];

export interface OwnPlan {
  name: string;
  baselinePct: number;
  dailyVisitors: number;
  arms: number;
  liftPct: number;
  deadlineDays: number;
  thresholdPct: number;
}

export function ownPlan(t: PersonaTraits, rng: Rng): OwnPlan {
  const pick = <T>(xs: T[]) => xs[Math.floor(rng() * xs.length)] as T;
  const precise = t.expertise > 0.6;
  const baseline = between(rng, 1.5, 14);
  const visitors = Math.exp(between(rng, Math.log(80), Math.log(6000)));
  return {
    name: pick(NAMES),
    baselinePct: precise ? Math.round(baseline * 10) / 10 : Math.max(1, Math.round(baseline)),
    dailyVisitors: precise ? Math.round(visitors) : Math.round(visitors / 100) * 100 || 100,
    arms: rng() < 0.75 ? 2 : 3,
    liftPct: precise ? Math.round(between(rng, 5, 30)) : pick([10, 20, 25, 30, 50]),
    deadlineDays: pick([3, 4, 4, 5, 7]),
    thresholdPct: precise ? pick([90, 95, 95, 99]) : 95,
  };
}

/** A novice's rough guess for a number it doesn't know. */
export function roughGuess(field: FieldName, rng: Rng): string {
  switch (field) {
    case 'baselineRate': return String([5, 10, 20][Math.floor(rng() * 3)]);
    case 'dailyVisitors': return String([100, 500, 1000][Math.floor(rng() * 3)]);
    case 'targetLift': return String([10, 20, 50][Math.floor(rng() * 3)]);
    case 'threshold': return '95';
    case 'arms': return '2';
    case 'deadlineDays': return '4';
    default: return 'My test';
  }
}

export function formatField(field: FieldName, plan: OwnPlan): string {
  switch (field) {
    case 'name': return plan.name;
    case 'baselineRate': return String(plan.baselinePct);
    case 'dailyVisitors': return String(plan.dailyVisitors);
    case 'arms': return String(plan.arms);
    case 'targetLift': return String(plan.liftPct);
    case 'deadlineDays': return String(plan.deadlineDays);
    case 'threshold': return String(plan.thresholdPct);
  }
}

export const FIELD_NAMES: FieldName[] = ['name', 'baselineRate', 'dailyVisitors', 'arms', 'targetLift', 'deadlineDays', 'threshold'];

export function isFieldName(x: string | null): x is FieldName {
  return !!x && (FIELD_NAMES as string[]).includes(x);
}
