import type { CandleInterval } from '@siebly/hyperliquid-api';

export const ALL_EXCHANGES = [
  'hyperliquid',
  'binance',
  'bybit',
  'okx',
  'bitget',
  'kucoin',
  'gateio',
  'coinbase',
  'kraken',
  'htx',
] as const;

export type ExchangeId = (typeof ALL_EXCHANGES)[number];

export const VALID_CANDLE_INTERVALS: ReadonlyArray<CandleInterval> = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
];

export interface ExchangeInfo {
  readonly id: ExchangeId;
  readonly name: string;
  readonly sdk: string;
  readonly marketFormat: string;
}

export interface BookLevel {
  readonly price: number;
  readonly size: number;
}

export interface NormalizedOrderBook {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly symbol: string;
  readonly bids: ReadonlyArray<BookLevel>;
  readonly asks: ReadonlyArray<BookLevel>;
  readonly spreadBps: number | null;
  readonly latencyMs: number;
  readonly timestampMs: number;
}

export interface ExchangePriceQuote {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly symbol: string;
  readonly bestBid: number;
  readonly bestAsk: number;
  readonly midPrice: number;
  readonly spreadBps: number;
  readonly latencyMs: number;
  readonly capturedAtMs: number;
}

export interface ExchangeFailure {
  readonly exchange: ExchangeId;
  readonly message: string;
}

export interface HyperliquidPerp {
  readonly coin: string;
  readonly markPrice: number;
  readonly oraclePrice: number;
  readonly fundingRateHourly: number;
  readonly fundingAprPercent: number;
  readonly openInterestUsd: number;
  readonly dayVolumeUsd: number;
}

export interface Candle {
  readonly openTimeMs: number;
  readonly closeTimeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly trades: number;
}

export interface PriceSnapshotIngestResult {
  readonly batchId: string;
  readonly symbol: string;
  readonly inserted: number;
  readonly quotes: ReadonlyArray<ExchangePriceQuote>;
  readonly errors: ReadonlyArray<ExchangeFailure>;
  readonly lowestMidExchange: ExchangeId | null;
  readonly highestMidExchange: ExchangeId | null;
  readonly crossExchangeSpreadBps: number | null;
}

export interface CrossExchangeSummary {
  readonly batchId: string | null;
  readonly symbol: string;
  readonly capturedAtMs: number | null;
  readonly quotes: ReadonlyArray<{
    readonly exchange: string;
    readonly market: string;
    readonly bestBid: number;
    readonly bestAsk: number;
    readonly midPrice: number;
    readonly spreadBps: number;
    readonly latencyMs: number;
  }>;
  readonly lowestMidExchange: string | null;
  readonly lowestMidPrice: number | null;
  readonly highestMidExchange: string | null;
  readonly highestMidPrice: number | null;
  readonly crossExchangeSpreadBps: number | null;
}

export interface StreamMidsOptions {
  readonly coins?: ReadonlyArray<string>;
  readonly maxBatches?: number;
  readonly durationMs?: number;
  readonly onBatch?: (batch: { receivedAtMs: number; inserted: number; prices: Record<string, number> }) => void;
}

export interface StreamMidsResult {
  readonly batches: number;
  readonly ticksInserted: number;
  readonly latestPrices: Record<string, number>;
}

export interface TableCounts {
  readonly priceSnapshots: number;
  readonly perpFundingSnapshots: number;
  readonly ohlcvCandles: number;
  readonly wsMidTicks: number;
}
