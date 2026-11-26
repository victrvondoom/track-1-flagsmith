import type { PlanForecast } from '@splitlab/stats';
import { motion, useReducedMotion } from 'motion/react';
import { useId } from 'react';
import { pct } from '../lib/format';

interface Props {
  forecast: PlanForecast;
  deadlineDays: number;
  height?: number;
  compact?: boolean;
}

/**
 * Cumulative share of simulated experiments that have called a winner by each day.
 * The shaded region is everything decided before the deadline.
 */
export function DecisionCurve({ forecast, deadlineDays, height = 220, compact = false }: Props) {
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const W = 640;
  const H = height;
  const pad = { l: compact ? 8 : 40, r: 12, t: 14, b: compact ? 14 : 30 };
  const pts = [{ day: 0, cumulative: 0 }, ...forecast.decisionCurve];
  const maxDay = Math.max(pts[pts.length - 1]?.day ?? 1, deadlineDays, 1);
  const x = (d: number) => pad.l + (d / maxDay) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v) * (H - pad.t - pad.b);

  // Step curve: decisions happen at day boundaries in the simulation.
  let d = `M ${x(0)} ${y(0)}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i]!;
    d += ` L ${x(p.day)} ${y(pts[i - 1]!.cumulative)} L ${x(p.day)} ${y(p.cumulative)}`;
  }
  const clipW = x(Math.min(deadlineDays, maxDay));
  const area = `${d} L ${x(pts[pts.length - 1]!.day)} ${y(0)} Z`;
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const step = maxDay <= 8 ? 1 : maxDay <= 20 ? 2 : maxDay <= 40 ? 5 : 10;
  const xTicks = Array.from({ length: Math.floor(maxDay / step) + 1 }, (_, i) => i * step);
  const atDeadline = forecast.probDecisionByDeadline;

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full h-auto"
        role="img"
        aria-label={`Chance of a decision by day. ${pct(atDeadline, 0)} by the deadline on day ${deadlineDays}.`}
      >
        <defs>
          <clipPath id={`clip-${id}`}>
            <rect x={0} y={0} width={clipW} height={H} />
          </clipPath>
          <linearGradient id={`fill-${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--arm-sample)" stopOpacity="0.38" />
            <stop offset="100%" stopColor="var(--arm-sample)" stopOpacity="0.04" />
          </linearGradient>
        </defs>
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeDasharray={t === 0 ? undefined : '2 4'} />
            {!compact && (
              <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--text-3)" className="num">
                {Math.round(t * 100)}%
              </text>
            )}
          </g>
        ))}
        {!compact &&
          xTicks.map((t) => (
            <text key={t} x={x(t)} y={H - 10} textAnchor="middle" fontSize="11" fill="var(--text-3)" className="num">
              {t === 0 ? 'day 0' : t}
            </text>
          ))}
        <path d={area} fill={`url(#fill-${id})`} clipPath={`url(#clip-${id})`} />
        <motion.path
          d={d}
          fill="none"
          stroke="var(--arm-sample)"
          strokeWidth={2.25}
          strokeLinejoin="round"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
        <line x1={x(deadlineDays)} x2={x(deadlineDays)} y1={pad.t - 4} y2={H - pad.b} stroke="var(--arm-blank)" strokeWidth={1.5} />
        <circle cx={x(deadlineDays)} cy={y(atDeadline)} r={4.5} fill="var(--arm-blank)" stroke="var(--panel)" strokeWidth={2} />
        <text
          x={x(deadlineDays) + (x(deadlineDays) > W * 0.7 ? -8 : 8)}
          y={Math.max(pad.t + 12, y(atDeadline) - 10)}
          textAnchor={x(deadlineDays) > W * 0.7 ? 'end' : 'start'}
          fontSize="12"
          fontWeight={600}
          fill="var(--text)"
          className="num"
        >
          {pct(atDeadline, 0)} by your deadline
        </text>
      </svg>
      {!compact && (
        <figcaption className="mt-2 text-sm text-ink-3" data-sl-copy>
          Share of 300 simulated runs of your test that reach the decision threshold, by day. The amber line is your deadline.
        </figcaption>
      )}
    </figure>
  );
}
