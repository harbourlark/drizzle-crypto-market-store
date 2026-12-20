import assert from 'node:assert/strict';
import { createMarketStore } from './store.js';

async function run(): Promise<void> {
  const store = createMarketStore({ url: ':memory:' });
  await store.init();

  try {
    // 1. Exchange catalogue
    assert.equal(store.exchanges.length, 10, 'Expected 10 active exchanges');
    console.log('[1/8] exchanges: 10/10 configured');

    // 2. Live 10-exchange BTC price snapshot persisted into SQLite
    const snap = await store.ingestPriceSnapshot('BTC');
    assert.equal(snap.errors.length, 0, `Unexpected exchange errors: ${JSON.stringify(snap.errors)}`);
    assert.equal(snap.inserted, 10, 'Expected all 10 exchanges to insert quotes');
    console.log(
      `[2/8] ingestPriceSnapshot(BTC): ${snap.inserted}/10 inserted, spread=${snap.crossExchangeSpreadBps} bps (${snap.lowestMidExchange} -> ${snap.highestMidExchange})`,
    );

    // 3. Drizzle read-back of latest cross-exchange summary
    const summary = await store.getLatestCrossExchangePrices('BTC');
    assert.equal(summary.batchId, snap.batchId);
    assert.equal(summary.quotes.length, 10);
    console.log(
      `[3/8] getLatestCrossExchangePrices(BTC): ${summary.quotes.length} rows, low=${summary.lowestMidExchange} (${summary.lowestMidPrice}), high=${summary.highestMidExchange} (${summary.highestMidPrice})`,
    );

    // 4. Live Hyperliquid perpetuals funding & OI snapshot
    const perpRes = await store.ingestHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
    assert.equal(perpRes.inserted, 4);
    const perps = await store.getLatestPerpFunding(4);
    assert.equal(perps.length, 4);
    console.log(
      `[4/8] ingestHyperliquidPerps: ${perps.map((p) => `${p.coin}=${p.markPrice} (${p.fundingAprPercent}% APR)`).join(', ')}`,
    );

    // 5. Hyperliquid OHLCV candles upsert
    const candleRes1 = await store.ingestHyperliquidCandles('BTC', '1h', 12);
    assert.equal(candleRes1.upserted, 12);
    const candles = await store.getCandles('hyperliquid', 'BTC', '1h', 12);
    assert.equal(candles.length, 12);
    const lastCandle = candles[candles.length - 1];
    assert.ok(lastCandle && lastCandle.close > 0);
    console.log(`[5/8] ingestHyperliquidCandles(BTC 1h): 12 rows stored, last close=${lastCandle.close}`);

    // 6. Idempotent re-upsert check (zero duplicate candles)
    await store.ingestHyperliquidCandles('BTC', '1h', 12);
    const countsAfterReupsert = await store.getTableCounts();
    assert.equal(countsAfterReupsert.ohlcvCandles, 12, 'Re-upsert should not duplicate candles');
    console.log(`[6/8] idempotent candle upsert verified: ${countsAfterReupsert.ohlcvCandles} unique rows`);

    // 7. Live Hyperliquid WebSocket allMids stream persisted into ws_mid_ticks
    const wsRes = await store.streamHyperliquidMids({
      coins: ['BTC', 'ETH'],
      maxBatches: 2,
      durationMs: 12_000,
    });
    assert.ok(wsRes.batches >= 1, 'Expected at least 1 WebSocket batch');
    assert.ok(wsRes.ticksInserted >= 2, 'Expected at least 2 persisted ticks');
    const btcTicks = await store.getRecentTicks('BTC', 5);
    assert.ok(btcTicks.length >= 1, 'Expected BTC ticks in SQLite');
    console.log(
      `[7/8] streamHyperliquidMids: ${wsRes.ticksInserted} ticks persisted across ${wsRes.batches} batches (BTC=${wsRes.latestPrices.BTC}, ETH=${wsRes.latestPrices.ETH})`,
    );

    // 8. Table row counts via Drizzle count()
    const counts = await store.getTableCounts();
    assert.equal(counts.priceSnapshots, 10);
    assert.equal(counts.perpFundingSnapshots, 4);
    assert.equal(counts.ohlcvCandles, 12);
    assert.ok(counts.wsMidTicks >= 2);
    console.log('[8/8] getTableCounts:', JSON.stringify(counts));
    console.log('ALL 8 SMOKE CHECKS PASSED');
  } finally {
    store.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('SMOKE TEST FAILED:', err);
    process.exit(1);
  });
