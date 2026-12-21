import { randomUUID } from 'node:crypto';
import {
  WebsocketClient,
  type CandleInterval,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { createDatabase, initSchema, type DatabaseHandle } from './db.js';
import {
  EXCHANGE_INFOS,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
  round,
} from './exchanges.js';
import {
  validateCoins,
  validateDatabaseUrl,
  validateDurationMs,
  validateExchange,
  validateExchanges,
  validateInterval,
  validateLimit,
  validateSymbol,
} from './validation.js';
import {
  ohlcvCandles,
  perpFundingSnapshots,
  priceSnapshots,
  wsMidTicks,
  type NewOhlcvCandleRow,
  type NewPerpFundingRow,
  type NewPriceSnapshotRow,
  type NewWsMidTickRow,
  type OhlcvCandleRow,
  type PerpFundingRow,
  type WsMidTickRow,
} from './schema.js';
import {
  ALL_EXCHANGES,
  type CrossExchangeSummary,
  type ExchangeFailure,
  type ExchangeId,
  type ExchangePriceQuote,
  type PriceSnapshotIngestResult,
  type StreamMidsOptions,
  type StreamMidsResult,
  type TableCounts,
} from './types.js';

const quietLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: () => {},
};

export interface MarketStoreOptions {
  readonly url?: string;
  readonly authToken?: string;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function createMarketStore(options: MarketStoreOptions = {}) {
  const handle: DatabaseHandle = createDatabase(
    options.url === undefined ? undefined : validateDatabaseUrl(options.url),
    options.authToken,
  );
  const { db, client, url } = handle;

  return {
    db,
    client,
    url,
    exchanges: EXCHANGE_INFOS,

    async init(): Promise<void> {
      await initSchema(client);
    },

    close(): void {
      client.close();
    },

    async ingestPriceSnapshot(
      rawSymbol: string,
      opts: { exchanges?: ReadonlyArray<ExchangeId>; timeoutMs?: number } = {},
    ): Promise<PriceSnapshotIngestResult> {
      const symbol = validateSymbol(rawSymbol);
      const targets = opts.exchanges === undefined ? ALL_EXCHANGES : validateExchanges(opts.exchanges);
      const timeoutMs = validateDurationMs(opts.timeoutMs ?? 10_000);
      const batchId = randomUUID();
      const capturedAtMs = Date.now();

      const settled = await Promise.allSettled(
        targets.map((exchange) =>
          withTimeout(fetchOrderBook(exchange, symbol, 5), timeoutMs, exchange),
        ),
      );

      const quotes: ExchangePriceQuote[] = [];
      const errors: ExchangeFailure[] = [];

      settled.forEach((outcome, index) => {
        const exchange = targets[index];
        if (!exchange) return;
        if (outcome.status === 'rejected') {
          const msg =
            outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
          errors.push({ exchange, message: msg });
          return;
        }
        const book = outcome.value;
        const bestBid = book.bids[0]?.price;
        const bestAsk = book.asks[0]?.price;
        if (bestBid === undefined || bestAsk === undefined) {
          errors.push({ exchange, message: `Empty order book for ${book.market}` });
          return;
        }
        quotes.push({
          exchange,
          market: book.market,
          symbol,
          bestBid,
          bestAsk,
          midPrice: round((bestBid + bestAsk) / 2, 6),
          spreadBps: book.spreadBps ?? 0,
          latencyMs: book.latencyMs,
          capturedAtMs,
        });
      });

      quotes.sort((a, b) => a.midPrice - b.midPrice);

      if (quotes.length > 0) {
        const rows: NewPriceSnapshotRow[] = quotes.map((q) => ({
          batchId,
          symbol: q.symbol,
          exchange: q.exchange,
          market: q.market,
          bestBid: q.bestBid,
          bestAsk: q.bestAsk,
          midPrice: q.midPrice,
          spreadBps: q.spreadBps,
          latencyMs: q.latencyMs,
          capturedAtMs: q.capturedAtMs,
        }));
        await db.insert(priceSnapshots).values(rows);
      }

      const lowest = quotes[0] ?? null;
      const highest = quotes[quotes.length - 1] ?? null;
      const crossExchangeSpreadBps =
        lowest && highest && quotes.length >= 2 && lowest.midPrice > 0
          ? round(((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
          : null;

      return {
        batchId,
        symbol,
        inserted: quotes.length,
        quotes,
        errors,
        lowestMidExchange: lowest?.exchange ?? null,
        highestMidExchange: highest?.exchange ?? null,
        crossExchangeSpreadBps,
      };
    },

    async ingestHyperliquidPerps(
      coins: ReadonlyArray<string> = ['BTC', 'ETH', 'SOL', 'HYPE'],
    ): Promise<{ batchId: string; inserted: number; capturedAtMs: number }> {
      const perps = await fetchHyperliquidPerps(validateCoins(coins));
      const batchId = randomUUID();
      const capturedAtMs = Date.now();

      if (perps.length > 0) {
        const rows: NewPerpFundingRow[] = perps.map((p) => ({
          batchId,
          coin: p.coin,
          markPrice: p.markPrice,
          oraclePrice: p.oraclePrice,
          fundingRateHourly: p.fundingRateHourly,
          fundingAprPercent: p.fundingAprPercent,
          openInterestUsd: p.openInterestUsd,
          dayVolumeUsd: p.dayVolumeUsd,
          capturedAtMs,
        }));
        await db.insert(perpFundingSnapshots).values(rows);
      }

      return { batchId, inserted: perps.length, capturedAtMs };
    },

    async ingestHyperliquidCandles(
      rawCoin: string,
      interval: CandleInterval = '1h',
      limit = 24,
    ): Promise<{ symbol: string; interval: CandleInterval; upserted: number }> {
      const symbol = validateSymbol(rawCoin, 'coin');
      const bars = await fetchHyperliquidCandles(symbol, validateInterval(interval), validateLimit(limit));

      if (bars.length > 0) {
        const rows: NewOhlcvCandleRow[] = bars.map((bar) => ({
          exchange: 'hyperliquid',
          symbol,
          interval,
          openTimeMs: bar.openTimeMs,
          closeTimeMs: bar.closeTimeMs,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: bar.volume,
          trades: bar.trades,
        }));

        await db
          .insert(ohlcvCandles)
          .values(rows)
          .onConflictDoUpdate({
            target: [
              ohlcvCandles.exchange,
              ohlcvCandles.symbol,
              ohlcvCandles.interval,
              ohlcvCandles.openTimeMs,
            ],
            set: {
              closeTimeMs: sql`excluded.close_time_ms`,
              open: sql`excluded.open`,
              high: sql`excluded.high`,
              low: sql`excluded.low`,
              close: sql`excluded.close`,
              volume: sql`excluded.volume`,
              trades: sql`excluded.trades`,
            },
          });
      }

      return { symbol, interval, upserted: bars.length };
    },

    async streamHyperliquidMids(opts: StreamMidsOptions = {}): Promise<StreamMidsResult> {
      const wanted = validateCoins(opts.coins ?? ['BTC', 'ETH', 'SOL', 'HYPE']);
      const maxBatches = validateLimit(opts.maxBatches ?? 3, 1_000, 'maxBatches');
      const durationMs = validateDurationMs(opts.durationMs ?? 15_000, 'durationMs');

      const ws = new WebsocketClient({ connectionTimeout: 10_000 }, quietLogger);
      let batches = 0;
      let ticksInserted = 0;
      const latestPrices: Record<string, number> = {};
      let pendingWrite = Promise.resolve();
      let finished = false;

      return await new Promise<StreamMidsResult>((resolve, reject) => {
        const finish = (err?: unknown) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          ws.removeAllListeners();
          ws.closeAll();
          pendingWrite.then(
            () => {
              if (err) {
                reject(err);
              } else {
                resolve({ batches, ticksInserted, latestPrices });
              }
            },
            (writeErr) => reject(writeErr),
          );
        };

        const timer = setTimeout(() => finish(), durationMs);

        ws.on('message', (event: WebsocketMessageEvent) => {
          if (finished || event.channel !== 'allMids') return;
          const receivedAtMs = Date.now();
          const rows: NewWsMidTickRow[] = [];
          const prices: Record<string, number> = {};

          for (const coin of wanted) {
            const mid = Number(event.data.mids[coin]);
            if (Number.isFinite(mid) && mid > 0) {
              rows.push({ coin, midPrice: mid, receivedAtMs });
              prices[coin] = mid;
              latestPrices[coin] = mid;
            }
          }

          if (rows.length === 0) return;
          batches += 1;
          const reachedLimit = batches >= maxBatches;

          pendingWrite = pendingWrite.then(async () => {
            await db.insert(wsMidTicks).values(rows);
            ticksInserted += rows.length;
            opts.onBatch?.({ receivedAtMs, inserted: rows.length, prices });
          });

          if (reachedLimit) {
            finish();
          }
        });

        ws.on('exception', (err: unknown) => finish(err));

        ws.subscribe({ type: 'allMids' }).catch((err) => finish(err));
      });
    },

    async getLatestCrossExchangePrices(rawSymbol: string): Promise<CrossExchangeSummary> {
      const symbol = validateSymbol(rawSymbol);
      const latest = await db
        .select({
          batchId: priceSnapshots.batchId,
          capturedAtMs: priceSnapshots.capturedAtMs,
        })
        .from(priceSnapshots)
        .where(eq(priceSnapshots.symbol, symbol))
        .orderBy(desc(priceSnapshots.capturedAtMs))
        .limit(1);

      const head = latest[0];
      if (!head) {
        return {
          batchId: null,
          symbol,
          capturedAtMs: null,
          quotes: [],
          lowestMidExchange: null,
          lowestMidPrice: null,
          highestMidExchange: null,
          highestMidPrice: null,
          crossExchangeSpreadBps: null,
        };
      }

      const rows = await db
        .select({
          exchange: priceSnapshots.exchange,
          market: priceSnapshots.market,
          bestBid: priceSnapshots.bestBid,
          bestAsk: priceSnapshots.bestAsk,
          midPrice: priceSnapshots.midPrice,
          spreadBps: priceSnapshots.spreadBps,
          latencyMs: priceSnapshots.latencyMs,
        })
        .from(priceSnapshots)
        .where(eq(priceSnapshots.batchId, head.batchId));

      rows.sort((a, b) => a.midPrice - b.midPrice);
      const lowest = rows[0] ?? null;
      const highest = rows[rows.length - 1] ?? null;
      const crossExchangeSpreadBps =
        lowest && highest && rows.length >= 2 && lowest.midPrice > 0
          ? round(((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
          : null;

      return {
        batchId: head.batchId,
        symbol,
        capturedAtMs: head.capturedAtMs,
        quotes: rows,
        lowestMidExchange: lowest?.exchange ?? null,
        lowestMidPrice: lowest?.midPrice ?? null,
        highestMidExchange: highest?.exchange ?? null,
        highestMidPrice: highest?.midPrice ?? null,
        crossExchangeSpreadBps,
      };
    },

    async getLatestPerpFunding(rawLimit = 20): Promise<PerpFundingRow[]> {
      const limit = validateLimit(rawLimit);
      const latest = await db
        .select({ batchId: perpFundingSnapshots.batchId })
        .from(perpFundingSnapshots)
        .orderBy(desc(perpFundingSnapshots.capturedAtMs))
        .limit(1);

      const head = latest[0];
      if (!head) return [];

      return await db
        .select()
        .from(perpFundingSnapshots)
        .where(eq(perpFundingSnapshots.batchId, head.batchId))
        .orderBy(desc(perpFundingSnapshots.openInterestUsd))
        .limit(limit);
    },

    async getCandles(
      exchange: ExchangeId,
      rawSymbol: string,
      interval: CandleInterval = '1h',
      rawLimit = 24,
    ): Promise<OhlcvCandleRow[]> {
      validateExchange(exchange);
      validateInterval(interval);
      const symbol = validateSymbol(rawSymbol);
      const limit = validateLimit(rawLimit, 5_000);
      const rows = await db
        .select()
        .from(ohlcvCandles)
        .where(
          and(
            eq(ohlcvCandles.exchange, exchange),
            eq(ohlcvCandles.symbol, symbol),
            eq(ohlcvCandles.interval, interval),
          ),
        )
        .orderBy(desc(ohlcvCandles.openTimeMs))
        .limit(limit);

      return rows.reverse();
    },

    async getRecentTicks(rawCoin: string, rawLimit = 10): Promise<WsMidTickRow[]> {
      const coin = validateSymbol(rawCoin, 'coin');
      const limit = validateLimit(rawLimit, 5_000);
      return await db
        .select()
        .from(wsMidTicks)
        .where(eq(wsMidTicks.coin, coin))
        .orderBy(desc(wsMidTicks.receivedAtMs))
        .limit(limit);
    },

    async getTableCounts(): Promise<TableCounts> {
      const [prices, perps, candles, ticks] = await Promise.all([
        db.select({ total: count() }).from(priceSnapshots),
        db.select({ total: count() }).from(perpFundingSnapshots),
        db.select({ total: count() }).from(ohlcvCandles),
        db.select({ total: count() }).from(wsMidTicks),
      ]);

      return {
        priceSnapshots: prices[0]?.total ?? 0,
        perpFundingSnapshots: perps[0]?.total ?? 0,
        ohlcvCandles: candles[0]?.total ?? 0,
        wsMidTicks: ticks[0]?.total ?? 0,
      };
    },
  };
}

export type MarketStore = ReturnType<typeof createMarketStore>;
