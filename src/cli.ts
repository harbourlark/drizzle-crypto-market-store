import { isCandleInterval } from './exchanges.js';
import { createMarketStore } from './store.js';

function usage(): void {
  console.log(`drizzle-crypto-market-store CLI

Usage:
  node dist/cli.js snapshot [SYMBOL]                 Ingest live prices across all 10 exchanges into SQLite
  node dist/cli.js perps [COINS]                     Ingest Hyperliquid perpetuals funding & OI snapshot
  node dist/cli.js candles [COIN] [INTERVAL] [LIMIT] Upsert Hyperliquid OHLCV candles
  node dist/cli.js stream [COINS] [BATCHES]          Persist live Hyperliquid WebSocket mid-price ticks
  node dist/cli.js stats                             Print SQLite table counts and latest BTC spread

Environment:
  DATABASE_URL  SQLite / libSQL URL (default: file:./data/market.db)
`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help') {
    usage();
    return;
  }

  const store = createMarketStore();
  await store.init();

  try {
    switch (command) {
      case 'snapshot': {
        const symbol = args[0] ?? 'BTC';
        const res = await store.ingestPriceSnapshot(symbol);
        console.log(
          `Stored ${res.inserted}/10 ${res.symbol} quotes (batch ${res.batchId}, spread ${res.crossExchangeSpreadBps ?? 'n/a'} bps)`,
        );
        console.table(
          res.quotes.map((q) => ({
            exchange: q.exchange,
            market: q.market,
            bid: q.bestBid,
            ask: q.bestAsk,
            mid: q.midPrice,
            spreadBps: q.spreadBps,
            latencyMs: q.latencyMs,
          })),
        );
        if (res.errors.length > 0) {
          console.error('Errors:', res.errors);
        }
        break;
      }

      case 'perps': {
        const coins = args[0] ? args[0].split(',').map((c) => c.trim()).filter(Boolean) : ['BTC', 'ETH', 'SOL', 'HYPE'];
        const res = await store.ingestHyperliquidPerps(coins);
        const rows = await store.getLatestPerpFunding(coins.length || 20);
        console.log(`Stored ${res.inserted} Hyperliquid perp rows (batch ${res.batchId})`);
        console.table(
          rows.map((r) => ({
            coin: r.coin,
            markPrice: r.markPrice,
            fundingAprPct: r.fundingAprPercent,
            openInterestUsd: r.openInterestUsd,
            dayVolumeUsd: r.dayVolumeUsd,
          })),
        );
        break;
      }

      case 'candles': {
        const coin = args[0] ?? 'BTC';
        const rawInterval = args[1] ?? '1h';
        if (!isCandleInterval(rawInterval)) {
          throw new Error(`Unsupported candle interval: ${rawInterval}`);
        }
        const limit = args[2] ? Number(args[2]) : 24;
        const res = await store.ingestHyperliquidCandles(coin, rawInterval, limit);
        const rows = await store.getCandles('hyperliquid', coin, rawInterval, 5);
        console.log(`Upserted ${res.upserted} ${res.symbol} ${res.interval} candles`);
        console.table(
          rows.map((c) => ({
            openTime: new Date(c.openTimeMs).toISOString(),
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume,
          })),
        );
        break;
      }

      case 'stream': {
        const coins = args[0] ? args[0].split(',').map((c) => c.trim()).filter(Boolean) : ['BTC', 'ETH', 'SOL', 'HYPE'];
        const maxBatches = args[1] ? Number(args[1]) : 3;
        const res = await store.streamHyperliquidMids({
          coins,
          maxBatches,
          durationMs: 15_000,
          onBatch: (b) => {
            console.log(new Date(b.receivedAtMs).toISOString(), b.prices);
          },
        });
        console.log(`Persisted ${res.ticksInserted} ticks across ${res.batches} WebSocket batches`);
        break;
      }

      case 'stats': {
        const counts = await store.getTableCounts();
        console.log(`Database: ${store.url}`);
        console.table(counts);
        const latest = await store.getLatestCrossExchangePrices('BTC');
        if (latest.batchId) {
          console.log(
            `Latest BTC snapshot: ${latest.quotes.length} exchanges, low ${latest.lowestMidExchange} (${latest.lowestMidPrice}), high ${latest.highestMidExchange} (${latest.highestMidPrice}), spread ${latest.crossExchangeSpreadBps} bps`,
          );
        }
        break;
      }

      default:
        usage();
        process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
