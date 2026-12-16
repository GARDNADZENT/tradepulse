import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import DigitAnalysisPanel from '../digit-analysis-panel';

jest.mock('@/lib/deriv/tick-bus', () => ({
    derivBus: {
        getPipSize: () => 2,
        getTicks: () => [
            { t: 1, price: 100.01 },
            { t: 2, price: 100.02 },
            { t: 3, price: 100.08 },
        ],
    },
}));

describe('DigitAnalysisPanel', () => {
    it('shows the selected market price chart, observed digit frequencies and latest digit', () => {
        render(<DigitAnalysisPanel symbol='R_10' onSymbolChange={jest.fn()} sampleSize={100} revision={0} />);

        expect(screen.getByRole('img', { name: /recent price chart with last digits overlaid/i })).toBeInTheDocument();
        expect(screen.getByLabelText(/Digit 8: 33.3 percent, latest digit/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /rise|fall|buy/i })).not.toBeInTheDocument();
    });

    it('allows changing the chart market', () => {
        const onSymbolChange = jest.fn();
        render(<DigitAnalysisPanel symbol='R_10' onSymbolChange={onSymbolChange} sampleSize={100} revision={0} />);

        fireEvent.change(screen.getByLabelText('Digit analysis market'), { target: { value: '1HZ25V' } });
        expect(onSymbolChange).toHaveBeenCalledWith('1HZ25V');
    });
});
