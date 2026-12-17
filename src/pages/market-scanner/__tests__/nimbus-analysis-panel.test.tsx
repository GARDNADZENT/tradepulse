import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import NimbusAnalysisPanel from '../nimbus-analysis-panel';

const mockTickListeners = new Set<(symbol: string, tick: { t: number; price: number }) => void>();

jest.mock('@/lib/deriv/tick-bus', () => ({
    derivBus: {
        getPipSize: () => 2,
        getTicks: () => Array.from({ length: 120 }, (_, index) => ({ t: index, price: 100 + index * 0.01 })),
        onTick: (listener: (symbol: string, tick: { t: number; price: number }) => void) => {
            mockTickListeners.add(listener);
            return () => mockTickListeners.delete(listener);
        },
    },
}));

const publishTick = (symbol: string, epoch: number, digit: number) => {
    const tick = { t: epoch, price: 100 + digit / 100 };
    mockTickListeners.forEach(listener => listener(symbol, tick));
};

describe('NimbusAnalysisPanel', () => {
    beforeEach(() => mockTickListeners.clear());

    it('exposes the O/U paper simulator and keeps live-order controls absent', () => {
        render(<NimbusAnalysisPanel symbol='R_10' onSymbolChange={jest.fn()} sampleSize={100} onSampleSizeChange={jest.fn()} revision={0} />);
        expect(screen.getByText('O/U · ONE-TICK OVER 0 · PAPER SIMULATION')).toBeInTheDocument();
        expect(screen.getByText(/No Deriv buy request, stake, balance, or real order is used/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Start paper simulation' })).toBeEnabled();
        expect(screen.queryByRole('button', { name: /buy|place live order|execute trade/i })).not.toBeInTheDocument();
    });

    it('records signal at 15 non-zeros, entry on the next tick and result one tick later', () => {
        render(<NimbusAnalysisPanel symbol='R_10' onSymbolChange={jest.fn()} sampleSize={100} onSampleSizeChange={jest.fn()} revision={0} />);
        fireEvent.click(screen.getByRole('button', { name: 'Start paper simulation' }));
        act(() => {
            for (let index = 1; index <= 15; index += 1) publishTick('R_10', index, 4);
        });
        expect(screen.getByText(/Signal observed at/)).toBeInTheDocument();
        act(() => publishTick('R_10', 16, 7));
        expect(screen.getByText(/Paper contract opened at/)).toBeInTheDocument();
        act(() => publishTick('R_10', 17, 9));
        expect(screen.getByText(/PAPER WINS/i).parentElement).toHaveTextContent('1');
        expect(screen.getByText(/WON · 9/)).toBeInTheDocument();
    });

    it('retains RF, EO and MD source-analysis tabs without order controls', () => {
        render(<NimbusAnalysisPanel symbol='R_10' onSymbolChange={jest.fn()} sampleSize={100} onSampleSizeChange={jest.fn()} revision={0} />);
        fireEvent.click(screen.getByRole('tab', { name: /RF Analyser/i }));
        expect(screen.getByText('RF COMPOSITE')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: /EO Analysis/i }));
        expect(screen.getByText('EVEN LAST DIGITS')).toBeInTheDocument();
        expect(screen.getByLabelText('EO score threshold')).toHaveValue(55);
        fireEvent.click(screen.getByRole('tab', { name: /MD Heatmap/i }));
        expect(screen.getByText('TARGET MATCH RATE')).toBeInTheDocument();
        expect(screen.getByLabelText('MD target digit')).toHaveValue('0');
        expect(screen.getByLabelText('MD run threshold')).toHaveValue(15);
    });
});
