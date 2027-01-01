const rateLimits = new Map();

const json = (res, status, payload) => res.status(status).setHeader('Cache-Control', 'no-store').json(payload);
const safeText = (value, max = 80) => String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const html = value => safeText(value, 180).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const validChatId = value => /^-?\d{5,20}$/.test(String(value ?? '').trim());
const validMoney = value => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 1_000_000;
const CONTRACT_TYPES = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF', 'CALL', 'PUT']);

const telegramCall = async (method, payload = {}) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return { ok: false, missingConfiguration: true };
    try {
        const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const result = await response.json().catch(() => null);
        return response.ok && result?.ok ? { ok: true, result: result.result } : { ok: false, description: safeText(result?.description, 180) };
    } catch {
        return { ok: false, description: 'Telegram is temporarily unreachable.' };
    }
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

const conditionFor = (contract, barrier) => {
    const digit = safeText(barrier, 4);
    switch (contract) {
        case 'DIGITUNDER': return `the last digit is strictly lower than ${digit}`;
        case 'DIGITOVER': return `the last digit is strictly higher than ${digit}`;
        case 'DIGITMATCH': return `the last digit matches ${digit}`;
        case 'DIGITDIFF': return `the last digit differs from ${digit}`;
        case 'DIGITEVEN': return 'the last digit is even';
        case 'DIGITODD': return 'the last digit is odd';
        case 'CALL': return 'the exit spot is above the entry spot';
        case 'PUT': return 'the exit spot is below the entry spot';
        default: return 'the contract meets its selected condition';
    }
};

const contractLabel = (contract, barrier) => {
    const digit = safeText(barrier, 4);
    switch (contract) {
        case 'DIGITUNDER': return `Under ${digit}`;
        case 'DIGITOVER': return `Over ${digit}`;
        case 'DIGITMATCH': return `Matches ${digit}`;
        case 'DIGITDIFF': return `Differs ${digit}`;
        case 'DIGITEVEN': return 'Even';
        case 'DIGITODD': return 'Odd';
        case 'CALL': return 'Rise';
        case 'PUT': return 'Fall';
        default: return safeText(contract, 20) || 'Trade';
    }
};

const formatMoney = value => Number(value).toFixed(2);
const lastDigitOf = value => {
    const digits = String(value ?? '').replace(/[^0-9]/g, '');
    return digits ? digits[digits.length - 1] : '';
};

const validateAlertBase = body => {
    const strategy = safeText(body.strategy, 80);
    const market = safeText(body.market, 60);
    const contract = safeText(body.contract, 20).toUpperCase();
    const currency = safeText(body.currency, 12);
    const account = body.account === 'REAL' ? 'REAL' : 'DEMO';
    if (!strategy || !market || !currency || !CONTRACT_TYPES.has(contract)) return null;
    return { strategy, market, contract, currency, account };
};

const makePurchaseText = (body, base) => {
    const duration = Number(body.duration);
    const stake = Number(body.stake);
    const payout = Number(body.payout);
    const barrier = body.barrier == null ? '' : safeText(body.barrier, 4);
    const contractId = safeText(body.contractId, 40);
    if (!Number.isInteger(duration) || duration < 1 || duration > 1000 || !validMoney(stake) || stake <= 0 || !validMoney(payout) || !contractId) return null;
    if (['DIGITUNDER', 'DIGITOVER', 'DIGITMATCH', 'DIGITDIFF'].includes(base.contract) && !/^\d$/.test(barrier)) return null;
    const label = contractLabel(base.contract, barrier);
    const ticks = `${duration} tick${duration === 1 ? '' : 's'}`;
    return [
        `🔵 <b>Contract purchased</b> · ${base.account}`,
        `<b>${html(base.strategy)}</b>`,
        '',
        `📈 <b>${html(base.market)}</b>`,
        `🎯 ${html(label)} · ${ticks}`,
        `💵 Stake <b>${formatMoney(stake)} ${html(base.currency)}</b> · Payout <b>${formatMoney(payout)} ${html(base.currency)}</b>`,
        '',
        `🏆 <b>Win if</b> ${html(conditionFor(base.contract, barrier))} on ${html(base.market)} after ${ticks}.`,
        `🆔 <code>${html(contractId)}</code>`,
    ].join('\n');
};

