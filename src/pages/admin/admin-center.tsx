import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAuthInfo } from '@/external/deriv-core';
import { generateOAuthURL } from '@/components/shared';
import { TAB_IDS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import {
    getActiveTenantConfig,
    getEffectiveEnabledTabs,
    getTenantLogoSrc,
    setActiveTenantConfig,
    setGlobalEnabledTabs,
    subscribeActiveTenantConfig,
    subscribeEnabledTabs,
} from '@/services/site-config/site-runtime-config';
import './admin-center.scss';

type AppBreakdown = {
    app_id: string;
    app_markup_usd: number;
    contract_count: number;
    client_count: number;
    volume_usd: number;
    payout_usd: number;
};

type MarkupReport = {
    total_app_markup_usd: number;
    total_contract_count: number;
    total_client_count: number;
    total_volume_usd: number;
    total_payout_usd: number;
    breakdown: AppBreakdown[];
};

type ManagedSiteOption = {
    id: string;
    slug: string;
    brand_name: string;
    vercel_domain: string;
    custom_domain: string;
    status: string;
};

const GLOBAL_SETTINGS_TARGET = 'global';

export const findManagedSiteForHostname = (sites: ManagedSiteOption[], hostname: string): ManagedSiteOption | undefined => {
    const currentHost = hostname.toLowerCase().replace(/^www\./, '');
    const hostSlug = currentHost.endsWith('.vercel.app')
        ? currentHost.replace(/\.vercel\.app$/, '')
        : '';
    const exactMatch = sites.find(site =>
        site.custom_domain.toLowerCase() === currentHost
        || site.vercel_domain.toLowerCase() === currentHost
        || Boolean(hostSlug && site.slug.toLowerCase() === hostSlug)
    );
    if (exactMatch || !hostSlug) return exactMatch;

    // Stable and deployment-specific Vercel aliases append a generated suffix
    // to the project slug. Prefer the longest registered slug to avoid a
    // shorter site name matching another site's prefix.
    return sites
        .filter(site => hostSlug.startsWith(`${site.slug.toLowerCase()}-`))
        .sort((left, right) => right.slug.length - left.slug.length)[0];
};

const TAB_LABELS: Record<string, string> = {
    'id-dbot-dashboard': 'Dashboard',
    'id-bot-builder': 'Bot Builder',
    'id-ai-developer': 'AI Developer',
    'id-trading-bots': 'AI Bots',
    'id-dtrader': 'DTrader',
    'id-ai-bots': 'AI Scanner',
    'id-auto-trades': 'Auto Trades',
    'id-tick-pulse': 'TickPulse',
    'id-trading-view': 'TradingView',
    'id-copy-trading': 'Copy Trading',
    'id-calculator': 'Calculator',
    'id-analysis-tool': 'Analysis Tool',
    'id-digits-analysis': 'Digits Analysis',
    'id-tradepulse': 'TradePulse',
    'id-market-scanner': 'Market Scanner',
};

const TAB_DESCRIPTIONS: Record<string, string> = {
    'id-dbot-dashboard': 'Your overview, balance, and recent activity.',
    'id-bot-builder': 'Create and edit visual trading bots.',
    'id-ai-developer': 'Build AI-assisted trading tools and scripts.',
    'id-trading-bots': 'Browse AI bot XML presets and load them into Bot Builder.',
    'id-dtrader': 'Trade manually with the Deriv interface.',
    'id-ai-bots': 'Configure and run live AI Scanner strategies.',
    'id-auto-trades': 'Configure automated trading presets.',
    'id-tick-pulse': 'Watch live market ticks and momentum.',
    'id-trading-view': 'Explore charts and market analysis.',
    'id-copy-trading': 'Connect to supported copy-trading tools.',
    'id-calculator': 'Estimate trade costs and outcomes.',
    'id-analysis-tool': 'Review trading data and market signals.',
    'id-digits-analysis': 'Explore digit frequency and patterns.',
    'id-tradepulse': 'Open your TradePulse account tools.',
    'id-market-scanner': 'Scan supported markets for setups.',
};

const TAB_BADGES: Record<string, string> = {
    'id-dbot-dashboard': 'DB',
    'id-bot-builder': 'BB',
    'id-ai-developer': 'AI',
    'id-trading-bots': 'AI',
    'id-dtrader': 'DT',
    'id-ai-bots': 'AS',
    'id-auto-trades': 'AT',
    'id-tick-pulse': 'TP',
    'id-trading-view': 'TV',
    'id-copy-trading': 'CT',
    'id-calculator': '∑',
    'id-analysis-tool': 'AN',
    'id-digits-analysis': 'DG',
    'id-tradepulse': 'TP',
    'id-market-scanner': 'MS',
};

export const getDerivAccessToken = (client: any): string => {
    const firstNonEmptyString = (...values: unknown[]): string =>
        values.find((value): value is string => typeof value === 'string' && Boolean(value.trim()))?.trim() || '';

    // Prefer the OAuth access token, which carries the explicitly granted
    // application_read scope needed by Deriv's commission-report endpoint.
    try {
        const authInfo = getAuthInfo() as { access_token?: string } | null;
        const oauthToken = firstNonEmptyString(authInfo?.access_token);
        if (oauthToken) return oauthToken;
    } catch {
        // Fall through to client and legacy token stores.
    }

    try {
        const fromClient = client?.getToken?.();
        const clientToken = typeof fromClient === 'string'
            ? fromClient
            : firstNonEmptyString(fromClient?.token, fromClient?.access_token);
        if (clientToken.trim()) return clientToken.trim();
    } catch {
        // A not-yet-hydrated client store must not hide an available token below.
    }

    try {
        if (typeof window !== 'undefined') {
            return firstNonEmptyString(
                window.localStorage.getItem('deriv_api_token'),
                window.localStorage.getItem('authToken')
            );
        }
    } catch {
        // Storage may be unavailable in a restricted browser context.
    }
    return '';
};

const ADMIN_OAUTH_RETURN_KEY = 'tp_admin_return_after_oauth';
const ADMIN_OAUTH_ERROR_KEY = 'tp_admin_oauth_error';

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const money = (amount: number, currency = 'USD') =>
    new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);

