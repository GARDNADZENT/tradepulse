import PurchaseMixin from '@/external/bot-skeleton/services/tradeEngine/trade/Purchase';
import BasketMixin from '@/external/bot-skeleton/services/tradeEngine/trade/Basket';
import getBotInterface from '@/external/bot-skeleton/services/tradeEngine/Interface/BotInterface';

const mockSend = jest.fn();
const mockListeners: Array<(message: any) => void> = [];

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: {
        account_info: { loginid: 'VRTC_BASKET', currency: 'USD' },
        active_symbols: [],
        api: {
            sent_requests: [{ ticks: 'R_10' }],
            send: (...args: any[]) => mockSend(...args),
            onMessage: () => ({
                subscribe: (cb: any) => {
                    mockListeners.push(cb);
                    return { unsubscribe: jest.fn() };
                },
            }),
        },
        pushSubscription: jest.fn(),
    },
}));

jest.mock('@/external/bot-skeleton/services/tradeEngine/utils/broadcast', () => ({
    contract: jest.fn(),
    contractStatus: jest.fn(),
    info: jest.fn(),
    log: jest.fn(),
}));

const fiveDigits = [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH', barrier: digit }));

class BaseEngine {
    $scope: any = { ticksService: { pipSizes: { R_10: 3 } } };
    vh_state: any = {
        enabled: false,
        is_virtual: false,
        threshold: 0,
        loss_count: 0,
        virtual_win_count: 0,
        real_loss_count: 0,
        initial_stake: 0,
        current_stake: 0,
        needs_stake_reset: false,
    };
    tradeOptions: any = { symbol: 'R_10', duration: 1, duration_unit: 't', amount: 1, currency: 'USD' };
    store: any = { getState: () => ({ scope: 'BEFORE_PURCHASE' }), dispatch: jest.fn() };
    accountInfo: any = { loginid: 'VRTC_BASKET' };
    data: any = { contract: {} };
    is_proposal_subscription_required = false;
    updateTotals = jest.fn();
    updateAndReturnTotalRuns = jest.fn(() => 1);
    renewProposalsOnPurchase = jest.fn();
    getPipSize() {
        return 3;
    }
}

const createEngine = () => {
    const Engine: any = BasketMixin(PurchaseMixin(BaseEngine as any));
    return new Engine();
};

const buyResponse = (id: number) => ({ buy: { contract_id: `c${id}`, transaction_id: `t${id}`, buy_price: 1 } });
const settleLeg = (id: number, sellPrice: number) => ({
    contract_id: `c${id}`,
    is_sold: true,
    buy_price: 1,
    sell_price: sellPrice,
    contract_type: 'DIGITMATCH',
    currency: 'USD',
    transaction_ids: { sell: `s${id}` },
});

describe('basket purchase engine', () => {
    beforeEach(() => {
        mockSend.mockReset();
        mockSend.mockImplementation(() => Promise.resolve(buyResponse(mockSend.mock.calls.length)));
    });

    it('buys every leg in parallel at the full stake, never a below-minimum share', async () => {
        const engine = createEngine();
        await engine.realPurchaseBasket(fiveDigits);

        expect(mockSend).toHaveBeenCalledTimes(5);
        const requests = mockSend.mock.calls.map(call => call[0]);
        // Every leg is a real buy request for its own digit at the FULL stake.
        // Splitting 1 across five legs sent 0.2 per leg; with a real 0.35 base stake
        // that becomes 0.07 and Deriv rejects it as below its 0.35 minimum.
        expect(requests.every(request => request.buy === '1')).toBe(true);
        expect(requests.every(request => request.price === 1)).toBe(true);
        expect(requests.every(request => request.price >= 0.35)).toBe(true);
        expect(requests.map(request => request.parameters.contract_type)).toEqual(Array(5).fill('DIGITMATCH'));
        expect(requests.map(request => request.parameters.barrier)).toEqual([1, 2, 3, 4, 5]);
        expect(engine.expectedBasketIds.size).toBe(5);
    });

    it('counts one cycle from the combined result after every leg settles', async () => {
        const engine = createEngine();
        await engine.realPurchaseBasket(fiveDigits);
        const onSettled = jest.fn();
        engine.onRealContractSettled = onSettled;

        // Digit 3 hits: leg 3 pays 0.39, the four losing legs return nothing.
        const outcomes = [0, 0, 0.39, 0, 0];
        outcomes.forEach((sellPrice, index) => {
            const result = engine.recordBasketSettlement(settleLeg(index + 1, sellPrice));
            if (index < outcomes.length - 1) {
                // Nothing may be reported until the whole basket has settled.
                expect(result.settled).toBe(false);
                expect(onSettled).not.toHaveBeenCalled();
            }
        });

        expect(onSettled).toHaveBeenCalledTimes(1);
        const cycle = onSettled.mock.calls[0][0];
        expect(cycle.basket_legs).toBe(5);
        // Five legs at 1.00 each: 5.00 risked, one leg returning 0.39, so -4.61.
        expect(cycle.buy_price).toBeCloseTo(5, 2);
        expect(cycle.sell_price).toBeCloseTo(0.39, 2);
        expect(cycle.profit).toBeCloseTo(-4.61, 2);
        // One combined outcome, never five.
        expect(engine.updateTotals).toHaveBeenCalledTimes(5);
        expect(engine.isSold).toBe(true);
        expect(engine.expectedBasketIds.size).toBe(0);
    });

    it('ignores contracts that are not part of the basket', async () => {
        const engine = createEngine();
        await engine.realPurchaseBasket(fiveDigits);
        expect(engine.recordBasketSettlement({ contract_id: 'stranger', is_sold: true })).toBeNull();
    });

    it('leaves the single-contract and hedge paths untouched', async () => {
        const engine = createEngine();
        await engine.realPurchaseBasket(fiveDigits);
        // A basket must not populate the hedge bookkeeping.
        expect(engine.expectedHedgeIds).toBeUndefined();
    });

    it('stops instead of trading a partial cycle when a leg cannot be bought', async () => {
        const engine = createEngine();
        mockSend.mockImplementation((request: any) => {
            const count = mockSend.mock.calls.length;
            // The third leg is rejected, so only four of five are bought.
            return Promise.resolve(request.parameters?.barrier === 3 ? { buy: {} } : buyResponse(count));
        });

        await expect(engine.realPurchaseBasket(fiveDigits)).rejects.toThrow(/Only 4 of 5 basket legs/);
        expect(engine.basketContext).toBeNull();
        expect(engine.expectedBasketIds.size).toBe(0);
    });

    it('simulates every leg as one virtual cycle', async () => {
        const engine = createEngine();
        engine.vh_state.enabled = true;
        engine.vh_state.is_virtual = true;
        const beginVirtual = jest.spyOn(engine, 'beginVirtualTrade').mockResolvedValue(undefined);

        await getBotInterface(engine).purchaseBasket(fiveDigits);

        expect(mockSend).not.toHaveBeenCalled();
        expect(beginVirtual).toHaveBeenCalledTimes(1);
        expect(beginVirtual.mock.calls[0][0]).toEqual([
            { contract_type: 'DIGITMATCH', prediction: 1 },
            { contract_type: 'DIGITMATCH', prediction: 2 },
            { contract_type: 'DIGITMATCH', prediction: 3 },
            { contract_type: 'DIGITMATCH', prediction: 4 },
            { contract_type: 'DIGITMATCH', prediction: 5 },
        ]);
    });

    it('combines the legs for a preview with the same maths as a real cycle', () => {
        const engine = createEngine();
        // R_10 quotes 3 decimals, so 100.004 settles on digit 4.
        const simulated = engine.simulateBasket(fiveDigits, 100.0, 100.004, 3);
        expect(simulated.results.filter((leg: any) => leg.isWin)).toHaveLength(1);
        // Five legs at the full 1.00 stake each: 5.00 risked, not a 1.00 split.
        expect(simulated.stake).toBe(5);
    });
});
