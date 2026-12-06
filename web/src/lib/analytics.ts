// Privacy-preserving usage analytics.
//
// * Page views: Vercel Web Analytics (cookieless, no personal data).
// * Feature usage: GoatCounter events, enabled only when VITE_GOATCOUNTER_URL is set.
//
// Only coarse event names and small enum-like properties are ever recorded —
// never strategy source, uploaded data, symbols typed by hand, or results.
import { inject, track as vercelTrack } from '@vercel/analytics';

type GoatCounter = { count: (opts: { path: string; title?: string; event?: boolean }) => void };
declare global {
  interface Window { goatcounter?: GoatCounter & { no_onload?: boolean; allow_local?: boolean }; }
}

const GOAT = import.meta.env.VITE_GOATCOUNTER_URL as string | undefined;

export type EventName =
  | 'backtest_run'
  | 'optimize_run'
  | 'template_used'
  | 'data_crypto'
  | 'data_stock'
  | 'data_csv'
  | 'data_sample'
  | 'share_link_copied'
  | 'share_link_opened'
  | 'params_applied'
  | 'trades_exported'
  | 'guide_opened'
  | 'builder_used'
  | 'montecarlo_viewed'
  | 'walkforward_run'
  | 'markets_run'
  | 'range_picked'
  | 'market_change_clicked';

let started = false;

export function initAnalytics() {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (import.meta.env.PROD) inject({ mode: 'production' });
  if (GOAT && /^https:\/\/[a-z0-9-]+\.goatcounter\.com\/count$/.test(GOAT)) {
    window.goatcounter = { no_onload: false } as never;
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://gc.zgo.at/count.v4.js';
    s.dataset.goatcounter = GOAT;
    document.head.appendChild(s);
  }
}

/** Records that a feature was used. `detail` must be a short enum-like label (e.g. a template id). */
export function track(event: EventName, detail?: string) {
  try {
    const safe = detail && /^[a-z0-9_-]{1,32}$/i.test(detail) ? detail : undefined;
    if (import.meta.env.PROD) vercelTrack(event, safe ? { detail: safe } : undefined);
    window.goatcounter?.count?.({ path: safe ? `${event}/${safe}` : event, title: event, event: true });
  } catch {
    /* analytics must never break the app */
  }
}
