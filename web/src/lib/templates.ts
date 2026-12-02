export interface Template {
  id: string;
  name: string;
  blurb: string;
  src: string;
}

export const TEMPLATES: Template[] = [
  {
    id: 'golden-cross',
    name: 'Moving-average crossover',
    blurb: 'Classic trend following: buy when the fast average crosses above the slow one.',
    src: `# Moving-average crossover (trend following)
# Buy when the fast average crosses above the slow one; sell on the reverse cross.
param fast = 20 in 5..50 step 5
param slow = 100 in 50..200 step 25

entry long when crossover(sma(close, fast), sma(close, slow))
exit long when crossunder(sma(close, fast), sma(close, slow))

stop_loss 8%

plot sma(close, fast) as "Fast MA"
plot sma(close, slow) as "Slow MA"
`,
  },
  {
    id: 'rsi-reversion',
    name: 'RSI mean reversion',
    blurb: 'Buy oversold dips in an uptrend, exit when momentum recovers.',
    src: `# RSI mean reversion with a trend filter
param len = 14 in 7..21 step 7
param buy_below = 30 in 20..40 step 5
param sell_above = 60 in 50..75 step 5

# Only buy dips while price is above its 200-bar average
entry long when rsi(close, len) < buy_below and close > sma(close, 200)
exit long when rsi(close, len) > sell_above

stop_loss 10%
max_bars 30

plot sma(close, 200) as "Trend filter"
`,
  },
  {
    id: 'donchian',
    name: 'Donchian breakout (Turtle)',
    blurb: 'Buy new N-bar highs, exit on M-bar lows, with a trailing stop.',
    src: `# Donchian channel breakout — the Turtle Traders' system
param entry_len = 20 in 10..60 step 10
param exit_len = 10 in 5..30 step 5

# [1] = the previous bar's value, so today's high can't leak into the signal
entry long when close > highest(high, entry_len)[1]
exit long when close < lowest(low, exit_len)[1]

trailing_stop 12%

plot highest(high, entry_len) as "Upper channel"
plot lowest(low, exit_len) as "Lower channel"
`,
  },
  {
    id: 'bollinger',
    name: 'Bollinger band reversion',
    blurb: 'Fade moves outside the bands, exit back at the middle line.',
    src: `# Bollinger band mean reversion
param len = 20 in 10..40 step 5
param k = 2 in 1.5..3 step 0.5

entry long when crossunder(close, bb_lower(close, len, k))
exit long when close > bb_mid(close, len)

stop_loss 7%

plot bb_upper(close, len, k) as "Upper band"
plot bb_mid(close, len) as "Middle"
plot bb_lower(close, len, k) as "Lower band"
`,
  },
  {
    id: 'macd-long-short',
    name: 'MACD long/short',
    blurb: 'Always in the market: long on bullish MACD crosses, short on bearish ones.',
    src: `# MACD long/short — reverses on every signal-line cross
param fast = 12 in 8..16 step 2
param slow = 26 in 20..34 step 2

entry long when crossover(macd(close, fast, slow), macd_signal(close, fast, slow, 9)) and adx(14) > 20
entry short when crossunder(macd(close, fast, slow), macd_signal(close, fast, slow, 9)) and adx(14) > 20

stop_loss 6%
size 100%
`,
  },
  {
    id: 'momentum',
    name: 'Volatility-filtered momentum',
    blurb: 'Ride strong 3-month momentum, but stand aside when volatility spikes.',
    src: `# Momentum with a volatility filter
param lookback = 90 in 30..180 step 30
param max_vol = 6 in 3..10 step 1

# atr as % of price, so the filter works at any price level
entry long when roc(close, lookback) > 0 and atr(14) / close * 100 < max_vol
exit long when roc(close, lookback) < 0

trailing_stop 15%
`,
  },
];

export const DEFAULT_TEMPLATE = TEMPLATES[0];
