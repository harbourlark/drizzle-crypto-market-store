import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clearClientCache, getPublicClient, publicClientCacheSize } from './clients.js';
import { createMarketStore } from './store.js';
import { ALL_EXCHANGES } from './types.js';
import { ValidationError, validateExchanges } from './validation.js';

const TOTAL = 10;
let passed = 0;
function pass(label: string): void {
  passed += 1;
  console.log(`PASS [${passed}/${TOTAL}] ${label}`);
}

async function rejects(fn: () => unknown, label: string): Promise<void> {
  await assert.rejects(async () => fn(), ValidationError, label);
}

async function run(): Promise<void> {
  const store = createMarketStore({ url: ':memory:' });
  await store.init();

  try {
    // 1. Cold + warm Siebly SDK public client cache
    clearClientCache();
    const cold = ALL_EXCHANGES.map((id) => getPublicClient(id));
    assert.equal(publicClientCacheSize(), 10);
    const warm = ALL_EXCHANGES.map((id) => getPublicClient(id));
    warm.forEach((client, i) => assert.equal(client, cold[i], `${ALL_EXCHANGES[i]} client not reused`));
    assert.equal(publicClientCacheSize(), 10);
    pass('client cache: 10/10 Siebly SDK public clients created once and reused');

    // 2. Live 10-exchange BTC price snapshot persisted into SQLite
    const snap = await store.ingestPriceSnapshot('BTC');
    assert.equal(snap.errors.length, 0, `Unexpected exchange errors: ${JSON.stringify(snap.errors)}`);
    assert.equal(snap.inserted, 10);
    assert.equal(publicClientCacheSize(), 10);
    pass(`ingestPriceSnapshot(BTC): 10/10 live exchanges, spread=${snap.crossExchangeSpreadBps} bps (${snap.lowestMidExchange} -> ${snap.highestMidExchange})`);

    // 3. Drizzle read-back of latest cross-exchange summary
    const summary = await store.getLatestCrossExchangePrices('BTC');
    assert.equal(summary.batchId, snap.batchId);
    assert.equal(summary.quotes.length, 10);
    pass(`getLatestCrossExchangePrices(BTC): ${summary.quotes.length} rows via Drizzle`);

    // 4. Exchange list deduplication (order preserved) + live subset snapshot
    const deduped = validateExchanges('hyperliquid,binance, BINANCE,okx,hyperliquid');
    assert.deepEqual(deduped, ['hyperliquid', 'binance', 'okx']);
    const subset = await store.ingestPriceSnapshot('ETH', { exchanges: ['okx', 'okx', 'binance'] });
    assert.equal(subset.inserted + subset.errors.length, 2);
    assert.equal(subset.inserted, 2);
    pass(`exchange dedupe: [${deduped.join(', ')}], ETH subset stored ${subset.inserted}/2`);

    // 5. Live Hyperliquid perpetuals funding & OI snapshot
    const perpRes = await store.ingestHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE', 'btc']);
    assert.equal(perpRes.inserted, 4);
    const perps = await store.getLatestPerpFunding(4);
    assert.equal(perps.length, 4);
    pass(`ingestHyperliquidPerps: ${perps.map((p) => `${p.coin}=${p.markPrice} (${p.fundingAprPercent}% APR)`).join(', ')}`);

    // 6. Idempotent onConflictDoUpdate OHLCV upsert + re-upsert
    const first = await store.ingestHyperliquidCandles('BTC', '1h', 12);
    assert.equal(first.upserted, 12);
    const before = await store.getCandles('hyperliquid', 'BTC', '1h', 12);
    await store.ingestHyperliquidCandles('BTC', '1h', 12);
    const after = await store.getCandles('hyperliquid', 'BTC', '1h', 12);
    const counts1 = await store.getTableCounts();
    assert.ok(counts1.ohlcvCandles >= 12 && counts1.ohlcvCandles <= 13, 'Re-upsert must not duplicate candles');
    assert.equal(after.length, 12);
    assert.ok((after.at(-1)?.close ?? 0) > 0);
    pass(`candle upsert idempotent: ${counts1.ohlcvCandles} unique rows, last close=${after.at(-1)?.close} (was ${before.at(-1)?.close})`);

    // 7. Live Hyperliquid WebSocket allMids ticks + clean teardown
    const wsRes = await store.streamHyperliquidMids({ coins: ['BTC', 'ETH'], maxBatches: 2, durationMs: 12_000 });
    assert.ok(wsRes.batches >= 1);
    assert.ok(wsRes.ticksInserted >= 2);
    const ticks = await store.getRecentTicks('BTC', 5);
    assert.ok(ticks.length >= 1);
    pass(`streamHyperliquidMids: ${wsRes.ticksInserted} ticks across ${wsRes.batches} batches (BTC=${wsRes.latestPrices.BTC})`);

    // 8. Strict ValidationError rejections
    const checks: Array<[() => unknown, string]> = [
      [() => store.ingestPriceSnapshot('BTC$'), 'bad symbol'],
      [() => store.ingestPriceSnapshot(''), 'empty symbol'],
      [() => store.ingestPriceSnapshot('BTC', { exchanges: [] }), 'empty exchange list'],
      [() => validateExchanges('binance,notanexchange'), 'unknown exchange'],
      [() => store.ingestHyperliquidCandles('BTC', '7m' as '1h'), 'bad interval'],
      [() => store.ingestHyperliquidCandles('BTC', '1h', 0), 'limit 0'],
      [() => store.ingestHyperliquidCandles('BTC', '1h', 1.5), 'fractional limit'],
      [() => store.ingestPriceSnapshot('BTC', { timeoutMs: 5 }), 'timeout too small'],
      [() => store.ingestHyperliquidPerps([]), 'empty coins'],
      [() => createMarketStore({ url: '  ' }), 'empty database URL'],
    ];
    for (const [fn, label] of checks) await rejects(fn, label);
    pass(`validation: ${checks.length}/${checks.length} invalid inputs rejected with ValidationError`);

    // 9. CLI checks against the built entrypoint
    const cli = fileURLToPath(new URL('./cli.js', import.meta.url));
    const runCliProcess = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    const version = runCliProcess('--version');
    assert.equal(version.status, 0);
    assert.equal(version.stdout.trim(), '0.1.1');
    const help = runCliProcess('-h');
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--exchanges/);
    assert.equal(runCliProcess('--bogus').status, 2);
    assert.equal(runCliProcess('nope').status, 2);
    assert.equal(runCliProcess('snapshot', '--exchanges=binance,foo').status, 2);
    assert.equal(runCliProcess('candles', 'BTC', '7m').status, 2);
    const imported = await import('./cli.js');
    assert.equal(typeof imported.runCli, 'function');
    pass('CLI: --version, -h, exit 2 on bad flag/command/value, import does not auto-run');

    // 10. Final table counts via Drizzle count()
    const counts = await store.getTableCounts();
    assert.equal(counts.priceSnapshots, 12);
    assert.equal(counts.perpFundingSnapshots, 4);
    assert.ok(counts.wsMidTicks >= 2);
    pass(`getTableCounts: ${JSON.stringify(counts)}`);

    console.log(`ALL ${passed}/${TOTAL} SMOKE CHECKS PASSED`);
  } finally {
    store.close();
    clearClientCache();
  }
}

run().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error('SMOKE TEST FAILED:', err);
    process.exit(1);
  },
);
