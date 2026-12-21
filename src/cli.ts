#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createMarketStore } from './store.js';
import type { ExchangeId } from './types.js';
import {
  ValidationError,
  validateCoins,
  validateDatabaseUrl,
  validateDurationMs,
  validateExchanges,
  validateInterval,
  validateLimit,
  validateSymbol,
} from './validation.js';

const DEFAULT_COINS = ['BTC', 'ETH', 'SOL', 'HYPE'];
const COMMANDS = ['snapshot', 'perps', 'candles', 'stream', 'stats'] as const;
type Command = (typeof COMMANDS)[number];

export const USAGE = `drizzle-crypto-market-store CLI

Usage:
  drizzle-crypto-market-store snapshot [SYMBOL]                 Ingest live prices across all 10 exchanges into SQLite
  drizzle-crypto-market-store perps [COINS]                     Ingest Hyperliquid perpetuals funding & OI snapshot
  drizzle-crypto-market-store candles [COIN] [INTERVAL] [LIMIT] Upsert Hyperliquid OHLCV candles
  drizzle-crypto-market-store stream [COINS] [BATCHES]          Persist live Hyperliquid WebSocket mid-price ticks
  drizzle-crypto-market-store stats                             Print SQLite table counts and latest BTC spread

Options (--flag value or --flag=value):
  --db <url>          SQLite / libSQL URL (default: $DATABASE_URL or file:./data/market.db)
  --exchanges <list>  Comma-separated exchanges for snapshot (validated and deduplicated)
  --timeout <ms>      Per-exchange timeout for snapshot, stream duration for stream (100-300000)
  --json              Print machine-readable JSON instead of tables
  -h, --help          Show this help
  -v, --version       Print the package version

Environment:
  DATABASE_URL          SQLite / libSQL URL
  DATABASE_AUTH_TOKEN   Turso / libSQL auth token
`;

export interface ParsedCliArgs {
  readonly command: Command | 'help' | 'version';
  readonly positionals: ReadonlyArray<string>;
  readonly db?: string;
  readonly exchanges?: ReadonlyArray<ExchangeId>;
  readonly timeoutMs?: number;
  readonly json: boolean;
}

const VALUE_FLAGS = new Set(['--db', '--exchanges', '--timeout']);

export function parseCliArgs(argv: ReadonlyArray<string>): ParsedCliArgs {
  const positionals: string[] = [];
  const values: Record<string, string> = {};
  let json = false;
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (!arg.startsWith('-')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (flag === '-h' || flag === '--help') help = true;
    else if (flag === '-v' || flag === '--version') version = true;
    else if (flag === '--json') json = true;
    else if (VALUE_FLAGS.has(flag)) {
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (value === undefined || value === '' || (eq === -1 && value.startsWith('--'))) {
        throw new ValidationError(`Missing value for ${flag}`);
      }
      values[flag] = value;
    } else {
      throw new ValidationError(`Unknown flag: ${flag}`);
    }
  }

  const [rawCommand, ...rest] = positionals;
  let command: ParsedCliArgs['command'];
  if (help || rawCommand === 'help' || (!rawCommand && !version)) command = 'help';
  else if (version) command = 'version';
  else if ((COMMANDS as readonly string[]).includes(rawCommand ?? '')) command = rawCommand as Command;
  else throw new ValidationError(`Unknown command: ${rawCommand}`);

  return {
    command,
    positionals: rest,
    json,
    ...(values['--db'] !== undefined && { db: validateDatabaseUrl(values['--db']) }),
    ...(values['--exchanges'] !== undefined && { exchanges: validateExchanges(values['--exchanges']) }),
    ...(values['--timeout'] !== undefined && { timeoutMs: validateDurationMs(values['--timeout'], 'timeout') }),
  };
}

export function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

function print(json: boolean, label: string, data: unknown, table?: unknown[]): void {
  if (json) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  console.log(label);
  if (table) console.table(table);
}

export async function runCli(argv: ReadonlyArray<string> = process.argv.slice(2)): Promise<void> {
  const args = parseCliArgs(argv);
  if (args.command === 'help') {
    console.log(USAGE);
    return;
  }
  if (args.command === 'version') {
    console.log(readVersion());
    return;
  }

  const [p0, p1, p2] = args.positionals;
  const store = createMarketStore(args.db === undefined ? {} : { url: args.db });
  await store.init();

  try {
    switch (args.command) {
      case 'snapshot': {
        const res = await store.ingestPriceSnapshot(validateSymbol(p0 ?? 'BTC'), {
          ...(args.exchanges && { exchanges: args.exchanges }),
          ...(args.timeoutMs !== undefined && { timeoutMs: args.timeoutMs }),
        });
        print(
          args.json,
          `Stored ${res.inserted}/${res.inserted + res.errors.length} ${res.symbol} quotes (batch ${res.batchId}, spread ${res.crossExchangeSpreadBps ?? 'n/a'} bps)`,
          res,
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
        if (res.errors.length > 0) console.error('Errors:', res.errors);
        break;
      }

      case 'perps': {
        const coins = validateCoins(p0 ?? DEFAULT_COINS);
        const res = await store.ingestHyperliquidPerps(coins);
        const rows = await store.getLatestPerpFunding(coins.length);
        print(
          args.json,
          `Stored ${res.inserted} Hyperliquid perp rows (batch ${res.batchId})`,
          { ...res, rows },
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
        const coin = validateSymbol(p0 ?? 'BTC', 'coin');
        const interval = validateInterval(p1 ?? '1h');
        const limit = validateLimit(p2 ?? 24);
        const res = await store.ingestHyperliquidCandles(coin, interval, limit);
        const rows = await store.getCandles('hyperliquid', coin, interval, 5);
        print(
          args.json,
          `Upserted ${res.upserted} ${res.symbol} ${res.interval} candles`,
          { ...res, latest: rows },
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
        const res = await store.streamHyperliquidMids({
          coins: validateCoins(p0 ?? DEFAULT_COINS),
          maxBatches: validateLimit(p1 ?? 3, 1_000, 'batches'),
          durationMs: args.timeoutMs ?? 15_000,
          onBatch: (b) => {
            if (!args.json) console.log(new Date(b.receivedAtMs).toISOString(), b.prices);
          },
        });
        print(args.json, `Persisted ${res.ticksInserted} ticks across ${res.batches} WebSocket batches`, res);
        break;
      }

      case 'stats': {
        const counts = await store.getTableCounts();
        const latest = await store.getLatestCrossExchangePrices('BTC');
        if (args.json) {
          console.log(JSON.stringify({ database: store.url, counts, latestBtc: latest }, null, 2));
          break;
        }
        console.log(`Database: ${store.url}`);
        console.table(counts);
        if (latest.batchId) {
          console.log(
            `Latest BTC snapshot: ${latest.quotes.length} exchanges, low ${latest.lowestMidExchange} (${latest.lowestMidPrice}), high ${latest.highestMidExchange} (${latest.highestMidPrice}), spread ${latest.crossExchangeSpreadBps} bps`,
          );
        }
        break;
      }
    }
  } finally {
    store.close();
  }
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  runCli().then(
    () => process.exit(process.exitCode ?? 0),
    (err: unknown) => {
      if (err instanceof ValidationError) {
        console.error(`Error: ${err.message}\nRun with --help for usage.`);
        process.exit(2);
      }
      console.error(err);
      process.exit(1);
    },
  );
}
