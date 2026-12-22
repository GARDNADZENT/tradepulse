import React from 'react';
import { cleanup, render } from '@testing-library/react';
import Tabs from '@/components/shared_ui/tabs/tabs';
import {
    getEffectiveEnabledTabs,
    loadManagedSiteTabs,
    setActiveTenantConfig,
    setGlobalEnabledTabs,
} from '../site-runtime-config';

const publicSiteTabsHandler = require('../../../../api/public-site-tabs');

const makeResponse = () => ({
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    status(code: number) {
        this.statusCode = code;
        return this;
    },
    setHeader(key: string, value: string) {
        this.headers[key] = value;
        return this;
    },
    json(body: unknown) {
        this.body = body;
        return this;
    },
    send(body: string) {
        this.body = body;
        return this;
    },
});

describe('managed-site navigation end-to-end', () => {
    const originalFetch = global.fetch;
    const originalTenantUrl = process.env.AI_LIMIT_SUPABASE_URL;
    const originalTenantKey = process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY;
    const savedEnabledTabs = [
        'id-dbot-dashboard',
        'id-ai-developer',
        'id-auto-trades',
        'id-trading-view',
        'id-calculator',
        'id-digits-analysis',
    ];

    beforeEach(() => {
        process.env.AI_LIMIT_SUPABASE_URL = 'https://tenant-db.example';
        process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY = 'test-server-key';
        setActiveTenantConfig(null);
        setGlobalEnabledTabs(null);
    });

    afterEach(() => {
        cleanup();
        global.fetch = originalFetch;
        if (originalTenantUrl === undefined) delete process.env.AI_LIMIT_SUPABASE_URL;
        else process.env.AI_LIMIT_SUPABASE_URL = originalTenantUrl;
        if (originalTenantKey === undefined) delete process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY;
        else process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY = originalTenantKey;
        setActiveTenantConfig(null);
        setGlobalEnabledTabs(null);
    });

    it('loads the saved production allowlist and hides disabled navigation items in the rendered Tabs component', async () => {
        const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input) === '/api/public-site-tabs') {
                const response = makeResponse();
                await publicSiteTabsHandler(
                    {
                        method: 'GET',
                        headers: { host: 'tradepulse-lovat.vercel.app' },
                        query: {},
                    },
                    response
                );
                return {
                    ok: response.statusCode === 200,
                    status: response.statusCode,
                    json: async () => response.body,
                } as Response;
            }

            expect(String(input)).toContain(
                'https://tenant-db.example/rest/v1/managed_sites?'
            );
            expect(new URL(String(input)).searchParams.get('vercel_domain')).toBe(
                'eq."tradepulse-lovat.vercel.app"'
            );
            expect(init?.headers).toEqual({
                apikey: 'test-server-key',
                Authorization: 'Bearer test-server-key',
            });
            return {
                ok: true,
                status: 200,
                json: async () => [{ enabled_tabs: savedEnabledTabs }],
            } as Response;
        });
        global.fetch = fetchMock;

        await expect(loadManagedSiteTabs('tradepulse-lovat.vercel.app')).resolves.toBe(true);
        expect(getEffectiveEnabledTabs()).toEqual(savedEnabledTabs);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        const { container } = render(
            <Tabs
                active_index={0}
                enabled_tab_ids={getEffectiveEnabledTabs()}
                has_active_line={false}
                history={{ location: { pathname: '/' }, replace: jest.fn() } as any}
                top
            >
                <div id='id-dbot-dashboard' label='Dashboard'>Dashboard page</div>
                <div id='id-ai-developer' label='AI Developer'>AI Developer page</div>
                <div id='id-bot-builder' label='Bot Builder'>Bot Builder page</div>
                <div id='id-calculator' label='Calculator'>Calculator page</div>
            </Tabs>
        );

        expect(container.querySelector('#id-dbot-dashboard')).not.toHaveAttribute('hidden');
        expect(container.querySelector('#id-ai-developer')).not.toHaveAttribute('hidden');
        expect(container.querySelector('#id-calculator')).not.toHaveAttribute('hidden');
        expect(container.querySelector('#id-bot-builder')).toHaveAttribute('hidden');
        expect(container.querySelector('#id-bot-builder')).toHaveStyle({ display: 'none' });
    });
});
