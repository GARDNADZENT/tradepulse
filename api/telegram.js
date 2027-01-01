const rateLimits = new Map();
let discoverOffset = 0;
const { accountByChat, isConfigured } = require('../server/cloud-trader');
const { runnerControlKeyboard } = require('../server/telegram-controls');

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
    if (!host) return false;
    if (!req.headers.origin) return req.method === 'GET' && req.headers['sec-fetch-site'] !== 'cross-site';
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
        if (bot.missingConfiguration) return json(res, 200, { configured: false, verified: false, webhookReady: false });
        if (!bot.ok) {
            const error = bot.description === 'Unauthorized'
                ? 'Telegram rejected this bot token. It must be replaced before the bot can work.'
                : bot.description || 'Telegram could not verify this bot right now.';
            return json(res, 200, { configured: true, verified: false, webhookReady: false, error });
        }
        const webhookInfo = await telegramCall('getWebhookInfo');
        return json(res, 200, {
            configured: true,
            verified: true,
            webhookReady: Boolean(webhookInfo.ok && webhookInfo.result?.url),
            bot: { username: bot.result.username ? `@${safeText(bot.result.username, 50)}` : '', name: safeText(bot.result.first_name, 80) },
        });
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        return json(res, 405, { error: 'Method not allowed.' });
    }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'JSON required.' });
    if (!allowRate(req)) return json(res, 429, { error: 'Too many Telegram requests. Wait a minute and try again.' });

    const { action } = req.body || {};
    if (action === 'setup-polling' || action === 'setup-webhook') {
        if (!process.env.TELEGRAM_BOT_TOKEN) return json(res, 503, { error: 'Telegram bot is not configured.' });
        const bot = await telegramCall('getMe');
        if (!bot.ok) {
            const error = bot.description === 'Unauthorized'
                ? 'Telegram rejected this bot token. It must be replaced before the bot can work.'
                : bot.description || 'Telegram could not verify the bot right now.';
            return json(res, 502, { error });
        }
        if (action === 'setup-polling') {
            // getUpdates conflicts with a Bot API webhook. Never tear down a live
            // webhook just because another user is starting Telegram discovery;
            // let that user paste the Chat ID shown by /start instead.
            const webhookInfo = await telegramCall('getWebhookInfo');
            if (!webhookInfo.ok) return json(res, 502, { error: webhookInfo.description || 'Telegram could not check webhook status.' });
            if (webhookInfo.result?.url) return json(res, 200, { configured: true, verified: true, pollingReady: false, webhookReady: true });
            const polling = await telegramCall('deleteWebhook', { drop_pending_updates: false });
            if (!polling.ok) return json(res, 502, { error: polling.description || 'Telegram could not prepare chat detection.' });
            return json(res, 200, { configured: true, verified: true, pollingReady: true, webhookReady: false });
        }
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        if (!host || /[^a-z0-9.:-]/i.test(host)) return json(res, 400, { error: 'Could not determine the Telegram webhook host.' });
        const secret = require('crypto').createHash('sha256').update(`tradepulse-telegram:${process.env.TELEGRAM_BOT_TOKEN}`).digest('hex');
        const webhook = await telegramCall('setWebhook', {
            url: `https://${host}/api/telegram-webhook`,
            secret_token: secret,
            allowed_updates: ['message', 'callback_query'],
            drop_pending_updates: false,
        });
        if (!webhook.ok) return json(res, 502, { error: webhook.description || 'Telegram could not enable persistent bot controls.' });
        return json(res, 200, { configured: true, verified: true, webhookReady: true });
    }

    if (action === 'discover') {
        const nonce = String(req.body?.nonce || '').toLowerCase();
        if (!/^tp[a-f0-9]{24,40}$/.test(nonce)) return json(res, 400, { error: 'Chat detection session expired. Reopen Telegram to try again.' });
        const updates = await telegramCall('getUpdates', { ...(discoverOffset ? { offset: discoverOffset } : {}), timeout: 0, allowed_updates: ['message'] });
        if (updates.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!updates.ok || !Array.isArray(updates.result)) return json(res, 502, { error: updates.description || 'Telegram chat detection is temporarily unavailable.' });
        const match = updates.result.find(update => {
            const message = update.message;
            if (message?.chat?.type !== 'private' || !validChatId(message.chat.id)) return false;
            const command = typeof message.text === 'string' ? message.text.trim() : '';
            const found = command.match(/^\/start(?:@\w+)?\s+(tp[a-f0-9]{24,40})$/i);
            return found?.[1]?.toLowerCase() === nonce;
        });
        // Do not acknowledge unrelated updates, and never accept a client-chosen
        // offset: both would let an unauthenticated visitor drain another chat's
        // pending Telegram messages.
        if (match) discoverOffset = Number(match.update_id) + 1;
        return json(res, 200, { found: Boolean(match), ...(match ? { chat: chatLabel(match.message.chat) } : {}) });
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
        let replyMarkup;
        if (isConfigured()) {
            try {
                const account = await accountByChat(chatId);
                if (account?.bot_config) replyMarkup = runnerControlKeyboard(account);
            } catch {
                // Trade notifications should still be delivered if the optional
                // persistent-control lookup is temporarily unavailable.
            }
        }
        const alert = await telegramCall('sendMessage', {
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
        if (alert.missingConfiguration) return json(res, 503, { error: 'Telegram is not configured on the server.' });
        if (!alert.ok) return json(res, 502, { error: 'Telegram could not deliver this trade alert.' });
        return json(res, 200, { sent: true });
    }

    return json(res, 400, { error: 'Unknown Telegram action.' });
};
