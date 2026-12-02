import { basketTotalStake, combineBasketLegs, describeBasket, normaliseBasketLegs, perLegStake } from '../basket';

/**
 * A basket is the feature the user asked for: trade 5 selected digits at once.
 * These tests pin the money maths, because the cycle result drives martingale,
 * take profit / stop loss and the virtual hook.
 */
describe('selected-digit basket maths', () => {
    const fiveMatches = [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH' as const, barrier: digit }));

    it('stakes every leg the full amount, because the exchange rejects a split', () => {
        // Deriv's minimum order is 0.35, so 0.35 over five legs cannot become 0.07 each:
        // the purchase fails with "Please enter a stake amount that's at least 0.35".
        expect(perLegStake(0.35, 5)).toBe(0.35);
        expect(perLegStake(1, 5)).toBe(1);
        expect(perLegStake(10, 3)).toBe(10);
        // A 5-leg basket at 0.35 risks 1.75 per cycle.
        expect(basketTotalStake(0.35, 5)).toBe(1.75);
        expect(basketTotalStake(1, 0)).toBe(1);
        expect(perLegStake(undefined as any, 2)).toBe(0);
    });

    it('never produces a leg below the 0.35 exchange minimum', () => {
        const minimum = 0.35;
        [2, 3, 4, 5].forEach(legs => expect(perLegStake(minimum, legs)).toBeGreaterThanOrEqual(minimum));
    });

    it('wins only the leg whose digit matches, and loses the rest', () => {
        const result = combineBasketLegs(fiveMatches, 0.2, 100.0, 100.03);
        const winners = result.results.filter(leg => leg.isWin);
        expect(winners).toHaveLength(1);
        expect(winners[0]).toMatchObject({ contractType: 'DIGITMATCH', barrier: 3 });
        // 0.19 won on one leg, 0.20 lost on each of the other four.
        expect(result.profit).toBeCloseTo(0.19 - 0.8, 2);
        expect(result.stake).toBe(1);
        expect(result.lastDigit).toBe(3);
        expect(result.isWin).toBe(false);
    });

    it('counts a cycle as a win only when the combined result is positive', () => {
        // One winning leg at 0.5 stake pays 1.95 × 0.5 = 0.975, a 0.475 profit.
        // The cycle result is reported to cents (0.47), so a single winning leg still
        // counts as a positive cycle and martingale resets.
        const legs = [{ contractType: 'DIGITMATCH' as const, barrier: 2 }];
        const result = combineBasketLegs(legs, 0.5, 100.0, 100.02);
        expect(result.profit).toBe(0.47);
        expect(result.isWin).toBe(true);
        expect(result.isWin).toBe(true);
    });

    it('loses every leg when the digit is outside the basket', () => {
        const result = combineBasketLegs(fiveMatches, 0.2, 100.0, 100.09);
        expect(result.results.every(leg => !leg.isWin)).toBe(true);
        expect(result.profit).toBe(-1);
        expect(result.payout).toBe(0);
        expect(result.isWin).toBe(false);
    });

    it('evaluates Differs legs from the same exit digit', () => {
        const legs = [
            { contractType: 'DIGITDIFF' as const, barrier: 3 },
            { contractType: 'DIGITDIFF' as const, barrier: 4 },
        ];
        const result = combineBasketLegs(legs, 0.5, 100.0, 100.09);
        expect(result.results.every(leg => leg.isWin)).toBe(true);
        // Both legs win, so the basket nets a profit on any digit other than 3 or 4.
        expect(result.profit).toBeCloseTo(0.95, 2);
        expect(result.isWin).toBe(true);
    });

    it('derives the digit from the rounded exit spot, not the raw float', () => {
        // 100.099 must settle on digit 0 (100.10), never on a float artefact.
        const result = combineBasketLegs([{ contractType: 'DIGITMATCH' as const, barrier: 0 }], 1, 100.0, 100.099);
        expect(result.exitSpot).toBe('100.10');
        expect(result.results[0].isWin).toBe(true);
    });

    describe('leg validation', () => {
        it('accepts 2 to 5 unique Match/Differs legs within five legs', () => {
            expect(normaliseBasketLegs([{ contractType: 'DIGITMATCH', barrier: 1 }]).problem).toMatch(/at least 2/);
            expect(normaliseBasketLegs(fiveMatches).legs).toHaveLength(5);
            expect(
                normaliseBasketLegs([
                    { contractType: 'DIGITMATCH', barrier: 1 },
                    { contractType: 'DIGITMATCH', barrier: 2 },
                    { contractType: 'DIGITMATCH', barrier: 3 },
                    { contractType: 'DIGITMATCH', barrier: 4 },
                    { contractType: 'DIGITMATCH', barrier: 5 },
                    { contractType: 'DIGITMATCH', barrier: 6 },
                ]).problem
            ).toMatch(/at most 5 legs/);
        });

        it('rejects duplicate legs, unsupported contracts and bad digits', () => {
            expect(
                normaliseBasketLegs([
                    { contractType: 'DIGITMATCH', barrier: 2 },
                    { contractType: 'DIGITMATCH', barrier: 2 },
                ]).problem
            ).toMatch(/repeats/);
            expect(
                normaliseBasketLegs([
                    { contractType: 'DIGITOVER', barrier: 2 },
                    { contractType: 'DIGITMATCH', barrier: 3 },
                ]).problem
            ).toMatch(/contractType/);
            expect(
                normaliseBasketLegs([
                    { contractType: 'DIGITMATCH', barrier: 12 },
                    { contractType: 'DIGITMATCH', barrier: 3 },
                ]).problem
            ).toMatch(/0 to 9/);
        });

        it('omits the basket when the user did not ask for one', () => {
            expect(normaliseBasketLegs(undefined).legs).toBeNull();
            expect(normaliseBasketLegs(null).legs).toBeNull();
        });
    });

    it('describes the basket in the trader’s words', () => {
        const described = describeBasket(fiveMatches);
        expect(described.count).toBe(5);
        expect(described.label).toBe('Matches 1 + Matches 2 + Matches 3 + Matches 4 + Matches 5');
    });

    describe('basket intent detection (server-side)', () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { basketIntent, basketIntentProblem } = require('../ai-strategy-validation');
        const says = (content: string) => basketIntent([{ role: 'user', content }]);
        const specFor = (basket?: unknown) => ({ basket });

        it('recognises the phrasings a trader actually uses', () => {
            [
                'go 5 legs on R_10',
                'trade 5 digits at once',
                'trade five digits at once',
                'digits 1,2,3,4,5',
                'match 1 2 3 4 5',
                'basket of five digits',
                'Build a 5-leg DIGITMATCH basket on R_10',
                'matches on 1,2,3',
            ].forEach(phrase => expect(says(phrase)).toBe(true));
        });

        it('does not mistake ordinary numbers for a basket', () => {
            ['5 ticks please', 'stake 0.35, tp 2.5', 'use 3 ticks duration', 'martingale 2'].forEach(phrase =>
                expect(says(phrase)).toBe(false)
            );
        });

        it('only demands legs when the conversation asked for several digits', () => {
            expect(basketIntentProblem(specFor(undefined), true)).toMatch(/basket must list 2-5 legs/);
            expect(basketIntentProblem(specFor([{ contractType: 'DIGITMATCH', barrier: 1 }]), true)).toBeNull();
            expect(basketIntentProblem(specFor(undefined), false)).toBeNull();
            expect(basketIntentProblem(null, true)).toBeNull();
        });
    });

    describe('confirmation and spec-announcement detection', () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { confirms, announcesSpec, awaitingSpec } = require('../ai-strategy-validation');
        const user = (content: string) => ({ role: 'user', content });

        it('treats a plain agreement as a confirmation', () => {
            ['yes', 'Yes.', ' confirmed ', 'looks good', 'go ahead', 'please proceed', 'Correct!'].forEach(text =>
                expect(confirms(user(text))).toBe(true)
            );
        });

        it('does not treat a new instruction or a question as a confirmation', () => {
            ['1hz10v', 'no', 'yes but change the stake', 'which market?', 'stake 0.35'].forEach(text =>
                expect(confirms(user(text))).toBe(false)
            );
            expect(confirms({ role: 'assistant', content: 'yes' })).toBe(false);
            expect(awaitingSpec([])).toBe(false);
            expect(awaitingSpec([user('build me a bot'), { role: 'assistant', content: 'ok' }])).toBe(false);
        });

        it('recognises a finished-draft reply in both wordings', () => {
            [
                'Your 5-leg DIGITMATCH basket strategy is confirmed.',
                'Confirmed — the details are set.',
                'Here is the final spec for your basket:',
                'Done, your bot is ready.',
            ].forEach(text => expect(announcesSpec(text)).toBe(true));
            ['Which stake?', 'R_10 is not supported.', 'Summary above.'].forEach(text =>
                expect(announcesSpec(text)).toBe(false)
            );
        });
    });
});
