// @ts-nocheck
import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { generateOAuthURL, getAppId, getTradePulseOAuthScopes } from '@/components/shared';
import {
    cleanupUrl,
    clearAuthInfo,
    handleOAuthCallback,
    storeAuthInfo,
} from '@/external/deriv-core';
import {
    setAccountList,
    setAuthData,
    setIsAuthorized,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { verifyAuthorizedRelayReturnOrigin } from '@/services/site-config/site-runtime-config';
import { statusService } from '@/services/supabase/status.service';
import { isDemoAccount } from '@/utils/account-helpers';

const RELAY_RETURN_STORAGE_KEY = 'tp_oauth_relay_return_to';
const ADMIN_OAUTH_RETURN_KEY = 'tp_admin_return_after_oauth';
const ADMIN_OAUTH_ERROR_KEY = 'tp_admin_oauth_error';

const encodeRelayPayload = (value: unknown): string => {
    const json = JSON.stringify(value);
    return window
        .btoa(unescape(encodeURIComponent(json)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
};

const decodeRelayPayload = (encoded: string): any => {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const base64 = padded + '='.repeat(padLen);
    const json = decodeURIComponent(escape(window.atob(base64)));
    return JSON.parse(json);
};

const hydrateAccountsFromAccessToken = async (accessToken: string) => {
    const { DerivWSAccountsService } = await import('@/services/derivws-accounts.service');
    const accounts = await DerivWSAccountsService.fetchAccountsList(accessToken);

    if (accounts && accounts.length > 0) {
        DerivWSAccountsService.storeAccounts(accounts);
        const firstAccount = accounts[0];
        localStorage.setItem('active_loginid', firstAccount.account_id);
        const isDemo =
            firstAccount.account_type === 'demo' || isDemoAccount(firstAccount.account_id);
        localStorage.setItem('account_type', isDemo ? 'demo' : 'real');

        const mappedAccounts = accounts.map(acc => ({
            loginid: acc.account_id,
            balance: parseFloat(acc.balance) || 0,
            currency: acc.currency || 'USD',
            is_virtual: acc.account_type === 'demo' || isDemoAccount(acc.account_id) ? 1 : 0,
        }));
        setAccountList(mappedAccounts);
        setAuthData({
            loginid: firstAccount.account_id,
            balance: parseFloat(firstAccount.balance) || 0,
            currency: firstAccount.currency || 'USD',
            is_virtual: isDemo ? 1 : 0,
            account_list: mappedAccounts,
        });
        setIsAuthorized(true);

        const { api_base } = await import('@/external/bot-skeleton');
        await api_base.init(true);

        statusService.saveStatus('connected', {
            loginid: firstAccount.account_id,
            account_type: isDemo ? 'demo' : 'real',
            currency: firstAccount.currency || 'USD',
            balance: parseFloat(firstAccount.balance) || 0,
        });
    } else {
        console.error('No accounts returned after authentication');
    }
};

const OAuthCallback = () => {
    const navigate = useNavigate();

    useEffect(() => {
        const handleCallback = async () => {
            const searchParams = new URLSearchParams(window.location.search);

            // =================================================================
            // MODE 1: Relay Start on Registered Callback Hub (?tp_relay_start=1)
            // =================================================================
            if (searchParams.get('tp_relay_start') === '1') {
                const requestedReturnTo = searchParams.get('return_to') || '';
                const verifiedOrigin = await verifyAuthorizedRelayReturnOrigin(requestedReturnTo);
                if (!verifiedOrigin) {
                    console.error('[OAuthRelay] Rejected unauthorized return_to origin:', requestedReturnTo);
                    navigate('/', { replace: true });
                    return;
                }

                sessionStorage.setItem(RELAY_RETURN_STORAGE_KEY, verifiedOrigin);
                if (searchParams.get('tp_admin_return') === '1') {
                    sessionStorage.setItem(ADMIN_OAUTH_RETURN_KEY, '1');
                }
                const authUrl = await generateOAuthURL(undefined, searchParams.get('tp_admin_return') === '1');
                if (authUrl) {
                    window.location.replace(authUrl);
                    return;
                }
                navigate('/', { replace: true });
                return;
            }

            // =================================================================
            // MODE 3: Relay Arrival on Tenant Site (#tp_relay_auth=...)
            // =================================================================
            if (window.location.hash.includes('tp_relay_auth=')) {
                const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
                const encoded = hashParams.get('tp_relay_auth') || '';
                const returnToAdmin = searchParams.get('tp_admin_return') === '1'
                    || sessionStorage.getItem(ADMIN_OAUTH_RETURN_KEY) === '1';
                sessionStorage.removeItem(ADMIN_OAUTH_RETURN_KEY);
                // Immediately scrub token fragment from browser URL/history
                window.history.replaceState(null, '', '/callback');

                try {
                    const relayedAuth = decodeRelayPayload(encoded);
                    if (relayedAuth && relayedAuth.access_token) {
                        storeAuthInfo(relayedAuth);
                        await hydrateAccountsFromAccessToken(relayedAuth.access_token);
                    }
                } catch (err) {
                    console.error('[OAuthRelay] Failed to hydrate relayed session:', err);
                } finally {
                    const relayError = searchParams.get(ADMIN_OAUTH_ERROR_KEY);
                    if (relayError === 'scope' || relayError === 'login') {
                        sessionStorage.setItem(ADMIN_OAUTH_ERROR_KEY, relayError);
                    }
                    navigate(returnToAdmin ? '/admin' : '/', { replace: true });
                }
                return;
            }

            // =================================================================
            // MODE 2: Standard Deriv OAuth Code Exchange (?code=...&state=...)
            // =================================================================
            const rawRedirect = process.env.NEXT_PUBLIC_DERIV_REDIRECT_URI;
            const redirectUri =
                rawRedirect && rawRedirect.trim() !== '🔒' ? rawRedirect.trim() : window.location.origin;
            const clientId = getAppId();
            const returnToAdmin = sessionStorage.getItem(ADMIN_OAUTH_RETURN_KEY) === '1';
            const relayReturnOrigin = sessionStorage.getItem(RELAY_RETURN_STORAGE_KEY);
            let redirectedToRelay = false;
            let adminOAuthErrorCode = '';

            try {
                const authInfo = await handleOAuthCallback(window.location.href, {
                    clientId,
                    redirectUri,
                    scopes: getTradePulseOAuthScopes(returnToAdmin),
                });

                // If initiated by a verified tenant site via Central OAuth Relay,
                // hand the exchanged session back to that tenant origin immediately.
                if (relayReturnOrigin) {
                    sessionStorage.removeItem(RELAY_RETURN_STORAGE_KEY);
                    sessionStorage.removeItem(ADMIN_OAUTH_RETURN_KEY);
                    clearAuthInfo();
                    const fragment = encodeRelayPayload(authInfo);
                    const relayCallback = new URL('/callback', relayReturnOrigin);
                    if (returnToAdmin) relayCallback.searchParams.set('tp_admin_return', '1');
                    relayCallback.hash = `tp_relay_auth=${fragment}`;
                    redirectedToRelay = true;
                    window.location.replace(relayCallback.toString());
                    return;
                }

                await hydrateAccountsFromAccessToken(authInfo.access_token);
            } catch (error) {
                console.error('OAuth callback error:', error);
                sessionStorage.removeItem(RELAY_RETURN_STORAGE_KEY);
                if (returnToAdmin) {
                    const message = error instanceof Error ? error.message : String(error || '');
                    adminOAuthErrorCode = /invalid[_ -]?scope|scope/i.test(message) ? 'scope' : 'login';
                    sessionStorage.setItem(ADMIN_OAUTH_ERROR_KEY, adminOAuthErrorCode);
                }
            } finally {
                cleanupUrl(redirectUri);
                if (!redirectedToRelay) {
                    sessionStorage.removeItem(ADMIN_OAUTH_RETURN_KEY);
                    if (returnToAdmin && relayReturnOrigin && adminOAuthErrorCode) {
                        sessionStorage.removeItem(RELAY_RETURN_STORAGE_KEY);
                        const failedRelayReturn = new URL('/admin', relayReturnOrigin);
                        failedRelayReturn.searchParams.set(ADMIN_OAUTH_ERROR_KEY, adminOAuthErrorCode);
                        redirectedToRelay = true;
                        window.location.replace(failedRelayReturn.toString());
                    } else {
                        navigate(returnToAdmin ? '/admin' : '/', { replace: true });
                    }
                }
            }
        };

        handleCallback();
    }, [navigate]);

    return (
        <div
            style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '100vh',
                fontSize: '1.4rem',
                color: 'var(--text-less-prominent)',
            }}
        >
            Completing authentication...
        </div>
    );
};

export default OAuthCallback;
