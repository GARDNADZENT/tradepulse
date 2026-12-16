const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));

export interface EvenOddMetrics {
    sampleCount: number;
    evenCount: number;
    oddCount: number;
    evenRate: number;
    oddRate: number;
    maxEvenStreak: number;
    maxOddStreak: number;
    currentStreak: number;
    currentDirection: 'even' | 'odd' | null;
    ticksSinceEven: number;
    ticksSinceOdd: number;
    chiSquare: number;
    evenRate10: number;
    evenRate25: number;
    evenRate50: number;
    evenScore: number | null;
    oddScore: number | null;
    scoreThreshold: number;
}

/** Source-derived EO calculations: parity of last digits, 10/25/50-tick score windows,
 * a 45/35/20 weighted score, directional agreement bonus/penalty, and score bands.
 * The output is a descriptive indicator; it does not place or arm trades.
 */
export function analyzeEvenOdd(inputDigits: number[], sampleSize = 1000, scoreThreshold = 55): EvenOddMetrics {
    const limit = clamp(Math.floor(Number.isFinite(sampleSize) ? sampleSize : 1000), 1, 1000);
    const digits = inputDigits.filter(isDigit).slice(-limit);
    const sampleCount = digits.length;
    let evenCount = 0;
    let oddCount = 0;
    let maxEvenStreak = 0;
    let maxOddStreak = 0;
    let currentStreak = 0;
    let currentDirection: 'even' | 'odd' | null = null;
    let lastEvenIndex = -1;
    let lastOddIndex = -1;

    digits.forEach((digit, index) => {
        const direction = digit % 2 === 0 ? 'even' : 'odd';
        if (direction === 'even') {
            evenCount += 1;
            lastEvenIndex = index;
        } else {
            oddCount += 1;
            lastOddIndex = index;
        }
        if (direction === currentDirection) currentStreak += 1;
        else {
            currentDirection = direction;
            currentStreak = 1;
        }
        if (direction === 'even') maxEvenStreak = Math.max(maxEvenStreak, currentStreak);
        else maxOddStreak = Math.max(maxOddStreak, currentStreak);
    });

    const evenRate = sampleCount ? (evenCount / sampleCount) * 100 : 0;
    const oddRate = sampleCount ? (oddCount / sampleCount) * 100 : 0;
    const expected = sampleCount / 2;
    const chiSquare = sampleCount
        ? ((evenCount - expected) ** 2 / expected) + ((oddCount - expected) ** 2 / expected)
        : 0;
    const evenRate10 = rateInLast(digits, 10);
    const evenRate25 = rateInLast(digits, 25);
    const evenRate50 = rateInLast(digits, 50);
    const scoreReady = sampleCount >= 50;
    const evenScore = scoreReady
        ? getEvenOddScore(rateInLast(digits, 10), rateInLast(digits, 25), rateInLast(digits, 50))
        : null;
    const oddScore = scoreReady
        ? getEvenOddScore(100 - rateInLast(digits, 10), 100 - rateInLast(digits, 25), 100 - rateInLast(digits, 50))
        : null;

    return {
        sampleCount,
        evenCount,
        oddCount,
        evenRate,
        oddRate,
        maxEvenStreak,
        maxOddStreak,
        currentStreak: sampleCount ? currentStreak : 0,
        currentDirection,
        ticksSinceEven: lastEvenIndex < 0 ? Math.max(0, sampleCount - 1) : sampleCount - 1 - lastEvenIndex,
        ticksSinceOdd: lastOddIndex < 0 ? Math.max(0, sampleCount - 1) : sampleCount - 1 - lastOddIndex,
        chiSquare,
        evenRate10,
        evenRate25,
        evenRate50,
        evenScore,
        oddScore,
        scoreThreshold: Math.max(0, Number.isFinite(scoreThreshold) ? scoreThreshold : 55),
    };
}

function getEvenOddScore(rate10: number, rate25: number, rate50: number) {
    const weighted = rate10 * 0.45 + rate25 * 0.35 + rate50 * 0.2;
    const agreementAdjustment = rate10 > 50 && rate25 > 50 && rate50 > 50
        ? 8
        : rate10 <= 50 && rate25 <= 50 && rate50 <= 50
          ? 8
          : -5;
    const strengthBonus = weighted >= 65 ? 10 : weighted >= 60 ? 5 : 0;
    return Math.min(100, Math.round(weighted + agreementAdjustment + strengthBonus));
}

function rateInLast(digits: number[], requestedCount: number) {
    const sample = digits.slice(-requestedCount);
    if (!sample.length) return 0;
    return (sample.filter(digit => digit % 2 === 0).length / sample.length) * 100;
}

export interface MatchDifferMetrics {
    sampleCount: number;
    targetDigit: number;
    matchCount: number;
    matchRate: number;
    currentMatchStreak: number;
    longestMatchStreak: number;
    currentNonMatchRun: number;
    averageGapBetweenMatches: number | null;
    threshold: number;
    thresholdSnapshots: number;
    matchesAtThreshold: number;
    maxConsecutiveThresholdMatches: number;
    rollingWindow: number;
    rollingMatchRate: number;
}

