import { analyzeMarketDigits, scoreBand } from '../market-scanner-engine';

describe('Market Scanner demo heuristic', () => {
    it('reports no-data markets as warming up without inventing a white-dot rate', () => {
        expect(analyzeMarketDigits([], 15, 1000)).toMatchObject({
            score: 0,
            sampleCount: 0,
            whiteDotRate: null,
            status: 'warming-up',
        });
    });

    it('counts zero and non-zero runs, including a trailing live run', () => {
        const result = analyzeMarketDigits([1, 2, 0, 4, 5, 6], 3, 6);
        expect(result.zeroRate).toBeCloseTo(100 / 6);
        expect(result).toMatchObject({
            averageBlueRun: 2.5,
            longestBlueRun: 3,
            currentNonZeroRun: 3,
            status: 'threshold-met',
        });
    });

    it('measures zero observations following the configured streak length', () => {
        const result = analyzeMarketDigits([1, 2, 3, 0, 1, 2, 3, 4], 3, 8);
        expect(result.whiteDotSamples).toBe(2);
        expect(result.whiteDotRate).toBeCloseTo(50);
    });

    it('uses the requested rolling window and score bands', () => {
        const result = analyzeMarketDigits([0, 0, 1, 2, 3, 4, 5], 5, 4);
        expect(result.sampleCount).toBe(4);
        expect(scoreBand(80)).toBe('ELITE');
        expect(scoreBand(65)).toBe('EXCELLENT');
        expect(scoreBand(50)).toBe('GOOD');
        expect(scoreBand(49)).toBe('COLD');
    });
});
