# drizzle-crypto-market-store

[![npm version](https://img.shields.io/badge/version-0.1.1-blue)](https://github.com/harbourlark/drizzle-crypto-market-store/blob/main/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org/)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6)](./tsconfig.json)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-c5f74f)](https://orm.drizzle.team/)
[![Siebly SDKs](https://img.shields.io/badge/Siebly-10%20exchange%20SDKs-orange)](https://siebly.io)

Typed [Drizzle ORM](https://orm.drizzle.team/) + SQLite / libSQL / Turso market-data store for Hyperliquid perpetuals, live WebSocket mid-price ticks, OHLCV candles, and concurrent 10-exchange price snapshots, built on the [Siebly](https://siebly.com) TypeScript and JavaScript SDKs.

Works out of the box with Node 20+, zero native compilation (`@libsql/client`), and zero API keys for all public market data. Point it at a local SQLite file (`file:./data/market.db`), `:memory:`, or a remote Turso / libSQL database.

## Features

- **Typed Drizzle ORM schema** (`src/schema.ts`): four indexed SQLite tables with inferred TypeScript row types.
- **Idempotent OHLCV candle upserts**: unique composite index on `(exchange, symbol, interval, open_time_ms)` paired with Drizzle's `onConflictDoUpdate`.
- **10-exchange concurrent snapshots**: top-of-book quotes across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX, stored per batch with cross-exchange spread metrics.
- **Lazy Siebly SDK client cache** (`src/clients.ts`): one public REST client per exchange, reused across every request.
- **Strict validation** (`src/validation.ts`): typed `ValidationError` for bad symbols, exchanges, intervals, limits, timeouts, and database URLs, with order-preserving deduplication of exchange and coin lists.
- **Hyperliquid perpetuals and live WebSocket ticks**: funding rates, open interest, and live `allMids` ticks via [`@siebly/hyperliquid-api`](https://docs.siebly.com/hyperliquid/).
- **Hardened CLI**: `--help`, `--version`, `--db`, `--exchanges`, `--timeout`, `--json`, exit code `2` on invalid usage.
- **Strict TypeScript**: `strict` and `noUncheckedIndexedAccess`, no hardcoded exchange URLs or raw `fetch` calls.

## Architecture

```text
 Siebly SDKs (public REST, cached)        Hyperliquid WebSocket (allMids)
 hyperliquid binance bybit okx bitget           @siebly/hyperliquid-api
 kucoin gateio coinbase kraken htx                        |
            |                                             |
            v                                             v
   src/exchanges.ts  --validate-->  src/store.ts  <------ stream
            |                          |
            +--------- Drizzle ORM ----+
                          |
         SQLite file / :memory: / Turso (libSQL)
   +-------------------+------------------------+---------------+--------------+
   | price_snapshots   | perp_funding_snapshots | ohlcv_candles | ws_mid_ticks |
   +-------------------+------------------------+---------------+--------------+
```

## Quick start

```bash
git clone https://github.com/harbourlark/drizzle-crypto-market-store.git
cd drizzle-crypto-market-store
npm install
npm run build
```

### CLI

```bash
node dist/cli.js snapshot BTC                          # 10-exchange BTC snapshot
node dist/cli.js snapshot ETH --exchanges=hyperliquid,binance,okx --timeout 5000
node dist/cli.js perps BTC,ETH,SOL,HYPE                # Hyperliquid funding and OI
node dist/cli.js candles BTC 1h 24                     # idempotent OHLCV upsert
node dist/cli.js stream BTC,ETH 5                      # live WebSocket mid ticks
node dist/cli.js stats --json                          # table counts as JSON
node dist/cli.js snapshot BTC --db :memory:            # throwaway in-memory run
```

| Flag | Description |
| --- | --- |
| `--db <url>` | SQLite / libSQL URL (default `$DATABASE_URL` or `file:./data/market.db`) |
| `--exchanges <list>` | Comma-separated exchange IDs for `snapshot` (validated, deduplicated) |
| `--timeout <ms>` | Per-exchange timeout for `snapshot`, stream duration for `stream` (100 to 300000) |
| `--json` | Machine-readable JSON output |
| `-h`, `--help` | Show usage |
| `-v`, `--version` | Print the package version |

All value flags accept both `--flag value` and `--flag=value`. Invalid flags, commands, or values exit with code `2`.

### Library

```ts
import { createMarketStore, ValidationError } from 'drizzle-crypto-market-store';

// Local file, in-memory, or Turso / libSQL
const store = createMarketStore({ url: 'file:./data/market.db' });
// const store = createMarketStore({ url: ':memory:' });
// const store = createMarketStore({ url: 'libsql://your-db.turso.io', authToken: process.env.DATABASE_AUTH_TOKEN });
await store.init();

const snapshot = await store.ingestPriceSnapshot('BTC', { exchanges: ['hyperliquid', 'binance', 'okx'] });
console.log(snapshot.inserted, snapshot.crossExchangeSpreadBps);

await store.ingestHyperliquidPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
await store.ingestHyperliquidCandles('BTC', '1h', 24);
await store.streamHyperliquidMids({ coins: ['BTC', 'ETH'], maxBatches: 3 });

try {
  await store.ingestHyperliquidCandles('BTC', '1h', 0);
} catch (err) {
  if (err instanceof ValidationError) console.error(err.message);
}

store.close();
```

## Drizzle schema

| Table | Purpose | Key columns |
| --- | --- | --- |
| `price_snapshots` | Top-of-book quotes per exchange per batch | `batch_id`, `symbol`, `exchange`, `best_bid`, `best_ask`, `mid_price`, `spread_bps` |
| `perp_funding_snapshots` | Hyperliquid perpetual funding and open interest | `coin`, `mark_price`, `funding_rate_hourly`, `funding_apr_percent`, `open_interest_usd` |
| `ohlcv_candles` | Idempotent OHLCV candles | unique `(exchange, symbol, interval, open_time_ms)` |
| `ws_mid_ticks` | Live Hyperliquid WebSocket mid prices | `coin`, `mid_price`, `received_at_ms` |

## Supported exchanges (10 active Siebly SDKs)

All exchange requests go through the typed Node.js / TypeScript SDKs from [Siebly](https://siebly.io) ([siebly.com](https://siebly.com), [docs.siebly.com](https://docs.siebly.com/)):

| | Exchange | npm package | Repository | Docs |
| --- | --- | --- | --- | --- |
| [x] | Hyperliquid | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) |
| [x] | Binance | [`binance`](https://www.npmjs.com/package/binance) | [tiagosiebler/binance](https://github.com/tiagosiebler/binance) | [docs.siebly.com/binance/](https://docs.siebly.com/binance/) |
| [x] | Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [tiagosiebler/bybit-api](https://github.com/tiagosiebler/bybit-api) | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) |
| [x] | OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [tiagosiebler/okx-api](https://github.com/tiagosiebler/okx-api) | [docs.siebly.com/okx/](https://docs.siebly.com/okx/) |
| [x] | Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [tiagosiebler/bitget-api](https://github.com/tiagosiebler/bitget-api) | [docs.siebly.com/bitget/](https://docs.siebly.com/bitget/) |
| [x] | KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [tiagosiebler/kucoin-api](https://github.com/tiagosiebler/kucoin-api) | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) |
| [x] | Gate.io | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [tiagosiebler/gateio-api](https://github.com/tiagosiebler/gateio-api) | [docs.siebly.com/gateio/](https://docs.siebly.com/gateio/) |
| [x] | Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [tiagosiebler/coinbase-api](https://github.com/tiagosiebler/coinbase-api) | [docs.siebly.com/coinbase/](https://docs.siebly.com/coinbase/) |
| [x] | Kraken | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) |
| [x] | HTX | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | [docs.siebly.com/htx/](https://docs.siebly.com/htx/) |

## Verification

```bash
npm run typecheck && npm run build && npm run smoke && npm pack --dry-run
```

`npm run smoke` runs 10 live mainnet checks with zero API keys against an in-memory SQLite database: client cache reuse, 10/10 exchange snapshots, exchange deduplication, Hyperliquid funding and OI, idempotent candle re-upsert, live WebSocket ticks with clean teardown, `ValidationError` rejections, and CLI exit codes.

## API keys and security

Everything here uses public market-data endpoints and needs no API keys. If you extend the store with authenticated account or order calls through the Siebly SDKs:

- Keep API keys and signing secrets server-side in environment variables or a secret manager, never in source control.
- Use strict IP whitelists on every exchange API key.
- Grant only the minimum permissions needed for the required capabilities (read-only for analytics; never enable withdrawals).
- On Hyperliquid, sign with a dedicated API wallet (agent wallet) instead of your main wallet private key.

See [SECURITY.md](./SECURITY.md) for more.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CHANGELOG.md](./CHANGELOG.md).

## License

MIT

## Zero-network analytics helpers (`v0.2.0`)

Import the pure analytics helpers from the package root or the `drizzle-crypto-market-store/analytics` subpath to compute summary metrics directly over Drizzle query rows without extra network calls:

```ts
import {
  computeCandleStats,
  computeCrossExchangeSpread,
  computeTickWindowStats,
  summarizeFundingSnapshots,
} from 'drizzle-crypto-market-store/analytics';

const spread = computeCrossExchangeSpread(snapshot.quotes);
console.log(spread.crossExchangeSpreadBps, spread.executableSpreadBps, spread.medianMidPrice);

const candleStats = computeCandleStats(candles);
console.log(candleStats.vwap, candleStats.returnPercent, candleStats.realisedVolatilityBps);
```

- `computeCrossExchangeSpread(quotes)`: mid-price spread, executable bid/ask spread, median mid price, average venue spread, and average latency across all 10 exchanges.
- `summarizeFundingSnapshots(rows)`: mean and median annualised funding APR, highest/lowest funding coins, total open interest, 24h volume, and mark/oracle basis in bps.
- `computeCandleStats(candles)`: period return, high/low range, VWAP, average volume, and close-to-close realised volatility in bps.
- `computeTickWindowStats(ticks)`: price change, range in bps, mean mid price, duration, and tick throughput per second.

Run the zero-network unit and in-memory Drizzle SQLite test suite with:

```bash
npm test
```
