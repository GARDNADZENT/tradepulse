const fallbackAppUrl = 'https://tradepulse-lovat.vercel.app/';

const openBotUrl = () => {
    const configured = String(process.env.TRADEPULSE_APP_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
    const input = configured
        ? (/^https?:\/\//i.test(configured) ? configured : `https://${configured}`)
        : fallbackAppUrl;
    try {
        const url = new URL(input);
        if (url.protocol !== 'https:' || url.username || url.password) return `${fallbackAppUrl}#ai_bots`;
        url.pathname = '/';
        url.search = '';
        url.hash = 'ai_bots';
        return url.toString();
    } catch {
        return `${fallbackAppUrl}#ai_bots`;
    }
};

const runnerControlKeyboard = account => {
    const active = ['running', 'awaiting_confirmation'].includes(account?.desired_state) ||
        (account?.desired_state == null && ['starting', 'running', 'awaiting_real_confirmation'].includes(account?.runner_state));
    return {
        inline_keyboard: [[
            {
                text: active ? '⏸ Pause bot' : '▶️ Resume bot',
                callback_data: active ? 'runner:pause' : 'runner:resume',
            },
            { text: '📊 Open bot ↗', url: openBotUrl() },
        ]],
    };
};

module.exports = { runnerControlKeyboard, openBotUrl };
