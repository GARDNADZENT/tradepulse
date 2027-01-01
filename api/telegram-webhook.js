const crypto = require('crypto');

const response = (res, status, body) => res.status(status).setHeader('Cache-Control', 'no-store').json(body);
const expectedSecret = () => crypto.createHash('sha256').update(`tradepulse-telegram:${process.env.TELEGRAM_BOT_TOKEN || ''}`).digest('hex');
const secureEquals = (left, right) => {
    const a = Buffer.from(String(left || ''));
    const b = Buffer.from(String(right || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

module.exports = async function telegramWebhook(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return response(res, 405, { error: 'Method not allowed.' });
    }
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return response(res, 503, { error: 'Telegram bot is not configured.' });
    if (!secureEquals(req.headers['x-telegram-bot-api-secret-token'], expectedSecret())) {
        return response(res, 403, { error: 'Webhook authentication failed.' });
    }

    const message = req.body?.message;
    const chatId = message?.chat?.id;
    const command = typeof message?.text === 'string' ? message.text : '';
    if (!chatId || !/^\/start(?:@\w+)?(?:\s|$)/i.test(command)) return response(res, 200, { ok: true });

    try {
        const sent = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text: `TradePulse alerts are ready. Your Chat ID is ${chatId}. Copy that ID into TradePulse, then connect the chat to receive trade alerts.`,
                disable_web_page_preview: true,
            }),
        });
        const result = await sent.json().catch(() => null);
        if (!sent.ok || !result?.ok) return response(res, 502, { error: 'Telegram could not send the start confirmation.' });
        return response(res, 200, { ok: true });
    } catch {
        return response(res, 502, { error: 'Telegram could not send the start confirmation.' });
    }
};
