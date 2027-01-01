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

const telegramFailure = description => ({
    ok: true,
    json: async () => ({ ok: false, description }),
});

describe('Telegram serverless API', () => {
    const originalToken = process.env.TELEGRAM_BOT_TOKEN;
    const originalProductionUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL;

    beforeEach(() => {
        process.env.TELEGRAM_BOT_TOKEN = 'test-telegram-token';
        global.fetch = jest.fn();
    });

    afterAll(() => {
        if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = originalToken;
        if (originalProductionUrl === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
        else process.env.VERCEL_PROJECT_PRODUCTION_URL = originalProductionUrl;
    });

    it('reports a verified bot without returning its configured secret', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 10, first_name: 'Trader Bot', username: 'TraderBot' }))
            .mockResolvedValueOnce(telegramResponse({ url: '' }));
        const res = responseMock();

        await handler(requestMock('GET'), res);

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({
            configured: true,
            verified: true,
            webhookReady: false,
            bot: { username: '@TraderBot', name: 'Trader Bot' },
        });
        expect(JSON.stringify(res.body)).not.toContain(process.env.TELEGRAM_BOT_TOKEN);
    });

    it('allows same-origin browser GETs without an Origin header for bot status', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 10, first_name: 'Trader Bot', username: 'TraderBot' }))
            .mockResolvedValueOnce(telegramResponse({ url: '' }));
        const req = requestMock('GET');
        delete req.headers.origin;
        const res = responseMock();

        await handler(req, res);

        expect(res.statusCode).toBe(200);
        expect(res.body.verified).toBe(true);
    });

    it('prepares short-lived automatic chat detection without exposing the bot token', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 10, first_name: 'Trader Bot', username: 'TraderBot' }))
            .mockResolvedValueOnce(telegramResponse({ url: '' }))
            .mockResolvedValueOnce(telegramResponse(true));
        const res = responseMock();

        await handler(requestMock('POST', { action: 'setup-polling' }), res);

        expect(res.body).toEqual({ configured: true, verified: true, pollingReady: true, webhookReady: false });
        const [url, options] = global.fetch.mock.calls[2];
        expect(url).toContain('/deleteWebhook');
        expect(JSON.parse(options.body)).toEqual({ drop_pending_updates: false });
        expect(JSON.stringify(res.body)).not.toContain(process.env.TELEGRAM_BOT_TOKEN);
    });

    it('keeps an existing webhook online instead of taking over updates for polling', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 10, first_name: 'Trader Bot', username: 'TraderBot' }))
            .mockResolvedValueOnce(telegramResponse({ url: 'https://tradepulse.example/api/telegram-webhook' }));
        const res = responseMock();
        await handler(requestMock('POST', { action: 'setup-polling' }), res);
        expect(res.body).toMatchObject({ pollingReady: false, webhookReady: true });
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(global.fetch.mock.calls.some(([url]) => String(url).includes('/deleteWebhook'))).toBe(false);
    });

    it('installs the authenticated webhook after one-time chat discovery', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 10, first_name: 'Trader Bot', username: 'TraderBot' }))
            .mockResolvedValueOnce(telegramResponse(true));
        const res = responseMock();

        await handler(requestMock('POST', { action: 'setup-webhook' }), res);

        expect(res.body).toEqual({ configured: true, verified: true, webhookReady: true });
        const [url, options] = global.fetch.mock.calls[1];
        expect(url).toContain('/setWebhook');
        expect(JSON.parse(options.body)).toMatchObject({
            url: 'https://tradepulse.example/api/telegram-webhook',
            allowed_updates: ['message', 'callback_query'],
            drop_pending_updates: false,
        });
        expect(JSON.parse(options.body).secret_token).toHaveLength(64);
    });

    it('shows a rejected Telegram token as an actionable verification error', async () => {
        global.fetch.mockResolvedValue(telegramFailure('Unauthorized'));
        const res = responseMock();

        await handler(requestMock('GET'), res);

        expect(res.statusCode).toBe(200);
        expect(res.body).toMatchObject({
            configured: true,
            verified: false,
            error: expect.stringContaining('Telegram rejected this bot token'),
        });
    });

    it('detects only the private Telegram chat that starts the matching one-time link', async () => {
        const nonce = `tp${'a'.repeat(32)}`;
        global.fetch.mockResolvedValue(telegramResponse([
            { update_id: 8, message: { text: `/start tp${'b'.repeat(32)}`, chat: { id: 345678, type: 'private', first_name: 'Other' } } },
            { update_id: 9, message: { text: `/start ${nonce}`, chat: { id: 123456, type: 'private', first_name: 'Ada', username: 'ada' } } },
        ]));
        const res = responseMock();

        await handler(requestMock('POST', { action: 'discover', nonce }), res);

        expect(res.body).toEqual({ found: true, chat: { chatId: '123456', title: 'Ada', username: '@ada' } });
        const [, options] = global.fetch.mock.calls[0];
        expect(JSON.parse(options.body)).toEqual({ timeout: 0, allowed_updates: ['message'] });
    });

    it('requires an unguessable connection nonce for chat discovery', async () => {
        const res = responseMock();
        await handler(requestMock('POST', { action: 'discover' }), res);
        expect(res.statusCode).toBe(400);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('sends the connection test only after confirming the selected chat', async () => {
        global.fetch
            .mockResolvedValueOnce(telegramResponse({ id: 123456, type: 'private', first_name: 'Ada', username: 'ada' }))
            .mockResolvedValueOnce(telegramResponse({ message_id: 8 }));
        const res = responseMock();

        await handler(requestMock('POST', { action: 'connect', chatId: '123456' }), res);

        expect(res.body).toEqual({ connected: true, chat: { chatId: '123456', title: 'Ada', username: '@ada' } });
        const [, options] = global.fetch.mock.calls[1];
        expect(JSON.parse(options.body).text).toMatch(/contract purchase and settlement alerts are enabled/i);
    });

    it('formats purchase alerts with the strategy, contract terms, and win condition', async () => {
        global.fetch.mockResolvedValue(telegramResponse({ message_id: 9 }));
        const res = responseMock();

        await handler(requestMock('POST', {
            action: 'trade-purchased', chatId: '123456', strategy: 'Extreme Digit Reversal',
            market: 'Volatility 25 Index', contract: 'DIGITUNDER', barrier: 8, duration: 1,
            stake: 0.5, payout: 0.6, currency: 'USD', account: 'DEMO', contractId: '25848934059',
        }), res);

        expect(res.body).toEqual({ sent: true });
        const [, options] = global.fetch.mock.calls[0];
        const payload = JSON.parse(options.body);
        expect(payload.parse_mode).toBe('HTML');
        expect(payload.text).toContain('Contract purchased');
        expect(payload.text).toContain('Under 8 · 1 tick');
        expect(payload.text).toContain('strictly lower than 8');
        expect(payload.text).toContain('Stake <b>0.50 USD</b> · Payout <b>0.60 USD</b>');
        expect(payload.text).toContain('<code>25848934059</code>');
    });

    it('formats settlement alerts with outcome, exit digit, and the daily running summary', async () => {
        global.fetch.mockResolvedValue(telegramResponse({ message_id: 10 }));
        const res = responseMock();

        await handler(requestMock('POST', {
            action: 'trade-settled', chatId: '123456', strategy: 'Extreme Digit Reversal',
            market: 'Volatility 25 Index', contract: 'DIGITUNDER', barrier: 8, duration: 1,
            stake: 0.5, payout: 0.6, profit: 0.1, currency: 'USD', account: 'DEMO',
            exitSpot: '2937.037', contractId: '25848934059', dayProfit: 0.1, dayWins: 1, dayLosses: 0,
            message: 'ignored user content',
        }), res);

        expect(res.body).toEqual({ sent: true });
        const [, options] = global.fetch.mock.calls[0];
        const payload = JSON.parse(options.body);
        expect(payload.text).toContain('Won +0.10 USD');
        expect(payload.text).toContain('Exit spot 2937.037 · last digit 7');
        expect(payload.text).toContain('Today</b> +0.10 USD · 1 won · 0 lost');
        expect(payload.text).toContain('<code>25848934059</code>');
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