const AdminCenter: React.FC = () => {
    const store = useStore();
    const client = store?.client;
    const loginid = String(client?.loginid || '');
    const isDemo = Boolean(client?.is_virtual || loginid.startsWith('VRTC'));
    const [section, setSection] = useState<'overview' | 'audience' | 'commissions' | 'tabs'>('overview');
    const [rangeDays, setRangeDays] = useState(30);
    const [report, setReport] = useState<MarkupReport | null>(null);
    const [enabledTabs, setEnabledTabs] = useState<string[]>(getEffectiveEnabledTabs);
    const confirmedTabsRef = useRef<string[]>(getEffectiveEnabledTabs());
    const targetManuallySelectedRef = useRef(false);
    const [managedSites, setManagedSites] = useState<ManagedSiteOption[]>([]);
    const [selectedSiteId, setSelectedSiteId] = useState<string>(() => getActiveTenantConfig()?.id || GLOBAL_SETTINGS_TARGET);
    const [settingsStatus, setSettingsStatus] = useState<'loading' | 'ready' | 'saving' | 'error' | 'unavailable'>('loading');
    const [settingsMessage, setSettingsMessage] = useState('Verifying your Deriv account…');
    const [settingsSaveError, setSettingsSaveError] = useState('');
    const [reportStatus, setReportStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const [reportMessage, setReportMessage] = useState('');
    const [reportUpdatedAt, setReportUpdatedAt] = useState<Date | null>(null);

    useEffect(() => subscribeEnabledTabs(setEnabledTabs), []);
    useEffect(() => subscribeActiveTenantConfig(config => {
        if (config && !targetManuallySelectedRef.current) setSelectedSiteId(config.id);
    }), []);

    const adminRequest = useCallback(async (body: Record<string, unknown>) => {
        const token = getDerivAccessToken(client);
        if (!token) throw new Error('Sign in to Deriv on TradePulse to verify owner access.');
        const response = await fetch('/api/admin-site-settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error || 'The admin request was not accepted.');
        return payload;
    }, [client]);

    const fetchSettings = useCallback(async () => {
        setSettingsStatus('loading');
        if (!getDerivAccessToken(client)) {
            const oauthErrorCode = window.sessionStorage.getItem(ADMIN_OAUTH_ERROR_KEY);
            if (oauthErrorCode) {
                window.sessionStorage.removeItem(ADMIN_OAUTH_ERROR_KEY);
                setSettingsStatus('unavailable');
                setSettingsMessage(oauthErrorCode === 'scope'
                    ? 'Deriv rejected the reporting permission. In the Deriv Developer Dashboard, enable application_read for the TradePulse OAuth app, then try again.'
                    : 'Deriv sign-in did not complete. Try signing in again with your owner account.');
                return;
            }
        }
        try {
            const sitePayload = await adminRequest({ action: 'list_sites' });
            const sites = Array.isArray(sitePayload.sites) ? sitePayload.sites as ManagedSiteOption[] : [];
            setManagedSites(sites);
            const hostSite = findManagedSiteForHostname(sites, window.location.hostname);
            const activeTenantId = getActiveTenantConfig()?.id;
            const resolvedSiteId = [activeTenantId, hostSite?.id].find(id => id && sites.some(site => site.id === id));
            const selectedExists = selectedSiteId === GLOBAL_SETTINGS_TARGET || sites.some(site => site.id === selectedSiteId);
            // Runtime tenant hydration is asynchronous. Unless the owner explicitly
            // picked a target, prefer the site matching this hostname over the
            // global defaults—even when the admin screen mounted before hydration.
            // When there is only one active managed site, use it as the safe
            // default even on a Vercel alias that cannot be matched to its slug.
            const defaultSiteId = resolvedSiteId || (sites.length === 1 ? sites[0].id : undefined);
            const targetId = !targetManuallySelectedRef.current && defaultSiteId
                ? defaultSiteId
                : selectedExists
                    ? selectedSiteId
                    : GLOBAL_SETTINGS_TARGET;
            if (targetId !== selectedSiteId) setSelectedSiteId(targetId);

            const payload = await adminRequest({
                action: 'get',
                site_id: targetId === GLOBAL_SETTINGS_TARGET ? null : targetId,
            });
            const tabs = Array.isArray(payload.enabled_tabs) && payload.enabled_tabs.length
                ? payload.enabled_tabs as string[]
                : TAB_IDS;
            setEnabledTabs(tabs);
            confirmedTabsRef.current = tabs;
            const tenantConfig = getActiveTenantConfig();
            if (tenantConfig?.id === targetId) setActiveTenantConfig({ ...tenantConfig, enabled_tabs: tabs });
            else if (targetId === GLOBAL_SETTINGS_TARGET) setGlobalEnabledTabs(tabs);
            setSettingsStatus('ready');
            setSettingsSaveError('');
            setSettingsMessage(`Owner access verified for ${payload.loginid || loginid}.`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Admin access could not be verified.';
            setSettingsStatus(/sign in/i.test(message) ? 'unavailable' : 'error');
            setSettingsMessage(message);
        }
    }, [adminRequest, client, loginid, selectedSiteId]);

    const loadMarkupReport = useCallback(async () => {
        if (settingsStatus !== 'ready') {
            if (settingsStatus === 'error' || settingsStatus === 'unavailable') {
                setReportStatus('error');
                setReportMessage('Verify owner access before requesting commission data.');
            }
            return;
        }
        if (!loginid || isDemo) {
            setReportStatus('error');
            setReportMessage('Connect your real Deriv account to read app markup reports. Demo accounts are not included.');
            return;
        }
        setReportStatus('loading');
        setReportMessage('');
        const dateTo = dateOnly(new Date());
        const from = new Date();
        from.setUTCDate(from.getUTCDate() - rangeDays + 1);
        try {
            const payload = await adminRequest({ action: 'report', date_from: dateOnly(from), date_to: dateTo });
            if (!payload.data) throw new Error('Deriv returned an empty markup report.');
            setReport(payload.data as MarkupReport);
            setReportUpdatedAt(new Date());
            setReportStatus('ready');
        } catch (error) {
            setReport(null);
            setReportStatus('error');
            setReportMessage(error instanceof Error ? error.message : 'Deriv markup reports could not be loaded.');
        }
    }, [adminRequest, isDemo, loginid, rangeDays, settingsStatus]);

    useEffect(() => { void fetchSettings(); }, [fetchSettings]);
    useEffect(() => { void loadMarkupReport(); }, [loadMarkupReport]);

    const appBreakdown = useMemo(() => report?.breakdown || [], [report]);
    const totalMarkup = Number(report?.total_app_markup_usd || 0);
    const activeTraders = Number(report?.total_client_count || 0);
    const totalContracts = Number(report?.total_contract_count || 0);

    const saveTabs = async (tabsToSave: string[] = enabledTabs) => {
        if (!tabsToSave.length) {
            setSettingsSaveError('Keep at least one site tab enabled.');
            return;
        }
        setSettingsStatus('saving');
        setSettingsSaveError('');
        try {
            const targetId = selectedSiteId === GLOBAL_SETTINGS_TARGET ? null : selectedSiteId;
            const payload = await adminRequest({ action: 'save', enabled_tabs: tabsToSave, site_id: targetId });
            const tabs = Array.isArray(payload.enabled_tabs) ? payload.enabled_tabs as string[] : tabsToSave;
            setEnabledTabs(tabs);
            confirmedTabsRef.current = tabs;
            const tenantConfig = getActiveTenantConfig();
            if (tenantConfig?.id === targetId) setActiveTenantConfig({ ...tenantConfig, enabled_tabs: tabs });
            else if (!targetId) setGlobalEnabledTabs(tabs);
            setSettingsStatus('ready');
            setSettingsSaveError('');
            const targetName = managedSites.find(site => site.id === targetId)?.brand_name || 'global platform';
            setSettingsMessage(`Navigation saved for ${targetName}. The selected site uses these settings after refresh.`);
        } catch (error) {
            // Keep the owner area available, restore the last confirmed state,
            // and show the storage failure instead of pretending the toggle saved.
            setEnabledTabs(confirmedTabsRef.current);
            setSettingsStatus('ready');
            setSettingsSaveError(error instanceof Error ? error.message : 'Navigation could not be saved.');
            setSettingsMessage('The last navigation change was not saved.');
        }
    };

    const toggleTab = (tabId: string) => {
        const nextTabs = enabledTabs.includes(tabId)
            ? enabledTabs.filter(id => id !== tabId)
            : [...enabledTabs, tabId];
        if (!nextTabs.length) {
            setSettingsSaveError('Keep at least one site tab enabled.');
            return;
        }
        setEnabledTabs(nextTabs);
        void saveTabs(nextTabs);
    };

    const nav: Array<{ id: typeof section; label: string; icon: string }> = [
        { id: 'overview', label: 'Overview', icon: '◫' },
        { id: 'audience', label: 'Audience', icon: '♙' },
        { id: 'commissions', label: 'Commissions', icon: '◈' },
        { id: 'tabs', label: 'Site tabs', icon: '☷' },
    ];

    const audienceRows = appBreakdown.length ? appBreakdown : [];
    const heading = section === 'overview' ? 'Admin overview' : nav.find(item => item.id === section)?.label;

    const startDerivLogin = async () => {
        try {
            window.sessionStorage.removeItem(ADMIN_OAUTH_ERROR_KEY);
            window.sessionStorage.setItem(ADMIN_OAUTH_RETURN_KEY, '1');
            const oauthUrl = await generateOAuthURL(undefined, true);
            if (oauthUrl) {
                window.location.assign(oauthUrl);
                return;
            }
        } catch {
            // Fall through to the guarded message below if OAuth cannot start.
        }
        window.sessionStorage.removeItem(ADMIN_OAUTH_RETURN_KEY);
        setSettingsMessage('Could not start Deriv sign-in. Please try again.');
    };

    if (settingsStatus === 'loading') {
        return <AdminAccessGate loading message='Checking your Deriv account and owner access…' onLogin={startDerivLogin} onRetry={fetchSettings} />;
    }
    if (settingsStatus === 'error' || settingsStatus === 'unavailable') {
        return <AdminAccessGate message={settingsMessage} onLogin={startDerivLogin} onRetry={fetchSettings} />;
    }

    return (
        <div className='tp-admin'>
            <aside className='tp-admin__sidebar'>
                <a className='tp-admin__brand' href='/' aria-label='Return to TradePulse'>
                    <img src={getTenantLogoSrc()} alt='TradersPulse' />
                    <span>ADMIN</span>
                </a>
                <nav aria-label='Admin navigation'>
                    {nav.map(item => (
                        <button key={item.id} type='button' className={section === item.id ? 'tp-admin__nav-item tp-admin__nav-item--active' : 'tp-admin__nav-item'} onClick={() => setSection(item.id)}>
                            <span aria-hidden='true'>{item.icon}</span>{item.label}
                        </button>
                    ))}
                </nav>
                <div className='tp-admin__sidebar-footer'>Same TradePulse deployment<br />Owner tools</div>
            </aside>

            <main className='tp-admin__main'>
                <header className='tp-admin__header'>
                    <div>
                        <p className='tp-admin__eyebrow'>TRADERS PULSE · SITE CONTROL</p>
                        <h1>{heading}</h1>
                        <p className='tp-admin__subtitle'>Deriv-reported markup and site controls for your TradePulse account.</p>
                    </div>
                    <div className='tp-admin__account'>
                        <span className={`tp-admin__status ${settingsStatus === 'ready' ? 'tp-admin__status--connected' : ''}`}><i />{settingsStatus === 'ready' ? 'OWNER VERIFIED' : 'DERIV ACCOUNT'}</span>
                        <span className='tp-admin__loginid'>{loginid || 'Not signed in'}</span>
                    </div>
                </header>

                <div className='tp-admin__toolbar'>
                    <div className='tp-admin__range' aria-label='Commission report date range'>
                        {[7, 30, 90].map(days => <button key={days} type='button' className={rangeDays === days ? 'is-active' : ''} onClick={() => setRangeDays(days)}>{days} days</button>)}
                    </div>
                    <button type='button' className='tp-admin__refresh' onClick={() => { void loadMarkupReport(); void fetchSettings(); }}>↻ <span>Refresh from Deriv</span></button>
                </div>

                {(reportStatus === 'error' || settingsStatus === 'error' || settingsStatus === 'unavailable') && (
                    <div className='tp-admin__notice' role='status'>
                        <strong>{reportStatus === 'error' ? 'Commission report unavailable' : 'Admin setup / access'}</strong>
                        <span>{reportStatus === 'error' ? reportMessage : settingsMessage}</span>
                        {reportStatus === 'error' && /application_read|insufficient scopes/i.test(reportMessage) && (
                            <div className='tp-admin__notice-actions'>
                                <span>After enabling Application insights for the TradePulse OAuth app, reconnect to grant the new permission.</span>
                                <button type='button' className='tp-admin__text-button' onClick={startDerivLogin}>
                                    Reconnect Deriv for report access
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {section === 'overview' && <>
                    <section className='tp-admin__metrics' aria-label='Deriv commission summary'>
                        <article className='tp-admin__metric'><span>Requested markup target</span><strong>2.5%</strong><small>Current trade code does not attach this rate; Deriv report is authoritative</small></article>
                        <article className='tp-admin__metric'><span>Markup reported by Deriv</span><strong>{reportStatus === 'loading' ? 'Loading…' : reportStatus === 'ready' ? money(totalMarkup) : '—'}</strong><small>USD · selected date range</small></article>
                        <article className='tp-admin__metric'><span>Active traders</span><strong>{reportStatus === 'loading' ? '…' : reportStatus === 'ready' ? activeTraders.toLocaleString() : '—'}</strong><small>Distinct client accounts in Deriv report</small></article>
                        <article className='tp-admin__metric'><span>Contracts</span><strong>{reportStatus === 'loading' ? '…' : reportStatus === 'ready' ? totalContracts.toLocaleString() : '—'}</strong><small>Count returned by Deriv</small></article>
                    </section>
                    <section className='tp-admin__panel'>
                        <div className='tp-admin__panel-heading'><div><h2>Registered app activity</h2><p>Deriv aggregate markup, distinct clients and contract counts by application · latest hour may be omitted</p></div><span className='tp-admin__live-label'>DERIV REPORT</span></div>
                        <AppTable apps={appBreakdown} loading={reportStatus === 'loading'} emptyMessage={reportStatus === 'error' ? reportMessage : 'No application activity was returned for this period.'} />
                    </section>
                </>}

                {section === 'audience' && <section className='tp-admin__panel'>
                    <div className='tp-admin__panel-heading'><div><h2>Traders using your app</h2><p>Deriv currently provides distinct-client counts by registered application, not individual client identities.</p></div></div>
                    <div className='tp-admin__audience-total'><strong>{reportStatus === 'loading' ? '…' : reportStatus === 'ready' ? activeTraders.toLocaleString() : '—'}</strong><span>distinct client accounts · selected period</span></div>
                    <AppTable apps={audienceRows} loading={reportStatus === 'loading'} emptyMessage={reportStatus === 'error' ? reportMessage : 'No client activity was returned for this period.'} />
                </section>}

                {section === 'commissions' && <section className='tp-admin__panel'>
                    <div className='tp-admin__panel-heading'><div><h2>Markup report</h2><p>Actual aggregates from Deriv—not commission estimated from stakes or trades.</p></div></div>
                    <div className='tp-admin__commission-total'><span>Total app markup (USD)</span><strong>{reportStatus === 'loading' ? 'Loading…' : reportStatus === 'ready' ? money(totalMarkup) : '—'}</strong></div>
                    <AppTable apps={appBreakdown} loading={reportStatus === 'loading'} emptyMessage={reportStatus === 'error' ? reportMessage : 'No markup activity was returned for this period.'} showMarkup />
                </section>}

                {section === 'tabs' && <section className='tp-admin__tabs-layout'>
                    <div className='tp-admin__panel tp-admin__tabs-panel'>
                        <div className='tp-admin__panel-heading tp-admin__tabs-heading'>
                            <div><h2>Site navigation</h2><p>Choose which built-in features visitors can see. Changes save automatically.</p></div>
                            <div className='tp-admin__site-target'>
                                <span aria-hidden='true'>◎</span>
                                <label>
                                    <small>Control this site</small>
                                    <select
                                        aria-label='Select site to control'
                                        value={selectedSiteId}
                                        disabled={settingsStatus !== 'ready'}
                                        onChange={event => {
                                            targetManuallySelectedRef.current = true;
                                            setSelectedSiteId(event.target.value);
                                        }}
                                    >
                                        <option value={GLOBAL_SETTINGS_TARGET}>Primary platform · global defaults</option>
                                        {managedSites.map(site => (
                                            <option key={site.id} value={site.id}>
                                                {site.brand_name} · {site.custom_domain || site.vercel_domain || `${site.slug}.vercel.app`}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            </div>
                        </div>
                        <div className='tp-admin__tab-summary'>
                            <span>{enabledTabs.length} of {TAB_IDS.length} features visible</span>
                            <span>{settingsStatus === 'saving' ? 'Saving changes…' : settingsSaveError ? 'Save failed' : 'Autosave on'}</span>
                        </div>
                        <div className='tp-admin__tab-list'>
                            {TAB_IDS.map(tabId => <label className={`tp-admin__tab-row ${enabledTabs.includes(tabId) ? 'is-enabled' : ''}`} key={tabId}>
                                <span className='tp-admin__tab-badge' aria-hidden='true'>{TAB_BADGES[tabId] || 'TP'}</span>
                                <span className='tp-admin__tab-copy'>
                                    <strong>{TAB_LABELS[tabId] || tabId}</strong>
                                    <small>{TAB_DESCRIPTIONS[tabId] || 'TradePulse feature and tools.'}</small>
                                </span>
                                <input type='checkbox' checked={enabledTabs.includes(tabId)} disabled={settingsStatus !== 'ready'} onChange={() => toggleTab(tabId)} aria-label={`Show ${TAB_LABELS[tabId] || tabId}`} />
                            </label>)}
                        </div>
                        <div className='tp-admin__save-row'>
                            {settingsSaveError
                                ? <span className='tp-admin__save-error' role='alert'>{settingsSaveError}</span>
                                : <span>{settingsStatus === 'saving' ? 'Saving navigation…' : `${enabledTabs.length} features are enabled. Changes apply to this site after save.`}</span>}
                        </div>
                    </div>
                    <aside className='tp-admin__help-panel'><strong>What these switches do</strong><p>Turn a feature off to hide its navigation entry from visitors. The setting is stored for the selected site and applies when the site reloads.</p><strong>Adding a new feature</strong><p>This control manages existing TradePulse features only. New features must be built and deployed before they can appear here.</p></aside>
                </section>}

                <footer className='tp-admin__footer'><span>{settingsMessage}</span><span>{reportUpdatedAt ? `Report refreshed ${reportUpdatedAt.toLocaleTimeString()}` : 'Reports use Deriv application markup data'}</span></footer>
            </main>
        </div>
    );
};

const AdminAccessGate: React.FC<{
    loading?: boolean;
    message: string;
    onLogin: () => void;
    onRetry: () => void;
}> = ({ loading = false, message, onLogin, onRetry }) => {
    const visibleMessage = /not authorized/i.test(message)
        ? 'This Deriv account is not authorized for site-owner controls.'
        : message;

    return (
        <div className='tp-admin__gate'>
            <section className='tp-admin__gate-card' aria-live='polite'>
                <span className='tp-admin__gate-kicker'>TRADERS PULSE · OWNER AREA</span>
                <h1>{loading ? 'Verifying access' : 'Owner access required'}</h1>
                <p>{loading ? message : visibleMessage}</p>
                {!loading && <button type='button' className='tp-admin__primary-button' onClick={onLogin}>Sign in with Deriv</button>}
                <button type='button' className='tp-admin__gate-retry' onClick={onRetry} disabled={loading}>Check access again</button>
                <a href='/'>Return to TradePulse</a>
            </section>
        </div>
    );
};

const AppTable: React.FC<{ apps: AppBreakdown[]; loading: boolean; emptyMessage: string; showMarkup?: boolean }> = ({ apps, loading, emptyMessage, showMarkup = false }) => (
    <div className='tp-admin__table-wrap'>
        <table><thead><tr><th>Application ID</th><th>Distinct traders</th><th>Contracts</th>{showMarkup && <th>Markup (USD)</th>}</tr></thead>
            <tbody>{apps.map(app => <tr key={app.app_id}>
                <td className='tp-admin__mono'>{app.app_id}</td><td>{Number(app.client_count || 0).toLocaleString()}</td><td>{Number(app.contract_count || 0).toLocaleString()}</td>
                {showMarkup && <td className='tp-admin__amount'>{money(Number(app.app_markup_usd || 0))}</td>}
            </tr>)}</tbody>
        </table>
        {!apps.length && <div className='tp-admin__empty'>{loading ? 'Loading Deriv markup data…' : emptyMessage}</div>}
    </div>
);

export default AdminCenter;
