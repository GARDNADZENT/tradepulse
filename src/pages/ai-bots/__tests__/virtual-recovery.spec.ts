import { advanceVirtualRecovery, type VirtualRecoveryTrade } from '../virtual-recovery';

const trade: VirtualRecoveryTrade = {
    symbol: 'R_100',
    marketLabel: 'Volatility 100 Index',
    contractType: 'DIGITEVEN',
    pipSize: 2,
    ticksRemaining: 2,
    lastTickTime: 100,
    entrySpot: 123.45,
    currency: 'USD',
};

describe('virtual recovery tick advancement', () => {
    it('ignores other symbols, duplicate timestamps, and invalid tick values', () => {
        expect(advanceVirtualRecovery(trade, 'R_50', { t: 101, price: 123.46 })).toEqual({ trade, outcome: null });
        expect(advanceVirtualRecovery(trade, 'R_100', { t: 100, price: 123.46 })).toEqual({ trade, outcome: null });
        expect(advanceVirtualRecovery(trade, 'R_100', { t: 101, price: Number.NaN })).toEqual({ trade, outcome: null });
    });

    it('advances exactly once per fresh tick and settles only at the configured duration', () => {
        const first = advanceVirtualRecovery(trade, 'R_100', { t: 101, price: 123.46 });
        expect(first).toEqual({ trade: { ...trade, ticksRemaining: 1, lastTickTime: 101 }, outcome: null });
        const settled = advanceVirtualRecovery(first.trade, 'R_100', { t: 102, price: 123.48 });
        expect(settled).toEqual({ trade: { ...trade, ticksRemaining: 0, lastTickTime: 102 }, outcome: 'won', digit: 8 });
        const oddTrade = { ...trade, contractType: 'DIGITODD' as const, ticksRemaining: 1 };
        expect(advanceVirtualRecovery(oddTrade, 'R_100', { t: 103, price: 123.49 })).toMatchObject({ outcome: 'won', digit: 9 });
        expect(advanceVirtualRecovery({ ...trade, ticksRemaining: 1 }, 'R_100', { t: 103, price: 123.47 })).toMatchObject({ outcome: 'lost', digit: 7 });
    });

    it('returns the same trade when it receives no fresh matching tick', () => {
        const result = advanceVirtualRecovery(trade, 'R_100', { t: 99, price: 123.47 });
        expect(result.trade).toBe(trade);
        expect(result.outcome).toBeNull();
    });
});
