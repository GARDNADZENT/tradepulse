export type RunnerBotConfig = {
    id: string;
    name: string;
    strategyId: string;
    marketScope: string;
    stake: string | number;
    ticks: string | number;
    takeProfit: string | number;
    stopLoss: string | number;
    martingale: string | number;
    entryCount: number;
    recoveryCount: number;
    matchDigitCount: number;
    virtualLosses: string | number;
    recoveryEnabled?: boolean;
};

const oauthContext = () => {
    if (typeof window === 'undefined') return null;
    try {
        const auth = JSON.parse(window.localStorage.getItem('auth_info') || 'null');
        const loginid = String(window.localStorage.getItem('active_loginid') || '');
        if (!auth?.access_token || !loginid) return null;
        // PAT sessions are not OAuth reauthorization and are deliberately not
        // copied into the persistent server-side credential vault.
        if (String(auth.access_token).startsWith('pat_')) return null;
        return { accessToken: String(auth.access_token), loginid };
    } catch {
        return null;
    }
};

export const cloudRunnerRequest = async (
    action: 'sync' | 'link' | 'unlink' | 'status',
    extra: Record<string, unknown> = {}
): Promise<{ ok: boolean; error?: string; data?: any }> => {
    const auth = oauthContext();
    if (!auth) return { ok: false, error: 'Persistent Telegram controls need a Deriv OAuth session. Reauthorize from TradePulse; personal access tokens are not stored by the runner.' };
    try {
        const response = await fetch('/api/cloud-trader', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ...auth, ...extra }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return { ok: false, error: data.error || 'The persistent runner could not update its secure state.' };
        return { ok: true, data };
    } catch {
        return { ok: false, error: 'Could not reach the persistent runner API.' };
    }
};

export const syncSavedBotWithRunner = (bot: RunnerBotConfig | null, clearSelection = false) =>
    cloudRunnerRequest('sync', { bot, ...(clearSelection ? { clearSelection: true } : {}) });
