const crypto = require('crypto');

const table = 'cloud_trader_runner_accounts';
const safeError = error => String(error?.message || error || 'Cloud runner request failed.').replace(/[\r\n\u0000-\u001f]/g, ' ').slice(0, 180);

const supabaseConfig = () => ({
    url: String(process.env.CLOUD_TRADER_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    key: process.env.CLOUD_TRADER_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '',
});

const encryptionKey = () => {
    const configured = String(process.env.CLOUD_TRADER_ENCRYPTION_KEY || '').trim();
    if (configured) {
        const key = /^[a-f0-9]{64}$/i.test(configured)
            ? Buffer.from(configured, 'hex')
            : Buffer.from(configured, 'base64');
        if (key.length !== 32) throw new Error('CLOUD_TRADER_ENCRYPTION_KEY must encode exactly 32 random bytes (base64 or 64 hex characters).');
        return key;
    }
    const { url, key } = supabaseConfig();
    if (!url || !key) throw new Error('Cloud Trader encryption is not configured.');
    // Backward-compatible fallback for deployments that already have only the
    // Supabase server secret. A dedicated, independently generated encryption
    // key remains preferred; HKDF keeps the derived AES key purpose-separated.
    return Buffer.from(crypto.hkdfSync(
        'sha256',
        Buffer.from(key, 'utf8'),
        Buffer.from(url, 'utf8'),
        Buffer.from('tradepulse-cloud-trader-deriv-oauth-aes-256-gcm-v1', 'utf8'),
        32,
    ));
};

const isConfigured = () => {
    const { url, key } = supabaseConfig();
    if (!url || !key) return false;
    try { encryptionKey(); return true; } catch { return false; }
};

const rest = async (path, { method = 'GET', body, prefer } = {}) => {
    const { url, key } = supabaseConfig();
    if (!url || !key) throw new Error('Cloud runner database is not configured.');
    const response = await fetch(`${url}/rest/v1/${path}`, {
        method,
        headers: {
            apikey: key,
            ...(!key.startsWith('sb_secret_') ? { Authorization: `Bearer ${key}` } : {}),
            'Content-Type': 'application/json',
            ...(prefer ? { Prefer: prefer } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || `Cloud runner database returned ${response.status}.`);
    return data;
};

const encryptToken = token => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
    return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
};

const decryptToken = value => {
    const [version, ivText, tagText, cipherText] = String(value || '').split('.');
    if (version !== 'v1' || !ivText || !tagText || !cipherText) throw new Error('Stored Deriv credential has an unsupported format.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(cipherText, 'base64url')), decipher.final()]).toString('utf8');
};

const hashCode = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const randomCode = bytes => crypto.randomBytes(bytes).toString('hex');
const validLoginId = value => /^[A-Z0-9]{3,32}$/.test(String(value || ''));
const validChatId = value => /^-?\d{5,20}$/.test(String(value || ''));

const validateDerivToken = async (token, expectedLoginid) => {
    const environment = String(process.env.DERIV_ENV || process.env.NEXT_PUBLIC_DERIV_ENV || '').toLowerCase();
    const baseUrl = process.env.DERIV_OPTIONS_API_BASE_URL || (environment === 'preview'
        ? 'https://staging-api.derivws.com/trading/v1/options'
        : 'https://api.derivws.com/trading/v1/options');
    const endpoint = `${String(baseUrl).replace(/\/$/, '')}/accounts`;
    const appId = String(process.env.DERIV_OAUTH_APP_ID || process.env.NEXT_PUBLIC_DERIV_APP_ID || '').trim();
    const headers = [
        { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(appId ? { 'Deriv-App-ID': appId } : {}) },
        ...(appId ? [{ Authorization: `Bearer ${token}`, Accept: 'application/json' }] : []),
    ];
    let lastFailure = null;
    for (const requestHeaders of headers) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        try {
            const response = await fetch(endpoint, { method: 'GET', headers: requestHeaders, signal: controller.signal });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
                lastFailure = response.status === 401 || response.status === 403
                    ? new Error('Deriv OAuth credential was rejected. Reauthorize from TradePulse.')
                    : new Error(`Deriv account verification failed (${response.status}).`);
                if (response.status === 401 || response.status === 403) continue;
                throw lastFailure;
            }
            const accounts = Array.isArray(payload?.data) ? payload.data : [];
            const account = accounts.find(item => String(item.account_id || item.loginid) === String(expectedLoginid));
            if (!account) throw new Error('The selected Deriv account is not authorized by this OAuth session.');
            const id = String(account.account_id || account.loginid);
            const type = String(account.account_type || '').toLowerCase();
            const isDemo = type === 'demo' || type === 'virtual' || account.is_virtual === true || /^VRTC/i.test(id);
            const currency = String(account.currency || '').toUpperCase();
            return {
                loginid: id,
                accountType: isDemo ? 'DEMO' : 'REAL',
                currency: /^[A-Z]{3,12}$/.test(currency) ? currency : 'USD',
            };
        } catch (error) {
            if (error?.name === 'AbortError') lastFailure = new Error('Deriv account verification timed out.');
            else if (!lastFailure || !String(error?.message || '').includes('Deriv OAuth credential was rejected')) lastFailure = error;
            if (error?.name === 'AbortError') break;
        } finally {
            clearTimeout(timeout);
        }
    }
    if (lastFailure?.message?.includes('Deriv OAuth credential was rejected')) throw lastFailure;
    if (lastFailure?.message?.includes('not authorized')) throw lastFailure;
    throw lastFailure || new Error('Could not verify the Deriv OAuth session.');
};

const sanitizeBot = bot => {
    if (bot == null) return null;
    const ids = new Set([
        'even-odd-ai', 'over4-under5-ai', 'rise-fall-ai', 'over2-rec-evenodd', 'over2-rec-range',
        'under7-rec-evenodd', 'under7-rec-evenodd-virtual', 'under7-rec-range', 'same-digit-differ', 'top-digit-matches',
        'extreme-digit-reversal', 'digit-frequency-imbalance', 'alternating-digit-pattern', 'digit-momentum-exhaustion',
        'multi-window-digit-consensus', 'statistical-regime-switcher', 'trend-ema-confluence', 'digit-transition-matrix',
        'cross-market-opportunity-scanner', 'volatility-compression-breakout', 'mean-reversion-channel', 'adaptive-ensemble-strategy',
    ]);
    if (typeof bot.id !== 'string' || bot.id.length > 100 || !ids.has(String(bot.strategyId))) throw new Error('The selected saved bot is invalid or uses an unsupported strategy.');
    const number = (value, fallback, min, max) => {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.max(min, Math.min(max, parsed));
    };
    const scope = String(bot.marketScope || 'ALL');
    const allowedMarkets = new Set(['ALL', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100', '1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V']);
    if (!allowedMarkets.has(scope)) throw new Error('The saved bot market scope is invalid.');
    return {
        id: bot.id,
        name: String(bot.name || 'My bot').replace(/[<>\u0000-\u001f]/g, '').slice(0, 60) || 'My bot',
        strategyId: String(bot.strategyId),
        marketScope: scope,
        stake: number(bot.stake, 0.5, 0.35, 10000),
        ticks: Math.round(number(bot.ticks, 1, 1, 10)),
        takeProfit: number(bot.takeProfit, 5, 0.5, 1000000),
        stopLoss: number(bot.stopLoss, 30, 0.5, 1000000),
        martingale: number(bot.martingale, 2, 1, 10),
        entryCount: Math.round(number(bot.entryCount, 5, 1, 1000)),
        recoveryCount: Math.round(number(bot.recoveryCount, 3, 1, 1000)),
        matchDigitCount: Math.round(number(bot.matchDigitCount, 5, 5, 7)),
        virtualLosses: Math.round(number(bot.virtualLosses, 1, 1, 10)),
        recoveryEnabled: bot.recoveryEnabled === true,
    };
};

const accountByChat = async chatId => {
    if (!validChatId(chatId)) return null;
    const rows = await rest(`${table}?telegram_chat_id=eq.${encodeURIComponent(chatId)}&select=loginid,account_type,currency,bot_config,desired_state,runner_state,runner_message,runner_snapshot,last_heartbeat_at,pending_confirmation_hash,confirmation_expires_at&limit=1`);
    return rows?.[0] || null;
};

module.exports = {
    table, safeError, rest, isConfigured, encryptToken, decryptToken, hashCode, randomCode,
    validLoginId, validChatId, validateDerivToken, sanitizeBot, accountByChat,
};
