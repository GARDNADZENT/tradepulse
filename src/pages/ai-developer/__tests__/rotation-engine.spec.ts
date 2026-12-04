import PurchaseMixin from '@/external/bot-skeleton/services/tradeEngine/trade/Purchase';
import { specProblem, validateSpec } from '../ai-strategy-validation';

/**
 * Market rotation used to move `tradeOptions.symbol` without moving the bot's
 * tick feed, so after the first market change the engine kept pacing on the old
 * market. These tests pin the re-subscription and the validated market list.
 */
const baseSpec = {
    name: 'All Markets',
    symbol: '1HZ10V',
    contractType: 'DIGITOVER',
    barrier: 2,
    recoveryBarrier: 2,
    durationTicks: 1,
    baseStake: 2,
    martingaleMultiplier: 1.5,
    takeProfit: 10,
    stopLoss: 25,
    entryFilter: 'INSTANT',
    entryDigit: 0,
    virtualHook: null,
};

const makeEngine = (symbol = '1HZ10V') => {
    class BaseEngine {
        symbol = symbol;
        tradeOptions: any = { symbol, duration: 1, duration_unit: 't', amount: 2, currency: 'USD' };
        watchTicks = jest.fn().mockResolvedValue(undefined);
    }
    return new (PurchaseMixin(BaseEngine as any))() as any;
};

describe('AI Developer market rotation', () => {
    it('moves the tick feed to the rotated market instead of only the trade options', () => {
        const engine = makeEngine();
        engine.setMarketRotation({ enabled: true, everyTrades: 1, markets: ['1HZ10V', '1HZ25V', 'JD10'] });
        engine.applyMarketRotation();
        expect(engine.tradeOptions.symbol).toBe('1HZ10V');
        expect(engine.watchTicks).not.toHaveBeenCalled();

        engine.applyMarketRotation();
        expect(engine.tradeOptions.symbol).toBe('1HZ25V');
        expect(engine.watchTicks).toHaveBeenCalledWith('1HZ25V');
    });

    it('does not re-subscribe while the same market keeps repeating', () => {
        const engine = makeEngine();
        engine.setMarketRotation({ enabled: true, everyTrades: 2, markets: ['1HZ10V', 'JD100'] });
        engine.applyMarketRotation();
        engine.applyMarketRotation();
        expect(engine.tradeOptions.symbol).toBe('1HZ10V');
        expect(engine.watchTicks).not.toHaveBeenCalled();

        engine.applyMarketRotation();
        expect(engine.tradeOptions.symbol).toBe('JD100');
        expect(engine.watchTicks).toHaveBeenCalledTimes(1);
    });

    it('still buys the rotated market when the tick feed cannot be moved', () => {
        const engine = makeEngine();
        engine.watchTicks = jest.fn().mockRejectedValue(new Error('subscription failed'));
        engine.setMarketRotation({ enabled: true, everyTrades: 1, markets: ['1HZ10V', 'JD100'] });
        expect(() => engine.applyMarketRotation()).not.toThrow();
        expect(() => engine.applyMarketRotation()).not.toThrow();
        expect(engine.tradeOptions.symbol).toBe('JD100');
    });

    it('leaves a single-market bot alone', () => {
        const engine = makeEngine();
        engine.setMarketRotation({ enabled: false, markets: ['1HZ10V', 'JD10'] });
        engine.applyMarketRotation();
        expect(engine.tradeOptions.symbol).toBe('1HZ10V');
        expect(engine.watchTicks).not.toHaveBeenCalled();
    });
});

describe('AI Developer supported markets', () => {
    it('accepts every Volatility (1s) and every Jump index', () => {
        const markets = ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V', 'JD10', 'JD25', 'JD50', 'JD75', 'JD100', 'JD150', 'JD200'];
        for (const symbol of markets) {
            expect(specProblem({ ...baseSpec, symbol })).toBeNull();
        }
    });

    it('maps "901s" to Volatility 90 (1s) rather than Step Index', () => {
        expect(validateSpec({ ...baseSpec, symbol: '1HZ90V' })).toBe(true);
        expect(specProblem({ ...baseSpec, symbol: 'STPRNG' })).toContain('symbol must be one of');
    });

    it('rejects the R_ indices that were removed from the supported list', () => {
        for (const symbol of ['R_10', 'R_25', 'R_50', 'R_75', 'R_100']) {
            expect(specProblem({ ...baseSpec, symbol })).toContain('symbol must be one of');
        }
    });

    it('rotates through the whole supported family in one spec', () => {
        const markets = ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V', 'JD10', 'JD25', 'JD50', 'JD75', 'JD100', 'JD150'];
        expect(specProblem({ ...baseSpec, marketRotation: { everyTrades: 1, markets } })).toBeNull();
        // The rotation may hold at most 12 markets, so the 13th has to be dropped.
        expect(specProblem({ ...baseSpec, marketRotation: { everyTrades: 1, markets: [...markets, 'JD200'] } }))
            .toContain('between 2 and 12 markets');
    });

    it('still refuses a rotation that does not start at the strategy symbol', () => {
        expect(specProblem({ ...baseSpec, marketRotation: { everyTrades: 1, markets: ['JD10', '1HZ10V'] } }))
            .toContain('must start with the strategy symbol');
    });
});
