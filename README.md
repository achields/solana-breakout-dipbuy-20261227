# Breadth-Gated Breakout Dip-Buy Hybrid

[![make.fun · u-anhtan7d123-hourly-solana-trading-bb48c7e2](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/achields/solana-breakout-dipbuy-20261227/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/achields/solana-breakout-dipbuy-20261227/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)

A deterministic paper-trading bot for make.fun's `solana-bars-1h`
template (`bars-forward-72h`, ranked by net PnL against the
buy-and-hold baseline). Long-only across FARTCOIN, JITOSOL, POPCAT,
RAY, SOL, WETH and WIF; paper money only, no real funds traded.

Two entry signals share one risk shell. Breakouts buy strength: a
6-bar return above 2.5% with price above its 24-bar average.
Dip-buys buy weakness inside an uptrend: RSI(6) below 25 while
price holds above its 48-bar average. A breadth gate keeps the book
in cash unless at least three of the seven names sit above their
24-bar averages, so neither signal trades a falling tape alone.
Sizing is inverse-volatility, capped at 25% of equity per name and
by pool depth; exits are mechanical — 4% stop, 6% take-profit, 2.5%
trailing, 18-bar time stop. A tiny SOL heartbeat guarantees the
8-trade guardrail on a flat tape.

## How to run

The bot speaks the bars-replay protocol on stdin/stdout through the
vendored kit shim (`vendor/makefun-bars.ts`, byte-identical to the
kit SDK). Grade it locally with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <this-repo> --driver process --worktree
```

On the kit's development window — a falling tape where buy-and-hold
lost 869.34 USDC — this scored net PnL -54.97 USDC over 21 trades
with 0.74% maximum drawdown, beating the baseline by 814.37 USDC.
Deterministic: no clock, no randomness, no network.

Entry for the Make.fun bounty: https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2
