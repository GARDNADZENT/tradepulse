export interface MarketScannerMetrics {
    score: number;
    zeroRate: number;
    averageBlueRun: number;
    longestBlueRun: number;
    currentNonZeroRun: number;
    zoneCloseness: number;
    whiteDotRate: number | null;
    whiteDotSamples: number;
    sampleCount: number;
    lastDigit: number | null;
    status: 'warming-up' | 'watch' | 'threshold-met';
}

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value));

/**
 * Transparent demo heuristic for the Market Scanner page.
 *
 * This is an original approximation, not Nimbus Hub's proprietary V4 model.
 * A “blue run” is a consecutive run of digits 1–9. A “white dot” observation
 * is a zero immediately following `threshold` or more consecutive non-zero
 * digits. Scores combine threshold proximity, the observed conditional zero
 * rate, average blue-run length and sample completeness; they are descriptive,
 * not a prediction or a trading recommendation.
 */
export function analyzeMarketDigits(
    inputDigits: number[],
    threshold = 15,
    sampleSize = 1000
): MarketScannerMetrics {
    const safeThreshold = Math.max(1, Math.floor(Number(threshold) || 15));
    const window = inputDigits
        .filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9)
        .slice(-Math.max(1, Math.floor(Number(sampleSize) || 1000)));
    const sampleCount = window.length;

    if (sampleCount === 0) {
        return {
            score: 0,
            zeroRate: 0,
            averageBlueRun: 0,
            longestBlueRun: 0,
            currentNonZeroRun: 0,
            zoneCloseness: 0,
            whiteDotRate: null,
            whiteDotSamples: 0,
            sampleCount: 0,
            lastDigit: null,
            status: 'warming-up',
        };
    }

    const zeros = window.filter(digit => digit === 0).length;
    const zeroRate = (zeros / sampleCount) * 100;
    const completedRuns: number[] = [];
    let run = 0;
    let currentNonZeroRun = 0;

    window.forEach((digit, index) => {
        if (digit === 0) {
            if (run > 0) completedRuns.push(run);
            run = 0;
        } else {
            run += 1;
            if (index === window.length - 1) currentNonZeroRun = run;
        }
    });
    if (run > 0) completedRuns.push(run);

    const averageBlueRun = completedRuns.length
        ? completedRuns.reduce((sum, length) => sum + length, 0) / completedRuns.length
        : 0;
    const longestBlueRun = completedRuns.length ? Math.max(...completedRuns) : 0;

    let whiteDotSamples = 0;
    let whiteDots = 0;
    for (let index = safeThreshold; index < window.length; index += 1) {
        const priorRun = window.slice(index - safeThreshold, index);
        if (priorRun.length === safeThreshold && priorRun.every(digit => digit !== 0)) {
            whiteDotSamples += 1;
            if (window[index] === 0) whiteDots += 1;
        }
    }
    const whiteDotRate = whiteDotSamples ? (whiteDots / whiteDotSamples) * 100 : null;

    // “Closeness” peaks at the chosen threshold and falls away with distance.
    const zoneCloseness = clamp(100 - (Math.abs(currentNonZeroRun - safeThreshold) / safeThreshold) * 100);
    const sampleCompleteness = clamp((sampleCount / Math.max(1, sampleSize)) * 100);
    const normalizedRunLength = clamp((averageBlueRun / safeThreshold) * 100);
    const score = Math.round(
        zoneCloseness * 0.35 +
            (whiteDotRate ?? 0) * 0.3 +
            normalizedRunLength * 0.2 +
            sampleCompleteness * 0.15
    );

    return {
        score,
        zeroRate,
        averageBlueRun,
        longestBlueRun,
        currentNonZeroRun,
        zoneCloseness,
        whiteDotRate,
        whiteDotSamples,
        sampleCount,
        lastDigit: window[window.length - 1],
        status: sampleCount < Math.min(safeThreshold, 30)
            ? 'warming-up'
            : currentNonZeroRun >= safeThreshold
              ? 'threshold-met'
              : 'watch',
    };
}

export function scoreBand(score: number): 'ELITE' | 'EXCELLENT' | 'GOOD' | 'COLD' {
    if (score >= 80) return 'ELITE';
    if (score >= 65) return 'EXCELLENT';
    if (score >= 50) return 'GOOD';
    return 'COLD';
}
