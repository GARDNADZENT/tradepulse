import { compileAIBotToXml } from '@/utils/ai-bot-xml-builder';
import { CLOUD_STRATEGY_BOT_SPECS } from '../cloud-trader-strategy-bots';

describe('Cloud Trader executable strategy drafts', () => {
    it('provides valid editable Blockly XML for every strategy card', () => {
        expect(Object.keys(CLOUD_STRATEGY_BOT_SPECS)).toHaveLength(12);

        Object.entries(CLOUD_STRATEGY_BOT_SPECS).forEach(([, spec]) => {
            const xml = compileAIBotToXml({ ...spec, virtualHookEnabled: false });
            const document = new DOMParser().parseFromString(xml, 'application/xml');
            expect(document.querySelector(`parsererror`)).toBeNull();
            expect(document.querySelector('xml > block[type="trade_definition"]')).not.toBeNull();
            expect(document.querySelector('#n_bs > field[name="NUM"]')?.textContent).toBe('1');
            expect(document.querySelector('#n_mg > field[name="NUM"]')?.textContent).toBe('1');
            expect(document.querySelector('#n_tp > field[name="NUM"]')?.textContent).toBe('5');
            expect(document.querySelector('#n_sl > field[name="NUM"]')?.textContent).toBe('10');
            expect(document.querySelector('#init_mt field[name="MAX_TRADES"]')?.textContent).toBe('30');
            expect(document.querySelector('#td_market field[name="SYMBOL_LIST"]')?.textContent).toBe(spec.symbol);
        });
    });
});
