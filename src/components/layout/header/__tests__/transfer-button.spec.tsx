import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import TransferButton from '../transfer-button';

const mockNavigateToTransfer = jest.fn();

jest.mock('@/utils/transfer-utils', () => ({
    navigateToTransfer: (...args: unknown[]) => mockNavigateToTransfer(...args),
}));

describe('header Transfer button', () => {
    beforeEach(() => mockNavigateToTransfer.mockClear());

    it('shows only the Transfer label on a real account and opens the Deriv transfer page', () => {
        render(<TransferButton isRealAccount currency='USD' />);

        const button = screen.getByRole('button', { name: 'Transfer' });
        expect(button).toHaveTextContent('Transfer');
        expect(button).not.toHaveTextContent('Options');

        fireEvent.click(button);
        expect(mockNavigateToTransfer).toHaveBeenCalledWith('USD');
    });

    it('does not render on a demo account', () => {
        render(<TransferButton isRealAccount={false} currency='USD' />);

        expect(screen.queryByRole('button', { name: 'Transfer' })).not.toBeInTheDocument();
        expect(mockNavigateToTransfer).not.toHaveBeenCalled();
    });
});
