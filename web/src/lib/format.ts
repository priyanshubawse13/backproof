export const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(digits)}%`;

export const signedPct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(digits)}%`;

export const num = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits);

export const money = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '—'
    : v.toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 });

export const price = (v: number) =>
  v >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : v.toPrecision(4);

export const date = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export const dateTime = (t: number) => {
  const iso = new Date(t * 1000).toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
};

export const profitFactor = (pf: number | null | undefined, wins: number) =>
  pf === null || pf === undefined ? (wins > 0 ? '∞' : '—') : pf.toFixed(2);

export const tone = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) || v === 0 ? 'text-ink-200' : v > 0 ? 'text-up' : 'text-down';
