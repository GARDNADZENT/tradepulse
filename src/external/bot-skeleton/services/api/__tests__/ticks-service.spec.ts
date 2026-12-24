import TicksService from '../ticks_service';

const mockSend = jest.fn();

jest.mock('../api-base', () => ({
    api_base: {
        api: {
            send: (...args: any[]) => mockSend(...args),
            onMessage: () => ({ subscribe: () => ({ unsubscribe: jest.fn() }) }),
        },
        pip_sizes: {},
        pushSubscription: jest.fn(),
    },
}));

jest.mock('../../../utils/observer', () => ({ observer: { emit: jest.fn() } }));
jest.mock('../../tradeEngine/utils/helpers', () => ({
    doUntilDone: (request: () => Promise<any>) => request(),
    getUUID: () => 'test-tick-listener',
}));

describe('TicksService history requests', () => {
    beforeEach(() => mockSend.mockReset());

    it('returns cached ticks without issuing another ticks_history subscription', async () => {
        const service = new TicksService();
        const cached = [{ epoch: 100, quote: 100.25 }];
        service.ticks = service.ticks.set('1HZ25V', cached);

        await expect(service.request({ symbol: '1HZ25V' })).resolves.toEqual(cached);
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('recovers AlreadySubscribed with one non-subscribing history read instead of retrying', async () => {
        mockSend
            .mockRejectedValueOnce({ error: { code: 'AlreadySubscribed' } })
            .mockResolvedValueOnce({ history: { times: [100, 101], prices: [100.25, 100.26] } });
        const service = new TicksService();

        await expect(service.request({ symbol: '1HZ25V' })).resolves.toEqual([
            { epoch: 100, quote: 100.25 },
            { epoch: 101, quote: 100.26 },
        ]);
        expect(mockSend).toHaveBeenCalledTimes(2);
        expect(mockSend.mock.calls[0][0]).toMatchObject({ ticks_history: '1HZ25V', subscribe: 1 });
        expect(mockSend.mock.calls[1][0]).toMatchObject({ ticks_history: '1HZ25V' });
        expect(mockSend.mock.calls[1][0]).not.toHaveProperty('subscribe');
    });
});
