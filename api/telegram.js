const rateLimits = new Map();

const json = (res, status, payload) => res.status(status).setHeader('Cache-Control', 'no-store').json(payload);
const safeText = (value, max = 80) => String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const validChatId = value => /^-?\d{5,20}$/.test(String(value ?? '').trim());

const telegramCall = async (method, payload = {}) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return { ok: false, missingConfiguration: true };
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => null);
    return response.ok && result?.ok ? { ok: true, result: result.result } : { ok: false, description: safeText(result?.description, 180) };
};

const isSameOrigin = req => {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (!host || !req.headers.origin) return false;
    try {
        const origin = new URL(req.headers.origin);
        return origin.host === host && ['https:', 'http:'].includes(origin.protocol);
    } catch {
        return false;
    }
};

const allowRate = req => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const previous = rateLimits.get(ip) || [];
    const recent = previous.filter(timestamp => now - timestamp < 60_000);
    if (recent.length >= 30) return false;
    recent.push(now);
    rateLimits.set(ip, recent);
    return true;
};

const chatLabel = chat => ({
    chatId: String(chat.id),
    title: safeText(chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || 'Telegram chat', 80),
    username: chat.username ? `@${safeText(chat.username, 50)}` : '',
});

module.exports = async function handler(req, res) {
    if (!isSameOrigin(req)) return json(res, 403, { error: 'Request origin rejected.' });

    if (req.method === 'GET') {
        const bot = await telegramCall('getMe');
        if (bot.missingConfiguration) return json(res, 200, { configured: false });
        if (!bot.ok) return json(res, 502, { configured: true, error: 'Telegram could not verify this bot right now.' });
        return json(res, 200, { configured: true, bot: { username: bot.result.username ? `@${safeText(bot.result.username, 50)}` : '', name: safeText(bot.result.first_name, 80) } });
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        return json(res, 405, { error: 'Method not allowed.' });
    }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'JSON required.' });
    if (!allowRate(req)) return json(res, 429, { error: 'Too many Telegram requests. Wait a minute and try again.' });

    const { action } = req.body || {};
    if (action === 'discover') {
        const updates = await telegramCall('getUpdates', { limit: 100, timeout: 0, allowed_updates: ['message', 'channel_post'] });
        if (updates.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!updates.ok) return json(res, 502, { error: 'Could not read recent bot messages. Open the bot and send /start, then try again.' });
        const chats = new Map();
        for (const update of updates.result || []) {
            const chat = update.message?.chat || update.channel_post?.chat;
            if (chat?.id && ['private', 'group', 'supergroup', 'channel'].includes(chat.type)) chats.set(String(chat.id), chatLabel(chat));
        }
        return json(res, 200, { chats: [...chats.values()].slice(-20) });
    }

    const chatId = String(req.body?.chatId ?? '').trim();
    if (!validChatId(chatId)) return json(res, 400, { error: 'Choose a valid Telegram chat from the list.' });

    if (action === 'status') {
        const chat = await telegramCall('getChat', { chat_id: chatId });
        if (chat.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!chat.ok) return json(res, 404, { connected: false, error: 'The bot cannot access this chat yet.' });
        return json(res, 200, { connected: true, chat: chatLabel(chat.result) });
    }

    if (action === 'connect') {
        const chat = await telegramCall('getChat', { chat_id: chatId });
        if (chat.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!chat.ok) return json(res, 404, { error: 'Open the bot and send /start first, then connect again.' });
        const confirmation = await telegramCall('sendMessage', {
            chat_id: chatId,
            text: 'Cloud Trader AI is connected. Trade settlement alerts are enabled for this chat.',
            disable_web_page_preview: true,
        });
        if (!confirmation.ok) return json(res, 502, { error: 'Telegram could not send the connection test. Check the chat permissions and retry.' });
        return json(res, 200, { connected: true, chat: chatLabel(chat.result) });
    }

    if (action === 'trade-settled') {
        const strategy = safeText(req.body?.strategy, 80);
        const market = safeText(req.body?.market, 40);
        const contract = safeText(req.body?.contract, 40);
        const currency = safeText(req.body?.currency, 12);
        const profit = Number(req.body?.profit);
        if (!strategy || !market || !contract || !currency || !Number.isFinite(profit) || Math.abs(profit) > 1_000_000) {
            return json(res, 400, { error: 'Trade alert details are invalid.' });
        }
        const sign = profit > 0 ? '+' : '';
        const alert = await telegramCall('sendMessage', {
            chat_id: chatId,
            text: `Cloud Trader AI · Trade settled\n${strategy}\n${market} · ${contract}\nResult: ${sign}${profit.toFixed(2)} ${currency}`,
            disable_web_page_preview: true,
        });
        if (alert.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!alert.ok) return json(res, 502, { error: 'Telegram could not deliver this trade alert.' });
        return json(res, 200, { sent: true });
    }

    return json(res, 400, { error: 'Unknown Telegram action.' });
};
