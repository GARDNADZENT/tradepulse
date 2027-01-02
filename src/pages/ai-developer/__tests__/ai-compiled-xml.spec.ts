import { compileAIBotToXml } from '@/utils/ai-bot-xml-builder';
import { validateSpec } from '../ai-strategy-validation';
import { contractOutcomeRoutingCode, marketOutcomeRoutingCode, maxTradesCode } from '@/external/bot-skeleton/scratch/blocks/Binary/Tick Analysis/ai_market_config_generators';

describe('AI compiled Blockly XML', () => {
    it('emits parseable JavaScript for the outcome route and trade-limit config blocks', () => {
        const routeCode = marketOutcomeRoutingCode('1HZ100V', '1HZ25V');
        const limitCode = maxTradesCode(5);
        expect(routeCode).toContain('Bot.setMarketOutcomeRouting');
        expect(limitCode).toContain('Bot.setMaximumTrades(5);');
        expect(routeCode.endsWith('\n')).toBe(true);
        expect(routeCode.endsWith('\\n')).toBe(false);
        expect(limitCode.endsWith('\n')).toBe(true);
        expect(limitCode.endsWith('\\n')).toBe(false);

        const calls: any[] = [];
        const Bot = {
            setMarketOutcomeRouting: (settings: unknown) => calls.push(['route', settings]),
            setMaximumTrades: (count: number) => calls.push(['limit', count]),
        };
        expect(() => new Function('Bot', `${routeCode}${limitCode}`)(Bot)).not.toThrow();
        expect(calls).toEqual([
            ['route', { enabled: true, onWin: '1HZ100V', onLoss: '1HZ25V' }],
            ['limit', 5],
        ]);
    });
    it('compiles the 1-tick, 5 TP and 25 SL defaults when those options are omitted', () => {
        const defaults = {
            name: 'Default Risk Values', symbol: '1HZ25V', contractType: 'DIGITUNDER' as const, barrier: 7,
            baseStake: 1, martingaleMultiplier: 1, takeProfit: 0, stopLoss: 0, durationTicks: undefined,
            entryFilter: 'INSTANT' as const, entryDigit: 0,
        };
        const doc = new DOMParser().parseFromString(compileAIBotToXml(defaults), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#n_tp > field')?.textContent).toBe('5');
        expect(doc.querySelector('#n_sl > field')?.textContent).toBe('25');
        expect(doc.querySelector('#shad_dur > field')?.textContent).toBe('1');
    });
    it('emits the reviewed contract, entry, risk and settlement blocks without auto-execution or virtual hook', () => {
        const spec = { name: 'Review Bot', symbol: '1HZ10V', contractType: 'DIGITUNDER', barrier: 4, recoveryBarrier: 3, durationTicks: 2, baseStake: 1.25, martingaleMultiplier: 2, takeProfit: 10, stopLoss: 20, entryFilter: 'EXACT_DIGIT', entryDigit: 5, virtualHook: null };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const xml = compileAIBotToXml({ ...spec, virtualHookEnabled: false });
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        const field = (id: string, name: string) => doc.querySelector(`#${id} > field[name="${name}"]`)?.textContent;
        expect(field('td_market', 'SYMBOL_LIST')).toBe('1HZ10V');
        expect(field('bp_purchase', 'PURCHASE_LIST')).toBe('DIGITUNDER');
        expect(field('n_pb', 'NUM')).toBe('4'); expect(field('n_pa', 'NUM')).toBe('3');
        expect(field('cond_ld_num', 'NUM')).toBe('5');
        expect(field('n_bs', 'NUM')).toBe('1.25'); expect(field('n_mg', 'NUM')).toBe('2');
        expect(field('n_tp', 'NUM')).toBe('10'); expect(field('n_sl', 'NUM')).toBe('20');
        expect(doc.querySelector('#ap_again')).not.toBeNull();
        expect(doc.querySelector('block[type="virtual_hook_config"]')).toBeNull();
    });
    it('compiles outcome-based market routing and a purchased-contract limit', () => {
        const spec = {
            name: 'Under Seven Outcome Route', symbol: '1HZ25V', contractType: 'DIGITUNDER', barrier: 7, recoveryBarrier: 7,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 1, takeProfit: 100000, stopLoss: 5,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
            marketOutcomeRouting: { onWin: '1HZ100V', onLoss: '1HZ25V' }, maxTrades: 5,
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml(spec), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#td_market field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ25V');
        expect(doc.querySelector('#init_mor')?.getAttribute('type')).toBe('ai_market_outcome_routing');
        expect(doc.querySelector('#init_mor field[name="ON_WIN"]')?.textContent).toBe('1HZ100V');
        expect(doc.querySelector('#init_mor field[name="ON_LOSS"]')?.textContent).toBe('1HZ25V');
        expect(doc.querySelector('#init_mt')?.getAttribute('type')).toBe('ai_max_trades');
        expect(doc.querySelector('#init_mt field[name="MAX_TRADES"]')?.textContent).toBe('5');
    });

    it('compiles outcome-routed Over 3 and Under 6 actions with exact stakes and a four-win stop', () => {
        const settings = {
            initialType: 'DIGITOVER', initialBarrier: 3, initialStake: 1,
            winType: 'DIGITOVER', winBarrier: 3, winStake: 1,
            lossType: 'DIGITUNDER', lossBarrier: 6, lossStake: 2,
        };
        const routeCode = contractOutcomeRoutingCode(settings);
        expect(routeCode.endsWith('\n')).toBe(true);
        expect(routeCode.endsWith('\\n')).toBe(false);
        const calls: any[] = [];
        expect(() => new Function('Bot', routeCode)({ setContractOutcomeRouting: (value: unknown) => calls.push(value) })).not.toThrow();
        expect(calls).toEqual([{
            enabled: true,
            initial: { contractType: 'DIGITOVER', barrier: 3, stake: 1 },
            onWin: { contractType: 'DIGITOVER', barrier: 3, stake: 1 },
            onLoss: { contractType: 'DIGITUNDER', barrier: 6, stake: 2 },
        }]);

        const spec = {
            name: 'Over 3 Under 6 Four Wins', symbol: '1HZ10V', contractType: 'DIGITOVER' as const,
            barrier: 3, recoveryBarrier: 3, durationTicks: 1, baseStake: 1, martingaleMultiplier: 1,
            takeProfit: 5, stopLoss: 25, entryFilter: 'INSTANT' as const, entryDigit: 0, virtualHook: null,
            contractOutcomeRouting: {
                onWin: { contractType: 'DIGITOVER' as const, barrier: 3, stake: 1 },
                onLoss: { contractType: 'DIGITUNDER' as const, barrier: 6, stake: 2 },
            },
            stopAfterWins: 4,
        };
        if (!validateSpec(spec)) throw new Error('Test strategy failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml(spec), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#init_cor')?.getAttribute('type')).toBe('ai_contract_outcome_routing');
        expect(doc.querySelector('#init_cor field[name="LOSS_TYPE"]')?.textContent).toBe('DIGITUNDER');
        expect(doc.querySelector('#init_cor field[name="LOSS_BARRIER"]')?.textContent).toBe('6');
        expect(doc.querySelector('#init_cor field[name="LOSS_STAKE"]')?.textContent).toBe('2');
        expect(doc.querySelector('#init_outcome_wins')).not.toBeNull();
        expect(doc.querySelector('#w_inc_outcome_wins')).not.toBeNull();
        expect(doc.querySelector('#ap_stop_after_wins #n_stop_after_wins field[name="NUM"]')?.textContent).toBe('4');
        expect(doc.querySelector('#stop_after_wins')?.getAttribute('type')).toBe('tp_block');
        expect(doc.querySelector('#n_mg field[name="NUM"]')?.textContent).toBe('1');
    });

    it('compiles the confirmed Over 2 virtual-hook rule and real stake recovery into Blockly XML', () => {
        const spec = { name: 'Over 2 Virtual', symbol: '1HZ10V', contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 2, durationTicks: 1, baseStake: 2, martingaleMultiplier: 2.1, takeProfit: 15, stopLoss: 30, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: { virtualLosses: 2, virtualWins: 1 } };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml({ ...spec, assistantVirtualHook: spec.virtualHook }), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#init_ai_vh')?.getAttribute('type')).toBe('ai_virtual_either_config');
        expect(doc.querySelector('#init_ai_vh > field[name="LOSSES"]')?.textContent).toBe('2');
        expect(doc.querySelector('#init_ai_vh > field[name="WINS"]')?.textContent).toBe('1');
        expect(doc.querySelector('#n_bs > field')?.textContent).toBe('2');
        expect(doc.querySelector('#n_mg > field')?.textContent).toBe('2.1');
        expect(doc.querySelector('#n_tp > field')?.textContent).toBe('15');
        expect(doc.querySelector('#n_sl > field')?.textContent).toBe('30');
        expect(doc.querySelector('#bp_purchase > field')?.textContent).toBe('DIGITOVER');
        expect(doc.querySelector('#l_set_s #l_mul')).not.toBeNull();
    });


    it('compiles alternating even/odd streak rules into ordered conditional purchases', () => {
        const spec = {
            name: 'Even Odd Streak', symbol: '1HZ10V', contractType: 'DIGITODD', barrier: 0, recoveryBarrier: 0,
            durationTicks: 1, baseStake: 0.35, martingaleMultiplier: 1.2, takeProfit: 10, stopLoss: 20,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: { virtualLosses: 2, virtualWins: 1 },
            rules: [
                { name: 'Odd after 3 even', when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 3 }, contractType: 'DIGITODD' },
                { name: 'Even after 3 odd', when: { type: 'PARITY_STREAK', parity: 'ODD', count: 3 }, contractType: 'DIGITEVEN' },
            ],
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml({ ...spec, assistantVirtualHook: spec.virtualHook }), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#bp_rules')?.getAttribute('type')).toBe('controls_if');
        expect(doc.querySelector('#bp_rules > mutation')?.getAttribute('elseif')).toBe('1');
        expect(doc.querySelector('#cond_rule_0 field[name="CONDITION"]')?.textContent).toBe('ALL_EVEN');
        expect(doc.querySelector('#cond_rule_0 #cond_rule_0_n field[name="NUM"]')?.textContent).toBe('3');
        expect(doc.querySelector('#cond_rule_1 field[name="CONDITION"]')?.textContent).toBe('ALL_ODD');
        expect(doc.querySelector('#bp_rule_buy_0 field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITODD');
        expect(doc.querySelector('#bp_rule_buy_1 field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITEVEN');
        expect(doc.querySelector('#td_tradetype field[name="TRADETYPE_LIST"]')?.textContent).toBe('evenodd');
        expect(doc.querySelector('#n_bs > field')?.textContent).toBe('0.35');
        expect(doc.querySelector('#n_mg > field')?.textContent).toBe('1.2');
        expect(doc.querySelector('#init_ai_vh > field[name="LOSSES"]')?.textContent).toBe('2');
        expect(doc.querySelector('#init_ai_vh > field[name="WINS"]')?.textContent).toBe('1');
        expect(doc.querySelector('#bp_purchase')).toBeNull();
    });
    it('compiles delayed martingale loss counting alongside the alternating parity strategy', () => {
        const spec = {
            name: 'Delayed Even Odd Streak', symbol: '1HZ100V', contractType: 'DIGITEVEN' as const, barrier: 0, recoveryBarrier: 0,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 2, martingaleAfterLosses: 2, takeProfit: 5, stopLoss: 25,
            entryFilter: 'INSTANT' as const, entryDigit: 0, virtualHook: null,
            rules: [
                { name: 'Even after two odd digits', when: { type: 'PARITY_STREAK' as const, parity: 'ODD' as const, count: 2 }, contractType: 'DIGITEVEN' as const },
                { name: 'Odd after two even digits', when: { type: 'PARITY_STREAK' as const, parity: 'EVEN' as const, count: 2 }, contractType: 'DIGITODD' as const },
            ],
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml(spec), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#td_market field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ100V');
        expect(doc.querySelector('#cond_rule_0 field[name="CONDITION"]')?.textContent).toBe('ALL_ODD');
        expect(doc.querySelector('#cond_rule_1 field[name="CONDITION"]')?.textContent).toBe('ALL_EVEN');
        expect(doc.querySelector('#bp_rule_buy_0 field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITEVEN');
        expect(doc.querySelector('#bp_rule_buy_1 field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITODD');
        expect(doc.querySelector('#init_loss_streak')).not.toBeNull();
        expect(doc.querySelector('#l_loss_threshold field[name="NUM"]')?.textContent).toBe('2');
        expect(doc.querySelector('#l_martingale_after_threshold')).not.toBeNull();
        expect(doc.querySelector('#w_rst_loss_count')).not.toBeNull();
        expect(doc.querySelector('#l_set_s #l_mul')).not.toBeNull();
    });
    it('compiles AND groups and barrier purchases for multi-rule strategies', () => {
        const spec = {
            name: 'Filtered Over', symbol: 'R_50', contractType: 'DIGITOVER', barrier: 5, recoveryBarrier: 5,
            durationTicks: 2, baseStake: 1, martingaleMultiplier: 2, takeProfit: 10, stopLoss: 20,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
            rules: [
                {
                    name: 'Two even and above five',
                    when: { type: 'ALL', of: [{ type: 'PARITY_STREAK', parity: 'EVEN', count: 2 }, { type: 'DIGIT_STREAK', op: 'GT', barrier: 5, count: 2 }] },
                    contractType: 'DIGITOVER', barrier: 5,
                },
                { name: 'Falling run', when: { type: 'TICK_RUN', direction: 'FALL', count: 3 }, contractType: 'DIGITUNDER', barrier: 4 },
            ],
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml(spec), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#cond_rule_0_op1 field[name="OP"]')?.textContent).toBe('AND');
        expect(doc.querySelector('#cond_rule_0_0 field[name="CONDITION"]')?.textContent).toBe('ALL_EVEN');
        expect(doc.querySelector('#cond_rule_0_1 field[name="OP"]')?.textContent).toBe('GT');
        expect(doc.querySelector('#cond_rule_1 field[name="DIR"]')?.textContent).toBe('FALL');
        expect(doc.querySelector('#bp_rule_buy_0 > field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITOVER');
        expect(doc.querySelector('#bp_rule_buy_0 #bp_rule_buy_0_p field[name="NUM"]')?.textContent).toBe('5');
        expect(doc.querySelector('#bp_rule_buy_1 > field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITUNDER');
        expect(doc.querySelector('block[type="virtual_hook_config"]')).toBeNull();
    });

    it('compiles a simultaneous Rise + Fall hedge with both leg predictions', () => {
        const spec = {
            name: 'Rise Fall Hedge', symbol: '1HZ100V', contractType: 'CALL', barrier: 0, recoveryBarrier: 0,
            durationTicks: 3, baseStake: 0.35, martingaleMultiplier: 2, takeProfit: 2.8, stopLoss: 10,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: { virtualLosses: 2, virtualWins: 1 },
            hedge: { secondContractType: 'PUT' },
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml({ ...spec, assistantVirtualHook: spec.virtualHook }), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#bp_purchase')?.getAttribute('type')).toBe('purchase_hedge');
        expect(doc.querySelector('#bp_purchase > field[name="PURCHASE_LIST_1"]')?.textContent).toBe('CALL');
        expect(doc.querySelector('#bp_purchase > field[name="PURCHASE_LIST_2"]')?.textContent).toBe('PUT');
        expect(doc.querySelector('#bp_purchase #bp_pred_1_n > field')?.textContent).toBe('0');
        expect(doc.querySelector('#bp_purchase #bp_pred_2_n > field')?.textContent).toBe('0');
        expect(doc.querySelector('#td_tradetype field[name="TRADETYPE_LIST"]')?.textContent).toBe('callput');
        expect(doc.querySelector('#td_options > mutation')?.getAttribute('has_prediction')).toBe('false');
        expect(doc.querySelector('#td_options #shad_dur > field')?.textContent).toBe('3');
        expect(doc.querySelector('#init_ai_vh > field[name="LOSSES"]')?.textContent).toBe('2');
        expect(doc.querySelector('block[type="purchase"]')).toBeNull();
    });
    it('compiles a digit hedge with an explicit second barrier', () => {
        const spec = {
            name: 'Digit Hedge', symbol: '1HZ10V', contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 2,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 2, takeProfit: 5, stopLoss: 20,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
            hedge: { secondContractType: 'DIGITUNDER', secondBarrier: 7 },
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml(spec), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#bp_purchase')?.getAttribute('type')).toBe('purchase_hedge');
        expect(doc.querySelector('#bp_purchase #bp_pred_1_n > field')?.textContent).toBe('2');
        expect(doc.querySelector('#bp_purchase #bp_pred_2_n > field')?.textContent).toBe('7');
        expect(doc.querySelector('#td_options > mutation')?.getAttribute('has_prediction')).toBe('true');
        expect(doc.querySelector('block[type="virtual_hook_config"]')).toBeNull();
    });

    it('compiles market rotation after the virtual hook configuration', () => {
        const spec = {
            name: 'Over 2 All Markets', symbol: '1HZ10V', contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 0,
            durationTicks: 1, baseStake: 2, martingaleMultiplier: 1.5, takeProfit: 10, stopLoss: 10,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: { virtualLosses: 2, virtualWins: 1 },
            marketRotation: { everyTrades: 1, markets: ['1HZ10V', 'R_10', '1HZ25V'] },
        };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const doc = new DOMParser().parseFromString(compileAIBotToXml({ ...spec, assistantVirtualHook: spec.virtualHook }), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        const rotation = doc.querySelector('#init_mr');
        expect(rotation?.getAttribute('type')).toBe('ai_market_rotation');
        expect(rotation?.querySelector('field[name="EVERY"]')?.textContent).toBe('1');
        expect(rotation?.querySelector('field[name="MARKETS"]')?.textContent).toBe('1HZ10V,R_10,1HZ25V');
        // The rotation block chains after the virtual hook config, not replacing it.
        expect(rotation?.parentElement?.tagName).toBe('next');
        expect(doc.querySelector('#init_ai_vh')?.parentElement?.querySelector('next > #init_mr')).toBe(rotation);
        expect(doc.querySelector('#bp_purchase > field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITOVER');
    });
    it('omits the rotation block for a single-market strategy', () => {
        const spec = { name: 'Single', symbol: 'R_50', contractType: 'DIGITEVEN', barrier: 0, recoveryBarrier: 0, durationTicks: 1, baseStake: 1, martingaleMultiplier: 1, takeProfit: 5, stopLoss: 10, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null };
        if (!validateSpec(spec)) throw new Error('Test spec failed validation');
        const xml = compileAIBotToXml(spec);
        expect(xml).not.toContain('ai_market_rotation');
    });

    it('compiles a 5-digit basket into one purchase block and keeps the stake as the cycle total', () => {
        const spec = {
            name: 'Five Digits At Once', symbol: 'R_10', contractType: 'DIGITMATCH' as const, barrier: 0, recoveryBarrier: 0,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 2, takeProfit: 10, stopLoss: 25,
            entryFilter: 'INSTANT' as const, entryDigit: 0, virtualHook: null,
            basket: [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH' as const, barrier: digit })),
        };
        expect(validateSpec(spec)).toBe(true);
        const doc = new DOMParser().parseFromString(compileAIBotToXml({ ...spec, virtualHookEnabled: false }), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();

        const purchase = doc.querySelector('#bp_purchase');
        expect(purchase?.getAttribute('type')).toBe('purchase_basket');
        expect(purchase?.querySelector('field[name="LEGS"]')?.textContent).toBe('5');
        expect(purchase?.querySelector('field[name="BASKET"]')?.textContent).toBe(
            'DIGITMATCH:1,DIGITMATCH:2,DIGITMATCH:3,DIGITMATCH:4,DIGITMATCH:5'
        );
        // One cycle: the total stake stays 1, and there is no per-leg purchase block.
        expect(doc.querySelector('#n_bs > field')?.textContent).toBe('1');
        expect(doc.querySelector('block[type="purchase"]')).toBeNull();
        expect(doc.querySelector('block[type="purchase_hedge"]')).toBeNull();
    });

    it('compiles conjunctive 120-digit Over 2 and Over 4 entry gates with a single-contract recovery barrier', () => {
        const spec = {
            name: 'Over Share Recovery', symbol: '1HZ100V', contractType: 'DIGITOVER' as const, barrier: 2, recoveryBarrier: 4,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 2, takeProfit: 5, stopLoss: 25,
            entryFilter: 'INSTANT' as const, entryDigit: 0, virtualHook: null,
            entryConditions: [
                { type: 'OVER_UNDER_SHARE' as const, direction: 'OVER' as const, barrier: 2, window: 120, minPercent: 80 },
                { type: 'OVER_UNDER_SHARE' as const, direction: 'OVER' as const, barrier: 4, window: 120, minPercent: 80 },
            ],
        };
        expect(validateSpec(spec)).toBe(true);
        const doc = new DOMParser().parseFromString(compileAIBotToXml(spec), 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelector('#bp_gate')).not.toBeNull();
        expect(doc.querySelector('#cond_entry_op1 > field[name="OP"]')?.textContent).toBe('AND');
        for (const id of ['cond_entry_0', 'cond_entry_1']) {
            expect(doc.querySelector(`#${id} field[name="WINDOW"]`)?.textContent).toBe('120');
            expect(doc.querySelector(`#${id} field[name="THRESHOLD"]`)?.textContent).toBe('80');
            expect(doc.querySelector(`#${id} field[name="DIR"]`)?.textContent).toBe('OVER');
        }
        expect(doc.querySelector('#cond_entry_0 field[name="BARRIER"]')?.textContent).toBe('2');
        expect(doc.querySelector('#cond_entry_1 field[name="BARRIER"]')?.textContent).toBe('4');
        expect(doc.querySelector('#n_pb > field')?.textContent).toBe('2');
        expect(doc.querySelector('#n_pa > field')?.textContent).toBe('4');
    });

    it('rejects basket specs that would over-reach or mix entry models', () => {
        const base = {
            name: 'Bad Basket', symbol: 'R_10', contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 2, takeProfit: 10, stopLoss: 25,
            entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
        };
        const legs = (...barriers: number[]) => barriers.map(barrier => ({ contractType: 'DIGITMATCH', barrier }));

        expect(validateSpec({ ...base, basket: legs(1) })).toBe(false);
        expect(validateSpec({ ...base, basket: legs(1, 2, 3, 4, 5, 6) })).toBe(false);
        expect(validateSpec({ ...base, basket: legs(1, 1) })).toBe(false);
        expect(validateSpec({ ...base, basket: [{ contractType: 'DIGITOVER', barrier: 2 }, { contractType: 'DIGITMATCH', barrier: 3 }] })).toBe(false);
        expect(validateSpec({ ...base, barrier: 4, basket: legs(1, 2) })).toBe(false);
        expect(validateSpec({ ...base, durationTicks: 2, basket: legs(1, 2) })).toBe(false);
        expect(validateSpec({ ...base, basket: legs(1, 2), hedge: { secondContractType: 'DIGITMATCH', secondBarrier: 7 } })).toBe(false);
        expect(validateSpec({ ...base, basket: legs(1, 2), virtualHook: { virtualLosses: 2, virtualWins: 1 } })).toBe(false);
    });
});
