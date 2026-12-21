export interface SpreadQuoteInput {
  readonly exchange: string;
  readonly bestBid: number;
  readonly bestAsk: number;
  readonly midPrice: number;
  readonly spreadBps: number;
  readonly latencyMs?: number;
}

export interface CrossExchangeSpreadAnalysis {
  readonly venueCount: number;
  readonly lowestMidExchange: string | null;
  readonly lowestMidPrice: number | null;
  readonly highestMidExchange: string | null;
  readonly highestMidPrice: number | null;
  readonly crossExchangeSpreadBps: number | null;
  readonly executableSpreadBps: number | null;
  readonly medianMidPrice: number | null;
  readonly averageVenueSpreadBps: number | null;
  readonly averageLatencyMs: number | null;
}

export interface FundingSnapshotInput {
  readonly coin: string;
  readonly markPrice: number;
  readonly oraclePrice: number;
  readonly fundingRateHourly: number;
  readonly fundingAprPercent: number;
  readonly openInterestUsd: number;
  readonly dayVolumeUsd: number;
}

export interface FundingSummary {
  readonly coinCount: number;
  readonly meanFundingAprPercent: number | null;
  readonly medianFundingAprPercent: number | null;
  readonly highestFundingCoin: string | null;
  readonly highestFundingAprPercent: number | null;
  readonly lowestFundingCoin: string | null;
  readonly lowestFundingAprPercent: number | null;
  readonly totalOpenInterestUsd: number;
  readonly totalDayVolumeUsd: number;
  readonly positiveCount: number;
  readonly negativeCount: number;
  readonly averageMarkOracleBasisBps: number | null;
}

export interface CandleInput {
  readonly openTimeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly trades: number;
}

export interface CandleSeriesStats {
  readonly candleCount: number;
  readonly periodOpen: number | null;
  readonly periodHigh: number | null;
  readonly periodLow: number | null;
  readonly periodClose: number | null;
  readonly returnPercent: number | null;
  readonly rangePercent: number | null;
  readonly totalVolume: number;
  readonly totalTrades: number;
  readonly vwap: number | null;
  readonly averageVolume: number | null;
  readonly realisedVolatilityBps: number | null;
}

export interface TickInput {
  readonly midPrice: number;
  readonly receivedAtMs: number;
}

export interface TickWindowStats {
  readonly tickCount: number;
  readonly firstPrice: number | null;
  readonly lastPrice: number | null;
  readonly changeBps: number | null;
  readonly highPrice: number | null;
  readonly lowPrice: number | null;
  readonly rangeBps: number | null;
  readonly meanPrice: number | null;
  readonly durationMs: number;
  readonly ticksPerSecond: number | null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function median(sorted: ReadonlyArray<number>): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? null;
  }
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left === undefined || right === undefined) return null;
  return (left + right) / 2;
}

/**
 * Computes cross-exchange spread, executable bid/ask spread, median mid price,
 * and average latency across a batch of price_snapshots rows or live quotes.
 */
