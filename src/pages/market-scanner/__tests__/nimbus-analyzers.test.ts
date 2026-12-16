import { analyzeEvenOdd, analyzeMatchDiffer, analyzeReversionMomentum } from '../nimbus-analyzers';

describe('source-derived Nimbus analysis metrics', () => {
    it('calculates EO parity, streaks, chi-square, and source weighted scores', () => {
        const result = analyzeEvenOdd(Array(50).fill(2));
        expect(result).toMatchObject({
            sampleCount: 50,
            evenCount: 50,
            oddCount: 0,
            evenRate: 100,
            oddRate: 0,
            currentStreak: 50,
            currentDirection: 'even',
            maxEvenStreak: 50,
            maxOddStreak: 0,
            chiSquare: 50,
            evenRate10: 100,
            evenRate25: 100,
            evenRate50: 100,
            evenScore: 100,
            oddScore: 8,
        });
    });

    it('waits for the source minimum sample before generating EO scores', () => {
        expect(analyzeEvenOdd(Array(49).fill(2)).evenScore).toBeNull();
        expect(analyzeEvenOdd(Array(50).fill(2)).evenScore).not.toBeNull();
    });

    it('measures MD threshold snapshots on the tick after a threshold-length non-match run', () => {
        const digits = [...Array(15).fill(1), 0, 2, 0, 3];
        const result = analyzeMatchDiffer(digits, 0, 100);
        expect(result).toMatchObject({
            targetDigit: 0,
            matchCount: 2,
            matchRate: (2 / 19) * 100,
            threshold: 15,
            thresholdSnapshots: 1,
            matchesAtThreshold: 1,
            maxConsecutiveThresholdMatches: 1,
            longestMatchStreak: 1,
        });
        expect(result.averageGapBetweenMatches).toBeCloseTo(8);
    });

    it('calculates source RF indicators and composite without producing an execution action', () => {
        const result = analyzeReversionMomentum(Array(120).fill(100));
        expect(result.sampleCount).toBe(120);
        expect(result.rsi).toBe(100);
        expect(result.bollingerPercentB).toBe(0.5);
        expect(result.zScore).toBe(0);
        expect(result.volatility).toBe(0);
        expect(result.momentumScore).toBeCloseTo(45);
        expect(result.reversionScore).toBeCloseTo(0);
        expect(result.persistenceScore).toBe(0);
        expect(result.composite).toBeCloseTo(22.5);
        expect(result.sourceThreshold).toBe(38);
    });

    it('keeps RF values in warming-up state until the source indicator windows exist', () => {
        const result = analyzeReversionMomentum(Array(30).fill(100));
        expect(result.composite).toBeNull();
        expect(result.rsi).toBeCloseTo(100);
        expect(result.bollingerPercentB).toBeCloseTo(0.5);
    });
});
