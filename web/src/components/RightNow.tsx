import type { RunResult } from '../engine/types';
import { date, price, signedPct } from '../lib/format';

interface Props {
  result: RunResult;
  /** What was tested, in words: "BTC-USD on Coinbase, daily candles". */
  market: string;
  /** Last candle in the loaded data, so we only say "right now" when the test runs up to it. */
  dataEnd: number | null;
  onChangeMarket: () => void;
}

/** One line on what was tested, and what the rule is doing as of the last candle. */
export default function RightNow({ result, market, dataEnd, onChangeMarket }: Props) {
  const upToDate = dataEnd !== null && result.end >= dataEnd;
  const last = result.trades.reduce<RunResult['trades'][number] | null>((a, t) => (!a || t.entry_t > a.entry_t ? t : a), null);
  const side = (s: 'long' | 'short') => (s === 'long' ? 'bought' : 'sold short');

  let now: string | null = null;
  if (upToDate && !result.trades_truncated) {
    if (!last) now = 'The rule has not traded on this data yet.';
    else if (last.open) now = `The rule is in a trade: ${side(last.side)} on ${date(last.entry_t)} at ${price(last.entry_px)}, ${signedPct(last.ret)} so far.`;
    else now = `The rule is out of the market. Its last trade closed on ${date(last.exit_t)} at ${signedPct(last.ret)}.`;
  }

  return (
    <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded border border-paper-line bg-paper-raised px-3 py-2 text-sm">
      <span className="text-ink-soft">
        Tested on <span className="font-medium text-ink">{market}</span>, {date(result.start)} to {date(result.end)}.
      </span>
      <button type="button" className="font-medium text-signal hover:underline" onClick={onChangeMarket}>Change market</button>
      {now && (
        <span className="basis-full text-ink">
          <span className="font-medium">As of the last candle ({date(result.end)}):</span> {now}
        </span>
      )}
    </div>
  );
}
