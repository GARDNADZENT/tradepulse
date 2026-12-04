import {
    DEFAULT_AGREEMENT_MARKETS,
    evaluateCrossMarketAgreement,
    marketsForBot,
    SAME_DIGIT_MARKETS,
    sameDigitSignal,
    type SameDigitContractChoice,
} from '../ai-bot-presets';

/**
 * Bot 09 reads one digit from several markets at once. These tests pin the three
 * things that decide whether it trades at all: how many markets must agree, which
 * digit wins a tie, and which contract the signal buys.
 */
const tick = (digit: number, pipSize = 2) => ({ t: 1000, price: 100 + digit / Math.pow(10, pipSize) });

const makeBoard = (digits: Record<string, number | null>) => ({
    symbols: Object.keys(digits),
    getTicks: (symbol: string) => {
        const digit = digits[symbol];
        return digit === null || digit === undefined ? [] : [tick(digit)];
    },
    getPipSize: () => 2,
});

describe('AI Bots market board for bot 09', () => {
    it('gives bot 09 the volatility (1s) and Jump board, and everyone else the original list', () => {
        expect(SAME_DIGIT_MARKETS.map(m => m.symbol)).toEqual([
            '1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V',
            'JD10', 'JD25', 'JD50', 'JD75', 'JD100', 'JD150', 'JD200',
        ]);
        expect(marketsForBot('same-digit-differ')).toBe(SAME_DIGIT_MARKETS);
        // The other presets must not silently gain Jump markets.
        expect(marketsForBot('even-odd-ai').map(m => m.symbol)).not.toContain('JD10');
        expect(marketsForBot(null).map(m => m.symbol)).not.toContain('JD10');
    });

    it('defaults the agreement threshold to the whole board', () => {
        expect(DEFAULT_AGREEMENT_MARKETS).toBe(SAME_DIGIT_MARKETS.length);
    });
});

describe('cross-market agreement', () => {
    it('matches when enough markets share a digit', () => {
        const board = makeBoard({ A: 7, B: 7, C: 7, D: 1, E: 2 });
        const result = evaluateCrossMarketAgreement({ ...board, required: 3 });
        expect(result.matched).toBe(true);
        expect(result.digit).toBe(7);
        expect(result.agreeing).toEqual(['A', 'B', 'C']);
        expect(result.required).toBe(3);
        expect(result.scanned).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('does not match when the shared digit falls short of the threshold', () => {
        const board = makeBoard({ A: 7, B: 7, C: 1, D: 2, E: 3 });
        const result = evaluateCrossMarketAgreement({ ...board, required: 3 });
        expect(result.matched).toBe(false);
        expect(result.digit).toBeNull();
        expect(result.agreeing).toEqual([]);
    });

    it('requires every scanned market when the threshold is the board size', () => {
        const nearly = makeBoard({ A: 4, B: 4, C: 4, D: 9 });
        expect(evaluateCrossMarketAgreement({ ...nearly, required: 4 }).matched).toBe(false);
        const all = makeBoard({ A: 4, B: 4, C: 4, D: 4 });
        expect(evaluateCrossMarketAgreement({ ...all, required: 4 }).matched).toBe(true);
    });

    it('ignores markets with no tick yet instead of counting them as disagreement', () => {
        const board = makeBoard({ A: 5, B: 5, C: null });
        const result = evaluateCrossMarketAgreement({ ...board, required: 2 });
        expect(result.scanned).toEqual(['A', 'B']);
        expect(result.matched).toBe(true);
        expect(result.digit).toBe(5);
    });

    it('reports no signal when nothing has ticked', () => {
        const board = makeBoard({ A: null, B: null });
        const result = evaluateCrossMarketAgreement({ ...board, required: 2 });
        expect(result.matched).toBe(false);
        expect(result.digit).toBeNull();
        expect(result.scanned).toEqual([]);
    });

    it('breaks a tie with the lower digit so a board is evaluated deterministically', () => {
        const board = makeBoard({ A: 8, B: 8, C: 3, D: 3 });
        const result = evaluateCrossMarketAgreement({ ...board, required: 2 });
        expect(result.matched).toBe(true);
        expect(result.digit).toBe(3);
        expect(result.agreeing).toEqual(['C', 'D']);
    });

    it('clamps a threshold outside the board instead of throwing', () => {
        const board = makeBoard({ A: 1, B: 1 });
        expect(evaluateCrossMarketAgreement({ ...board, required: 99 }).required).toBe(2);
        expect(evaluateCrossMarketAgreement({ ...board, required: 99 }).matched).toBe(true);
        expect(evaluateCrossMarketAgreement({ ...board, required: 0 }).required).toBe(1);
    });
});

describe('same-digit contract choice', () => {
    const matched = evaluateCrossMarketAgreement({
        ...makeBoard({ A: 6, B: 6, C: 6 }),
        required: 3,
    });

    it('buys Match on the shared digit', () => {
        expect(sameDigitSignal(matched, 'MATCH')).toEqual({
            contractType: 'DIGITMATCH',
            barrier: 6,
            actionLabel: 'Trade Match 6',
        });
    });

    it('buys Differs on the shared digit', () => {
        expect(sameDigitSignal(matched, 'DIFF')).toEqual({
            contractType: 'DIGITDIFF',
            barrier: 6,
            actionLabel: 'Trade Differs 6',
        });
    });

    it('offers exactly the two directions, both fixed before the bot runs', () => {
        // No "ask me per signal" third option: an unattended scanner cannot wait
        // for a click, so that choice would mean a bot that never trades.
        const choices: SameDigitContractChoice[] = ['MATCH', 'DIFF'];
        expect(choices.map(c => sameDigitSignal(matched, c)?.contractType)).toEqual([
            'DIGITMATCH',
            'DIGITDIFF',
        ]);
    });

    it('has no signal to trade without an agreement', () => {
        const noMatch = evaluateCrossMarketAgreement({ ...makeBoard({ A: 1, B: 2, C: 3 }), required: 3 });
        expect(sameDigitSignal(noMatch, 'MATCH')).toBeNull();
        expect(sameDigitSignal(noMatch, 'DIFF')).toBeNull();
    });
});
