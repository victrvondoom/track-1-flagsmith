import { forecastPlan, type PlanForecast } from '@splitlab/stats';
import type { PlanInputs } from '@splitlab/experiment';
import { useDeferredValue, useMemo } from 'react';

/** Runs the Monte Carlo forecast off the urgent render path (inputs typed fast stay responsive). */
export function useForecast(inputs: PlanInputs | null): PlanForecast | null {
  const deferred = useDeferredValue(inputs);
  const key = deferred ? JSON.stringify(deferred) : '';
  return useMemo(() => {
    if (!deferred) return null;
    try {
      return forecastPlan(deferred, { runs: 300 });
    } catch (e) {
      console.warn('[splitlab] forecast failed', e);
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export const VERDICT_COPY: Record<PlanForecast['verdict'], { title: string; tone: 'good' | 'warn' | 'bad' }> = {
  'on-track': { title: 'Likely to finish in time', tone: 'good' },
  tight: { title: 'Tight, but possible', tone: 'warn' },
  unlikely: { title: 'Unlikely to finish in time', tone: 'bad' },
};
