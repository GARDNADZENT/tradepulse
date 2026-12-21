import { getDerivAccessToken } from './admin-center';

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

    it('falls back to the saved OAuth token when the client store getter throws', () => {
        localStorage.setItem('auth_info', JSON.stringify({
            access_token: 'saved-oauth-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
        }));

        expect(getDerivAccessToken({ getToken: () => { throw new Error('store not ready'); } })).toBe('saved-oauth-token');
    });
});
