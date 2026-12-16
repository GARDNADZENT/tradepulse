import { analyzeNimbusV4Reconstruction, scoreBand, V4_MIN_SAMPLE_SIZE, V4_SAMPLE_SIZE, V4_STREAK_THRESHOLD } from '../market-scanner-engine';

describe('Nimbus O/U analysis reconstruction', () => {
    it('returns warming-up metrics for empty input', () => {
        expect(analyzeNimbusV4Reconstruction([])).toMatchObject({
            score: 0,
            sampleCount: 0,
            zeroRate: 0,
            whiteDotCount: 0,
            whiteDotEvaluated: 0,
            isReady: false,
            status: 'warming-up',
        });
    });

    it('uses the 1,000-tick cap and requires 50 ticks before scoring', () => {
        expect(V4_SAMPLE_SIZE).toBe(1000);
        expect(V4_MIN_SAMPLE_SIZE).toBe(50);
        expect(analyzeNimbusV4Reconstruction(Array(49).fill(1)).isReady).toBe(false);
        expect(analyzeNimbusV4Reconstruction(Array(50).fill(1)).isReady).toBe(true);
        expect(analyzeNimbusV4Reconstruction(Array(1100).fill(1)).sampleCount).toBe(1000);
    });

    it('keeps the live 15-digit threshold distinct from historical white-dot events', () => {
        expect(V4_STREAK_THRESHOLD).toBe(15);
        const armed = analyzeNimbusV4Reconstruction([...Array(35).fill(0), ...Array(15).fill(1)], 100);
        expect(armed).toMatchObject({
            currentNonZeroRun: 15,
            status: 'white-dot',
            radarText: '15/15 · threshold met',
            whiteDotCount: 0,
        });

        const beyondThreshold = analyzeNimbusV4Reconstruction([...Array(34).fill(0), ...Array(16).fill(1), 0], 100);
        expect(beyondThreshold).toMatchObject({
            currentNonZeroRun: 0,
            whiteDotCount: 1,
            whiteDotEvaluated: 1,
            whiteDotWins: 0,
            whiteDotRate: 0,
        });
    });

    it('measures blue-zone length, gaps, zero rate, and confirmed weighted score', () => {
        const result = analyzeNimbusV4Reconstruction(Array(100).fill(1), 100);
        expect(result).toMatchObject({
            zeroRate: 0,
            averageBlueRun: 85,
            longestBlueRun: 85,
            averageZoneGap: 100,
            whiteDotCount: 1,
            whiteDotEvaluated: 1,
            whiteDotWins: 1,
            whiteDotRate: 100,
            score: 85,
        });
    });

    it('counts each zone and computes the average start-to-start gap', () => {
        const digits = [...Array(16).fill(1), 0, ...Array(16).fill(2), 0];
        const result = analyzeNimbusV4Reconstruction(digits, 100);
        expect(result.whiteDotCount).toBe(2);
        expect(result.whiteDotEvaluated).toBe(2);
        expect(result.averageBlueRun).toBe(1);
        expect(result.averageZoneGap).toBe(17);
        expect(result.zeroRate).toBeCloseTo(2 / 34 * 100);
    });

    it('preserves the displayed score bands', () => {
        expect(scoreBand(80)).toBe('ELITE');
        expect(scoreBand(65)).toBe('EXCELLENT');
        expect(scoreBand(50)).toBe('GOOD');
        expect(scoreBand(49)).toBe('COLD');
    });
});
