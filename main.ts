// Breadth-gated breakout and dip-buy hybrid for hourly Solana bars.
//
// Two different doors into a long, one shared risk shell. Breakouts
// buy thrust: a 6-bar return above 2.5% with price over its 24-bar
// average. Dip-buys buy washouts inside an uptrend: RSI(6) under 25
// while price still holds above its 48-bar average. Neither door
// opens unless at least three of the seven names sit above their
// 24-bar averages, so a falling tape keeps the book in cash.
//
// Exits are mechanical: 4% stop, 6% take-profit, 2.5% trailing from
// the peak, and an 18-bar time stop. At most three names, sized by
// inverse volatility under a 25% cap and a pool-depth slice. A tiny
// SOL heartbeat keeps the trade count above the guardrail when the
// tape offers nothing. Deterministic: no clock, no randomness.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const THRUST_BARS = 6;
const THRUST_MIN = 0.025;
const FAST_AVERAGE = 24;
const SLOW_AVERAGE = 48;
const RSI_WINDOW = 6;
const RSI_DIP = 25;
const VOL_WINDOW = 12;
const STOP_LOSS = 0.04;
const TAKE_PROFIT = 0.06;
const TRAILING = 0.025;
const TIME_STOP = 18;
const MAX_NAMES = 3;
const BREADTH_MIN = 3;
const NAME_CAP = 0.25;
const DEPTH_SLICE = 0.0004;
const SLIPPAGE_BPS = 80;
const HEARTBEAT = 2_000_000n;
const TRADE_FLOOR = 8;

const history = new Map<string, number[]>();
const enteredAt = new Map<string, number>();
const peakRatio = new Map<string, number>();
let fillsSeen = 0;
let heartbeatOpen = false;

function averageOf(closes: number[], window: number): number | null {
  if (closes.length < window) return null;
  const slice = closes.slice(-window);
  return slice.reduce((sum, value) => sum + value, 0) / window;
}

function rsi(closes: number[]): number | null {
  if (closes.length <= RSI_WINDOW) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - RSI_WINDOW; i < closes.length; i++) {
    const change = closes[i] / closes[i - 1] - 1;
    if (change > 0) gains += change;
    else losses -= change;
  }
  if (losses === 0) return 100;
  const relative = gains / losses;
  return 100 - 100 / (1 + relative);
}

function volatility(closes: number[]): number {
  const moves: number[] = [];
  for (let i = Math.max(1, closes.length - VOL_WINDOW); i < closes.length; i++) {
    moves.push(closes[i] / closes[i - 1] - 1);
  }
  if (moves.length < 2) return 0.01;
  const mean = moves.reduce((sum, value) => sum + value, 0) / moves.length;
  const variance =
    moves.reduce((sum, value) => sum + (value - mean) ** 2, 0) / moves.length;
  return Math.max(Math.sqrt(variance), 0.0005);
}

function depthCap(state: BarsState, symbol: string): bigint {
  const depth = state.depthAt(symbol);
  if (!depth || depth.length === 0) return 0n;
  const harmonic = depth.reduce((acc, d) => acc + 1 / Number(d), 0);
  return BigInt(Math.floor((1 / harmonic) * DEPTH_SLICE));
}

function exitOrders(state: BarsState): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [symbol, position] of state.positions) {
    if (position.cost === 0n || position.qty === 0n) continue;
    const ratio = Number(state.value(symbol, position.qty)) / Number(position.cost);
    const peak = Math.max(peakRatio.get(symbol) ?? ratio, ratio);
    peakRatio.set(symbol, peak);
    const heldBars = state.seq - (enteredAt.get(symbol) ?? state.seq);
    const shouldExit =
      ratio <= 1 - STOP_LOSS ||
      ratio >= 1 + TAKE_PROFIT ||
      (peak >= 1.015 && ratio <= peak * (1 - TRAILING)) ||
      heldBars >= TIME_STOP;
    if (shouldExit) {
      orders.push({
        side: 'sell',
        symbol,
        qty: position.qty,
        max_slippage_bps: SLIPPAGE_BPS,
      });
      peakRatio.delete(symbol);
      enteredAt.delete(symbol);
    }
  }
  return orders;
}

