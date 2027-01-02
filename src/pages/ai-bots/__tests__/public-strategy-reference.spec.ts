import { evaluatePublicStrategy, PUBLIC_STRATEGIES } from '../public-strategy-reference';
import { RISK_MANAGER_AI_BOTS } from '../ai-bot-presets';

const makeTicks = (digits: number[]) => digits.map((price, index) => ({ t: index + 1, price }));
const evaluate = (botId: Parameters<typeof evaluatePublicStrategy>[0]['botId'], digits: number[]) =>
    evaluatePublicStrategy({ botId, rawTicks: makeTicks(digits), pipSize: 0 });
const evaluatePrices = (botId: Parameters<typeof evaluatePublicStrategy>[0]['botId'], prices: number[], pipSize = 1) =>
    evaluatePublicStrategy({ botId, rawTicks: makeTicks(prices), pipSize });

describe('published strategy reference catalog', () => {
    it('adds all twelve strategies to the executable AI Scanner catalog with fixed analysis windows', () => {
        expect(PUBLIC_STRATEGIES).toHaveLength(12);
        for (const strategy of PUBLIC_STRATEGIES) {
            expect(RISK_MANAGER_AI_BOTS.find(bot => bot.id === strategy.id)).toMatchObject({
                title: strategy.title,
                supportsOptionalRecovery: true,
                hasRecovery: false,
                analysisTicks: strategy.analysisTicks,
            });
            expect(strategy.implementationNotes).toMatch(/High risk/);
            expect(strategy.implementationNotes).toMatch(/one open contract at a time/);
            if (strategy.id === 'extreme-digit-reversal') {
                expect(strategy.implementationNotes).toMatch(/1.2 times the base stake/);
                expect(strategy.implementationNotes).toMatch(/doubles the previous recovery stake/);
                expect(strategy.implementationNotes).toMatch(/configured session stop-loss/);
            } else {
                expect(strategy.implementationNotes).toMatch(/2 account-currency-unit net loss cap per cycle/);
                expect(strategy.implementationNotes).toMatch(/15-minute pause after 3 losing cycles/);
            }
            expect(strategy.implementationNotes).not.toMatch(/5 fresh ticks|60 seconds/);
        }
    });

    it('requires three extreme digits and maps low/high runs to Over 1/Under 8', () => {
        expect(evaluate('extreme-digit-reversal', [...Array(47).fill(5), 0, 1, 0])).toMatchObject({
            matched: true, contractType: 'DIGITOVER', barrier: 1,
        });
        expect(evaluate('extreme-digit-reversal', [...Array(47).fill(5), 8, 9, 8])).toMatchObject({
            matched: true, contractType: 'DIGITUNDER', barrier: 8,
        });
    });

    it('requires a 25% frequency imbalance and two-tick confirmation', () => {
        expect(evaluate('digit-frequency-imbalance', [...Array(25).fill(0), ...Array(73).fill(5), 1, 0])).toMatchObject({
            matched: true, contractType: 'DIGITOVER', barrier: 1,
        });
        expect(evaluate('digit-frequency-imbalance', [...Array(25).fill(8), ...Array(73).fill(5), 8, 9])).toMatchObject({
            matched: true, contractType: 'DIGITUNDER', barrier: 8,
        });
    });

    it('requires five consecutive alternations and blocks intervening digits', () => {
        expect(evaluate('alternating-digit-pattern', [...Array(54).fill(5), 0, 7, 1, 8, 2, 9])).toMatchObject({
            matched: true, contractType: 'DIGITUNDER', barrier: 7,
        });
        expect(evaluate('alternating-digit-pattern', [...Array(54).fill(5), 0, 7, 4, 8, 2, 9]).matched).toBe(false);
    });

    it('does not guess the missing extreme-digit direction for digit momentum exhaustion', () => {
        const prices = [
            ...Array(19).fill(105),
            ...Array.from({ length: 15 }, (_, index) => index % 2 ? 110 : 100),
            100, 101, 100, 101, 100, 101,
        ];
        expect(evaluatePrices('digit-momentum-exhaustion', prices, 0)).toMatchObject({
            matched: false, subLabel: expect.stringContaining('No order'),
        });
    });

    it('does not infer a winning-digit group or contract direction for multi-window consensus', () => {
        expect(evaluate('multi-window-digit-consensus', [...Array(98).fill(0), 0, 1])).toMatchObject({
            matched: false, subLabel: expect.stringContaining('No order'),
        });
    });

    it('does not infer an EMA/RSI/digit setup-to-contract mapping for trend confluence', () => {
        const prices = [100.7];
        for (let index = 0; index < 149; index++) {
            prices.push(Number((prices.at(-1)! + [0.1, 0.1, 0.1, -0.1, -0.1][index % 5]).toFixed(1)));
        }
        expect(prices.slice(-2)).toEqual([103.9, 103.8]);
        expect(evaluatePrices('trend-ema-confluence', prices)).toMatchObject({
            matched: false, subLabel: expect.stringContaining('No order'),
        });
    });

    it('requires movement compression and an extreme cluster for volatility breakout', () => {
        const highVolatility = Array.from({ length: 80 }, (_, index) => index % 2 ? 110 : 100);
        const quietCluster = Array.from({ length: 21 }, (_, index) => 100 + (index % 3));
        expect(evaluatePrices('volatility-compression-breakout', [...highVolatility, ...quietCluster], 0)).toMatchObject({
            matched: true, contractType: 'DIGITOVER', barrier: 2,
        });
    });

    it('requires a new lower-channel excursion with low digits for mean reversion', () => {
        expect(evaluatePrices('mean-reversion-channel', [...Array(99).fill(100), 70], 0)).toMatchObject({
            matched: true, contractType: 'DIGITOVER', barrier: 1,
        });
    });

    it('trades the specified stable extreme regime on the initial leg', () => {
        const stable = [...Array.from({ length: 100 }, (_, i) => i % 2), ...Array.from({ length: 100 }, (_, i) => i % 2)];
        expect(evaluate('statistical-regime-switcher', stable)).toMatchObject({
            matched: true, contractType: 'DIGITOVER', barrier: 2,
        });
    });

    it('collects only post-loss fresh ticks for optional recovery', () => {
        const recoveryTicks = makeTicks([2, 3, 4, 3, 6, ...Array(15).fill(3)]);
        expect(evaluatePublicStrategy({
            botId: 'extreme-digit-reversal',
            rawTicks: makeTicks([...Array(100).fill(8), ...recoveryTicks.map(t => t.price)]),
            pipSize: 0,
            inRecovery: true,
            recoveryTicks,
        })).toMatchObject({ matched: true, contractType: 'DIGITODD' });
        expect(evaluatePublicStrategy({
            botId: 'extreme-digit-reversal', rawTicks: [], pipSize: 0, inRecovery: true, recoveryTicks: recoveryTicks.slice(0, 19),
        })).toMatchObject({ matched: false, subLabel: expect.stringContaining('waiting for 20 fresh ticks') });
        expect(evaluatePublicStrategy({
            botId: 'extreme-digit-reversal', rawTicks: [], pipSize: 0, inRecovery: true, recoveryTicks,
        })).toMatchObject({ matched: true, contractType: 'DIGITODD' });
    });

    it.each(['digit-transition-matrix', 'cross-market-opportunity-scanner', 'adaptive-ensemble-strategy'] as const)(
        '%s never orders without live quote and held-out validation',
        botId => {
            const result = evaluate(botId, [...Array.from({ length: 500 }, (_, i) => i % 10)]);
            expect(result.matched).toBe(false);
            expect(result.subLabel).toMatch(/Waiting for validation/);
        }
    );
});
