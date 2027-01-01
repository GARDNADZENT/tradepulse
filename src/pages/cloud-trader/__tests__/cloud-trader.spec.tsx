import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CloudTrader from '../cloud-trader';

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: { loginid: 'VRTC_TEST_1', currency: 'USD', is_virtual: true },
        dashboard: { setActiveTab: jest.fn() },
    }),
}));

describe('Cloud Trader workspace', () => {
    beforeEach(() => window.localStorage.clear());

    it('shows its own navigation and clearly marks cloud execution as unavailable', () => {
        render(<CloudTrader />);

        expect(screen.getByRole('navigation', { name: 'Cloud Trader sections' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'My Bots' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Quick Bot' })).toBeInTheDocument();
        expect(screen.getByText(/Cloud execution is not connected on this site/i)).toBeInTheDocument();
        expect(screen.getByText('No cloud trades to show.')).toBeInTheDocument();
    });

    it('copies an Even & Odd starter into browser-only My Bots without starting cloud execution', () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: 'Bot Library' }));
        expect(screen.getByRole('heading', { name: 'Even & Odd' })).toBeInTheDocument();
        fireEvent.click(screen.getAllByRole('button', { name: 'Copy bot' })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'My Bots' }));

        expect(screen.getByRole('heading', { name: 'Even & Odd (copy)' })).toBeInTheDocument();
        expect(screen.getByText(/Local preview only/i)).toBeInTheDocument();
        expect(JSON.parse(window.localStorage.getItem('tradepulse-cloud-trader-copied-bots') || '[]')).toHaveLength(1);
    });

    it('opens the safety guide from the sidebar', () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: 'Read the safety guide' }));
        expect(screen.getByTestId('cloud-trading-guide')).toBeInTheDocument();
    });
});
