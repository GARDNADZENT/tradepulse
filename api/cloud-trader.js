const {
    rest, isConfigured, encryptToken, randomCode, validLoginId, validChatId,
    validateDerivToken, sanitizeBot, safeError, table,
} = require('../server/cloud-trader');

const json = (res, status, payload) => res.status(status).setHeader('Cache-Control', 'no-store').json(payload);
const sameOrigin = req => {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (!host) return false;
    if (!req.headers.origin) return req.method === 'GET' && req.headers['sec-fetch-site'] !== 'cross-site';
    try { const origin = new URL(req.headers.origin); return origin.host === host && ['https:', 'http:'].includes(origin.protocol); }
    catch { return false; }
};
const telegramCall = async (method, payload) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) throw new Error('Telegram bot is not configured on the server.');
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.description || 'Telegram could not complete the account-link request.');
    return result.result;
};

module.exports = async function cloudTrader(req, res) {
    if (!sameOrigin(req)) return json(res, 403, { error: 'Request origin rejected.' });
    if (!isConfigured()) return json(res, 503, { configured: false, error: 'Persistent runner is not configured. The server-side database, service-role key, and encryption key are required.' });
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'Method not allowed.' }); }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'JSON required.' });

    try {
        const body = req.body || {};
        const loginid = String(body.loginid || '').trim().toUpperCase();
        const token = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
        if (!validLoginId(loginid) || token.length < 12 || token.length > 10000 || token.startsWith('pat_')) return json(res, 400, { error: 'Deriv OAuth is required. Personal access tokens are not stored by the persistent runner; reauthorize your account in TradePulse.' });
        const authorized = await validateDerivToken(token, loginid);

        if (body.action === 'sync') {
            const botConfig = sanitizeBot(body.bot || null);
            const existing = await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&select=desired_state,bot_config,runner_snapshot&limit=1`);
            if (existing?.[0] && ['running', 'paused', 'awaiting_confirmation'].includes(existing[0].desired_state)) {
                return json(res, 409, { error: 'Pause and stop the persistent runner in Telegram before changing its selected bot or credentials.' });
            }
            const previousSnapshot = existing?.[0]?.runner_snapshot || {};
            if (existing?.[0] && (previousSnapshot.inFlight || (Array.isArray(previousSnapshot.openContractIds) && previousSnapshot.openContractIds.length))) {
                return json(res, 409, { error: 'Wait for open contracts to settle and resolve any uncertain order before changing the selected bot.' });
            }
            const selectedBotChanged = Boolean(existing?.[0] && (existing[0].bot_config?.id || null) !== (botConfig?.id || null));
            await rest(`${table}?on_conflict=loginid`, {
                method: 'POST',
                prefer: 'resolution=merge-duplicates,return=representation',
                body: [{
                    loginid,
                    account_type: authorized.accountType,
                    currency: authorized.currency,
                    access_token_ciphertext: encryptToken(token),
                    bot_config: botConfig,
                    runner_snapshot: selectedBotChanged ? {} : previousSnapshot,
                    ...(selectedBotChanged ? { risk_acknowledged_at: null } : {}),
                    ...(body.clearSelection === true ? { bot_config: null } : {}),
                    updated_at: new Date().toISOString(),
                }],
            });
            return json(res, 200, { configured: true, loginid, accountType: authorized.accountType, botSynced: Boolean(botConfig) });
        }

        if (body.action === 'link') {
            const chatId = String(body.chatId || '').trim();
            if (!validChatId(chatId)) return json(res, 400, { error: 'Connect a valid private Telegram chat in Cloud Trader first.' });
            const rows = await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&select=loginid,bot_config,desired_state,runner_snapshot&limit=1`);
            if (!rows?.length || !rows[0].bot_config) return json(res, 409, { error: 'Save or select a Cloud Trader bot before linking Telegram controls.' });
            if (['running', 'paused', 'awaiting_confirmation'].includes(rows[0].desired_state) || rows[0].runner_snapshot?.inFlight || (Array.isArray(rows[0].runner_snapshot?.openContractIds) && rows[0].runner_snapshot.openContractIds.length)) {
                return json(res, 409, { error: 'Stop the remote runner and wait for any open contracts before changing its Telegram link.' });
            }
            const telegramChat = await telegramCall('getChat', { chat_id: chatId });
            if (telegramChat?.type !== 'private') return json(res, 400, { error: 'Persistent bot controls can only be linked in a private Telegram chat.' });
            const linkToken = randomCode(16).toUpperCase();
            const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
            await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}`, {
                method: 'PATCH', prefer: 'return=minimal', body: {
                    pending_telegram_chat_id: chatId,
                    link_code_hash: require('../server/cloud-trader').hashCode(linkToken),
                    link_expires_at: expires,
                    updated_at: new Date().toISOString(),
                },
            });
            await telegramCall('sendMessage', {
                chat_id: chatId,
                text: `TradePulse account-link request\nConfirm below to link this private chat to your currently selected Deriv account. This request expires in 10 minutes. If you did not request it, ignore this message.`,
                disable_web_page_preview: true,
                reply_markup: { inline_keyboard: [[
                    { text: 'Confirm Telegram control link', callback_data: `linkconfirm:${linkToken}` },
                    { text: 'Cancel', callback_data: `linkcancel:${linkToken}` },
                ]] },
            });
            return json(res, 200, { linkPending: true, expiresAt: expires, message: 'Tap Confirm Telegram control link in the private chat to finish linking.' });
        }

        if (body.action === 'unlink') {
            const rows = await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&select=desired_state,runner_snapshot&limit=1`);
            if (!rows?.length) return json(res, 200, { unlinked: true });
            if (['running', 'paused', 'awaiting_confirmation'].includes(rows[0].desired_state) || rows[0].runner_snapshot?.inFlight || (Array.isArray(rows[0].runner_snapshot?.openContractIds) && rows[0].runner_snapshot.openContractIds.length)) {
                return json(res, 409, { error: 'Stop the remote bot and wait for all open contracts before unlinking this control chat.' });
            }
            await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}`, {
                method: 'PATCH', prefer: 'return=minimal', body: {
                    telegram_chat_id: null, pending_telegram_chat_id: null, link_code_hash: null, link_expires_at: null,
                    pending_confirmation_hash: null, confirmation_expires_at: null, updated_at: new Date().toISOString(),
                },
            });
            return json(res, 200, { unlinked: true });
        }

        if (body.action === 'status') {
            const rows = await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&select=loginid,account_type,bot_config,telegram_chat_id,desired_state,runner_state,runner_message,last_heartbeat_at,runner_snapshot&limit=1`);
            const worker = await rest('cloud_trader_runner_workers?select=last_heartbeat_at,can_execute_trades,can_execute_real_trades&order=last_heartbeat_at.desc&limit=1');
            return json(res, 200, { configured: Boolean(rows?.length), account: rows?.[0] || null, worker: worker?.[0] || null });
        }
        return json(res, 400, { error: 'Unknown cloud runner action.' });
    } catch (error) {
        return json(res, 502, { error: safeError(error) });
    }
};
