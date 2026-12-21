import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeCandleStats,
  computeCrossExchangeSpread,
  computeTickWindowStats,
  createMarketStore,
  ohlcvCandles,
  summarizeFundingSnapshots,
} from '../dist/index.js';
import { eq } from 'drizzle-orm';

describe('computeCrossExchangeSpread', () => {
  it('handles empty input safely', () => {
    const res = computeCrossExchangeSpread([]);
    assert.equal(res.venueCount, 0);
    assert.equal(res.crossExchangeSpreadBps, null);
    assert.equal(res.executableSpreadBps, null);
  });

  it('computes mid spread, executable spread, median, and average latency', () => {
    const res = computeCrossExchangeSpread([
      { exchange: 'hyperliquid', bestBid: 99990, bestAsk: 100000, midPrice: 99995, spreadBps: 1.0, latencyMs: 40 },
      { exchange: 'binance', bestBid: 100010, bestAsk: 100020, midPrice: 100015, spreadBps: 1.0, latencyMs: 50 },
      { exchange: 'okx', bestBid: 100005, bestAsk: 100015, midPrice: 100010, spreadBps: 1.0, latencyMs: 60 },
    ]);
    assert.equal(res.venueCount, 3);
    assert.equal(res.lowestMidExchange, 'hyperliquid');
    assert.equal(res.highestMidExchange, 'binance');
    assert.equal(res.medianMidPrice, 100010);
    assert.equal(res.averageVenueSpreadBps, 1);
    assert.equal(res.averageLatencyMs, 50);
    assert.ok(res.crossExchangeSpreadBps !== null && res.crossExchangeSpreadBps > 1.9);
    assert.equal(res.executableSpreadBps, 1);
  });
});

describe('summarizeFundingSnapshots', () => {
  it('summarises positive and negative funding snapshots with basis', () => {
    const res = summarizeFundingSnapshots([
      {
        coin: 'BTC',
        markPrice: 100100,
        oraclePrice: 100000,
        fundingRateHourly: 0.00002,
        fundingAprPercent: 17.52,
        openInterestUsd: 500_000_000,
        dayVolumeUsd: 1_200_000_000,
      },
      {
        coin: 'HYPE',
        markPrice: 24.95,
        oraclePrice: 25.0,
        fundingRateHourly: -0.00001,
        fundingAprPercent: -8.76,
        openInterestUsd: 120_000_000,
        dayVolumeUsd: 350_000_000,
      },
    ]);
    assert.equal(res.coinCount, 2);
    assert.equal(res.highestFundingCoin, 'BTC');
    assert.equal(res.lowestFundingCoin, 'HYPE');
    assert.equal(res.positiveCount, 1);
    assert.equal(res.negativeCount, 1);
    assert.equal(res.totalOpenInterestUsd, 620_000_000);
    assert.equal(res.totalDayVolumeUsd, 1_550_000_000);
    assert.equal(res.meanFundingAprPercent, 4.38);
    assert.equal(res.averageMarkOracleBasisBps, -5);
  });
});

describe('computeCandleStats', () => {
  it('sorts out-of-order candles and computes VWAP, return, and volatility', () => {
    const res = computeCandleStats([
      { openTimeMs: 2000, open: 102, high: 106, low: 101, close: 105, volume: 20, trades: 15 },
      { openTimeMs: 1000, open: 100, high: 103, low: 99, close: 102, volume: 10, trades: 8 },
      { openTimeMs: 3000, open: 105, high: 108, low: 104, close: 104, volume: 30, trades: 22 },
    ]);
    assert.equal(res.candleCount, 3);
    assert.equal(res.periodOpen, 100);
    assert.equal(res.periodHigh, 108);
    assert.equal(res.periodLow, 99);
    assert.equal(res.periodClose, 104);
    assert.equal(res.returnPercent, 4);
    assert.equal(res.totalVolume, 60);
    assert.equal(res.totalTrades, 45);
    assert.ok(res.vwap !== null && res.vwap > 103 && res.vwap < 106);
    assert.ok(res.realisedVolatilityBps !== null && res.realisedVolatilityBps > 0);
  });
});

describe('computeTickWindowStats', () => {
  it('computes tick throughput and range over unsorted WebSocket mid ticks', () => {
    const res = computeTickWindowStats([
      { midPrice: 100.5, receivedAtMs: 3000 },
      { midPrice: 100.0, receivedAtMs: 1000 },
      { midPrice: 101.0, receivedAtMs: 2000 },
    ]);
    assert.equal(res.tickCount, 3);
    assert.equal(res.firstPrice, 100.0);
    assert.equal(res.lastPrice, 100.5);
    assert.equal(res.highPrice, 101.0);
    assert.equal(res.lowPrice, 100.0);
    assert.equal(res.changeBps, 50);
    assert.equal(res.rangeBps, 100);
    assert.equal(res.durationMs, 2000);
    assert.equal(res.ticksPerSecond, 1.5);
  });
});

describe('in-memory Drizzle SQLite round-trip', () => {
  it('initialises schema and upserts candles idempotently without network calls', async () => {
    const store = createMarketStore({ url: ':memory:' });
    try {
      await store.init();
      await store.db
        .insert(ohlcvCandles)
        .values({
          exchange: 'hyperliquid',
          symbol: 'BTC',
          interval: '1h',
          openTimeMs: 1_700_000_000_000,
          closeTimeMs: 1_700_003_600_000,
          open: 100_000,
          high: 100_500,
          low: 99_800,
          close: 100_200,
          volume: 125.5,
          trades: 420,
        })
        .onConflictDoUpdate({
          target: [
            ohlcvCandles.exchange,
            ohlcvCandles.symbol,
            ohlcvCandles.interval,
            ohlcvCandles.openTimeMs,
          ],
          set: { close: 100_250 },
        });

      const rows = await store.db
        .select()
        .from(ohlcvCandles)
        .where(eq(ohlcvCandles.symbol, 'BTC'));
      assert.equal(rows.length, 1);
      const stats = computeCandleStats(rows);
      assert.equal(stats.candleCount, 1);
      assert.equal(stats.periodClose, 100_200);
    } finally {
      store.close();
    }
  });
});
