const crypto = require('crypto');
const handler = require('../telegram-webhook');

const responseMock = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(body) { this.body = body; return this; },
});

const telegramResponse = result => ({ ok: true, json: async () => ({ ok: true, result }) });
const secretFor = token => crypto.createHash('sha256').update(`tradepulse-telegram:${token}`).digest('hex');

describe('Telegram webhook endpoint', () => {
    const originalToken = process.env.TELEGRAM_BOT_TOKEN;

    beforeEach(() => {
        process.env.TELEGRAM_BOT_TOKEN = 'test-telegram-token';
        global.fetch = jest.fn();
    });

    afterAll(() => {
        if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = originalToken;
    });

    it('authenticates Telegram updates and immediately replies to /start with the chat ID', async () => {
        global.fetch.mockResolvedValue(telegramResponse({ message_id: 1 }));
        const req = {
            method: 'POST',
            headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { message: { text: '/start', chat: { id: 7654321, type: 'private' } } },
        };
        const res = responseMock();

        await handler(req, res);

        expect(res.statusCode).toBe(200);
        const [url, options] = global.fetch.mock.calls[0];
        expect(url).toContain('/sendMessage');
        expect(JSON.parse(options.body)).toMatchObject({
            chat_id: 7654321,
            text: expect.stringContaining('Chat ID is 7654321'),
        });
    });

    it('rejects unauthenticated webhook calls without contacting Telegram', async () => {
        const req = { method: 'POST', headers: {}, body: { message: { text: '/start', chat: { id: 7654321 } } } };
        const res = responseMock();

        await handler(req, res);

        expect(res.statusCode).toBe(403);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('acknowledges non-start messages without sending a reply', async () => {
        const req = {
            method: 'POST',
            headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { message: { text: 'hello', chat: { id: 7654321, type: 'private' } } },
        };
        const res = responseMock();

        await handler(req, res);

        expect(res.statusCode).toBe(200);
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
