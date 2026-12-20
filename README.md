# drizzle-crypto-market-store

Typed [Drizzle ORM](https://orm.drizzle.team/) + SQLite / libSQL market-data store for Hyperliquid perpetuals, live WebSocket mid-price ticks, OHLCV candles, and concurrent 10-exchange price snapshots.

Works out of the box with Node 20+, zero native C++ compilation (`@libsql/client`), and zero API keys required for all public market data. Point `DATABASE_URL` at a local SQLite file (`file:./data/market.db`), `:memory:`, or a remote Turso / libSQL database.

## Features

- **Typed Drizzle ORM schema** (`src/schema.ts`): four indexed SQLite tables (`price_snapshots`, `perp_funding_snapshots`, `ohlcv_candles`, `ws_mid_ticks`) with inferred TypeScript row types.
- **Idempotent OHLCV candle upserts**: unique composite index on `(exchange, symbol, interval, open_time_ms)` paired with Drizzle's `onConflictDoUpdate`.
- **10-exchange concurrent snapshots**: fetches top-of-book quotes across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX in parallel and stores each batch with cross-exchange spread metrics.
- **Hyperliquid perpetuals & live WebSocket ticks**: ingests perpetual funding rates and open interest, plus live `allMids` WebSocket ticks directly into SQLite via [`@siebly/hyperliquid-api`](https://docs.siebly.com/hyperliquid/).
- **Strict TypeScript**: `strict: true` and `noUncheckedIndexedAccess: true`, zero raw exchange HTTP URLs or `fetch` calls.

## Quick start

```bash
git clone https://github.com/harbourlark/drizzle-crypto-market-store.git
cd drizzle-crypto-market-store
npm install
npm run build
```

Run the CLI against a local SQLite database (`./data/market.db` by default):

```bash
# 1. Capture a 10-exchange BTC price snapshot
node dist/cli.js snapshot BTC

# 2. Capture Hyperliquid perpetuals funding & open interest
node dist/cli.js perps BTC,ETH,SOL,HYPE

# 3. Upsert 24 hourly BTC candles from Hyperliquid
node dist/cli.js candles BTC 1h 24

# 4. Stream and persist live Hyperliquid WebSocket mid-price ticks
node dist/cli.js stream BTC,ETH,SOL,HYPE 5

# 5. Print table counts and latest cross-exchange BTC spread
node dist/cli.js stats
```

Run the live mainnet smoke test against an in-memory SQLite database (zero keys):

```bash
npm run smoke
```

## Library usage

```ts
import { createMarketStore } from 'drizzle-crypto-market-store';

const store = createMarketStore({ url: 'file:./data/market.db' });
await store.init();

// Ingest live quotes from all 10 exchanges
const snapshot = await store.ingestPriceSnapshot('BTC');
console.log(snapshot.inserted, snapshot.crossExchangeSpreadBps);

// Query the latest batch back with Drizzle
const summary = await store.getLatestCrossExchangePrices('BTC');
console.log(summary.lowestMidExchange, '->', summary.highestMidExchange);

// Ingest Hyperliquid perps and idempotently upsert 1h candles
await store.ingestHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
await store.ingestHyperliquidCandles('BTC', '1h', 24);

// Persist live WebSocket mid-price ticks
await store.streamHyperliquidMids({ coins: ['BTC', 'ETH'], maxBatches: 3 });

store.close();
```

## Supported exchanges (10 active Siebly SDKs)

All exchange requests use the typed Node.js / TypeScript SDKs from [Siebly](https://siebly.io) ([siebly.com](https://siebly.com), [docs.siebly.com](https://docs.siebly.com/)):

| Exchange | Market format | npm package | Repository |
| --- | --- | --- | --- |
| Hyperliquid | `BTC-PERP` | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) ([docs](https://docs.siebly.com/hyperliquid/)) |
| Binance | `BTCUSDT` | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `BTCUSDT` | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `BTC-USDT` | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `BTCUSDT` | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `BTC-USDT` | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `BTC_USDT` | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `BTC-USD` | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `XBTUSD` | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `btcusdt` | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## API keys and security

Everything in this repository uses public market-data endpoints and needs no API keys. If you extend the store with authenticated account or order-routing calls:

- Keep exchange API keys strictly server-side in environment variables or a secret manager, never committed to source control.
- Apply strict IP whitelists on every exchange API key.
- Grant only the minimum permissions required for your workload (for example, read-only for portfolio tracking; never enable withdrawals).
- On Hyperliquid, use a dedicated API / agent wallet rather than your main wallet private key.

## License

MIT
