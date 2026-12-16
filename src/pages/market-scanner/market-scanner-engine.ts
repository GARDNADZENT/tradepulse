export const V4_STREAK_THRESHOLD = 15;
export const V4_SAMPLE_SIZE = 1000;
export const V4_MIN_SAMPLE_SIZE = 50;

export interface MarketScannerMetrics {
    score: number;
    zeroRate: number;
    averageBlueRun: number;
    longestBlueRun: number;
    averageZoneGap: number;
    currentNonZeroRun: number;
    whiteDotRate: number;
    whiteDotCount: number;
    whiteDotWins: number;
    whiteDotEvaluated: number;
    sampleCount: number;
    lastDigit: number | null;
    isReady: boolean;
    status: 'warming-up' | 'building' | 'next-tick' | 'white-dot' | 'blue-zone';
    radarText: string;
    radarProgress: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Reconstructed from the supplied Nimbus `ou-heatmap.js` scanner calculator.
 * It uses a 1,000-tick rolling sample (and waits for at least 50 ticks), and
 * measures 15+ non-zero digit zones, the next-tick Over 0 hit rate, average
 * post-threshold blue-zone length, average gap between zone starts, and zero rate.
 *
 * This transparent reconstruction calculates descriptive historical values
 * only; it does not imply a profitable edge or implement trade entry.
 */
export function analyzeNimbusV4Reconstruction(inputDigits: number[], sampleSize = V4_SAMPLE_SIZE): MarketScannerMetrics {
    const safeSampleSize = clamp(Math.floor(sampleSize), 1, V4_SAMPLE_SIZE);
    const digits = inputDigits
        .filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9)
        .slice(-safeSampleSize);
    const sampleCount = digits.length;
    const zeros = digits.filter(digit => digit === 0).length;
    const zeroRate = sampleCount ? (zeros / sampleCount) * 100 : 0;

    let currentNonZeroRun = 0;
    const zoneLengths: number[] = [];
    const zoneStarts: number[] = [];
    const nextTickOutcomes: Array<boolean | null> = [];
    let run = 0;

    for (let index = 0; index < sampleCount; index += 1) {
        const digit = digits[index];
        const isZero = digit === 0;

        if (run >= V4_STREAK_THRESHOLD) {
            if (!isZero) {
                // The source starts a blue-zone sample on the 16th consecutive
                // non-zero digit; the following tick is the one-tick Over 0 result.
                if (run === V4_STREAK_THRESHOLD) {
                    zoneStarts.push(index);
                    nextTickOutcomes.push(index + 1 < sampleCount ? digits[index + 1] !== 0 : null);
                    let zoneLength = 1;
                    let nextIndex = index + 1;
                    while (nextIndex < sampleCount && digits[nextIndex] !== 0) {
                        zoneLength += 1;
                        nextIndex += 1;
                    }
                    zoneLengths.push(zoneLength);
                }
                run += 1;
            } else {
                run = 0;
            }
        } else if (!isZero) {
            run += 1;
        } else {
            run = 0;
        }
    }
    currentNonZeroRun = run;

    const whiteDotCount = zoneLengths.length;
    const whiteDotEvaluated = nextTickOutcomes.filter(outcome => outcome !== null).length;
    const whiteDotWins = nextTickOutcomes.filter(outcome => outcome === true).length;
    const whiteDotRate = whiteDotEvaluated ? (whiteDotWins / whiteDotEvaluated) * 100 : 0;
    const averageBlueRun = whiteDotCount
        ? zoneLengths.reduce((sum, length) => sum + length, 0) / whiteDotCount
        : 0;
    const longestBlueRun = whiteDotCount ? Math.max(...zoneLengths) : 0;
    let averageZoneGap = 999;
    if (zoneStarts.length > 1) {
        let totalGap = 0;
        for (let index = 1; index < zoneStarts.length; index += 1) {
            totalGap += zoneStarts[index] - zoneStarts[index - 1];
        }
        averageZoneGap = totalGap / (zoneStarts.length - 1);
    } else if (zoneStarts.length === 1) {
        averageZoneGap = sampleCount;
    }

    // Nimbus V4 score weights: next-tick win rate 40, average blue-zone length 30,
    // average gap/closeness 20, and low zero rate 10. This matches the source's
    // clamps and component ranges rather than the earlier demo-only composite.
    const scoreWhiteDot = clamp(((whiteDotRate - 75) / 25) * 40, 0, 40);
    const scoreBlueLength = clamp(((averageBlueRun - 2) / 8) * 30, 0, 30);
    const scoreZoneGap = clamp(((120 - Math.min(120, averageZoneGap)) / 85) * 20, 0, 20);
    const scoreZeroRate = clamp(((13 - Math.min(13, zeroRate)) / 6) * 10, 0, 10);
    const score = sampleCount >= V4_MIN_SAMPLE_SIZE
        ? Math.round(scoreWhiteDot + scoreBlueLength + scoreZoneGap + scoreZeroRate)
        : 0;

    const isReady = sampleCount >= V4_MIN_SAMPLE_SIZE;
    let status: MarketScannerMetrics['status'] = 'warming-up';
    let radarText = `Building (${currentNonZeroRun}/${V4_STREAK_THRESHOLD})`;
    let radarProgress = Math.min(100, Math.round((currentNonZeroRun / V4_STREAK_THRESHOLD) * 100));
    if (isReady) {
        if (currentNonZeroRun === 14) {
            status = 'next-tick';
            radarText = '14/15 Next Tick';
            radarProgress = 93;
        } else if (currentNonZeroRun === V4_STREAK_THRESHOLD) {
            status = 'white-dot';
            radarText = '15/15 · threshold met';
            radarProgress = 100;
        } else if (currentNonZeroRun > V4_STREAK_THRESHOLD) {
            status = 'blue-zone';
            radarText = `In Blue Zone (${currentNonZeroRun - V4_STREAK_THRESHOLD + 1} boxes)`;
            radarProgress = 100;
        } else {
            status = 'building';
        }
    }

    return {
        score,
        zeroRate,
        averageBlueRun,
        longestBlueRun,
        averageZoneGap,
        currentNonZeroRun,
        whiteDotRate,
        whiteDotCount,
        whiteDotWins,
        whiteDotEvaluated,
        sampleCount,
        lastDigit: sampleCount ? digits[sampleCount - 1] : null,
        isReady,
        status,
        radarText,
        radarProgress,
    };
}

export function scoreBand(score: number): 'ELITE' | 'EXCELLENT' | 'GOOD' | 'COLD' {
    if (score >= 80) return 'ELITE';
    if (score >= 65) return 'EXCELLENT';
    if (score >= 50) return 'GOOD';
    return 'COLD';
}
