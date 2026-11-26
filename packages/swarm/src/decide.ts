/**
 * Variant-blind decision model. Inputs: what the agent perceived (counts of empty/pre-filled inputs, steps,
 * words, notices) and its persona traits. Output: probabilities plus a sentence explaining the decision.
 *
 * effortSec  = knowledge gaps + typing + steps + reading           (seconds the visitor expects to spend)
 * value      = intent + example/preview boosts − blank-page penalty (how worthwhile it feels)
 * utility    = A·value − B·(effortSec / patienceSec) + bias
 * pEngage    = logistic(utility)
 *
 * The same function decides for every variant; nothing here knows which variant rendered the page.
 */
import type { Perception } from '@splitlab/experiment';
import type { PersonaTraits } from './personas.js';

export const MODEL = {
  /** Seconds a visitor spends working out a number they don't know, scaled by (1 − expertise). */
  knowledgeGapSec: 22,
  /** Seconds to fill any empty input. */
  fieldSec: 4,
  /** Seconds per guided step for someone with zero guidance affinity; affinity discounts it. */
  stepSec: 9,
  exampleBoost: 0.25,
  previewBoost: 0.2,
  guidanceBoost: 0.3,
  blankPenalty: 0.35,
  quizAnnoyance: 0.25,
  valueWeight: 2.4,
  effortWeight: 2.2,
  bias: -0.35,
} as const;

export interface EngageDecision {
  pEngage: number;
  effortSec: number;
  value: number;
  note: string;
}

const logistic = (x: number) => 1 / (1 + Math.exp(-x));
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round = (x: number) => Math.round(x);

export function effortSeconds(p: Perception, t: PersonaTraits): { total: number; parts: Record<string, number> } {
  const knowledge = p.emptyKnowledgeFields * MODEL.knowledgeGapSec * (1 - t.expertise);
  const typing = p.emptyFields * MODEL.fieldSec;
  const steps = p.steps * MODEL.stepSec * (1.2 - t.guidanceAffinity);
  const reading = (p.wordsToRead / Math.max(60, t.readingWpm)) * 60;
  return { total: knowledge + typing + steps + reading, parts: { knowledge, typing, steps, reading } };
}

export function perceivedValue(p: Perception, t: PersonaTraits): { total: number; parts: Record<string, number> } {
  const example = p.hasExampleNotice || p.prefilledFields > 0 ? MODEL.exampleBoost * t.trustInDefaults : 0;
  const preview = p.hasResultPreview ? MODEL.previewBoost : 0;
  const guidance = p.steps > 0 ? MODEL.guidanceBoost * t.guidanceAffinity * (1 - t.expertise) : 0;
  const blank = p.prefilledFields === 0 && p.emptyFields > 0 ? MODEL.blankPenalty * t.blankPageAversion : 0;
  const annoyance = p.steps > 0 && t.guidanceAffinity < 0.3 ? MODEL.quizAnnoyance * (0.3 - t.guidanceAffinity) / 0.3 : 0;
  return {
    total: t.intent + example + preview + guidance - blank - annoyance,
    parts: { intent: t.intent, example, preview, guidance, blank: -blank, annoyance: -annoyance },
  };
}

export function decideEngage(p: Perception, t: PersonaTraits): EngageDecision {
  const effort = effortSeconds(p, t);
  const value = perceivedValue(p, t);
  const utility = MODEL.valueWeight * value.total - MODEL.effortWeight * (effort.total / t.patienceSec) + MODEL.bias;
  const pEngage = p.hasCreateAction || p.steps > 0 ? logistic(utility) : 0;

  const reasons: string[] = [];
  if (p.emptyKnowledgeFields > 0 && effort.parts.knowledge! > 5)
    reasons.push(`${p.emptyKnowledgeFields} empty field${p.emptyKnowledgeFields > 1 ? 's' : ''} needing numbers it may not know (~${round(effort.parts.knowledge!)}s)`);
  if (p.steps > 0) reasons.push(`${p.steps} guided step${p.steps > 1 ? 's' : ''} (~${round(effort.parts.steps!)}s)`);
  if (value.parts.example! > 0) reasons.push('an example to start from');
  if (value.parts.preview! > 0) reasons.push('a verdict already on screen');
  if (value.parts.blank! < 0) reasons.push('a blank page');
  if (value.parts.annoyance! < 0) reasons.push('a quiz it finds patronising');
  if (!p.hasCreateAction && p.steps === 0) reasons.push('no way to create a plan');
  const note = `Expects ~${round(effort.total)}s of work vs ${t.patienceSec}s patience; sees ${reasons.join(', ') || 'a plain form'} → ${(pEngage * 100).toFixed(0)}% to engage`;
  return { pEngage, effortSec: effort.total, value: value.total, note };
}

/** Probability that, facing pre-filled values, the agent replaces them with its own before creating. */
export function pCustomize(t: PersonaTraits): number {
  return clamp01(0.1 + 0.75 * t.expertise * (1 - t.trustInDefaults) + 0.2 * t.intent);
}

/** Probability that, given a plan, the agent copies the commands or the share link. */
export function pExport(t: PersonaTraits): number {
  return clamp01(t.exportPropensity * (0.5 + 0.5 * t.intent));
}

/** Probability the agent knows the number a knowledge field asks for. */
export function pKnows(t: PersonaTraits): number {
  return clamp01(0.3 + 0.7 * t.expertise);
}

/** Probability that, not knowing a number, the agent types a rough guess instead of leaving. */
export function pGuess(t: PersonaTraits): number {
  return clamp01(0.35 + 0.35 * t.intent + 0.2 * t.trustInDefaults);
}

/** Simulated-seconds budget before the agent gives up mid-task. */
export function patienceBudget(t: PersonaTraits): number {
  return t.patienceSec * (1 + t.intent);
}