/** Descriptive match/differ heatmap statistics for the selected target digit.
 * The 15-run snapshots correspond to positions where the prior non-target run
 * reaches the source threshold; they are not trade instructions.
 */
export function analyzeMatchDiffer(inputDigits: number[], targetDigit = 0, sampleSize = 1000, threshold = 15, rollingWindow = 1000): MatchDifferMetrics {
    const limit = clamp(Math.floor(Number.isFinite(sampleSize) ? sampleSize : 1000), 1, 1000);
    const digits = inputDigits.filter(isDigit).slice(-limit);
    const target = clamp(Math.floor(Number.isFinite(targetDigit) ? targetDigit : 0), 0, 9);
    const safeThreshold = clamp(Math.floor(Number.isFinite(threshold) ? threshold : 15), 1, 100);
    const safeWindow = clamp(Math.floor(Number.isFinite(rollingWindow) ? rollingWindow : 1000), 1, 1000);
    const matches: number[] = [];
    let run = 0;
    let currentMatchStreak = 0;
    let longestMatchStreak = 0;
    let currentNonMatchRun = 0;
    let maxConsecutiveThresholdMatches = 0;
    let thresholdMatchRun = 0;
    const snapshotIndices: number[] = [];

    digits.forEach((digit, index) => {
        // The uploaded script records a sample at the current tick when the
        // preceding run (excluding the current digit) equals the threshold.
        if (run === safeThreshold) snapshotIndices.push(index);
        if (digit === target) {
            matches.push(index);
            currentMatchStreak += 1;
            longestMatchStreak = Math.max(longestMatchStreak, currentMatchStreak);
            currentNonMatchRun = 0;
            run = 0;
        } else {
            currentMatchStreak = 0;
            run += 1;
            currentNonMatchRun = run;
        }
    });

    // Count target matches and runs across only those source-defined snapshots.
    for (const index of snapshotIndices) {
        if (digits[index] === target) {
            thresholdMatchRun += 1;
            maxConsecutiveThresholdMatches = Math.max(maxConsecutiveThresholdMatches, thresholdMatchRun);
        } else thresholdMatchRun = 0;
    }

    const gaps = matches.map((index, i) => index - (i > 0 ? matches[i - 1] + 1 : 0)).slice(-20);
    const matchCount = matches.length;
    const rolling = digits.slice(-safeWindow);
    return {
        sampleCount: digits.length,
        targetDigit: target,
        matchCount,
        matchRate: digits.length ? (matchCount / digits.length) * 100 : 0,
        currentMatchStreak,
        longestMatchStreak,
        currentNonMatchRun,
        averageGapBetweenMatches: gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : null,
        threshold: safeThreshold,
        thresholdSnapshots: snapshotIndices.length,
        matchesAtThreshold: snapshotIndices.filter(index => digits[index] === target).length,
        maxConsecutiveThresholdMatches,
        rollingWindow: safeWindow,
        rollingMatchRate: rolling.length ? (rolling.filter(digit => digit === target).length / rolling.length) * 100 : 0,
    };
}

export interface ReversionMomentumMetrics {
    sampleCount: number;
    momentumScore: number | null;
    reversionScore: number | null;
    persistenceScore: number | null;
    composite: number | null;
    blendWeight: number | null;
    autocorrelation: number | null;
    rsi: number | null;
    bollingerPercentB: number | null;
    zScore: number | null;
    emaFast: number | null;
    emaSlow: number | null;
    volatility: number | null;
    price: number | null;
    sourceThreshold: number;
}

/** Reconstructs the visible RF analyzer indicators and composite from the uploaded
 * RF source. It intentionally does not reproduce signal execution or trade controls.
 */
