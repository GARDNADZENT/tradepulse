import React from 'react';
import { navigateToTransfer } from '@/utils/transfer-utils';

interface TransferButtonProps {
    currency: string;
    isRealAccount: boolean;
}

const TransferButton: React.FC<TransferButtonProps> = ({ currency, isRealAccount }) => {
    if (!isRealAccount) return null;

    return (
        <button
            type='button'
            className='app-header__transfer-btn'
            aria-label='Transfer'
            onClick={() => navigateToTransfer(currency)}
        >
            Transfer
        </button>
    );
};

export default TransferButton;
