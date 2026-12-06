import { useEffect, useRef } from 'react';
import { FUNCTIONS } from './Editor';

const Code = ({ children }: { children: string }) => (
  <pre className="mt-2 overflow-x-auto rounded border border-paper-line bg-paper-raised p-3 font-mono text-[12.5px] leading-relaxed text-ink">{children}</pre>
);

export default function Guide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 ml-auto h-full max-h-none w-full max-w-2xl border-l border-paper-line bg-paper p-0 text-ink backdrop:bg-ink/30">
      <div className="sticky top-0 flex items-center justify-between border-b border-paper-line bg-paper px-6 py-4">
        <h2 className="text-lg font-semibold">How it works</h2>
        <button className="btn-quiet h-8" onClick={onClose} autoFocus>Close</button>
      </div>
      <article className="space-y-8 px-6 py-6 text-[14.5px] leading-relaxed text-ink-soft">
        <section>
          <h3 className="text-md font-semibold text-ink">Start here</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5">
            <li><span className="text-ink">Pick a market</span> under Price data: a crypto pair, a stock or index (Indian stocks end in <code className="font-mono text-ink">.NS</code>, like <code className="font-mono text-ink">TCS.NS</code>), or your own CSV.</li>
            <li><span className="text-ink">Set your rules in the menus.</span> Say when to buy and when to sell, and add a stop-loss so one bad trade can't sink the account.</li>
            <li><span className="text-ink">Press Run backtest</span> and read the headline. It compares your rules with simply buying and holding, which is the bar to beat.</li>
            <li><span className="text-ink">Open Stress test before you trust anything.</span> It checks whether the result survives bad luck, unseen data and other markets.</li>
            <li><span className="text-ink">Tune with care.</span> In Optimize, tick a number to try other values. If only one exact setting works, it's probably luck.</li>
          </ol>
          <p className="mt-3">The line under the headline says what the rules would be doing as of the last candle. It's a record of the past, not a tip.</p>
        </section>

        <section>
          <h3 className="text-md font-semibold text-ink">Prefer code? Write rules, not programs</h3>
          <p className="mt-2">A strategy is a few lines that say when to buy and when to sell. Each line starts with a keyword.</p>
          <Code>{`entry long when close > sma(close, 50)     # buy
exit long when close < sma(close, 50)      # sell
entry short when rsi(close, 14) > 80       # optional: bet on a fall
exit short when rsi(close, 14) < 50
stop_loss 5%          # sell if the trade loses 5%
take_profit 15%       # sell once it gains 15%
trailing_stop 10%     # sell after a 10% fall from the trade's best price
max_bars 20           # sell after 20 candles regardless
size 50%              # put half the account into each trade (default 100%)
plot sma(close, 50)   # draw a line on the price chart`}</Code>
          <p className="mt-3">
            Combine conditions with <code className="font-mono text-ink">and</code>, <code className="font-mono text-ink">or</code> and <code className="font-mono text-ink">not</code>. Compare with
            {' '}<code className="font-mono text-ink">&gt; &lt; &gt;= &lt;= == !=</code> and do arithmetic with <code className="font-mono text-ink">+ - * /</code>.
            Use <code className="font-mono text-ink">close[1]</code> for the previous candle's close, <code className="font-mono text-ink">close[5]</code> for five candles ago.
          </p>
        </section>

        <section>
          <h3 className="text-md font-semibold text-ink">Params and the optimizer</h3>
          <p className="mt-2">Name a number with <code className="font-mono text-ink">param</code> to reuse it. Give it a range and the optimizer tests every combination.</p>
          <Code>{`param fast = 20 in 5..50 step 5     # tries 5, 10, 15 … 50
param slow = 100 in 50..200 step 25
entry long when crossover(ema(close, fast), ema(close, slow))`}</Code>
          <p className="mt-3">
            Settings that look great on past data often fail on new data. That's overfitting. The optimizer tunes on the first part of
            your data, then checks the winners on a later stretch they never saw. Trust settings that hold up there, and prefer broad
            regions of good results over a single best cell.
          </p>
        </section>

        <section>
          <h3 className="text-md font-semibold text-ink">How trades are simulated</h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>Rules are checked when each candle closes. The order fills at the <strong className="text-ink">next candle's open</strong>, so a rule can never use a price it couldn't have known.</li>
            <li>Stops and targets are checked against each candle's high and low. If price gaps past a stop, it fills at the open, not at the stop price.</li>
            <li>If one candle touches both the stop and the target, the stop is assumed to fill first. It's the cautious choice.</li>
            <li>Fees and slippage apply on every buy and sell. The defaults are 0.10% fees and 0.05% slippage per side. Set them to match your broker.</li>
            <li>An opposite entry signal while in a trade closes the trade and reverses the position.</li>
          </ul>
        </section>

        <section>
          <h3 className="text-md font-semibold text-ink">Your data stays on your device</h3>
          <p className="mt-2">
            The backtesting engine is written in C++ and runs inside your browser as WebAssembly. Strategies, uploaded files and results
            are never sent anywhere. Crypto prices are fetched by your browser straight from the exchange's public API (Coinbase, OKX or Binance.US). Stock prices come from Yahoo Finance through a small relay that only ever sees the ticker you typed. Share links store
            the strategy in the part of the URL after <code className="font-mono text-ink">#</code>, which browsers never send to a server.
            Anonymous usage counts (page views, which features were used) are collected without cookies.
          </p>
        </section>

        <section>
          <h3 className="text-md font-semibold text-ink">Built-in functions</h3>
          <p className="mt-2">Price series: <code className="font-mono text-ink">open high low close volume hl2 hlc3 ohlc4 bar_index</code>. Lengths must be a number or a param.</p>
          <dl className="mt-3 divide-y divide-paper-grid rounded border border-paper-line bg-paper-raised">
            {FUNCTIONS.map(([name, sig]) => {
              const [call, desc] = sig.split(' — ');
              return (
                <div key={name} className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-3 px-3 py-2">
                  <dt className="font-mono text-[12.5px] text-ink">{call}</dt>
                  <dd className="text-sm text-ink-mute">{desc ?? ''}</dd>
                </div>
              );
            })}
          </dl>
        </section>
        <p className="text-sm text-ink-mute">Charts use TradingView's open-source <a className="text-signal hover:underline" href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noopener noreferrer">Lightweight Charts</a>.</p>
        <p className="text-sm text-ink-mute">Backtests describe the past. They are not financial advice or a promise of future results.</p>
      </article>
    </dialog>
  );
}
