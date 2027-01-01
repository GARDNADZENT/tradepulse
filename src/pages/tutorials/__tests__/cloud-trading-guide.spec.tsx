import React from 'react';
import { render, screen } from '@testing-library/react';
import CloudTradingGuide from '../cloud-trading-guide';

describe('Cloud Trading guide', () => {
    it('explains server execution, token trust, Telegram separation, and emergency stops', () => {
        render(<CloudTradingGuide />);

        expect(screen.getByRole('heading', { name: 'How Cloud Trading works' })).toBeInTheDocument();
        expect(screen.getAllByText(/trade permission/i)).toHaveLength(2);
        expect(screen.getByRole('heading', { name: 'Server notifications and bot controls' })).toBeInTheDocument();
        expect(screen.getByText(/Disconnecting Telegram does not stop trading/i)).toBeInTheDocument();
        expect(screen.getByText(/Stopping the bot or revoking its token prevents new orders/i)).toBeInTheDocument();
        expect(screen.getByText(/Test in Demo first/i)).toBeInTheDocument();
    });
});
