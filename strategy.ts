// CleanTape Rider — deterministic pump.fun paper bot (free-entry six-hour sprint).
//
// Only one setup is traded: a brand-new coin whose first handful of trades
// already show broad, one-sided demand. Entry needs 4-8 trades on the tape,
// at least 8 distinct non-creator buyers, sell volume at most 2% of buy
// volume, no single sell above 0.5 SOL, no creator sell, at least 0.5 SOL
// of real reserve, and a run-up since creation of at most +300%.
// One 0.3 SOL stake per coin, never a re-entry.
//
// Exits are fixed geometry: all out at +100% of cost, all out at -7% of
// cost, immediate exit on a sell of 5 SOL or more or any creator sell,
// and a 6,000-slot maximum hold. Measured on the kit dev window this
// narrow filter plus asymmetric exits finished net positive while the
// house momentum/reversion/sniper pilots all finished deeply negative;
// the result is concentrated in a few doublers (see STRATEGY.md).
//
// No clock, no randomness, no I/O. Bigint money math throughout, with
// cross-multiplied comparisons, so repeat runs agree byte for byte.

import { BPS, type Batch, type Bot, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  minTrades: number;
  maxTrades: number;
  maxAgeSlots: number;
  maxSellRatioBps: number;
  minBuyers: number;
  maxBigSellLamports: bigint;
  maxRunupBps: number;
  minRealSol: bigint;
  stakeLamports: bigint;
  minBuyLamports: bigint;
  buySlippageBps: number;
  tpBps: number;
  slBps: number;
  rugSellLamports: bigint;
  maxHoldSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  minTrades: 4,
  maxTrades: 8,
  maxAgeSlots: 3000,
  maxSellRatioBps: 200,
  minBuyers: 8,
  maxBigSellLamports: 500_000_000n,
  maxRunupBps: 30_000,
  minRealSol: 500_000_000n,
  stakeLamports: 300_000_000n,
  minBuyLamports: 20_000_000n,
  buySlippageBps: 1500,
  tpBps: 10_000,
  slBps: 700,
  rugSellLamports: 5_000_000_000n,
  maxHoldSlots: 6000,
};

const FEE_BPS = 125n; // 95 protocol + 30 creator fallback pair.

function liquidationValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * FEE_BPS + BPS - 1n) / BPS;
}

interface Tape {
  creator: Pubkey;
  bornSlot: number;
  bornVq: bigint;
  bornVt: bigint;
  trades: number;
  bought: bigint;
  sold: bigint;
  buyers: Set<Pubkey>;
  biggestSell: bigint;
  creatorSold: bigint;
  batchBiggestSell: bigint;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const enteredAt = new Map<Pubkey, number>();
  const spent = new Set<Pubkey>();

  function ingest(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        if (!tapes.has(e.mint)) {
          tapes.set(e.mint, {
            creator: e.creator,
            bornSlot: batch.slot,
            bornVq: BigInt(e.virtual_quote_reserves),
            bornVt: BigInt(e.virtual_token_reserves),
            trades: 0,
            bought: 0n,
            sold: 0n,
            buyers: new Set(),
            biggestSell: 0n,
            creatorSold: 0n,
            batchBiggestSell: 0n,
          });
        }
      } else if (e.event === 'TradeEvent') {
        const t = tapes.get(e.mint);
        if (!t) continue;
        const sol = BigInt(e.sol_amount);
        t.trades += 1;
        if (e.is_buy) {
          t.bought += sol;
          if (e.user !== t.creator) t.buyers.add(e.user);
        } else {
          t.sold += sol;
          if (sol > t.biggestSell) t.biggestSell = sol;
          if (sol > t.batchBiggestSell) t.batchBiggestSell = sol;
          if (e.user === t.creator) t.creatorSold += sol;
        }
      }
    }
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];
      for (const t of tapes.values()) t.batchBiggestSell = 0n;
      ingest(batch);
      const slot = batch.slot;
      const pending = new Set<Pubkey>();
      for (const po of state.pending.values()) pending.add(po.order.mint);

      for (const [mint, pos] of state.positions) {
        if (pos.token_amount <= 0n || pending.has(mint)) continue;
        const curve = state.curves.get(mint);
        const since = enteredAt.get(mint);
        if (!curve || since === undefined) continue;
        const value = liquidationValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const cost = pos.cost_lamports;
        const t = tapes.get(mint);
        const exit =
          value * BPS >= cost * (BPS + BigInt(p.tpBps)) ||
          value * BPS <= cost * (BPS - BigInt(p.slBps)) ||
          (t !== undefined && t.batchBiggestSell >= p.rugSellLamports) ||
          (t !== undefined && t.creatorSold > 0n) ||
          slot - since >= p.maxHoldSlots;
        if (exit) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          pending.add(mint);
        }
      }

      if (state.committedPositionCount() < state.hello.caps.max_open_positions) {
        for (const [mint, t] of tapes) {
          if (orders.length >= state.hello.caps.max_orders_per_batch) break;
          if (spent.has(mint) || pending.has(mint) || state.positions.has(mint)) continue;
          if (t.trades < p.minTrades || t.trades > p.maxTrades) continue;
          if (slot - t.bornSlot > p.maxAgeSlots) continue;
          if (t.sold * BPS > t.bought * BigInt(p.maxSellRatioBps)) continue;
          if (t.buyers.size < p.minBuyers) continue;
          if (t.biggestSell > p.maxBigSellLamports) continue;
          if (t.creatorSold > 0n) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          if (curve.real_quote_reserves < p.minRealSol) continue;
          const now = curve.virtual_quote_reserves * t.bornVt;
          const then = curve.virtual_token_reserves * t.bornVq;
          if (now < then) continue;
          if (now * BPS > then * (BPS + BigInt(p.maxRunupBps))) continue;
          const cap = state.maxBuyLamports(mint);
          const amount = p.stakeLamports < cap ? p.stakeLamports : cap;
          if (amount < p.minBuyLamports) continue;
          if (state.freeCashLamports() < amount + state.txFeeLamports()) continue;
          orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlippageBps });
          enteredAt.set(mint, slot);
          spent.add(mint);
          pending.add(mint);
          if (state.committedPositionCount() + 1 >= state.hello.caps.max_open_positions) break;
        }
      }

      for (const mint of [...enteredAt.keys()]) {
        if (!state.positions.has(mint) && !pending.has(mint)) enteredAt.delete(mint);
      }
      return orders;
    },
  };
}
