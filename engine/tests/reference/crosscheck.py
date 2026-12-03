"""Independent reference implementation used to cross-check the C++ engine.

Written from the documented execution model only (no shared code):
signals on bar close, fills at next open with slippage, fees per side on notional,
stop-loss / take-profit checked intrabar with gap handling, stop-first tie-break.
Runs the CLI with --json on randomised data and compares trades and final equity.

Usage: python3 crosscheck.py path/to/backproof [iterations]
"""
import json, math, random, subprocess, sys, tempfile, os

def sma(x, n):
    out = [math.nan] * len(x)
    for i in range(n - 1, len(x)):
        out[i] = sum(x[i - n + 1:i + 1]) / n
    return out

def reference(bars, fast, slow, sl, tp, fee_bps, slip_bps, capital):
    o, h, l, c = (bars[k] for k in ('o', 'h', 'l', 'c'))
    n = len(c)
    f, s = sma(c, fast), sma(c, slow)
    def cross_up(i):   return i > 0 and not any(math.isnan(v) for v in (f[i], s[i], f[i-1], s[i-1])) and f[i] > s[i] and f[i-1] <= s[i-1]
    def cross_down(i): return i > 0 and not any(math.isnan(v) for v in (f[i], s[i], f[i-1], s[i-1])) and f[i] < s[i] and f[i-1] >= s[i-1]
    fee, slip = fee_bps / 1e4, slip_bps / 1e4
    cash, qty, entry, pending, trades = capital, 0.0, 0.0, None, []
    entry_fee = 0.0
    def close(px, reason):
        nonlocal cash, qty
        notional = qty * px
        f_ = notional * fee
        cash += notional - f_
        trades.append({'exit_px': px, 'pnl': qty * (px - entry) - entry_fee - f_, 'reason': reason})
        qty = 0.0
    for i in range(n):
        if pending == 'buy':
            fill = o[i] * (1 + slip)
            notional = cash / (1 + fee)
            qty, entry = notional / fill, fill
            entry_fee = notional * fee
            cash -= notional + entry_fee
        elif pending == 'sell':
            close(o[i] * (1 - slip), 'signal')
        pending = None
        if qty > 0:
            stop = entry * (1 - sl)
            target = entry * (1 + tp)
            if o[i] <= stop:   close(o[i] * (1 - slip), 'stop_loss')
            elif l[i] <= stop: close(stop * (1 - slip), 'stop_loss')
            elif o[i] >= target: close(o[i] * (1 - slip), 'take_profit')
            elif h[i] >= target: close(target * (1 - slip), 'take_profit')
        if i + 1 < n:
            if qty > 0 and cross_down(i): pending = 'sell'
            elif qty == 0 and cross_up(i): pending = 'buy'
    equity = cash + qty * c[-1]
    return trades, equity

def main():
    exe = sys.argv[1]
    iters = int(sys.argv[2]) if len(sys.argv) > 2 else 25
    worst = 0.0
    for it in range(iters):
        rnd = random.Random(1000 + it)
        n = rnd.randint(300, 1500)
        px, rows = 100.0, []
        bars = {'o': [], 'h': [], 'l': [], 'c': []}
        for i in range(n):
            op = px * math.exp(rnd.gauss(0, 0.004))       # small overnight gaps
            cl = op * math.exp(rnd.gauss(0.0003, 0.02))
            hi = max(op, cl) * (1 + abs(rnd.gauss(0, 0.008)))
            lo = min(op, cl) * (1 - abs(rnd.gauss(0, 0.008)))
            for k, v in zip('ohlc', (op, hi, lo, cl)): bars[k].append(round(v, 6))
            rows.append(f"{1500000000 + i * 86400},{bars['o'][-1]},{bars['h'][-1]},{bars['l'][-1]},{bars['c'][-1]},1000")
            px = cl
        fast, slow = rnd.randint(3, 20), rnd.randint(21, 60)
        sl, tp = rnd.choice([0.03, 0.05, 0.08]), rnd.choice([0.06, 0.1, 0.2])
        fee_bps, slip_bps, capital = rnd.choice([0, 5, 10, 25]), rnd.choice([0, 2, 10]), 10000
        src = (f"entry long when crossover(sma(close, {fast}), sma(close, {slow}))\n"
               f"exit long when crossunder(sma(close, {fast}), sma(close, {slow}))\n"
               f"stop_loss {sl*100:g}%\ntake_profit {tp*100:g}%\n")
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, 'd.csv'), 'w').write('time,open,high,low,close,volume\n' + '\n'.join(rows))
            open(os.path.join(d, 's.bp'), 'w').write(src)
            out = subprocess.run([exe, 'run', os.path.join(d, 'd.csv'), os.path.join(d, 's.bp'), '--json',
                                  '--opt', f'capital={capital};fee_bps={fee_bps};slippage_bps={slip_bps};max_points=200000'],
                                 capture_output=True, text=True, check=True).stdout
        eng = json.loads(out)
        ref_trades, ref_eq = reference(bars, fast, slow, sl, tp, fee_bps, slip_bps, capital)
        eng_closed = [t for t in eng['trades'] if not t['open']]
        assert len(eng_closed) == len(ref_trades), f"iter {it}: trade count {len(eng_closed)} != {len(ref_trades)}"
        for a, b in zip(eng_closed, ref_trades):
            assert a['reason'] == b['reason'], f"iter {it}: exit reason {a['reason']} != {b['reason']}"
            assert abs(a['exit_px'] - b['exit_px']) < 1e-6 * b['exit_px'], f"iter {it}: exit px {a['exit_px']} != {b['exit_px']}"
            assert abs(a['pnl'] - b['pnl']) < 1e-6 * max(1, abs(b['pnl'])), f"iter {it}: pnl {a['pnl']} != {b['pnl']}"
        eq = eng['metrics']['final_equity']
        rel = abs(eq - ref_eq) / ref_eq
        worst = max(worst, rel)
        assert rel < 1e-9, f"iter {it}: equity {eq} != {ref_eq}"
        print(f"  ok  iter {it:2d}: {n} bars, sma {fast}/{slow}, sl {sl:.0%} tp {tp:.0%}, fee {fee_bps}bps slip {slip_bps}bps -> {len(ref_trades)} trades, equity {eq:,.2f}")
    print(f"\nC++ engine matches the independent reference on {iters} randomised runs (max equity error {worst:.2e}).")

main()
