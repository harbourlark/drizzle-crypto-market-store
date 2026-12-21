# Changelog

## 0.1.1 (2026-12-21)

- Added lazy per-exchange public Siebly SDK REST client cache (`src/clients.ts`) so all 10 exchanges reuse one public REST client.
- Added `ValidationError` and strict input validation (`src/validation.ts`) for symbols, coins, exchanges, candle intervals, limits, timeouts, and database URLs, with order-preserving deduplication of exchange and coin lists.
- Hardened `src/cli.ts` with `#!/usr/bin/env node`, a `realpathSync` entrypoint guard, `--db`, `--exchanges`, `--timeout`, `--json`, `--version`, `--help`, `--flag=value` support, and exit code `2` on invalid usage.
- Updated `package.json` with `author`, `bin`, subpath `exports`, `prepublishOnly`, clean `files` excluding `dist/smoke.*`, and broader keywords.
- Expanded the live zero-key mainnet smoke suite to 10 checks and added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 (2026-12-20)

- Initial release: typed Drizzle ORM + libSQL/SQLite store for Hyperliquid perpetuals, live WebSocket mid ticks, idempotent OHLCV candles, and 10-exchange price snapshots via Siebly SDKs.
