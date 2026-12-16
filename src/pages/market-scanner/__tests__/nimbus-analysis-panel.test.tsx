import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import NimbusAnalysisPanel from '../nimbus-analysis-panel';

jest.mock('@/lib/deriv/tick-bus', () => ({
    derivBus: {
        getPipSize: () => 2,
        getTicks: () => Array.from({ length: 120 }, (_, index) => ({ t: index, price: 100 + index * 0.01 })),
    },
}));

describe('NimbusAnalysisPanel', () => {
    it('exposes RF, EO and MD source-analysis tabs without order controls', () => {
        render(<NimbusAnalysisPanel symbol='R_10' onSymbolChange={jest.fn()} sampleSize={100} onSampleSizeChange={jest.fn()} revision={0} />);
        expect(screen.getByText('RF COMPOSITE')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /buy|trade|execute/i })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: /EO Analyser/i }));
        expect(screen.getByText('EVEN LAST DIGITS')).toBeInTheDocument();
        expect(screen.getByLabelText('EO score threshold')).toHaveValue(55);

        fireEvent.click(screen.getByRole('tab', { name: /MD Heatmap/i }));
        expect(screen.getByText('TARGET MATCH RATE')).toBeInTheDocument();
        expect(screen.getByLabelText('MD target digit')).toHaveValue('0');
        expect(screen.getByLabelText('MD run threshold')).toHaveValue(15);
    });
});
