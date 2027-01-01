const handler = require('../telegram');

const responseMock = () => {
    const response = {
        statusCode: 200,
        headers: {},
        body: null,
        status(code) { this.statusCode = code; return this; },
        setHeader(key, value) { this.headers[key] = value; return this; },
        json(body) { this.body = body; return this; },
    };
    return response;
};

const requestMock = (method, body) => ({
    method,
    body,
    headers: {
        host: 'tradepulse.example',
        origin: 'https://tradepulse.example',
        'content-type': 'application/json',
        'x-forwarded-for': '192.0.2.10',
    },
    socket: { remoteAddress: '192.0.2.10' },
});

const telegramResponse = result => ({
    ok: true,
    json: async () => ({ ok: true, result }),
});

describe('Telegram serverless API', () => {
    const originalToken = process.env.TELEGRAM_BOT_TOKEN;

    beforeEach(() => {
        process.env.TELEGRAM_BOT_TOKEN = 'test-telegram-token';
        global.fetch = jest.fn();
    });

    afterAll(() => {
        if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = originalToken;
    });

    it('reports a verified bot without returning its configured secret', async () => {
        global.fetch.mockResolvedValue(telegramResponse({ id: 10, first_name: 'Trader Bot', username: 'TraderBot' }));
        const res = responseMock();

        await handler(requestMock('GET'), res);

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({ configured: true, bot: { username: '@TraderBot', name: 'Trader Bot' } });
        expect(JSON.stringify(res.body)).not.toContain(process.env.TELEGRAM_BOT_TOKEN);
    });

    it('discovers only chats returned by the bot update feed', async () => {
        global.fetch.mockResolvedValue(telegramResponse([
            { update_id: 1, message: { chat: { id: 123456, type: 'private', first_name: 'Ada', username: 'ada' } } },
            { update_id: 2, message: { chat: { id: 123456, type: 'private', first_name: 'Ada', username: 'ada' } } },
        ]));
        const res = responseMock();

        await handler(requestMock('POST', { action: 'discover' }), res);

        expect(res.body.chats).toEqual([{ chatId: '123456', title: 'Ada', username: '@ada' }]);
    });

    it('sends the connection test only after confirming the selected chat', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 123456, type: 'private', first_name: 'Ada', username: 'ada' }))
            .mockResolvedValueOnce(telegramResponse({ message_id: 8 }));
        const res = responseMock();

        await handler(requestMock('POST', { action: 'connect', chatId: '123456' }), res);

        expect(res.body).toEqual({ connected: true, chat: { chatId: '123456', title: 'Ada', username: '@ada' } });
        const [, options] = global.fetch.mock.calls[1];
        expect(JSON.parse(options.body).text).toMatch(/trade settlement alerts are enabled/i);
    });

    it('formats trade-settlement alerts from validated fields, not arbitrary message text', async () => {
        global.fetch.mockResolvedValue(telegramResponse({ message_id: 9 }));
        const res = responseMock();

        await handler(requestMock('POST', {
            action: 'trade-settled', chatId: '123456', strategy: 'Even Odd', market: 'Volatility 10',
            contract: 'DIGITEVEN', profit: 1.25, currency: 'USD', message: 'ignored user content',
        }), res);

        expect(res.body).toEqual({ sent: true });
        const [, options] = global.fetch.mock.calls[0];
        const payload = JSON.parse(options.body);
        expect(payload.text).toContain('Even Odd');
        expect(payload.text).toContain('Result: +1.25 USD');
        expect(payload.text).not.toContain('ignored user content');
    });

    it('rejects requests from another origin before contacting Telegram', async () => {
        const req = requestMock('POST', { action: 'connect', chatId: '123456' });
        req.headers.origin = 'https://other.example';
        const res = responseMock();

        await handler(req, res);

        expect(res.statusCode).toBe(403);
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
