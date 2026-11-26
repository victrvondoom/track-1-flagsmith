import type { PlanInputs } from '@splitlab/experiment';

/** What the visitor is typing: strings, so a blank planner can be truly blank. */
export interface Draft {
  name: string;
  baselinePct: string;
  dailyVisitors: string;
  arms: string;
  liftPct: string;
  deadlineDays: string;
  thresholdPct: string;
}

export type DraftField = keyof Draft;

export const EMPTY_DRAFT: Draft = {
  name: '',
  baselinePct: '',
  dailyVisitors: '',
  arms: '2',
  liftPct: '',
  deadlineDays: '',
  thresholdPct: '95',
};

/** Draft field → PlanInputs field (the name the perception contract uses in data-sl-field). */
export const FIELD_NAME: Record<DraftField, keyof PlanInputs> = {
  name: 'name',
  baselinePct: 'baselineRate',
  dailyVisitors: 'dailyVisitors',
  arms: 'arms',
  liftPct: 'targetLift',
  deadlineDays: 'deadlineDays',
  thresholdPct: 'threshold',
};

const trimNum = (n: number, digits = 4) => String(Number(n.toFixed(digits)));

export function draftFromInputs(p: PlanInputs): Draft {
  return {
    name: p.name,
    baselinePct: trimNum(p.baselineRate * 100, 3),
    dailyVisitors: String(Math.round(p.dailyVisitors)),
    arms: String(p.arms),
    liftPct: trimNum(p.targetLift * 100, 2),
    deadlineDays: trimNum(p.deadlineDays, 2),
    thresholdPct: trimNum(p.threshold * 100, 1),
  };
}

function num(s: string): number {
  const cleaned = s.replace(/[,\s%]/g, '');
  return cleaned === '' ? NaN : Number(cleaned);
}

export type DraftErrors = Partial<Record<DraftField, string>>;

export function parseDraft(d: Draft): { inputs: PlanInputs | null; errors: DraftErrors; missing: DraftField[] } {
  const errors: DraftErrors = {};
  const missing: DraftField[] = [];
  const need = (f: DraftField) => {
    if (d[f].trim() === '') missing.push(f);
  };
  (['baselinePct', 'dailyVisitors', 'liftPct', 'deadlineDays'] as const).forEach(need);

  const baseline = num(d.baselinePct);
  const visitors = num(d.dailyVisitors);
  const arms = Math.round(num(d.arms));
  const lift = num(d.liftPct);
  const deadline = num(d.deadlineDays);
  const threshold = num(d.thresholdPct);

  if (d.baselinePct.trim() && !(baseline > 0 && baseline < 100)) errors.baselinePct = 'Use a rate between 0 and 100%.';
  if (d.dailyVisitors.trim() && !(visitors >= 1 && visitors <= 50_000_000)) errors.dailyVisitors = 'Use at least 1 visitor a day.';
  if (!(arms >= 2 && arms <= 5)) errors.arms = 'Pick 2 to 5 arms.';
  if (d.liftPct.trim() && !(lift > 0 && lift <= 500)) errors.liftPct = 'Use a lift above 0%, up to 500%.';
  else if (baseline > 0 && lift > 0 && baseline * (1 + lift / 100) >= 100) errors.liftPct = 'That lift pushes the rate past 100%.';
  if (d.deadlineDays.trim() && !(deadline >= 0.25 && deadline <= 60)) errors.deadlineDays = 'Use 0.25 to 60 days.';
  if (!(threshold >= 50 && threshold < 100)) errors.thresholdPct = 'Use 50% to 99.9%.';

  if (missing.length || Object.keys(errors).length) return { inputs: null, errors, missing };
  return {
    inputs: {
      name: d.name.trim() || 'Untitled experiment',
      baselineRate: baseline / 100,
      dailyVisitors: visitors,
      arms,
      targetLift: lift / 100,
      deadlineDays: deadline,
      threshold: threshold / 100,
    },
    errors,
    missing,
  };
}
