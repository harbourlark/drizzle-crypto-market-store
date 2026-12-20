import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const priceSnapshots = sqliteTable(
  'price_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchId: text('batch_id').notNull(),
    symbol: text('symbol').notNull(),
    exchange: text('exchange').notNull(),
    market: text('market').notNull(),
    bestBid: real('best_bid').notNull(),
    bestAsk: real('best_ask').notNull(),
    midPrice: real('mid_price').notNull(),
    spreadBps: real('spread_bps').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    capturedAtMs: integer('captured_at_ms').notNull(),
  },
  (table) => [
    index('idx_price_snapshots_symbol_time').on(table.symbol, table.capturedAtMs),
    index('idx_price_snapshots_batch').on(table.batchId),
  ],
);

export const perpFundingSnapshots = sqliteTable(
  'perp_funding_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchId: text('batch_id').notNull(),
    coin: text('coin').notNull(),
    markPrice: real('mark_price').notNull(),
    oraclePrice: real('oracle_price').notNull(),
    fundingRateHourly: real('funding_rate_hourly').notNull(),
    fundingAprPercent: real('funding_apr_percent').notNull(),
    openInterestUsd: real('open_interest_usd').notNull(),
    dayVolumeUsd: real('day_volume_usd').notNull(),
    capturedAtMs: integer('captured_at_ms').notNull(),
  },
  (table) => [
    index('idx_perp_funding_coin_time').on(table.coin, table.capturedAtMs),
    index('idx_perp_funding_batch').on(table.batchId),
  ],
);

export const ohlcvCandles = sqliteTable(
  'ohlcv_candles',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    exchange: text('exchange').notNull(),
    symbol: text('symbol').notNull(),
    interval: text('interval').notNull(),
    openTimeMs: integer('open_time_ms').notNull(),
    closeTimeMs: integer('close_time_ms').notNull(),
    open: real('open').notNull(),
    high: real('high').notNull(),
    low: real('low').notNull(),
    close: real('close').notNull(),
    volume: real('volume').notNull(),
    trades: integer('trades').notNull(),
  },
  (table) => [
    uniqueIndex('uidx_ohlcv_exchange_symbol_interval_open').on(
      table.exchange,
      table.symbol,
      table.interval,
      table.openTimeMs,
    ),
  ],
);

export const wsMidTicks = sqliteTable(
  'ws_mid_ticks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    coin: text('coin').notNull(),
    midPrice: real('mid_price').notNull(),
    receivedAtMs: integer('received_at_ms').notNull(),
  },
  (table) => [
    index('idx_ws_mid_ticks_coin_time').on(table.coin, table.receivedAtMs),
  ],
);

export type PriceSnapshotRow = typeof priceSnapshots.$inferSelect;
export type NewPriceSnapshotRow = typeof priceSnapshots.$inferInsert;
export type PerpFundingRow = typeof perpFundingSnapshots.$inferSelect;
export type NewPerpFundingRow = typeof perpFundingSnapshots.$inferInsert;
export type OhlcvCandleRow = typeof ohlcvCandles.$inferSelect;
export type NewOhlcvCandleRow = typeof ohlcvCandles.$inferInsert;
export type WsMidTickRow = typeof wsMidTicks.$inferSelect;
export type NewWsMidTickRow = typeof wsMidTicks.$inferInsert;
