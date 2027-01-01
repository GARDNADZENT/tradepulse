const crypto = require('crypto');
const {
    encryptToken, decryptToken, sanitizeBot, hashCode, isConfigured, rest,
} = require('../../server/cloud-trader');
const webhook = require('../telegram-webhook');
const cloudTraderApi = require('../cloud-trader');

const responseMock = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(body) { this.body = body; return this; },
});
const secretFor = token => crypto.createHash('sha256').update(`tradepulse-telegram:${token}`).digest('hex');
const mockResponse = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
const botConfig = {
    id: 'bot-1', name: 'Test bot', strategyId: 'even-odd-ai', marketScope: 'ALL', stake: '0.5', ticks: '1',
    takeProfit: '5', stopLoss: '30', martingale: '2', entryCount: 5, recoveryCount: 3, matchDigitCount: 5,
    virtualLosses: '1', recoveryEnabled: false,
};

describe('Persistent Cloud Trader backend safety', () => {
    const original = { ...process.env };
    let account;
    let messages;
    let patches;
    let workerCanExecute;

    beforeEach(() => {
        process.env.TELEGRAM_BOT_TOKEN = 'test-telegram-token';
        process.env.CLOUD_TRADER_SUPABASE_URL = 'https://supabase.example.test';
        process.env.CLOUD_TRADER_SERVICE_ROLE_KEY = 'server-only-test-key';
        process.env.CLOUD_TRADER_ENCRYPTION_KEY = 'ab'.repeat(32);
        process.env.DERIV_OPTIONS_API_BASE_URL = 'https://deriv.example.test/trading/v1/options';
        account = {
            loginid: 'VRTC1234567', account_type: 'DEMO', currency: 'USD', bot_config: botConfig,
            desired_state: 'stopped', runner_state: 'stopped', runner_message: 'Stopped', runner_snapshot: {},
            telegram_chat_id: '7654321', pending_confirmation_hash: null, confirmation_expires_at: null,
        };
        messages = [];
        patches = [];
        workerCanExecute = true;
        global.fetch = jest.fn(async (url, options = {}) => {
            if (String(url).includes('deriv.example.test')) return mockResponse({ data: [{ account_id: 'VRTC1234567', account_type: 'demo', currency: 'EUR' }] });
            if (String(url).includes('api.telegram.org')) {
                const payload = JSON.parse(options.body || '{}');
                messages.push({ url: String(url), payload });
                const result = String(url).endsWith('/getChat')
                    ? { id: 7654321, type: 'private' }
                    : { message_id: 1 };
                return mockResponse({ ok: true, result });
            }
            const path = new URL(String(url)).pathname.replace('/rest/v1/', '');
            const query = new URL(String(url)).searchParams;
            if (path === 'cloud_trader_runner_workers') {
                return mockResponse([{ last_heartbeat_at: new Date().toISOString(), can_execute_trades: workerCanExecute, can_execute_real_trades: workerCanExecute }]);
            }
            if (path === 'cloud_trader_runner_accounts' && options.method === 'PATCH') {
                const patch = JSON.parse(options.body);
                patches.push(patch);
                Object.assign(account, patch);
                if (options.headers?.Prefer?.includes('return=representation')) return mockResponse([account]);
                return mockResponse(null, 204);
            }
            if (path === 'cloud_trader_runner_accounts') {
                const byLogin = query.get('loginid') === `eq.${account.loginid}`;
                const byLinkedChat = query.get('telegram_chat_id') === `eq.${account.telegram_chat_id}` && account.telegram_chat_id;
                const byPendingLink = query.get('pending_telegram_chat_id') === `eq.${account.pending_telegram_chat_id}` &&
                    query.get('link_code_hash') === `eq.${account.link_code_hash}` &&
                    Date.parse(account.link_expires_at || '') > Date.now();
                if (byLogin || byLinkedChat || byPendingLink) return mockResponse([account]);
                return mockResponse([]);
            }
            return mockResponse([]);
        });
    });

    afterAll(() => { process.env = original; });

    it('encrypts Deriv credentials with authenticated AES-GCM and rejects tampering', () => {
        const encrypted = encryptToken('oauth-secret-value');
        expect(encrypted).not.toContain('oauth-secret-value');
        expect(decryptToken(encrypted)).toBe('oauth-secret-value');
        const parts = encrypted.split('.');
        parts[3] = Buffer.from('tampered').toString('base64url');
        expect(() => decryptToken(parts.join('.'))).toThrow();
    });

    it('uses the existing Supabase secret API key as a server credential and derives a purpose-separated encryption key when needed', async () => {
        process.env.CLOUD_TRADER_SUPABASE_URL = '';
        process.env.SUPABASE_URL = 'https://supabase.example.test';
        process.env.CLOUD_TRADER_SERVICE_ROLE_KEY = '';
        process.env.SUPABASE_SERVICE_ROLE_KEY = '';
        process.env.SUPABASE_SECRET_KEY = 'sb_secret_test-service-key';
        process.env.CLOUD_TRADER_ENCRYPTION_KEY = '';

        expect(isConfigured()).toBe(true);
        const ciphertext = encryptToken('oauth-token-fallback-test');
        expect(decryptToken(ciphertext)).toBe('oauth-token-fallback-test');
        global.fetch = jest.fn(async () => mockResponse([]));
        await rest('cloud_trader_runner_workers?select=worker_id');
        const requestHeaders = global.fetch.mock.calls[0][1].headers;
        expect(requestHeaders.apikey).toBe('sb_secret_test-service-key');
        expect(requestHeaders.Authorization).toBeUndefined();
    });

    it('normalizes and bounds saved bot configuration instead of trusting browser values', () => {
        expect(sanitizeBot({ ...botConfig, stake: '1000000', ticks: 99 })).toMatchObject({ stake: 10000, ticks: 10, strategyId: 'even-odd-ai' });
        expect(() => sanitizeBot({ ...botConfig, strategyId: 'arbitrary-code' })).toThrow(/unsupported strategy/);
        expect(() => sanitizeBot({ ...botConfig, marketScope: 'JD100' })).toThrow(/market scope/);
    });

    it('validates Deriv OAuth before persisting only encrypted server-side credentials', async () => {
        let inserted;
        global.fetch = jest.fn(async (url, options = {}) => {
            if (String(url).includes('deriv.example.test')) return mockResponse({ data: [{ account_id: 'VRTC1234567', account_type: 'demo', currency: 'EUR' }] });
            if (String(url).includes('/rest/v1/cloud_trader_runner_accounts') && options.method === 'POST') {
                inserted = JSON.parse(options.body)[0];
                return mockResponse([inserted]);
            }
            return mockResponse([]);
        });
        const req = {
            method: 'POST',
            headers: { host: 'tradepulse.example.test', origin: 'https://tradepulse.example.test', 'content-type': 'application/json' },
            body: { action: 'sync', loginid: 'VRTC1234567', accessToken: 'oauth-token-value-12345', bot: botConfig },
        };
        const res = responseMock();
        await cloudTraderApi(req, res);
        expect(res.statusCode).toBe(200);
        expect(inserted.access_token_ciphertext).not.toContain('oauth-token-value-12345');
        expect(decryptToken(inserted.access_token_ciphertext)).toBe('oauth-token-value-12345');
        expect(inserted).toMatchObject({ loginid: 'VRTC1234567', account_type: 'DEMO', currency: 'EUR', bot_config: expect.objectContaining({ strategyId: 'even-odd-ai' }) });
    });

    it('sends an expiring one-tap Telegram link confirmation without exposing the link token in message text', async () => {
        const req = {
            method: 'POST',
            headers: { host: 'tradepulse.example.test', origin: 'https://tradepulse.example.test', 'content-type': 'application/json' },
            body: { action: 'link', loginid: account.loginid, accessToken: 'oauth-token-value-12345', chatId: '7654321' },
        };
        const res = responseMock();
        await cloudTraderApi(req, res);
        expect(res.statusCode).toBe(200);
        const sent = messages.find(item => item.url.endsWith('/sendMessage')).payload;
        const [confirm, cancel] = sent.reply_markup.inline_keyboard[0];
        expect(confirm.callback_data).toMatch(/^linkconfirm:[A-F0-9]{32}$/);
        expect(cancel.callback_data).toMatch(/^linkcancel:[A-F0-9]{32}$/);
        const token = confirm.callback_data.split(':')[1];
        expect(account.link_code_hash).toBe(hashCode(token));
        expect(sent.text).not.toContain(token);
        expect(res.body.message).toMatch(/Tap Confirm/);
    });

    it('refuses to store an OAuth token that does not authorize the requested Deriv account', async () => {
        global.fetch = jest.fn(async () => mockResponse({ data: [{ account_id: 'VRTC1234567', account_type: 'demo', currency: 'EUR' }] }));
        const req = {
            method: 'POST',
            headers: { host: 'tradepulse.example.test', origin: 'https://tradepulse.example.test', 'content-type': 'application/json' },
            body: { action: 'sync', loginid: 'CR1234567', accessToken: 'oauth-token-value-12345', bot: botConfig },
        };
        const res = responseMock();
        await cloudTraderApi(req, res);
        expect(res.statusCode).toBe(502);
        expect(res.body.error).toMatch(/not authorized/);
        expect(global.fetch.mock.calls.some(([url]) => String(url).includes('/rest/v1/'))).toBe(false);
    });

    it('queues a DEMO start only when the durable worker heartbeat is live', async () => {
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { message: { text: '/startbot', chat: { id: 7654321, type: 'private' } } },
        };
        await webhook(req, responseMock());
        expect(account.desired_state).toBe('running');
        expect(account.runner_state).toBe('starting');
        expect(account.runner_snapshot).toEqual({});
        expect(messages.at(-1).payload.text).toMatch(/on DEMO/);
    });

    it('asks for the separate, expiring REAL-account acknowledgement and queues no start yet', async () => {
        account.loginid = 'CR1234567';
        account.account_type = 'REAL';
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { message: { text: '/startbot', chat: { id: 7654321, type: 'private' } } },
        };
        const res = responseMock();
        await webhook(req, res);
        expect(res.statusCode).toBe(200);
        expect(account.desired_state).toBe('awaiting_confirmation');
        expect(account.risk_acknowledged_at).toBeNull();
        const prompt = messages.find(item => item.url.endsWith('/sendMessage')).payload;
        expect(prompt.text).toMatch(/REAL ACCOUNT START REQUEST/);
        expect(prompt.reply_markup.inline_keyboard[0][0].text).toMatch(/I understand/);
        expect(account.pending_confirmation_hash).toBe(hashCode(prompt.reply_markup.inline_keyboard[0][0].callback_data.split(':')[1]));
    });

    it('starts a REAL bot only after the linked private-chat confirmation callback', async () => {
        account.loginid = 'CR1234567';
        account.account_type = 'REAL';
        const token = 'a'.repeat(32);
        account.desired_state = 'awaiting_confirmation';
        account.runner_state = 'awaiting_real_confirmation';
        account.pending_confirmation_hash = hashCode(token);
        account.confirmation_expires_at = new Date(Date.now() + 120000).toISOString();
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'callback-1', data: `realstart:${token}`,
                message: { chat: { id: 7654321, type: 'private' } },
            } },
        };
        const res = responseMock();
        await webhook(req, res);
        expect(res.statusCode).toBe(200);
        expect(account.desired_state).toBe('running');
        expect(account.runner_state).toBe('starting');
        expect(account.risk_acknowledged_at).toBeTruthy();
        expect(account.pending_confirmation_hash).toBeNull();
    });

    it('routes alert Resume/Pause buttons through the same safe Telegram commands and refreshes the toggle', async () => {
        account.desired_state = 'running';
        account.runner_state = 'running';
        const pauseReq = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'runner-pause-1', from: { id: 7654321 }, data: 'runner:pause',
                message: { message_id: 42, chat: { id: 7654321, type: 'private' } },
            } },
        };
        await webhook(pauseReq, responseMock());
        expect(account.desired_state).toBe('paused');
        const pausedMarkup = messages.find(item => item.url.endsWith('/editMessageReplyMarkup')).payload.reply_markup;
        expect(pausedMarkup.inline_keyboard[0][0]).toMatchObject({ text: '▶️ Resume bot', callback_data: 'runner:resume' });

        messages = [];
        const resumeReq = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'runner-resume-1', from: { id: 7654321 }, data: 'runner:resume',
                message: { message_id: 42, chat: { id: 7654321, type: 'private' } },
            } },
        };
        await webhook(resumeReq, responseMock());
        expect(account.desired_state).toBe('running');
        const resumedMarkup = messages.find(item => item.url.endsWith('/editMessageReplyMarkup')).payload.reply_markup;
        expect(resumedMarkup.inline_keyboard[0][0]).toMatchObject({ text: '⏸ Pause bot', callback_data: 'runner:pause' });
    });

    it('does not let a Resume button bypass the offline-worker gate', async () => {
        workerCanExecute = false;
        account.desired_state = 'stopped';
        account.runner_state = 'stopped';
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'runner-resume-offline', from: { id: 7654321 }, data: 'runner:resume',
                message: { message_id: 43, chat: { id: 7654321, type: 'private' } },
            } },
        };
        await webhook(req, responseMock());
        expect(account.desired_state).toBe('stopped');
        expect(account.runner_state).toBe('stopped');
        expect(messages.some(item => item.url.endsWith('/sendMessage') && /persistent runner is offline/i.test(item.payload.text))).toBe(true);
    });

    it('links a Telegram chat only when the same private chat confirms the one-time inline request', async () => {
        const token = 'C'.repeat(32);
        account.telegram_chat_id = null;
        account.pending_telegram_chat_id = '7654321';
        account.link_code_hash = hashCode(token);
        account.link_expires_at = new Date(Date.now() + 120000).toISOString();
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'link-callback-1', from: { id: 7654321 }, data: `linkconfirm:${token}`,
                message: { chat: { id: 7654321, type: 'private' } },
            } },
        };
        const res = responseMock();
        await webhook(req, res);
        expect(res.statusCode).toBe(200);
        expect(account.telegram_chat_id).toBe('7654321');
        expect(account.pending_telegram_chat_id).toBeNull();
        expect(account.link_code_hash).toBeNull();
        expect(messages.at(-1).payload.text).toMatch(/controls are linked/);
    });

    it('allows the same private chat to cancel a pending link without binding the account', async () => {
        const token = 'E'.repeat(32);
        account.telegram_chat_id = null;
        account.pending_telegram_chat_id = '7654321';
        account.link_code_hash = hashCode(token);
        account.link_expires_at = new Date(Date.now() + 120000).toISOString();
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'link-callback-cancel', from: { id: 7654321 }, data: `linkcancel:${token}`,
                message: { chat: { id: 7654321, type: 'private' } },
            } },
        };
        await webhook(req, responseMock());
        expect(account.telegram_chat_id).toBeNull();
        expect(account.pending_telegram_chat_id).toBeNull();
        expect(account.link_code_hash).toBeNull();
        expect(messages.at(-1).payload.text).toMatch(/was cancelled/);
    });

    it('does not link a Telegram chat when confirmation comes from another private chat', async () => {
        const token = 'D'.repeat(32);
        account.telegram_chat_id = null;
        account.pending_telegram_chat_id = '7654321';
        account.link_code_hash = hashCode(token);
        account.link_expires_at = new Date(Date.now() + 120000).toISOString();
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: {
                id: 'link-callback-2', from: { id: 8888888 }, data: `linkconfirm:${token}`,
                message: { chat: { id: 8888888, type: 'private' } },
            } },
        };
        await webhook(req, responseMock());
        expect(account.telegram_chat_id).toBeNull();
        expect(account.pending_telegram_chat_id).toBe('7654321');
        expect(messages.some(item => item.url.endsWith('/sendMessage') && /controls are linked/.test(item.payload.text))).toBe(false);
    });

    it('does not start a REAL account when the confirmation came from a different Telegram chat', async () => {
        account.loginid = 'CR1234567';
        account.account_type = 'REAL';
        const token = 'b'.repeat(32);
        account.desired_state = 'awaiting_confirmation';
        account.pending_confirmation_hash = hashCode(token);
        account.confirmation_expires_at = new Date(Date.now() + 120000).toISOString();
        const req = {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
            body: { callback_query: { id: 'callback-2', data: `realstart:${token}`, message: { chat: { id: 8888888, type: 'private' } } } },
        };
        await webhook(req, responseMock());
        expect(account.desired_state).toBe('awaiting_confirmation');
        expect(account.risk_acknowledged_at).toBeUndefined();
    });

    it('persists pause and stop as desired runner state rather than claiming a local browser bot stopped', async () => {
        for (const command of ['/pausebot', '/stopbot']) {
            account.desired_state = 'running';
            account.runner_state = 'running';
            const req = {
                method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secretFor(process.env.TELEGRAM_BOT_TOKEN) },
                body: { message: { text: command, chat: { id: 7654321, type: 'private' } } },
            };
            await webhook(req, responseMock());
            expect(account.desired_state).toBe(command === '/pausebot' ? 'paused' : 'stopped');
        }
        expect(patches).toHaveLength(2);
    });
});
