const crypto = require('crypto');
const { rest, isConfigured, hashCode, randomCode, validChatId, accountByChat, safeError, table } = require('../server/cloud-trader');
const { runnerControlKeyboard } = require('../server/telegram-controls');

const response = (res, status, body) => res.status(status).setHeader('Cache-Control', 'no-store').json(body);
const expectedSecret = () => crypto.createHash('sha256').update(`tradepulse-telegram:${process.env.TELEGRAM_BOT_TOKEN || ''}`).digest('hex');
const secureEquals = (left, right) => {
    const a = Buffer.from(String(left || ''));
    const b = Buffer.from(String(right || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const telegramCall = async (method, payload = {}) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const sent = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const result = await sent.json().catch(() => null);
    if (!sent.ok || !result?.ok) throw new Error(result?.description || 'Telegram request failed.');
    return result.result;
};
const sendText = (chatId, text, replyMarkup) => telegramCall('sendMessage', {
    chat_id: chatId, text, disable_web_page_preview: true, ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
});
const safeName = value => String(value || 'Cloud Trader bot').replace(/[<>\u0000-\u001f]/g, '').slice(0, 60);
const workerIsOnline = async (accountType = 'DEMO') => {
    const workers = await rest('cloud_trader_runner_workers?select=last_heartbeat_at,can_execute_trades,can_execute_real_trades&order=last_heartbeat_at.desc&limit=1');
    const worker = workers?.[0];
    return Boolean(worker && worker.can_execute_trades === true &&
        (accountType !== 'REAL' || worker.can_execute_real_trades === true) &&
        Date.now() - Date.parse(worker.last_heartbeat_at) < 45_000);
};
const answerCallback = async (id, text) => telegramCall('answerCallbackQuery', { callback_query_id: id, text, show_alert: true }).catch(() => undefined);

const linkChat = async (message, match) => {
    const chatId = String(message.chat.id);
    const code = String(match[1] || '').toUpperCase();
    if (!/^[A-F0-9]{8}$/.test(code)) return sendText(chatId, 'That link code is invalid. Start linking again from TradePulse.');
    const rows = await rest(`${table}?link_code_hash=eq.${hashCode(code)}&pending_telegram_chat_id=eq.${encodeURIComponent(chatId)}&link_expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=loginid&limit=1`);
    if (!rows?.length) return sendText(chatId, 'This code is invalid, expired, or belongs to a different Telegram chat. Create a new link code from TradePulse.');
    const loginid = rows[0].loginid;
    await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&link_code_hash=eq.${hashCode(code)}`, {
        method: 'PATCH', prefer: 'return=minimal', body: {
            telegram_chat_id: chatId, pending_telegram_chat_id: null, link_code_hash: null, link_expires_at: null,
            updated_at: new Date().toISOString(),
        },
    });
    return sendText(chatId, 'Telegram controls are linked to your Deriv account. Available commands: /startbot, /pausebot, /stopbot, /status, /unlink.');
};

const statusMessage = async (account, chatId) => {
    const workerOnline = await workerIsOnline();
    if (!account) return sendText(chatId, 'No Deriv account is linked to this Telegram chat. Link it from TradePulse first.');
    const bot = account.bot_config;
    const snapshot = account.runner_snapshot || {};
    const lines = [
        `Bot: ${safeName(bot?.name || 'No bot selected')}`,
        `Account: ${account.account_type} (${account.loginid})`,
        `State: ${account.runner_state || 'stopped'} — ${safeName(account.runner_message)}`,
        `Desired: ${account.desired_state || 'stopped'}`,
    ];
    if (Number.isFinite(Number(snapshot.totalPL))) lines.push(`Session P/L: ${Number(snapshot.totalPL) >= 0 ? '+' : ''}${Number(snapshot.totalPL).toFixed(2)} ${account.currency || ''}`.trim());
    lines.push(workerOnline ? 'Runner: online' : 'Runner: offline or execution disabled; live status may be stale and no new start is accepted.');
    return sendText(chatId, lines.join('\n'));
};

const handleCommand = async (message, command) => {
    const chatId = String(message.chat.id);
    if (message.chat.type !== 'private' || !validChatId(chatId)) return;
    const normalized = command.replace(/@\w+/, '').trim();

    if (/^\/start(?:\s|$)/i.test(normalized)) {
        return sendText(chatId, `TradePulse Telegram is ready. Chat ID: ${chatId}\nAlerts and bot controls are separate. In TradePulse, open Manage Telegram and choose Link bot controls, then tap the confirmation button sent here. You do not need to type a link code. After linking, use /startbot, /pausebot, /stopbot, /status, or /unlink. REAL starts still require a separate risk confirmation.`);
    }
    const linkMatch = normalized.match(/^\/link\s+([a-f0-9]{8})$/i);
    if (linkMatch) return linkChat(message, linkMatch);

    const account = await accountByChat(chatId);
    if (!account) return sendText(chatId, 'This Telegram chat is not linked to a Deriv account. Link it from TradePulse before using bot controls.');
    if (/^\/unlink$/i.test(normalized)) {
        if (['running', 'paused', 'awaiting_confirmation'].includes(account.desired_state)) {
            return sendText(chatId, 'Stop the remote bot first, then use /unlink.');
        }
        await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: {
                telegram_chat_id: null, pending_telegram_chat_id: null, link_code_hash: null, link_expires_at: null,
                pending_confirmation_hash: null, confirmation_expires_at: null, updated_at: new Date().toISOString(),
            },
        });
        return sendText(chatId, 'Telegram controls unlinked. This chat can no longer control the saved bot.');
    }
    if (/^\/status$/i.test(normalized)) return statusMessage(account, chatId);

    if (/^\/startbot$/i.test(normalized)) {
        if (!account.bot_config) return sendText(chatId, 'No saved bot is selected for remote control. Select and sync a saved bot in TradePulse, then try again.');
        const snapshot = account.runner_snapshot || {};
        const openIds = Array.isArray(snapshot.openContractIds) ? snapshot.openContractIds : [];
        if (snapshot.inFlight) return sendText(chatId, 'A previous order outcome is uncertain. No restart was queued; inspect Deriv open contracts and account history first.');
        const newSession = account.desired_state === 'stopped' && openIds.length === 0 && !snapshot.inFlight;
        if (!await workerIsOnline(account.account_type)) return sendText(chatId, account.account_type === 'REAL'
            ? 'The persistent worker is offline or REAL execution is disabled. No REAL start was queued.'
            : 'The persistent runner is offline or trading is disabled. No start was queued; check the worker deployment and retry later.');
        if (account.desired_state === 'running' && ['starting', 'running'].includes(account.runner_state)) return sendText(chatId, `Already running: ${safeName(account.bot_config.name)}. Use /status for runner state.`);
        if (account.account_type === 'REAL') {
            const token = randomCode(16);
            const expires = new Date(Date.now() + 3 * 60 * 1000).toISOString();
            await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
                method: 'PATCH', prefer: 'return=minimal', body: {
                    desired_state: 'awaiting_confirmation', runner_state: 'awaiting_real_confirmation',
                    runner_message: 'Waiting for a separate Telegram REAL-account risk confirmation.',
                    pending_confirmation_hash: hashCode(token), confirmation_expires_at: expires,
                    risk_acknowledged_at: null,
                    ...(newSession ? { runner_snapshot: {} } : {}),
                    updated_at: new Date().toISOString(),
                },
            });
            return sendText(chatId,
                `REAL ACCOUNT START REQUEST\n${safeName(account.bot_config.name)} can place real-money trades and losses may include the full stake. Press the separate confirmation button only if you understand and accept this risk. This request expires in 3 minutes.`,
                { inline_keyboard: [[
                    { text: 'I understand — start REAL bot', callback_data: `realstart:${token}` },
                    { text: 'Cancel', callback_data: `realcancel:${token}` },
                ]] }
            );
        }
        await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: {
                desired_state: 'running', runner_state: 'starting', runner_message: 'Start accepted; waiting for persistent worker.',
                pending_confirmation_hash: null, confirmation_expires_at: null, risk_acknowledged_at: null,
                ...(newSession ? { runner_snapshot: {} } : {}),
                updated_at: new Date().toISOString(),
            },
        });
        return sendText(chatId, `Start accepted for ${safeName(account.bot_config.name)} on DEMO. The runner will report its actual state in /status.`);
    }

    if (/^\/pausebot$/i.test(normalized)) {
        if (account.runner_state === 'stopped' && account.desired_state === 'stopped') return sendText(chatId, 'The bot is already stopped. Use /startbot to start it.');
        await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: {
                desired_state: 'paused', runner_message: 'Pause requested; open contracts will be monitored to settlement.',
                pending_confirmation_hash: null, confirmation_expires_at: null, updated_at: new Date().toISOString(),
            },
        });
        return sendText(chatId, 'Pause requested. The runner will stop opening new contracts and continue monitoring any open contract to settlement. Check /status for the actual state.');
    }

    if (/^\/stopbot$/i.test(normalized)) {
        await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: {
                desired_state: 'stopped', runner_message: 'Stop requested; waiting for any open contract to settle.',
                pending_confirmation_hash: null, confirmation_expires_at: null, updated_at: new Date().toISOString(),
            },
        });
        return sendText(chatId, 'Stop requested. No new contracts should be opened; any contract already purchased will be monitored until settlement. Check /status for the actual state.');
    }
    return sendText(chatId, 'Unknown command. Use /startbot, /pausebot, /stopbot, or /status.');
};

const handleRunnerControl = async query => {
    const chatId = String(query.message?.chat?.id || '');
    const senderId = String(query.from?.id || '');
    const action = String(query.data || '').split(':')[1];
    if (!validChatId(chatId) || query.message?.chat?.type !== 'private' || senderId !== chatId) {
        return answerCallback(query.id, 'Use the linked private chat to control this bot.');
    }
    if (!['resume', 'pause'].includes(action)) return answerCallback(query.id, 'This bot control is invalid.');

    try {
        await handleCommand(query.message, action === 'resume' ? '/startbot' : '/pausebot');
        const account = await accountByChat(chatId);
        if (account && query.message?.message_id) {
            await telegramCall('editMessageReplyMarkup', {
                chat_id: chatId,
                message_id: query.message.message_id,
                reply_markup: runnerControlKeyboard(account),
            }).catch(() => undefined);
        }
        await answerCallback(query.id, action === 'resume' ? 'Resume request checked.' : 'Pause request sent.');
    } catch (error) {
        await answerCallback(query.id, 'Could not process the bot control. Check /status.');
        throw error;
    }
};

const handleLinkConfirmation = async query => {
    const chatId = String(query.message?.chat?.id || '');
    const senderId = String(query.from?.id || '');
    if (!validChatId(chatId) || query.message?.chat?.type !== 'private' || senderId !== chatId) {
        return answerCallback(query.id, 'Open the link request in the same private chat that received it.');
    }
    const [action, token] = String(query.data || '').split(':');
    if (!token || !['linkconfirm', 'linkcancel'].includes(action) || !/^[A-F0-9]{32}$/i.test(token)) {
        return answerCallback(query.id, 'This link request is invalid. Request a new link from TradePulse.');
    }

    const tokenHash = hashCode(token);
    const expiresFilter = encodeURIComponent(new Date().toISOString());
    const pendingFilter = `pending_telegram_chat_id=eq.${encodeURIComponent(chatId)}&link_code_hash=eq.${tokenHash}&link_expires_at=gt.${expiresFilter}`;
    const rows = await rest(`${table}?${pendingFilter}&select=loginid&limit=1`);
    if (!rows?.length) return answerCallback(query.id, 'This link request expired or was already used. Request a new one from TradePulse.');

    const loginid = String(rows[0].loginid);
    if (action === 'linkcancel') {
        const cancelled = await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&${pendingFilter}`, {
            method: 'PATCH', prefer: 'return=representation', body: {
                pending_telegram_chat_id: null, link_code_hash: null, link_expires_at: null,
                updated_at: new Date().toISOString(),
            },
        });
        if (!cancelled?.length) return answerCallback(query.id, 'This link request expired or was already used.');
        await answerCallback(query.id, 'Link request cancelled.');
        return sendText(chatId, 'Telegram control linking was cancelled. No chat was linked.');
    }

    const linked = await rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}&${pendingFilter}`, {
        method: 'PATCH', prefer: 'return=representation', body: {
            telegram_chat_id: chatId, pending_telegram_chat_id: null, link_code_hash: null, link_expires_at: null,
            updated_at: new Date().toISOString(),
        },
    });
    if (!linked?.length) return answerCallback(query.id, 'This link request expired or was already used. Request a new one from TradePulse.');
    await answerCallback(query.id, 'Telegram controls linked.');
    return sendText(chatId, 'Telegram controls are linked to your Deriv account. Available commands: /startbot, /pausebot, /stopbot, /status, /unlink.');
};

const handleConfirmation = async query => {
    const chatId = String(query.message?.chat?.id || '');
    if (!validChatId(chatId) || query.message?.chat?.type !== 'private') return answerCallback(query.id, 'Use the linked private chat.');
    const [action, token] = String(query.data || '').split(':');
    const account = await accountByChat(chatId);
    if (!account || !token || !['realstart', 'realcancel'].includes(action)) return answerCallback(query.id, 'This confirmation is invalid. Request a new start.');
    const suppliedHash = hashCode(token);
    const expected = Buffer.from(String(account.pending_confirmation_hash || ''));
    const supplied = Buffer.from(suppliedHash);
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied) ||
        account.desired_state !== 'awaiting_confirmation' || Date.parse(account.confirmation_expires_at || '') < Date.now()) {
        return answerCallback(query.id, 'This confirmation expired or was already used. Request a new start.');
    }
    if (action === 'realcancel') {
        await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: {
                desired_state: 'stopped', runner_state: 'stopped', runner_message: 'REAL start cancelled in Telegram.',
                pending_confirmation_hash: null, confirmation_expires_at: null, risk_acknowledged_at: null,
                updated_at: new Date().toISOString(),
            },
        });
        await answerCallback(query.id, 'REAL start cancelled.');
        return sendText(chatId, 'REAL-account start cancelled. No bot was started.');
    }
    if (!await workerIsOnline(account.account_type)) {
        await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: {
                desired_state: 'stopped', runner_state: 'error', runner_message: 'REAL confirmation received but runner was offline; no start was queued.',
                pending_confirmation_hash: null, confirmation_expires_at: null, risk_acknowledged_at: null,
                updated_at: new Date().toISOString(),
            },
        });
        await answerCallback(query.id, 'Runner offline — no start.');
        return sendText(chatId, 'The persistent runner went offline. No REAL start was queued. Check deployment status and request a new start when it is online.');
    }
    await rest(`${table}?loginid=eq.${encodeURIComponent(account.loginid)}`, {
        method: 'PATCH', prefer: 'return=minimal', body: {
            desired_state: 'running', runner_state: 'starting', runner_message: 'REAL start confirmed in Telegram; waiting for worker authorization.',
            pending_confirmation_hash: null, confirmation_expires_at: null, risk_acknowledged_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        },
    });
    await answerCallback(query.id, 'REAL risk confirmation recorded.');
    return sendText(chatId, `REAL start confirmed for ${safeName(account.bot_config?.name)}. Check /status for the actual runner state.`);
};

module.exports = async function telegramWebhook(req, res) {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return response(res, 405, { error: 'Method not allowed.' }); }
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return response(res, 503, { error: 'Telegram bot is not configured.' });
    if (!secureEquals(req.headers['x-telegram-bot-api-secret-token'], expectedSecret())) return response(res, 403, { error: 'Webhook authentication failed.' });

    if (req.body?.callback_query) {
        if (!isConfigured()) return response(res, 503, { error: 'Persistent runner is not configured.' });
        try {
            const query = req.body.callback_query;
            if (/^runner:(?:resume|pause)$/.test(String(query.data || ''))) await handleRunnerControl(query);
            else if (/^link(?:confirm|cancel):/.test(String(query.data || ''))) await handleLinkConfirmation(query);
            else await handleConfirmation(query);
            return response(res, 200, { ok: true });
        } catch (error) { return response(res, 502, { error: safeError(error) }); }
    }
    const message = req.body?.message;
    const chatId = message?.chat?.id;
    const command = typeof message?.text === 'string' ? message.text : '';
    if (!chatId || !/^\/[a-z0-9_]+(?:@\w+)?(?:\s|$)/i.test(command)) return response(res, 200, { ok: true });
    if (!isConfigured() && !/^\/start(?:@\w+)?(?:\s|$)/i.test(command)) {
        try { await sendText(String(chatId), 'Persistent Telegram controls are not configured on the server yet.'); } catch {}
        return response(res, 200, { ok: true });
    }
    try { await handleCommand(message, command); return response(res, 200, { ok: true }); }
    catch (error) {
        try { await sendText(String(chatId), `Cloud Trader could not process that command: ${safeError(error)}`); } catch {}
        return response(res, 200, { ok: true });
    }
};