export function analyzeReversionMomentum(inputPrices: number[], sampleSize = 1000, sourceThreshold = 38): ReversionMomentumMetrics {
    const limit = clamp(Math.floor(Number.isFinite(sampleSize) ? sampleSize : 1000), 1, 1000);
    const prices = inputPrices.filter(price => Number.isFinite(price) && price > 0).slice(-limit);
    const index = prices.length - 1;
    const price = index >= 0 ? prices[index] : null;
    const emaFast = ema(prices, 8);
    const emaSlow = ema(prices, 21);
    const rsi = relativeStrength(prices, 14);
    const band = bollingerPercentB(prices, 20, 2);
    const zScore = rollingZScore(prices, 50);
    const volatility = returnVolatility(prices, 50);
    const autocorrelation = lagOneAutocorrelation(prices, 100);
    const streakDirection = priceStreakDirection(prices);

    if (price === null || emaFast === null || emaSlow === null || rsi === null || band === null || zScore === null || volatility === null) {
        return {
            sampleCount: prices.length,
            momentumScore: null,
            reversionScore: null,
            persistenceScore: null,
            composite: null,
            blendWeight: null,
            autocorrelation,
            rsi,
            bollingerPercentB: band,
            zScore,
            emaFast,
            emaSlow,
            volatility,
            price,
            sourceThreshold,
        };
    }

    const emaMomentum = volatility > 0
        ? clamp(((emaFast - emaSlow) / (price * volatility * 3)) * 100, -100, 100)
        : 0;
    const rsiMomentum = clamp(((rsi - 50) / 50) * 100, -100, 100);
    const momentumScore = clamp(emaMomentum * 0.55 + rsiMomentum * 0.45, -100, 100);
    const bandReversion = clamp(-((band - 0.5) * 2) * 100, -100, 100);
    const zReversion = clamp((-zScore / 2.5) * 100, -100, 100);
    const reversionScore = clamp(bandReversion * 0.55 + zReversion * 0.45, -100, 100);
    const persistenceStrength = clamp(Math.abs(autocorrelation ?? 0) * 400, 0, 100);
    const persistenceScore = clamp(streakDirection * Math.sign(autocorrelation ?? 0) * persistenceStrength, -100, 100);
    const blendWeight = clamp(0.5 + (autocorrelation ?? 0) * 3, 0.1, 0.9);
    const composite = clamp(momentumScore * blendWeight + reversionScore * (1 - blendWeight), -100, 100);

    return {
        sampleCount: prices.length,
        momentumScore,
        reversionScore,
        persistenceScore,
        composite,
        blendWeight,
        autocorrelation,
        rsi,
        bollingerPercentB: band,
        zScore,
        emaFast,
        emaSlow,
        volatility,
        price,
        sourceThreshold,
    };
}

function isDigit(digit: number): boolean {
    return Number.isInteger(digit) && digit >= 0 && digit <= 9;
}

function ema(prices: number[], period: number): number | null {
    if (prices.length < period) return null;
    const multiplier = 2 / (period + 1);
    let value = prices.slice(0, period).reduce((sum, price) => sum + price, 0) / period;
    for (let index = period; index < prices.length; index += 1) {
        value = prices[index] * multiplier + value * (1 - multiplier);
    }
    return value;
}

function relativeStrength(prices: number[], period: number): number | null {
    if (prices.length < period + 1) return null;
    let gains = 0;
    let losses = 0;
    for (let index = 1; index <= period; index += 1) {
        const delta = prices[index] - prices[index - 1];
        if (delta >= 0) gains += delta;
        else losses -= delta;
    }
    let averageGain = gains / period;
    let averageLoss = losses / period;
    let value = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
    for (let index = period + 1; index < prices.length; index += 1) {
        const delta = prices[index] - prices[index - 1];
        const gain = delta > 0 ? delta : 0;
        const loss = delta < 0 ? -delta : 0;
        averageGain = (averageGain * (period - 1) + gain) / period;
        averageLoss = (averageLoss * (period - 1) + loss) / period;
        value = averageLoss === 0 ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
    }
    return value;
}

function bollingerPercentB(prices: number[], period: number, deviation: number): number | null {
    if (prices.length < period) return null;
    const window = prices.slice(-period);
    const mean = window.reduce((sum, value) => sum + value, 0) / period;
    const standardDeviation = Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period);
    const upper = mean + deviation * standardDeviation;
    const lower = mean - deviation * standardDeviation;
    const width = upper - lower;
    return width === 0 ? 0.5 : (prices[prices.length - 1] - lower) / width;
}

function rollingZScore(prices: number[], period: number): number | null {
    if (prices.length < period) return null;
    const window = prices.slice(-period);
    const mean = window.reduce((sum, value) => sum + value, 0) / period;
    const standardDeviation = Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period);
    return standardDeviation === 0 ? 0 : (prices[prices.length - 1] - mean) / standardDeviation;
}

function returnVolatility(prices: number[], period: number): number | null {
    if (prices.length < period + 1) return null;
    const returns = prices.slice(-period).map((price, index) => {
        const previous = prices[prices.length - period + index - 1];
        return (price - previous) / previous;
    });
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    return Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length);
}

function lagOneAutocorrelation(prices: number[], period: number): number | null {
    if (prices.length < period + 2) return null;
    const returns: number[] = [];
    for (let index = prices.length - period; index < prices.length; index += 1) {
        returns.push(prices[index] - prices[index - 1]);
    }
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    let covarianceNumerator = 0;
    let varianceNumerator = 0;
    for (let index = 0; index < returns.length; index += 1) {
        const current = returns[index] - mean;
        if (index > 0) covarianceNumerator += current * (returns[index - 1] - mean);
        varianceNumerator += current ** 2;
    }
    return varianceNumerator === 0 ? 0 : covarianceNumerator / varianceNumerator;
}

function priceStreakDirection(prices: number[]): number {
    let direction = 0;
    for (let index = 1; index < prices.length; index += 1) {
        const deltaDirection = Math.sign(prices[index] - prices[index - 1]);
        if (deltaDirection !== 0) direction = deltaDirection;
    }
    return direction;
}
