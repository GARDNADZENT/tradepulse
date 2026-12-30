import {
    evaluateAIScannerMarket,
    marketsForBot,
    rankDigits,
    RISK_MANAGER_AI_BOTS,
    TOP_DIGIT_MARKETS,
    topDigitMatchesSignal,
} from '../ai-bot-presets';

/**
 * Bot 10 counts a market's digits, ranks them, and buys Matches on the five
 * busiest. These tests pin what decides which five digits get bought: the window
 * boundary, the tie-break, and the refusal to trade on a window that is not yet
 * full.
 */
const tick = (digit: number, pipSize = 2) => ({ t: 1000, price: 100 + digit / Math.pow(10, pipSize) });
const prices = (digits: number[]) => digits.map(digit => tick(digit).price);

/** `counts[d]` copies of digit `d`, spelled out so the ranking is obvious. */
const repeat = (counts: number[]) =>
    counts.flatMap((count, digit) => new Array(count).fill(digit) as number[]);

describe('ranking digits by frequency', () => {
    it('puts the most frequent digit first and the rarest last', () => {
        // Digit 9 appears 10 times, digit 8 twice, digits 0-7 once each.
        const { ranking } = rankDigits(repeat([1, 1, 1, 1, 1, 1, 1, 1, 2, 10]), 1000);
        expect(ranking[0].digit).toBe(9);
        expect(ranking[0].count).toBe(10);
        expect(ranking[1].digit).toBe(8);
        expect(ranking[1].count).toBe(2);
        // The remaining eight are tied on one appearance, so they run 0..7 and the
        // LAST of them is 7 — the tie-break is ascending, not descending.
        expect(ranking.slice(2).map(entry => entry.digit)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    });

    it('always returns all ten digits, even ones that never appeared', () => {
        const { ranking } = rankDigits([0, 0, 0], 1000);
        expect(ranking).toHaveLength(10);
        expect(ranking.map(entry => entry.digit).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });

    it('breaks ties by the lower digit, so the same history always picks the same five', () => {
        // Every digit appears once: a tie across the board.
        const first = rankDigits([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 1000).ranking.map(e => e.digit);
        const second = rankDigits([9, 8, 7, 6, 5, 4, 3, 2, 1, 0], 1000).ranking.map(e => e.digit);
        expect(first).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        // Same counts in a different order must rank identically, not reshuffle.
        expect(second).toEqual(first);
    });

    it('counts only the requested window, ignoring older ticks', () => {
        // 20 copies of 7 first, then 10 ticks that are all 3s. A window of 10 sees
        // only the 3s, so 3 must lead.
        const digits = [...new Array(20).fill(7), ...new Array(10).fill(3)] as number[];
        const { ranking, windowUsed } = rankDigits(digits, 10);
        expect(windowUsed).toBe(10);
        expect(ranking[0]).toEqual({ digit: 3, count: 10, sharePercent: 100 });
        expect(ranking.find(entry => entry.digit === 7)?.count).toBe(0);
    });

    it('clamps a nonsensical window instead of throwing', () => {
        // Below the floor, above the ceiling, and a value that cannot be read at all.
        expect(rankDigits([1, 2, 3], 5).windowRequested).toBe(10);
        expect(rankDigits([1, 2, 3], 99999).windowRequested).toBe(1000);
        expect(rankDigits([1, 2, 3], Number.NaN).windowRequested).toBe(1000);
    });

    it('reports shares that add up to the window', () => {
        const { ranking, windowUsed } = rankDigits(repeat([5, 5]), 1000);
        expect(windowUsed).toBe(10);
        expect(ranking[0].sharePercent).toBe(50);
        expect(ranking[1].sharePercent).toBe(50);
    });
});

describe('the five-digit matches signal', () => {
    it('bets Matches on the top five digits, in rank order', () => {
        const signal = topDigitMatchesSignal({
            // 55 ticks total, so the window must be smaller than that.
            prices: prices(repeat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])),
            pipSize: 2,
            window: 50,
            legs: 5,
        });
        expect(signal).not.toBeNull();
        // This history is digits 0-9 repeated 1-10 times (55 ticks). The newest
        // tick — the last 9 — is excluded, so digits 8 and 9 both end on 9
        // appearances and the ascending tie-break puts 8 first. The rest follow
        // their true counts: 7 appears 8 times, 6 appears 7, 5 appears 6.
        expect(signal!.legs).toEqual([
            { contractType: 'DIGITMATCH', barrier: 8 },
            { contractType: 'DIGITMATCH', barrier: 9 },
            { contractType: 'DIGITMATCH', barrier: 7 },
            { contractType: 'DIGITMATCH', barrier: 6 },
            { contractType: 'DIGITMATCH', barrier: 5 },
        ]);
    });

    it('never offers Differs — every leg is a Match', () => {
        // 12 ticks, so a window of 10 can be filled.
        const signal = topDigitMatchesSignal({ prices: prices(repeat([4, 4, 4])), pipSize: 2, window: 10, legs: 5 })!;
        expect(signal.legs.every(leg => leg.contractType === 'DIGITMATCH')).toBe(true);
    });

    it('does not trade until the whole window is filled', () => {
        // A short history can look extreme; it must not qualify.
        expect(topDigitMatchesSignal({ prices: prices([9, 9, 9, 9]), pipSize: 2, window: 100, legs: 5 })).toBeNull();
    });

    it('needs one extra tick because the newest one is not counted', () => {
        const history = repeat([10, 10, 10, 10, 10, 10, 10, 10, 10, 10]); // 100 ticks
        // Exactly `window` ticks: not enough, because the newest is excluded.
        expect(topDigitMatchesSignal({ prices: prices(history), pipSize: 2, window: 100, legs: 5 })).toBeNull();
        // One more tick and it qualifies, counting the first 100 only.
        expect(
            topDigitMatchesSignal({ prices: prices([...history, 4]), pipSize: 2, window: 100, legs: 5 })
        ).not.toBeNull();
    });

    it('excludes the newest tick from the ranking', () => {
        // The window is 10 ticks of 1s, then a single 9 as the newest tick.
        const history = [...new Array(10).fill(1), 9] as number[];
        const signal = topDigitMatchesSignal({ prices: prices(history), pipSize: 2, window: 10, legs: 5 })!;
        // Digit 1 leads with the full window; the lone 9 is not counted at all.
        expect(signal.ranking.ranking[0].digit).toBe(1);
        expect(signal.ranking.ranking[0].count).toBe(10);
        expect(signal.ranking.ranking.find(entry => entry.digit === 9)?.count).toBe(0);
    });

    it('reads the last digit at the market\'s own pip size', () => {
        // At pipSize 3 the digit of 100.009 is 9, not 0.
        const signal = topDigitMatchesSignal({
            prices: new Array(10).fill(100.009).concat(100.111),
            pipSize: 3,
            window: 10,
            legs: 5,
        })!;
        expect(signal.legs[0].barrier).toBe(9);
    });

    it('clamps the selectable leg count to 5-7', () => {
        const base = { prices: prices(repeat([4, 4, 4])), pipSize: 2, window: 10 };
        expect(topDigitMatchesSignal({ ...base, legs: 1 })!.legs).toHaveLength(5);
        expect(topDigitMatchesSignal({ ...base, legs: 6 })!.legs).toHaveLength(6);
        expect(topDigitMatchesSignal({ ...base, legs: 7 })!.legs).toHaveLength(7);
        expect(topDigitMatchesSignal({ ...base, legs: 99 })!.legs).toHaveLength(7);
    });
});

describe('bot 10 on the scanner', () => {
    const evaluate = (digits: number[], entryCount = 100, pipSize = 2, matchDigitCount = 5) =>
        evaluateAIScannerMarket({
            botId: 'top-digit-matches',
            rawTicks: digits.map((digit, index) => ({ t: 1000 + index, price: tick(digit, pipSize).price })),
            pipSize,
            entryCount,
            matchDigitCount,
            inRecovery: false,
        });

    it('is card 10 with the volatility board', () => {
        const card = RISK_MANAGER_AI_BOTS.find(bot => bot.id === 'top-digit-matches');
        expect(card?.number).toBe('10');
        expect(card?.defaultEntryCount).toBe(120);
        expect(RISK_MANAGER_AI_BOTS).toHaveLength(10);
        expect(marketsForBot('top-digit-matches')).toBe(TOP_DIGIT_MARKETS);
        expect(TOP_DIGIT_MARKETS.length).toBe(11);
        expect(card?.hasRecovery).toBe(false);
    });

    it('shows the five chosen digits in the row', () => {
        // 101 ticks: 100 counted plus the newest one, which is excluded.
        const row = evaluate([...repeat([1, 1, 1, 1, 1, 1, 1, 1, 1, 91]), 4]);
        expect(row.matched).toBe(true);
        expect(row.legs).toHaveLength(5);
        expect(row.subLabel).toBe('Top 5: 9, 0, 1, 2, 3');
        expect(row.actionLabel).toBe('Trade Match ×5');
        // A basket is not a single contract: the single fields stay unset.
        expect(row.contractType).toBeUndefined();
    });

    it('evaluates the selected six or seven distinct Match digits', () => {
        const history = [...repeat([1, 1, 1, 1, 1, 1, 1, 1, 1, 91]), 4];
        const sixDigitRow = evaluate(history, 100, 2, 6);
        const sevenDigitRow = evaluate(history, 100, 2, 7);

        expect(sixDigitRow.legs).toHaveLength(6);
        expect(sixDigitRow.subLabel).toMatch(/^Top 6:/);
        expect(sixDigitRow.actionLabel).toBe('Trade Match ×6');
        expect(sevenDigitRow.legs).toHaveLength(7);
        expect(sevenDigitRow.subLabel).toMatch(/^Top 7:/);
        expect(sevenDigitRow.actionLabel).toBe('Trade Match ×7');
        expect(new Set(sevenDigitRow.legs?.map(leg => leg.barrier)).size).toBe(7);
    });

    it('keeps scanning while the window fills, and says how far along it is', () => {
        // 10 ticks: nine countable ones plus the newest, which is excluded.
        const row = evaluate(repeat([5, 5]), 100);
        expect(row.matched).toBe(false);
        expect(row.actionLabel).toBe('Scanning');
        expect(row.subLabel).toBe('Filling window · 9/100 ticks');
        expect(row.requiredCount).toBe(100);
    });

    it('uses the entry count as the window, clamped to the engine range', () => {
        expect(evaluate(repeat([1, 1]), 1).requiredCount).toBe(10);
        expect(evaluate(repeat([1, 1]), 5000).requiredCount).toBe(1000);
    });

    it('shows the newest five digits for context without letting them into the count', () => {
        // Window of 10 is all 2s; the newest five ticks are 9s.
        const history = [...new Array(10).fill(2), 9, 9, 9, 9, 9] as number[];
        const row = evaluate(history, 10);
        expect(row.recentDigits).toEqual([9, 9, 9, 9, 9]);
        expect(row.legs![0].barrier).toBe(2);
    });
});
