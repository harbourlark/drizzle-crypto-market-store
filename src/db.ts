import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema.js';

export type MarketDatabase = LibSQLDatabase<typeof schema>;

export interface DatabaseHandle {
  readonly client: Client;
  readonly db: MarketDatabase;
  readonly url: string;
}

const SCHEMA_STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS price_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    exchange TEXT NOT NULL,
    market TEXT NOT NULL,
    best_bid REAL NOT NULL,
    best_ask REAL NOT NULL,
    mid_price REAL NOT NULL,
    spread_bps REAL NOT NULL,
    latency_ms INTEGER NOT NULL,
    captured_at_ms INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_price_snapshots_symbol_time
    ON price_snapshots (symbol, captured_at_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_price_snapshots_batch
    ON price_snapshots (batch_id)`,
  `CREATE TABLE IF NOT EXISTS perp_funding_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL,
    coin TEXT NOT NULL,
    mark_price REAL NOT NULL,
    oracle_price REAL NOT NULL,
    funding_rate_hourly REAL NOT NULL,
    funding_apr_percent REAL NOT NULL,
    open_interest_usd REAL NOT NULL,
    day_volume_usd REAL NOT NULL,
    captured_at_ms INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_perp_funding_coin_time
    ON perp_funding_snapshots (coin, captured_at_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_perp_funding_batch
    ON perp_funding_snapshots (batch_id)`,
  `CREATE TABLE IF NOT EXISTS ohlcv_candles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exchange TEXT NOT NULL,
    symbol TEXT NOT NULL,
    interval TEXT NOT NULL,
    open_time_ms INTEGER NOT NULL,
    close_time_ms INTEGER NOT NULL,
    open REAL NOT NULL,
    high REAL NOT NULL,
    low REAL NOT NULL,
    close REAL NOT NULL,
    volume REAL NOT NULL,
    trades INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uidx_ohlcv_exchange_symbol_interval_open
    ON ohlcv_candles (exchange, symbol, interval, open_time_ms)`,
  `CREATE TABLE IF NOT EXISTS ws_mid_ticks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    coin TEXT NOT NULL,
    mid_price REAL NOT NULL,
    received_at_ms INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ws_mid_ticks_coin_time
    ON ws_mid_ticks (coin, received_at_ms)`,
];

function ensureLocalParentDir(url: string): void {
  if (!url.startsWith('file:')) return;
  const rawPath = url.slice('file:'.length);
  if (!rawPath || rawPath === ':memory:') return;
  const parent = dirname(resolve(rawPath));
  mkdirSync(parent, { recursive: true });
}

export function createDatabase(
  url = process.env.DATABASE_URL ?? 'file:./data/market.db',
  authToken = process.env.DATABASE_AUTH_TOKEN,
): DatabaseHandle {
  ensureLocalParentDir(url);
  const client = createClient(authToken ? { url, authToken } : { url });
  const db = drizzle(client, { schema });
  return { client, db, url };
}

export async function initSchema(client: Client): Promise<void> {
  for (const sql of SCHEMA_STATEMENTS) {
    await client.execute(sql);
  }
}
