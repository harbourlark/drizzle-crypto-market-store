import type { CandleInterval } from '@siebly/hyperliquid-api';
import { ALL_EXCHANGES, VALID_CANDLE_INTERVALS, type ExchangeId } from './types.js';

export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const VALID_EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);
const VALID_INTERVAL_SET = new Set<string>(VALID_CANDLE_INTERVALS);
const SYMBOL_RE = /^[A-Z0-9]{1,20}$/;

export function normalizeBase(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '');
}

export function isExchangeId(value: string): value is ExchangeId {
  return VALID_EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return VALID_INTERVAL_SET.has(value);
}

export function validateSymbol(raw: unknown, field = 'symbol'): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ValidationError(`${field} is required`);
  }
  const normalized = normalizeBase(raw);
  if (!SYMBOL_RE.test(normalized)) {
    throw new ValidationError(
      `Invalid ${field}: "${raw.trim()}" (expected 1-20 alphanumeric characters, e.g. BTC or ETH)`,
    );
  }
  return normalized;
}

/** Validates a list of coins (array or comma-separated string), deduplicating while preserving order. */
export function validateCoins(raw: unknown, field = 'coins'): string[] {
  const items = typeof raw === 'string' ? raw.split(',') : raw;
  if (!Array.isArray(items)) {
    throw new ValidationError(`${field} must be an array or comma-separated list of coin symbols`);
  }
  const deduped = [...new Set(items.map((item) => validateSymbol(item, field)))];
  if (deduped.length === 0) {
    throw new ValidationError(`At least one coin symbol is required in ${field}`);
  }
  return deduped;
}

export function validateExchange(raw: unknown): ExchangeId {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
  if (typeof value !== 'string' || !isExchangeId(value)) {
    throw new ValidationError(
      `Unsupported exchange: ${String(raw)} (expected one of: ${ALL_EXCHANGES.join(', ')})`,
    );
  }
  return value;
}

/** Validates an exchange list (array or comma-separated string), deduplicating while preserving order. */
export function validateExchanges(raw: unknown): ExchangeId[] {
  const items = typeof raw === 'string' ? raw.split(',') : raw;
  if (!Array.isArray(items)) {
    throw new ValidationError('exchanges must be an array or comma-separated list of exchange IDs');
  }
  const deduped = [...new Set(items.map((item) => validateExchange(item)))];
  if (deduped.length === 0) {
    throw new ValidationError('At least one exchange is required');
  }
  return deduped;
}

export function validateInterval(raw: unknown): CandleInterval {
  if (typeof raw !== 'string' || !isCandleInterval(raw)) {
    throw new ValidationError(
      `Unsupported candle interval: ${String(raw)} (expected one of: ${VALID_CANDLE_INTERVALS.join(', ')})`,
    );
  }
  return raw;
}

export function validateInteger(raw: unknown, field: string, min: number, max: number): number {
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`Invalid ${field}: ${String(raw)} (expected an integer from ${min} to ${max})`);
  }
  return value;
}

export function validateLimit(raw: unknown, max = 500, field = 'limit'): number {
  return validateInteger(raw, field, 1, max);
}

export function validateDurationMs(raw: unknown, field = 'timeoutMs'): number {
  return validateInteger(raw, field, 100, 300_000);
}

export function validateDatabaseUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ValidationError('Database URL must be a non-empty string (e.g. file:./data/market.db, :memory: or libsql://...)');
  }
  return raw.trim();
}