const makeSettlementText = (body, base) => {
    const profit = Number(body.profit);
    const stake = Number(body.stake);
    const payout = Number(body.payout);
    const contractId = safeText(body.contractId, 40);
    if (!Number.isFinite(profit) || Math.abs(profit) > 1_000_000 || !validMoney(stake) || !validMoney(payout) || !contractId) return null;
    const barrier = body.barrier == null ? '' : safeText(body.barrier, 4);
    const label = contractLabel(base.contract, barrier);
    const result = profit > 0 ? `Won +${formatMoney(profit)}` : profit < 0 ? `Lost −${formatMoney(Math.abs(profit))}` : 'Even 0.00';
    const icon = profit > 0 ? '🟢' : profit < 0 ? '🔴' : '⚪';
    const lines = [
        `${icon} <b>${result} ${html(base.currency)}</b> · ${base.account}`,
        `<b>${html(base.strategy)}</b>`,
        '',
        `📈 ${html(base.market)} · ${html(label)}`,
    ];
    const exitSpot = safeText(body.exitSpot, 40);
    if (exitSpot) {
        const lastDigit = lastDigitOf(exitSpot);
        lines.push(`🔚 Exit spot ${html(exitSpot)}${lastDigit ? ` · last digit ${lastDigit}` : ''}`);
    }
    lines.push(`💵 Stake ${formatMoney(stake)} ${html(base.currency)} → Payout ${formatMoney(payout)} ${html(base.currency)}`);
    const dayProfit = Number(body.dayProfit);
    const dayWins = Number(body.dayWins);
    const dayLosses = Number(body.dayLosses);
    if (Number.isFinite(dayProfit) && Number.isInteger(dayWins) && Number.isInteger(dayLosses) && dayWins >= 0 && dayLosses >= 0) {
        const dailySign = dayProfit > 0 ? '+' : dayProfit < 0 ? '−' : '';
        lines.push(`📊 <b>Today</b> ${dailySign}${formatMoney(Math.abs(dayProfit))} ${html(base.currency)} · ${dayWins} won · ${dayLosses} lost`);
    }
    lines.push(`🆔 <code>${html(contractId)}</code>`);
    return lines.join('\n');
};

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
        const receivedUpdates = updates.result || [];
        for (const update of receivedUpdates) {
            const message = update.message || update.channel_post;
            const chat = message?.chat;
            if (chat?.id && ['private', 'group', 'supergroup', 'channel'].includes(chat.type)) chats.set(String(chat.id), chatLabel(chat));
            if (update.message?.text && /^\/start(?:@\w+)?(?:\s|$)/i.test(update.message.text) && chat?.id) {
                await telegramCall('sendMessage', {
                    chat_id: chat.id,
                    text: `TradePulse alerts are ready. Return to TradePulse and click Find my chats to connect this chat. Chat ID: ${chat.id}`,
                    disable_web_page_preview: true,
                });
            }
        }
        const latestUpdateId = receivedUpdates.reduce((latest, update) => Math.max(latest, Number(update.update_id) || 0), -1);
        if (latestUpdateId >= 0) await telegramCall('getUpdates', { offset: latestUpdateId + 1, limit: 1, timeout: 0, allowed_updates: ['message', 'channel_post'] });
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
            text: 'Cloud Trader AI is connected. Contract purchase and settlement alerts are enabled for this chat.',
            disable_web_page_preview: true,
        });
        if (!confirmation.ok) return json(res, 502, { error: 'Telegram could not send the connection test. Check the chat permissions and retry.' });
        return json(res, 200, { connected: true, chat: chatLabel(chat.result) });
    }

    if (action === 'trade-purchased' || action === 'trade-settled') {
        const base = validateAlertBase(req.body || {});
        if (!base) return json(res, 400, { error: 'Trade alert details are invalid.' });
        const text = action === 'trade-purchased' ? makePurchaseText(req.body || {}, base) : makeSettlementText(req.body || {}, base);
        if (!text) return json(res, 400, { error: 'Trade alert details are invalid.' });
        const alert = await telegramCall('sendMessage', {
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
        });
        if (alert.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!alert.ok) return json(res, 502, { error: 'Telegram could not deliver this trade alert.' });
        return json(res, 200, { sent: true });
    }

    return json(res, 400, { error: 'Unknown Telegram action.' });
};
