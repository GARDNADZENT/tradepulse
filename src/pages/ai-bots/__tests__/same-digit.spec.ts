import {
    AI_SCANNER_MARKETS,
    evaluateAIScannerMarket,
    evaluateSameDigitMarkets,
    marketsForBot,
    SAME_DIGIT_MARKETS,
    sameDigitSignal,
} from '../ai-bot-presets';

/**
 * Bot 09 reads one market's own digits. These tests pin the things that decide
 * whether it trades at all: how many of a market's own ticks must repeat, that
 * Match is never offered, and that a market is never judged on another market's
 * numbers.
 */
const tick = (digit: number, pipSize = 2) => ({ t: 1000, price: 100 + digit / Math.pow(10, pipSize) });

const makeBoard = (digits: Record<string, number[] | null>) => ({
    getTicks: (symbol: string) => {
        const value = digits[symbol];
        if (value === null || value === undefined) return [];
        return value.map(digit => tick(digit));
    },
    getPipSize: () => 2,
});

describe('AI Bots market board for bot 09', () => {
    it('gives bot 09 every volatility index, and the same board to bots 1-8', () => {
        expect(SAME_DIGIT_MARKETS.map(m => m.symbol)).toEqual([
            'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
            '1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V',
        ]);
        // Volatility 90 (1s) belongs to every bot, including the shared board the
        // other eight presets scan.
        expect(AI_SCANNER_MARKETS.map(m => m.symbol)).toContain('1HZ90V');
        expect(AI_SCANNER_MARKETS).toHaveLength(11);
        expect(marketsForBot('same-digit-differ')).toBe(SAME_DIGIT_MARKETS);
        // Digit contracts are not offered on the Jump indices, so bot 09 must not
        // scan them — including the ones it used to carry.
        for (const symbol of ['JD10', 'JD25', 'JD50', 'JD75', 'JD100', 'JD150', 'JD200']) {
            expect(marketsForBot('same-digit-differ').map(m => m.symbol)).not.toContain(symbol);
        }
        // The other presets keep their own list untouched.
        expect(marketsForBot('even-odd-ai')).toBe(AI_SCANNER_MARKETS);
        expect(marketsForBot(null)).toBe(AI_SCANNER_MARKETS);
    });
});

describe('repeated digit on one market', () => {
    const find = (digits: number[] | null, count = 2) =>
        evaluateSameDigitMarkets({
            symbols: ['M'],
            ...makeBoard({ M: digits }),
            count,
        }).matches[0];

    it('matches when the last two digits are the same', () => {
        expect(find([1, 2, 7, 7])).toEqual({ symbol: 'M', digit: 7 });
    });

    it('does not match when the last two digits differ', () => {
        expect(find([7, 3])).toBeUndefined();
    });

    it('honours a longer repeat length', () => {
        expect(find([4, 4, 4], 3)).toEqual({ symbol: 'M', digit: 4 });
        expect(find([4, 4, 3], 3)).toBeUndefined();
        expect(find([4, 4], 3)).toBeUndefined();
    });

    it('ignores digits before the window', () => {
        // The older 9s must not count toward a 2-digit window.
        expect(find([9, 9, 1, 2])).toBeUndefined();
    });

    it('cannot qualify without enough ticks of its own', () => {
        expect(find([])).toBeUndefined();
        expect(find(null)).toBeUndefined();
        expect(find([5])).toBeUndefined();
    });

    it('never treats two markets agreeing as a signal for either one', () => {
        const board = makeBoard({ A: [3, 3], B: [3, 3], C: [1, 2] });
        const result = evaluateSameDigitMarkets({ symbols: ['A', 'B', 'C'], ...board, count: 2 });
        // A and B each qualify on their own; C does not. Nobody qualifies "because"
        // the others did.
        expect(result.matches.map(m => m.symbol)).toEqual(['A', 'B']);
        expect(result.matches.find(m => m.symbol === 'C')).toBeUndefined();
    });

    it('clamps a nonsensical repeat length instead of throwing', () => {
        const board = makeBoard({ A: [1, 1] });
        expect(evaluateSameDigitMarkets({ symbols: ['A'], ...board, count: 0 }).count).toBe(2);
        expect(evaluateSameDigitMarkets({ symbols: ['A'], ...board, count: 99 }).count).toBe(10);
    });
});

describe('contract choice is always Differs', () => {
    it('buys Differs on the repeated digit', () => {
        expect(sameDigitSignal({ symbol: '1HZ10V', digit: 6 })).toEqual({
            contractType: 'DIGITDIFF',
            barrier: 6,
            actionLabel: 'Trade Differs 6',
        });
    });
});

describe('scanner row for bot 09', () => {
    const row = (digits: number[], count = 2) =>
        evaluateAIScannerMarket({
            botId: 'same-digit-differ',
            rawTicks: digits.map(digit => tick(digit)),
            pipSize: 2,
            entryCount: count,
            recoveryCount: count,
            inRecovery: false,
        });

    it('shows a Differs signal on the repeated digit', () => {
        const result = row([8, 8]);
        expect(result.matched).toBe(true);
        expect(result.contractType).toBe('DIGITDIFF');
        expect(result.barrier).toBe(8);
        expect(result.actionLabel).toBe('Trade Differs 8');
        expect(result.subLabel).toBe('Last 2 digits all 8');
    });

    it('never produces a Match contract', () => {
        for (let count = 2; count <= 5; count++) {
            const result = row(Array.from({ length: count }, () => 5), count);
            expect(result.contractType).not.toBe('DIGITMATCH');
        }
    });

    it('keeps scanning while the digits differ', () => {
        const result = row([1, 2]);
        expect(result.matched).toBe(false);
        expect(result.contractType).toBeUndefined();
    });

    it('ignores the recovery count, so the window is always the entry count', () => {
        const result = evaluateAIScannerMarket({
            botId: 'same-digit-differ',
            rawTicks: [tick(2), tick(2)],
            pipSize: 2,
            entryCount: 2,
            recoveryCount: 9,
            inRecovery: false,
        });
        expect(result.requiredCount).toBe(2);
        expect(result.matched).toBe(true);
    });
});
