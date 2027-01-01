import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { loadXmlIntoBotBuilder } from '@/utils/ai-bot-xml-builder';
import CloudTrader from '../cloud-trader';

jest.mock('@/utils/ai-bot-xml-builder', () => {
    const actual = jest.requireActual('@/utils/ai-bot-xml-builder');
    return { ...actual, loadXmlIntoBotBuilder: jest.fn().mockResolvedValue(undefined) };
});

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: { loginid: 'VRTC_TEST_1', currency: 'USD', is_virtual: true },
        dashboard: { setActiveTab: jest.fn() },
        load_modal: { loadStrategyToBuilder: jest.fn() },
        run_panel: { is_running: false, has_open_contract: false },
    }),
}));

describe('Cloud Trader strategy catalog', () => {
    beforeEach(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        jest.clearAllMocks();
    });

    it('opens on the reference-style Strategies screen with all twelve strategy cards', () => {
        render(<CloudTrader />);

        expect(screen.getByRole('navigation', { name: 'Cloud Trader sections' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Strategies' })).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('heading', { name: 'Extreme Digit Reversal' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Adaptive Ensemble Strategy' })).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: /Load strategy/i })).toHaveLength(12);
        expect(screen.getByText(/Preview · Cloud execution off/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Switch account' })).toBeInTheDocument();
    });

    it('compiles a selected strategy and loads an editable draft into Bot Builder without auto-running it', async () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getAllByRole('button', { name: /Load strategy/i })[0]);

        await waitFor(() => expect(loadXmlIntoBotBuilder).toHaveBeenCalledTimes(1));
        const loadedBot = (loadXmlIntoBotBuilder as jest.Mock).mock.calls[0][0];
        expect(loadedBot.name).toBe('Extreme Digit Reversal');
        expect(loadedBot.xml).toContain('ai_digits_threshold');
        expect(loadedBot.runNow).toBe(false);
        expect(JSON.parse(window.localStorage.getItem('tradepulse-cloud-trader-copied-bots') || '[]'))
            .toEqual([expect.stringMatching(/^extreme-digit-reversal-/)]);
    });

    it('filters strategies and keeps saved local drafts reopenable from My Bots', async () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: /Risk guard/ }));
        expect(screen.getAllByRole('button', { name: /Load strategy/i })).toHaveLength(4);
        fireEvent.click(screen.getAllByRole('button', { name: /Load strategy/i })[0]);
        await waitFor(() => expect(loadXmlIntoBotBuilder).toHaveBeenCalledTimes(1));

        fireEvent.click(screen.getByRole('button', { name: 'My Bots' }));
        expect(screen.getByRole('heading', { name: 'Statistical Regime Switcher' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Open in Bot Builder' })).toBeInTheDocument();
        expect(screen.getByText(/Saved drafts are stored in this browser/i)).toBeInTheDocument();
    });

    it('opens the safety guide from the floating help action', () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: 'Open Cloud Trading help' }));
        expect(screen.getByTestId('cloud-trading-guide')).toBeInTheDocument();
    });
});
