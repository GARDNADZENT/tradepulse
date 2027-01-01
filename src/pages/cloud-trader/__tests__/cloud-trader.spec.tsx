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
    it('shows its own navigation and clearly marks cloud execution as unavailable', () => {
        render(<CloudTrader />);

        expect(screen.getByRole('navigation', { name: 'Cloud Trader sections' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Cloud Bots' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Quick Bot' })).toBeInTheDocument();
        expect(screen.getByText(/Cloud execution is not connected on this site/i)).toBeInTheDocument();
        expect(screen.getByText('No cloud trades to show.')).toBeInTheDocument();
    });

    it('opens the safety guide from the Cloud Bots empty state', () => {
        render(<CloudTrader />);

        fireEvent.click(screen.getByRole('button', { name: 'Cloud Bots' }));
        expect(screen.getByRole('heading', { name: 'No cloud bots connected' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'See how cloud bots work' }));
        expect(screen.getByTestId('cloud-trading-guide')).toBeInTheDocument();
    });
});
