import { findManagedSiteForHostname, getDerivAccessToken } from './admin-center';

describe('findManagedSiteForHostname', () => {
    const sites = [
        { id: 'site-a', slug: 'tradepulse-lovat', brand_name: 'TradePulse', vercel_domain: 'tradepulse-lovat.vercel.app', custom_domain: '', status: 'active' },
        { id: 'site-b', slug: 'custom-site', brand_name: 'Custom Site', vercel_domain: '', custom_domain: 'app.example.com', status: 'active' },
    ];

    it('selects the managed site matching the current Vercel host', () => {
        expect(findManagedSiteForHostname(sites, 'tradepulse-lovat.vercel.app')?.id).toBe('site-a');
    });

    it('selects the managed site matching the current custom domain', () => {
        expect(findManagedSiteForHostname(sites, 'www.app.example.com')?.id).toBe('site-b');
    });

    it('matches Vercel deployment aliases to their registered project slug', () => {
        expect(findManagedSiteForHostname(sites, 'tradepulse-lovat-kmkkgfunk-gardnadzents-projects.vercel.app')?.id).toBe('site-a');
    });

    it('prefers the longest managed-site slug when generated aliases share a prefix', () => {
        const overlappingSites = [
            ...sites,
            { id: 'site-c', slug: 'tradepulse', brand_name: 'Short', vercel_domain: '', custom_domain: '', status: 'active' },
        ];
        expect(findManagedSiteForHostname(overlappingSites, 'tradepulse-lovat-kmkkgfunk.vercel.app')?.id).toBe('site-a');
    });
});

describe('getDerivAccessToken', () => {
    afterEach(() => {
        localStorage.clear();
    });

    it('falls back to the saved OAuth token when the client store returns an empty token', () => {
        localStorage.setItem('auth_info', JSON.stringify({
            access_token: 'saved-oauth-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
        }));

        expect(getDerivAccessToken({ getToken: () => '' })).toBe('saved-oauth-token');
    });

    it('prefers the OAuth token with the requested report scope over the client token', () => {
        localStorage.setItem('auth_info', JSON.stringify({
            access_token: 'oauth-token-with-application-read',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
        }));

        expect(getDerivAccessToken({ getToken: () => 'trade-only-client-token' })).toBe('oauth-token-with-application-read');
    });

    it('falls back to the saved OAuth token when the client store getter throws', () => {
        localStorage.setItem('auth_info', JSON.stringify({
            access_token: 'saved-oauth-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
        }));

        expect(getDerivAccessToken({ getToken: () => { throw new Error('store not ready'); } })).toBe('saved-oauth-token');
    });
});
