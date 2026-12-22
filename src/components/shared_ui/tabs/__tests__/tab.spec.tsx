import React from 'react';
import { render } from '@testing-library/react';
import Tab from '../tab';

jest.mock('@/utils/tmp/dummy', () => ({ Icon: () => null }));

describe('Tab visibility', () => {
    it('removes a disabled tab from layout and marks it hidden to assistive technology', () => {
        const { container } = render(
            <ul>
                <Tab
                    id='id-tick-pulse'
                    label='TickPulse'
                    count={0}
                    icon=''
                    is_active={false}
                    is_hidden
                    onClick={() => undefined}
                    setActiveLineStyle={() => undefined}
                    top
                />
            </ul>
        );
        const tab = container.querySelector('#id-tick-pulse');

        expect(tab).toHaveAttribute('hidden');
        expect(tab).toHaveAttribute('aria-hidden', 'true');
        expect(tab).toHaveStyle({ display: 'none' });
    });
});
