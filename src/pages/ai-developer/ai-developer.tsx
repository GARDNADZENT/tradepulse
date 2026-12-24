import React from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import AIAssistant from './ai-assistant';
import './ai-developer.scss';

const AIDeveloper = observer(() => {
    const { dashboard, load_modal, run_panel } = useStore();
    return (
        <main className='ai-dev'>
            <AIAssistant dashboard={dashboard} load_modal={load_modal} run_panel={run_panel} />
        </main>
    );
});

export default AIDeveloper;
