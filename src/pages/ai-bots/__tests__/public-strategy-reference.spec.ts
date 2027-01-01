import { evaluatePublicStrategy, PUBLIC_STRATEGIES } from '../public-strategy-reference';
import { RISK_MANAGER_AI_BOTS } from '../ai-bot-presets';

const makeTicks = (digits: number[]) => digits.map((price, index) => ({ t: index + 1, price }));
const evaluate = (botId: Parameters<typeof evaluatePublicStrategy>[0]['botId'], digits: number[]) =>
    evaluatePublicStrategy({ botId, rawTicks: makeTicks(digits), pipSize: 0 });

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

    it('requires stable low-entropy regime plus an extreme streak', () => {
        const stable = [...Array.from({ length: 100 }, (_, i) => i % 2), ...Array.from({ length: 100 }, (_, i) => i % 2)];
        expect(evaluate('statistical-regime-switcher', stable)).toMatchObject({
            matched: true, contractType: 'DIGITOVER', barrier: 2,
        });
    });

    it('collects only post-loss fresh ticks for optional recovery', () => {
        const recoveryTicks = makeTicks([...Array(17).fill(3), 2, 4, 6]);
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
