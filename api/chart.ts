// Vercel Edge Function: a narrow, cached proxy for Yahoo Finance price history.
// Browsers can't call Yahoo directly (no CORS). This endpoint only ever sees a
// ticker symbol and interval, never strategies, uploads or results.
//
//   GET /api/chart?symbol=RELIANCE.NS&interval=1d  ->  text/csv
import { STOCK_INTERVALS, SYMBOL_RE, yahooToCsv, type StockInterval } from '../web/src/lib/yahoo';

export const config = { runtime: 'edge' };

const json = (status: number, message: string) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': status >= 500 ? 'no-store' : 'public, s-maxage=300' },
  });

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return json(405, 'Method not allowed');
  const url = new URL(req.url);
  const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
  const interval = (url.searchParams.get('interval') ?? '1d') as StockInterval;
  if (!SYMBOL_RE.test(symbol)) return json(400, 'Enter a ticker like AAPL, RELIANCE.NS or ^NSEI');
  if (!(interval in STOCK_INTERVALS)) return json(400, 'Interval must be 1d, 1wk or 1h');

  const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${STOCK_INTERVALS[interval]}&interval=${interval}&includePrePost=false&events=div%2Csplits`;
  let res: Response;
  try {
    res = await fetch(upstream, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Tapebench/1.0; +https://tapebench.vercel.app)', accept: 'application/json' } });
  } catch {
    return json(502, 'Price provider is unreachable. Try again shortly or upload a CSV.');
  }
  if (res.status === 404) return json(404, `No ticker called ${symbol}. Indian stocks need .NS or .BO, e.g. TCS.NS`);
  if (res.status === 429) return json(503, 'Price provider is rate-limiting requests. Try again in a minute.');
  if (!res.ok) return json(502, `Price provider returned an error (${res.status})`);

  try {
    const out = yahooToCsv(await res.json(), interval);
    return new Response(out.csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'x-tapebench-name': encodeURIComponent(out.name).slice(0, 200),
        'x-tapebench-currency': out.currency.slice(0, 8),
        // Edge-cache per symbol so repeated loads don't hit the upstream.
        'cache-control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  } catch (e) {
    return json(404, (e as Error).message);
  }
}
