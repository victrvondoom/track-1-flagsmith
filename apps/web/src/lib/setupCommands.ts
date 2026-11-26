import type { PlanInputs } from '@splitlab/experiment';

export function slugify(name: string, fallback = 'my_experiment'): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

export interface SetupOptions {
  flagKey: string;
  eventName: string;
  project: string;
  environmentKey: string;
}

/** Even split: each variation gets floor(100/arms); control takes the remainder (Flagsmith's rule). */
export function allocation(arms: number): { control: number; variations: number[] } {
  const n = Math.max(1, arms - 1);
  const each = Math.floor(100 / arms);
  return { control: 100 - each * n, variations: Array.from({ length: n }, () => each) };
}

export function variationKeys(arms: number): string[] {
  return Array.from({ length: Math.max(1, arms - 1) }, (_, i) => (arms === 2 ? 'treatment' : `treatment_${String.fromCharCode(97 + i)}`));
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Shell commands for the Flagsmith CLI v2, following docs.flagsmith.com/experimentation/set-up-with-a-coding-agent. */
export function cliCommands(plan: PlanInputs, o: SetupOptions): string {
  const keys = variationKeys(plan.arms);
  const alloc = allocation(plan.arms);
  const env = o.environmentKey || '<environment key>';
  const hypothesis = `Changing ${plan.name || 'this'} will increase ${o.eventName} by at least ${Math.round(plan.targetLift * 100)}% within ${plan.deadlineDays} days.`;
  const metric = JSON.stringify({
    name: `${plan.name || o.flagKey} conversion`,
    aggregation: 'occurrence',
    direction: 'up',
    definition: { version: 1, event: o.eventName },
  });
  const experiment = {
    feature: '<flag id>',
    name: plan.name || o.flagKey,
    hypothesis,
    metrics: [{ metric: '<metric id>', expected_direction: 'increase' }],
    experiment_rollout: {
      enabled: true,
      rollout_percentage: 100,
      feature_state_value: { type: 'string', value: 'control' },
      multivariate_feature_state_values: keys.map((k, i) => ({
        multivariate_feature_option: `<${k} option id>`,
        percentage_allocation: alloc.variations[i],
      })),
    },
  };
  return [
    `# 1. Bind this repo to your Flagsmith project and environment`,
    `flagsmith init --project ${q(o.project || '<project>')} --environment ${env}`,
    ``,
    `# 2. Multivariate flag: control keeps the flag's own value, every variation needs a key`,
    `flagsmith feature create ${o.flagKey} --value control --enabled`,
    ...keys.map((k) => `flagsmith feature variant add ${o.flagKey} --value ${k} --key ${k} --weight 0`),
    `flagsmith feature get ${o.flagKey} --json   # note the flag id and option ids`,
    ``,
    `# 3. Metric (event name is case-sensitive and must match trackEvent)`,
    `echo ${q(metric)} | flagsmith api api/v1/environments/${env}/experiment-metrics/ --method POST --input -`,
    ``,
    `# 4. Experiment: control ${alloc.control}%, ${keys.map((k, i) => `${k} ${alloc.variations[i]}%`).join(', ')}`,
    `cat <<'JSON' | flagsmith api api/v1/environments/${env}/experiments/ --method POST --input -`,
    JSON.stringify(experiment, null, 2),
    `JSON`,
    ``,
    `# 5. Start it once the SDK calls are in (this locks the flag)`,
    `flagsmith api api/v1/environments/${env}/experiments/<experiment id>/start/ --method POST`,
    ``,
    `# 6. Read results (refresh allowed once every 5 minutes)`,
    `flagsmith api api/v1/environments/${env}/experiments/<experiment id>/results/refresh/ --method POST`,
    `flagsmith api api/v1/environments/${env}/experiments/<experiment id>/results/`,
  ].join('\n');
}

export function sdkSnippet(o: SetupOptions): string {
  return [
    `import flagsmith from '@flagsmith/flagsmith'; // 12.4.0+`,
    ``,
    `await flagsmith.init({ environmentID: '${o.environmentKey || 'YOUR_CLIENT_SIDE_ENVIRONMENT_KEY'}', enableEvents: true });`,
    `await flagsmith.identify(userId); // same id for exposures and conversions`,
    ``,
    `// Where the visitor actually sees the change: records the exposure`,
    `const flag = flagsmith.getExperimentFlag('${o.flagKey}');`,
    `render(flag?.value); // 'control' | ${'\''}treatment…${'\''}`,
    ``,
    `// Where success happens`,
    `flagsmith.trackEvent('${o.eventName}');`,
    ``,
    `// Before the page unloads`,
    `window.addEventListener('pagehide', () => flagsmith.flushEvents());`,
  ].join('\n');
}

export function planMarkdown(plan: PlanInputs, url: string, verdictLine: string): string {
  return [
    `**${plan.name || 'Experiment plan'}** — ${verdictLine}`,
    `Baseline ${(plan.baselineRate * 100).toFixed(2)}%, ${plan.dailyVisitors.toLocaleString('en-US')} visitors/day, ${plan.arms} arms, target lift +${Math.round(plan.targetLift * 100)}%, deadline ${plan.deadlineDays} days, call at ${Math.round(plan.threshold * 100)}% chance to win.`,
    url,
  ].join('\n');
}
