/**
 * The swarm's population. Traits are behavioural, never variant-specific: a persona does not "prefer sample data";
 * it has a patience budget, knows (or doesn't know) its own numbers, dislikes blank pages to some degree, and so on.
 * Whatever difference shows up between variants emerges from those traits meeting the rendered UI.
 */
export interface PersonaTraits {
  /** 0..1 — how well the visitor knows A/B-testing inputs (baseline rate, MDE, power). */
  expertise: number;
  /** Seconds of effort the visitor will spend before giving up. */
  patienceSec: number;
  /** 0..1 — how much they want a plan right now. */
  intent: number;
  readingWpm: number;
  /** Characters typed per second. */
  typingCps: number;
  /** 0..1 — discomfort facing empty inputs with no example. */
  blankPageAversion: number;
  /** 0..1 — enjoys being walked through questions (low = finds quizzes patronising). */
  guidanceAffinity: number;
  /** 0..1 — willingness to accept pre-filled example values as "good enough". */
  trustInDefaults: number;
  /** 0..1 — tendency to copy/share an artefact once they have it. */
  exportPropensity: number;
}

export interface PersonaSpec {
  key: string;
  name: string;
  tagline: string;
  /** Default share of the population (normalised by the orchestrator). */
  weight: number;
  traits: PersonaTraits;
}

export const PERSONAS: PersonaSpec[] = [
  {
    key: 'rushed-first-timer',
    name: 'Rushed first-timer',
    tagline: 'First hackathon, demo due tonight, has never heard the phrase "baseline conversion rate".',
    weight: 0.24,
    // Low expertise + high blank-page aversion: empty knowledge fields are the main obstacle. Short patience.
    traits: { expertise: 0.15, patienceSec: 60, intent: 0.6, readingWpm: 260, typingCps: 5, blankPageAversion: 0.8,
      guidanceAffinity: 0.7, trustInDefaults: 0.8, exportPropensity: 0.5 },
  },
  {
    key: 'growth-engineer',
    name: 'Seasoned growth engineer',
    tagline: 'Has run fifty tests. Knows their numbers cold and wants the answer, not a tutorial.',
    weight: 0.14,
    // High expertise: blank inputs cost little. Low guidance affinity: steps feel like friction.
    traits: { expertise: 0.9, patienceSec: 120, intent: 0.75, readingWpm: 320, typingCps: 8, blankPageAversion: 0.15,
      guidanceAffinity: 0.15, trustInDefaults: 0.25, exportPropensity: 0.7 },
  },
  {
    key: 'curious-pm',
    name: 'Curious PM',
    tagline: 'Owns the roadmap, half-remembers the stats class, reads everything before clicking.',
    weight: 0.18,
    traits: { expertise: 0.45, patienceSec: 150, intent: 0.55, readingWpm: 240, typingCps: 5, blankPageAversion: 0.5,
      guidanceAffinity: 0.65, trustInDefaults: 0.6, exportPropensity: 0.45 },
  },
  {
    key: 'skeptical-staff',
    name: 'Skeptical staff engineer',
    tagline: 'Clicked a link in Discord, expects another calculator, will leave at the first annoyance.',
    weight: 0.12,
    // Expert but low intent and short patience; distrusts defaults; dislikes being guided.
    traits: { expertise: 0.85, patienceSec: 75, intent: 0.4, readingWpm: 350, typingCps: 9, blankPageAversion: 0.1,
      guidanceAffinity: 0.05, trustInDefaults: 0.1, exportPropensity: 0.35 },
  },
  {
    key: 'student',
    name: 'Student builder',
    tagline: 'Plenty of time, little context. Happy to be taught, unsure what any number should be.',
    weight: 0.18,
    traits: { expertise: 0.2, patienceSec: 200, intent: 0.5, readingWpm: 200, typingCps: 4, blankPageAversion: 0.65,
      guidanceAffinity: 0.85, trustInDefaults: 0.7, exportPropensity: 0.3 },
  },
  {
    key: 'data-scientist',
    name: 'Data scientist',
    tagline: 'Will check the maths. Types exact inputs, rarely trusts an example, exports everything.',
    weight: 0.14,
    traits: { expertise: 0.95, patienceSec: 180, intent: 0.65, readingWpm: 280, typingCps: 7, blankPageAversion: 0.05,
      guidanceAffinity: 0.2, trustInDefaults: 0.15, exportPropensity: 0.6 },
  },
];

export function personaByKey(key: string): PersonaSpec | undefined {
  return PERSONAS.find((p) => p.key === key);
}
