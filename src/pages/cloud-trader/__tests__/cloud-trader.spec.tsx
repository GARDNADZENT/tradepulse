import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CloudTrader from '../cloud-trader';

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: { loginid: 'VRTC_TEST_1', currency: 'USD', is_virtual: true },
        dashboard: { setActiveTab: jest.fn() },
    }),
}));

describe('Cloud Trader strategy catalog', () => {
    beforeEach(() => window.localStorage.clear());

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

    it('filters strategies and loads a selected strategy to browser-only My Bots', () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: /Risk guard/ }));
        expect(screen.getAllByRole('button', { name: /Load strategy/i })).toHaveLength(4);
        fireEvent.click(screen.getAllByRole('button', { name: /Load strategy/i })[0]);
        expect(screen.getByRole('status')).toHaveTextContent(/loaded to My Bots preview/i);
        fireEvent.click(screen.getByRole('button', { name: 'View My Bots' }));

        expect(screen.getByRole('heading', { name: 'Statistical Regime Switcher' })).toBeInTheDocument();
        expect(screen.getByText(/local only/i)).toBeInTheDocument();
        expect(JSON.parse(window.localStorage.getItem('tradepulse-cloud-trader-copied-bots') || '[]')).toHaveLength(1);
    });

    it('opens the safety guide from the floating help action', () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: 'Open Cloud Trading help' }));
        expect(screen.getByTestId('cloud-trading-guide')).toBeInTheDocument();
    });
});
