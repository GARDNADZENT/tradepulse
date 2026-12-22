import React from 'react';
import { act, render, screen } from '@testing-library/react';
import SiteRuntimeGate from '@/components/site-runtime-gate/SiteRuntimeGate';
import { generateOAuthURL, getTradePulseOAuthScopes } from '@/components/shared/utils/config/config';
import { DERIV_CREATE_ACCOUNT_URL } from '@/constants/social-links';
import { recordTenantRealBuyEvent } from '../site-commission-tracker';
import {
    getActiveTenantConfig,
    getEffectiveEnabledTabs,
    getTenantBrandName,
    getTenantDerivAppId,
    getTenantReferralLink,
    getTenantTagline,
    initializeTenantRuntime,
    isMasterUntenantedHost,
    setActiveTenantConfig,
    setGlobalEnabledTabs,
    setTenantRuntimeEnabledTabs,
    subscribeEnabledTabs,
    TenantSiteConfig,
} from '../site-runtime-config';

const MOCK_SITE: TenantSiteConfig = {
    id: 'site-test-1',
    owner_id: 'owner-uuid-1',
    slug: 'apex-quant',
    vercel_domain: 'apex-quant.vercel.app',
    custom_domain: '',
    domain_status: 'live',
    status: 'active',
    brand_name: 'Apex Quant Pro',
    tagline: 'ALGO DIGITS DESK',
    logo_url: '/traderpulse-logo.jpg',
    primary_color: '#10B981',
    secondary_color: '#050914',
    deriv_app_id: '',
    use_pooled_oauth: true,
    pooled_deriv_app_id: '36544',
    oauth_callback_hub_url: 'https://tradepulse-lovat.vercel.app/callback',
    deriv_referral_link: 'https://track.deriv.com/_alpha_partner/1/',
    announcement_text: 'Welcome to Apex Quant Live Desk',
    enabled_tabs: ['id-dbot-dashboard', 'id-bot-builder', 'id-trading-bots'],
    social_links: {
        telegram: 'https://t.me/apexquant',
    },
    include_default_bots: true,
    commission_share_pct: 50,
    custom_bots: [],
};