export function computeCrossExchangeSpread(
  quotes: ReadonlyArray<SpreadQuoteInput>,
): CrossExchangeSpreadAnalysis {
  const valid = quotes.filter(
    (q) =>
      Number.isFinite(q.midPrice) &&
      q.midPrice > 0 &&
      Number.isFinite(q.bestBid) &&
      Number.isFinite(q.bestAsk) &&
      Number.isFinite(q.spreadBps),
  );

  if (valid.length === 0) {
    return {
      venueCount: 0,
      lowestMidExchange: null,
      lowestMidPrice: null,
      highestMidExchange: null,
      highestMidPrice: null,
      crossExchangeSpreadBps: null,
      executableSpreadBps: null,
      medianMidPrice: null,
      averageVenueSpreadBps: null,
      averageLatencyMs: null,
    };
  }

  const byMid = [...valid].sort((a, b) => a.midPrice - b.midPrice);
  const lowest = byMid[0]!;
  const highest = byMid[byMid.length - 1]!;
  const mids = byMid.map((q) => q.midPrice);
  const med = median(mids);

  const crossExchangeSpreadBps =
    byMid.length >= 2
      ? roundTo(((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
      : 0;

  let lowestAsk = Number.POSITIVE_INFINITY;
  let highestBid = Number.NEGATIVE_INFINITY;
  let spreadSum = 0;
  let latencySum = 0;
  let latencyCount = 0;

  for (const q of byMid) {
    if (q.bestAsk > 0 && q.bestAsk < lowestAsk) lowestAsk = q.bestAsk;
    if (q.bestBid > highestBid) highestBid = q.bestBid;
    spreadSum += q.spreadBps;
    if (q.latencyMs !== undefined && Number.isFinite(q.latencyMs)) {
      latencySum += q.latencyMs;
      latencyCount += 1;
    }
  }

  const executableSpreadBps =
    byMid.length >= 2 && Number.isFinite(lowestAsk) && lowestAsk > 0 && Number.isFinite(highestBid)
      ? roundTo(((highestBid - lowestAsk) / lowestAsk) * 10_000, 3)
      : null;

  return {
    venueCount: byMid.length,
    lowestMidExchange: lowest.exchange,
    lowestMidPrice: lowest.midPrice,
    highestMidExchange: highest.exchange,
    highestMidPrice: highest.midPrice,
    crossExchangeSpreadBps,
    executableSpreadBps,
    medianMidPrice: med === null ? null : roundTo(med, 6),
    averageVenueSpreadBps: roundTo(spreadSum / byMid.length, 3),
    averageLatencyMs: latencyCount > 0 ? roundTo(latencySum / latencyCount, 1) : null,
  };
}

/**
 * Summarises a batch of perp_funding_snapshots rows across Hyperliquid perpetuals.
 */
export function summarizeFundingSnapshots(
  rows: ReadonlyArray<FundingSnapshotInput>,
): FundingSummary {
  const valid = rows.filter(
    (r) =>
      Number.isFinite(r.fundingAprPercent) &&
      Number.isFinite(r.openInterestUsd) &&
      Number.isFinite(r.dayVolumeUsd),
  );

  if (valid.length === 0) {
    return {
      coinCount: 0,
      meanFundingAprPercent: null,
      medianFundingAprPercent: null,
      highestFundingCoin: null,
      highestFundingAprPercent: null,
      lowestFundingCoin: null,
      lowestFundingAprPercent: null,
      totalOpenInterestUsd: 0,
      totalDayVolumeUsd: 0,
      positiveCount: 0,
      negativeCount: 0,
      averageMarkOracleBasisBps: null,
    };
  }

  const byApr = [...valid].sort((a, b) => a.fundingAprPercent - b.fundingAprPercent);
  const lowest = byApr[0]!;
  const highest = byApr[byApr.length - 1]!;
  const aprs = byApr.map((r) => r.fundingAprPercent);
  const med = median(aprs);

  let aprSum = 0;
  let totalOi = 0;
  let totalVol = 0;
  let positiveCount = 0;
  let negativeCount = 0;
  let basisSum = 0;
  let basisCount = 0;

  for (const r of byApr) {
    aprSum += r.fundingAprPercent;
    totalOi += r.openInterestUsd;
    totalVol += r.dayVolumeUsd;
    if (r.fundingAprPercent > 0) positiveCount += 1;
    else if (r.fundingAprPercent < 0) negativeCount += 1;

    if (Number.isFinite(r.markPrice) && Number.isFinite(r.oraclePrice) && r.oraclePrice > 0) {
      basisSum += ((r.markPrice - r.oraclePrice) / r.oraclePrice) * 10_000;
      basisCount += 1;
    }
  }

  return {
    coinCount: byApr.length,
    meanFundingAprPercent: roundTo(aprSum / byApr.length, 3),
    medianFundingAprPercent: med === null ? null : roundTo(med, 3),
    highestFundingCoin: highest.coin,
    highestFundingAprPercent: highest.fundingAprPercent,
    lowestFundingCoin: lowest.coin,
    lowestFundingAprPercent: lowest.fundingAprPercent,
    totalOpenInterestUsd: roundTo(totalOi, 2),
    totalDayVolumeUsd: roundTo(totalVol, 2),
    positiveCount,
    negativeCount,
    averageMarkOracleBasisBps: basisCount > 0 ? roundTo(basisSum / basisCount, 3) : null,
  };
}

/**
 * Computes period return, range, VWAP, and close-to-close realised volatility
 * from a series of ohlcv_candles rows. Candles are sorted ascending by openTimeMs.
 */
export function computeCandleStats(candles: ReadonlyArray<CandleInput>): CandleSeriesStats {
  const valid = candles.filter(
    (c) =>
      Number.isFinite(c.openTimeMs) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.open > 0 &&
      c.close > 0,
  );

  if (valid.length === 0) {
    return {
      candleCount: 0,
      periodOpen: null,
      periodHigh: null,
      periodLow: null,
      periodClose: null,
      returnPercent: null,
      rangePercent: null,
      totalVolume: 0,
      totalTrades: 0,
      vwap: null,
      averageVolume: null,
      realisedVolatilityBps: null,
    };
  }

  const ordered = [...valid].sort((a, b) => a.openTimeMs - b.openTimeMs);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;

  let periodHigh = Number.NEGATIVE_INFINITY;
  let periodLow = Number.POSITIVE_INFINITY;
  let totalVolume = 0;
  let totalTrades = 0;
  let pvSum = 0;

  for (const c of ordered) {
    if (c.high > periodHigh) periodHigh = c.high;
    if (c.low < periodLow) periodLow = c.low;
    const vol = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    const typicalPrice = (c.high + c.low + c.close) / 3;
    pvSum += typicalPrice * vol;
    totalVolume += vol;
    totalTrades += Number.isFinite(c.trades) && c.trades > 0 ? c.trades : 0;
  }

  let realisedVolatilityBps: number | null = null;
  if (ordered.length >= 2) {
    const logReturns: number[] = [];
    for (let i = 1; i < ordered.length; i += 1) {
      const prev = ordered[i - 1]!;
      const curr = ordered[i]!;
      logReturns.push(Math.log(curr.close / prev.close));
    }
    const meanReturn = logReturns.reduce((acc, r) => acc + r, 0) / logReturns.length;
    const variance =
      logReturns.reduce((acc, r) => acc + (r - meanReturn) ** 2, 0) / logReturns.length;
    realisedVolatilityBps = roundTo(Math.sqrt(variance) * 10_000, 3);
  }

  return {
    candleCount: ordered.length,
    periodOpen: first.open,
    periodHigh,
    periodLow,
    periodClose: last.close,
    returnPercent: roundTo(((last.close - first.open) / first.open) * 100, 4),
    rangePercent: periodLow > 0 ? roundTo(((periodHigh - periodLow) / periodLow) * 100, 4) : null,
    totalVolume: roundTo(totalVolume, 6),
    totalTrades,
    vwap: totalVolume > 0 ? roundTo(pvSum / totalVolume, 6) : null,
    averageVolume: roundTo(totalVolume / ordered.length, 6),
    realisedVolatilityBps,
  };
}

/**
 * Computes price movement, range, and tick throughput over a window of ws_mid_ticks rows.
 */
export function computeTickWindowStats(ticks: ReadonlyArray<TickInput>): TickWindowStats {
  const valid = ticks.filter(
    (t) => Number.isFinite(t.midPrice) && t.midPrice > 0 && Number.isFinite(t.receivedAtMs),
  );

  if (valid.length === 0) {
    return {
      tickCount: 0,
      firstPrice: null,
      lastPrice: null,
      changeBps: null,
      highPrice: null,
      lowPrice: null,
      rangeBps: null,
      meanPrice: null,
      durationMs: 0,
      ticksPerSecond: null,
    };
  }

  const ordered = [...valid].sort((a, b) => a.receivedAtMs - b.receivedAtMs);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;

  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  let sum = 0;

  for (const t of ordered) {
    if (t.midPrice > high) high = t.midPrice;
    if (t.midPrice < low) low = t.midPrice;
    sum += t.midPrice;
  }

  const durationMs = Math.max(0, last.receivedAtMs - first.receivedAtMs);
  const ticksPerSecond = durationMs > 0 ? roundTo((ordered.length / durationMs) * 1_000, 3) : null;

  return {
    tickCount: ordered.length,
    firstPrice: first.midPrice,
    lastPrice: last.midPrice,
    changeBps: roundTo(((last.midPrice - first.midPrice) / first.midPrice) * 10_000, 3),
    highPrice: high,
    lowPrice: low,
    rangeBps: roundTo(((high - low) / low) * 10_000, 3),
    meanPrice: roundTo(sum / ordered.length, 6),
    durationMs,
    ticksPerSecond,
  };
}