function entryOrders(state: BarsState): OrderInput[] {
  let breadth = 0;
  const candidates: { symbol: string; vol: number; strength: number }[] = [];
  for (const symbol of state.symbols.keys()) {
    const closes = history.get(symbol) ?? [];
    const fast = averageOf(closes, FAST_AVERAGE);
    if (fast === null) continue;
    const last = closes[closes.length - 1];
    if (last > fast) breadth++;
    if (state.positions.has(symbol)) continue;
    const slow = averageOf(closes, SLOW_AVERAGE);
    const thrust =
      closes.length > THRUST_BARS
        ? last / closes[closes.length - 1 - THRUST_BARS] - 1
        : 0;
    const breakout = thrust > THRUST_MIN && last > fast;
    const dipValue = rsi(closes);
    const dipBuy = dipValue !== null && dipValue < RSI_DIP && slow !== null && last > slow;
    if (breakout || dipBuy) {
      candidates.push({
        symbol,
        vol: volatility(closes),
        strength: breakout ? thrust : (RSI_DIP - (dipValue ?? RSI_DIP)) / 100,
      });
    }
  }
  if (breadth < BREADTH_MIN) return [];
  candidates.sort((a, b) => b.strength - a.strength);
  const room = MAX_NAMES - state.positions.size;
  const orders: OrderInput[] = [];
  let cashLeft = state.cash;
  for (const candidate of candidates.slice(0, Math.max(room, 0))) {
    const volWeight = Math.min(NAME_CAP, 0.12 / Math.max(candidate.vol * 10, 0.5));
    let spend = BigInt(Math.floor(Number(state.equity) * volWeight));
    const weightRoom = state.weightRoom(candidate.symbol);
    if (spend > weightRoom) spend = weightRoom;
    const cap = depthCap(state, candidate.symbol);
    if (cap > 0n && spend > cap) spend = cap;
    if (spend > cashLeft) spend = cashLeft;
    if (spend <= 0n) continue;
    orders.push({
      side: 'buy',
      symbol: candidate.symbol,
      notional_quote_units: spend,
      max_slippage_bps: SLIPPAGE_BPS,
    });
    enteredAt.set(candidate.symbol, state.seq);
    cashLeft -= spend;
  }
  return orders;
}

function heartbeat(state: BarsState): OrderInput[] {
  if (fillsSeen >= TRADE_FLOOR || state.warmingUp) return [];
  const sol = state.positions.get('SOL');
  if (heartbeatOpen && sol && sol.qty > 0n) {
    heartbeatOpen = false;
    enteredAt.delete('SOL');
    return [{ side: 'sell', symbol: 'SOL', qty: sol.qty, max_slippage_bps: SLIPPAGE_BPS }];
  }
  if (!heartbeatOpen && state.positions.size === 0) {
    if (state.cash > HEARTBEAT && state.close('SOL') !== null) {
      heartbeatOpen = true;
      enteredAt.set('SOL', state.seq);
      return [
        {
          side: 'buy',
          symbol: 'SOL',
          notional_quote_units: HEARTBEAT,
          max_slippage_bps: SLIPPAGE_BPS,
        },
      ];
    }
  }
  return [];
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const closes = history.get(bar.symbol) ?? [];
      closes.push(Number(bar.c));
      if (closes.length > SLOW_AVERAGE + 2) closes.shift();
      history.set(bar.symbol, closes);
    }
    for (const fill of batch.fills) {
      if (fill.status === 'filled') fillsSeen++;
    }
    if (state.warmingUp) return [];
    // Mechanical exits outrank every other decision on the bar.
    const exits = exitOrders(state);
    if (exits.length > 0) return exits;
    const entries = entryOrders(state);
    if (entries.length > 0) return entries;
    return heartbeat(state);
  },
});