describe('Multi-Tenant Site Runtime Config, OAuth Relay & Commission Filter', () => {
    afterEach(() => {
        act(() => {
            setActiveTenantConfig(null);
            setGlobalEnabledTabs(null);
        });
        localStorage.clear();
        sessionStorage.clear();
    });

    it('falls back cleanly to default TradersPulse branding and affiliate URL when no tenant is active', () => {
        expect(getActiveTenantConfig()).toBeNull();
        expect(getTenantBrandName()).toBe('TradersPulse');
        expect(getTenantTagline()).toBe('SMART DERIV TOOLS');
        expect(getTenantDerivAppId()).toBe('');
        expect(getTenantReferralLink()).toBe(DERIV_CREATE_ACCOUNT_URL);
        expect(document.getElementById('tp-tenant-tabs-css')).toBeNull();
    });

    it('treats <slug>.vercel.app sites (including flagship tradepulse-lovat.vercel.app) as managed hosts while preserving local/git-preview hosts', () => {
        expect(isMasterUntenantedHost('tradepulse-lovat.vercel.app')).toBe(false);
        expect(isMasterUntenantedHost('apex-quant.vercel.app')).toBe(false);
        expect(isMasterUntenantedHost('nairobipips.vercel.app')).toBe(false);
        expect(isMasterUntenantedHost('mybrand.site')).toBe(false);

        expect(isMasterUntenantedHost('localhost')).toBe(true);
        expect(isMasterUntenantedHost('4003-sandbox.e2b.app')).toBe(true);
        expect(isMasterUntenantedHost('tradepulse-git-arena-user.vercel.app')).toBe(true);
    });

    it('hydrates CSS variables, document title, pooled OAuth app_id, referral link, and tab visibility CSS without unmounting DOM indices', () => {
        setActiveTenantConfig(MOCK_SITE);

        expect(getTenantBrandName()).toBe('Apex Quant Pro');
        expect(getTenantTagline()).toBe('ALGO DIGITS DESK');
        expect(getTenantDerivAppId()).toBe('36544');
        expect(getTenantReferralLink()).toBe('https://track.deriv.com/_alpha_partner/1/');
        expect(document.title).toBe('Apex Quant Pro');

        const tabStyle = document.getElementById('tp-tenant-tabs-css');
        expect(tabStyle).not.toBeNull();
        expect(tabStyle?.textContent).toContain('#id-copy-trading');
        expect(tabStyle?.textContent).not.toContain('#id-dbot-dashboard');
    });

    it('publishes global tab visibility changes to the main app', () => {
        const listener = jest.fn();
        const unsubscribe = subscribeEnabledTabs(listener);
        setGlobalEnabledTabs(['id-dbot-dashboard', 'id-ai-bots']);

        expect(getEffectiveEnabledTabs()).toEqual(['id-dbot-dashboard', 'id-ai-bots']);
        expect(listener).toHaveBeenCalledWith(['id-dbot-dashboard', 'id-ai-bots']);
        unsubscribe();
    });

    it('overrides stale browser tenant data with tabs returned by the server-side managed-site source', () => {
        setActiveTenantConfig({ ...MOCK_SITE, enabled_tabs: ['id-dbot-dashboard', 'id-bot-builder'] });
        setTenantRuntimeEnabledTabs(['id-dbot-dashboard', 'id-calculator']);

        expect(getEffectiveEnabledTabs()).toEqual(['id-dbot-dashboard', 'id-calculator']);
        expect(getActiveTenantConfig()?.enabled_tabs).toEqual(['id-dbot-dashboard', 'id-calculator']);
        expect(document.getElementById('tp-tenant-tabs-css')?.textContent).toContain('#id-ai-developer');
        expect(document.getElementById('tp-tenant-tabs-css')?.textContent).not.toContain('#id-calculator');
    });

    it('respects disabling TickPulse and DTrader on the flagship site', () => {
        setActiveTenantConfig({ ...MOCK_SITE, slug: 'tradepulse-lovat', enabled_tabs: ['id-dbot-dashboard', 'id-bot-builder'] });
        expect(getActiveTenantConfig()?.enabled_tabs).not.toContain('id-tick-pulse');
        expect(document.getElementById('tp-tenant-tabs-css')?.textContent).toContain('#id-dtrader');
    });

    it('routes ordinary OAuth through the callback relay and clears a stale admin-flow marker', async () => {
        setActiveTenantConfig(MOCK_SITE);
        sessionStorage.setItem('tp_admin_return_after_oauth', '1');
        // jsdom default origin is http://localhost, which differs from https://tradepulse-lovat.vercel.app
        const oauthUrl = await generateOAuthURL();
        expect(oauthUrl).toContain('https://tradepulse-lovat.vercel.app/callback?');
        expect(oauthUrl).toContain('tp_relay_start=1');
        expect(oauthUrl).toContain('tenant_slug=apex-quant');
        expect(oauthUrl).not.toContain('tp_admin_return=1');
        expect(sessionStorage.getItem('tp_admin_return_after_oauth')).toBeNull();
    });

    it('requests application_read only for admin OAuth, leaving normal TradePulse login unchanged', () => {
        expect(getTradePulseOAuthScopes(false)).toBe('trade');
        expect(getTradePulseOAuthScopes(true)).toBe('trade application_read');
    });

    it('preserves the admin return target through the central OAuth relay', async () => {
        setActiveTenantConfig(MOCK_SITE);
        const oauthUrl = await generateOAuthURL(undefined, true);
        expect(new URL(oauthUrl).searchParams.get('tp_admin_return')).toBe('1');
    });

    it('ignores Demo (VRTC) accounts in real-trade commission tracker', async () => {
        setActiveTenantConfig(MOCK_SITE);
        const recordedDemo = await recordTenantRealBuyEvent({
            contractId: '99112233',
            stakeAmount: 25,
            loginid: 'VRTC987654',
            currency: 'USD',
        });
        expect(recordedDemo).toBe(false);
    });

    it('ignores preview messages on the top-level site', async () => {
        await initializeTenantRuntime();
        act(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: { type: 'TP_STUDIO_PREVIEW_SYNC', site: { ...MOCK_SITE, brand_name: 'Injected' } },
                source: window,
            }));
        });
        expect(getTenantBrandName()).toBe('TradersPulse');
    });

    it('ignores retired preview updates from an embedding parent', async () => {
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        const parentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');
        Object.defineProperty(window, 'parent', { configurable: true, value: iframe.contentWindow });
        try {
            await initializeTenantRuntime();
            act(() => {
                window.dispatchEvent(new MessageEvent('message', {
                    source: iframe.contentWindow,
                    data: { type: 'TP_STUDIO_PREVIEW_SYNC', site: { ...MOCK_SITE, brand_name: 'Nairobi Quant Hub' } },
                }));
            });
            expect(getTenantBrandName()).toBe('TradersPulse');
        } finally {
            if (parentDescriptor) Object.defineProperty(window, 'parent', parentDescriptor);
            iframe.remove();
        }
    });

    it('renders announcement banner when active and blocks access when status is suspended', () => {
        setActiveTenantConfig(MOCK_SITE);
        const { rerender } = render(
            <SiteRuntimeGate>
                <div data-testid='app-content'>Trading Workspace</div>
            </SiteRuntimeGate>
        );

        expect(screen.getByTestId('app-content')).toBeInTheDocument();
        expect(screen.getByText('Welcome to Apex Quant Live Desk')).toBeInTheDocument();

        act(() => {
            setActiveTenantConfig({
                ...MOCK_SITE,
                status: 'suspended',
            });
        });

        rerender(
            <SiteRuntimeGate>
                <div data-testid='app-content'>Trading Workspace</div>
            </SiteRuntimeGate>
        );

        expect(screen.queryByTestId('app-content')).toBeNull();
        expect(screen.getByText('SITE SUSPENDED')).toBeInTheDocument();
    });
});
