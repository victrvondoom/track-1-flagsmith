export const pct = (x: number, digits = 1) =>
  Number.isFinite(x) ? `${(x * 100).toFixed(digits).replace(/\.0+$/, '')}%` : '—';

export const signedPct = (x: number, digits = 1) =>
  Number.isFinite(x) ? `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(digits)}%` : '—';

export const int = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '—');

export const compact = (x: number) =>
  Number.isFinite(x) ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(x) : '—';

export const days = (d: number | null | undefined) =>
  d == null || !Number.isFinite(d) ? 'beyond the horizon' : d < 1 ? 'under a day' : `${d.toFixed(d < 10 ? 1 : 0).replace(/\.0$/, '')} days`;

export function timeAgo(iso: string | number): string {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
