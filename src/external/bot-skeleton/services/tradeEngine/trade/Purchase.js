import { localize } from '@deriv-com/translations';
import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import ApiHelpers from '../../api/api-helpers';
import { contractStatus, info, log } from '../utils/broadcast';
import { doUntilDone, getUUID, recoverFromError, tradeOptionToBuy } from '../utils/helpers';
import { openContractReceived, purchaseSuccessful, sell, start } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';
import { observer as globalObserver } from '../../../utils/observer';

let delayIndex = 0;
let purchase_reference;

const getStakeVariableName = () => {
    try {
        const workspace = window?.Blockly?.derivWorkspace || window?.Blockly?.getMainWorkspace?.();
        if (!workspace) return null;
        const blocks = workspace.getAllBlocks?.(false) || [];
        const trade_options_block = blocks.find(block =>
            [
                'trade_definition_tradeoptions',
                'trade_definition_tradeoptions_payout',
                'trade_definition_multiplier',
                'trade_definition_accumulator',
            ].includes(block.type)
        );
        if (!trade_options_block) return null;
        const amount_input = trade_options_block.getInput?.('AMOUNT');
        const target_block = amount_input?.connection?.targetBlock?.();
        if (!target_block || target_block.type !== 'variables_get') return null;
        const var_name = target_block.getFieldValue?.('VAR');
        if (!var_name) return null;
        const generated_name = window.Blockly?.JavaScript?.variableDB_?.getName?.(
            var_name,
            window.Blockly.Variables?.CATEGORY_NAME
        );
        return generated_name || var_name;
    } catch (e) {
        return null;
    }
};

const SYMBOL_FALLBACK_NAMES = {
    R_10: 'Volatility 10 Index',
    R_25: 'Volatility 25 Index',
    R_50: 'Volatility 50 Index',
    R_75: 'Volatility 75 Index',
    R_100: 'Volatility 100 Index',
    '1HZ10V': 'Volatility 10 (1s) Index',
    '1HZ25V': 'Volatility 25 (1s) Index',
    '1HZ50V': 'Volatility 50 (1s) Index',
    '1HZ75V': 'Volatility 75 (1s) Index',
    '1HZ100V': 'Volatility 100 (1s) Index',
    JD10: 'Jump 10 Index',
    JD25: 'Jump 25 Index',
    JD50: 'Jump 50 Index',
    JD75: 'Jump 75 Index',
    JD100: 'Jump 100 Index',
};

const resolveMarketDisplayName = symbol => {
    if (!symbol) return 'Market';
    try {
        const botSymbols = ApiHelpers?.instance?.active_symbols?.getSymbolsForBot?.() || [];
        const matchBot = botSymbols.find(s => s?.value === symbol);
        if (matchBot?.text) return matchBot.text;

        const rawSymbols = Array.isArray(api_base?.active_symbols) ? api_base.active_symbols : [];
        const matchRaw = rawSymbols.find(s => (s?.underlying_symbol || s?.symbol) === symbol);
        if (matchRaw) {
            return (
                matchRaw.underlying_symbol_name ||
                matchRaw.display_name ||
                matchRaw.name ||
                SYMBOL_FALLBACK_NAMES[symbol] ||
                symbol
            );
        }
    } catch (e) {
        // fallback map below
    }
    return SYMBOL_FALLBACK_NAMES[symbol] || symbol;
};

const buildPurchaseLongcode = (contractType, tradeOptions = {}) => {
    const marketName = resolveMarketDisplayName(tradeOptions.symbol);
    const duration = tradeOptions.duration ?? 1;
    const unitMap = { t: 'ticks', s: 'seconds', m: 'minutes', h: 'hours', d: 'days' };
    const unitLabel = unitMap[tradeOptions.duration_unit || 't'] || 'ticks';
    const barrier =
        tradeOptions.prediction !== undefined
            ? tradeOptions.prediction
            : tradeOptions.barrierOffset !== undefined
              ? tradeOptions.barrierOffset
              : '';

    switch (contractType) {
        case 'DIGITOVER':
            return `Win payout if the last digit of ${marketName} is strictly higher than ${barrier} after ${duration} ${unitLabel}.`;
        case 'DIGITUNDER':
            return `Win payout if the last digit of ${marketName} is strictly lower than ${barrier} after ${duration} ${unitLabel}.`;
        case 'DIGITEVEN':
            return `Win payout if the last digit of ${marketName} is even after ${duration} ${unitLabel}.`;
        case 'DIGITODD':
            return `Win payout if the last digit of ${marketName} is odd after ${duration} ${unitLabel}.`;
        case 'DIGITMATCH':
            return `Win payout if the last digit of ${marketName} is ${barrier} after ${duration} ${unitLabel}.`;
        case 'DIGITDIFF':
            return `Win payout if the last digit of ${marketName} is not ${barrier} after ${duration} ${unitLabel}.`;
        case 'CALL':
            return `Win payout if ${marketName} is strictly higher than entry spot at ${duration} ${unitLabel} after contract start time.`;
        case 'PUT':
            return `Win payout if ${marketName} is strictly lower than entry spot at ${duration} ${unitLabel} after contract start time.`;
        default:
            return `Win payout on ${marketName} (${contractType}) after ${duration} ${unitLabel}.`;
    }
};

const getStakeVariableCandidates = () => {
    const derived = getStakeVariableName();
    if (!derived) return [];
    const candidates = [derived];
    if (!candidates.includes('Stake')) candidates.push('Stake');
    if (!candidates.includes('stake')) candidates.push('stake');
    return candidates;
};

const getPredictionVariableName = () => {
    try {
        const workspace = window?.Blockly?.derivWorkspace || window?.Blockly?.getMainWorkspace?.();
        if (!workspace) return null;
        const blocks = workspace.getAllBlocks?.(false) || [];
        const trade_options_block = blocks.find(block =>
            ['trade_definition_tradeoptions', 'trade_definition_tradeoptions_payout'].includes(block.type)
        );
        if (!trade_options_block) return null;
        const pred_input = trade_options_block.getInput?.('PREDICTION');
        const target_block = pred_input?.connection?.targetBlock?.();
        if (!target_block || target_block.type !== 'variables_get') return null;
        const var_name = target_block.getFieldValue?.('VAR');
        if (!var_name) return null;
        const generated_name = window.Blockly?.JavaScript?.variableDB_?.getName?.(
            var_name,
            window.Blockly.Variables?.CATEGORY_NAME
        );
        return generated_name || var_name;
    } catch (e) {
        return null;
    }
};

// Virtual settlement rules shared by single and paired simulations. Each leg is
// evaluated against the same entry/exit spots so a pair mirrors one real cycle.
const evaluateVirtualLeg = (contract_type, prediction, entry_spot_str, exit_spot_str) => {
    const entry_spot = Number(entry_spot_str);
    const exit_spot = Number(exit_spot_str);
    const last_digit = Number(exit_spot_str.slice(-1));
    const prediction_barrier = parseInt(prediction, 10);
    switch (contract_type) {
        case 'CALL':
            return exit_spot > entry_spot;
        case 'PUT':
            return exit_spot < entry_spot;
        case 'DIGITMATCH':
            return last_digit === prediction_barrier;
        case 'DIGITDIFF':
            return last_digit !== prediction_barrier;
        case 'DIGITOVER':
            return last_digit > prediction_barrier;
        case 'DIGITUNDER':
            return last_digit < prediction_barrier;
        case 'DIGITODD':
            return last_digit % 2 !== 0;
        case 'DIGITEVEN':
            return last_digit % 2 === 0;
        default:
            return false;
    }
};

// A paired cycle is one outcome: the sum of both legs. A Rise + Fall pair wins one
// leg and loses the other, which normally nets a loss after the payout spread.
const combineVirtualLegs = (legs, per_leg_stake, entry_spot_str, exit_spot_str) => {
    const results = legs.map(leg => ({
        contract_type: leg.contract_type,
        prediction_barrier: parseInt(leg.prediction, 10),
        is_win: evaluateVirtualLeg(leg.contract_type, leg.prediction, entry_spot_str, exit_spot_str),
    }));
    const profit = results.reduce(
        (sum, leg) => sum + (leg.is_win ? per_leg_stake * 0.95 : -per_leg_stake),
        0
    );
    const payout = results.reduce((sum, leg) => sum + (leg.is_win ? per_leg_stake * 1.95 : 0), 0);
    return { results, profit, payout, is_win: profit > 0 };
};

export default Engine =>
    class Purchase extends Engine {
        resolveLivePrediction(custom_prediction) {
            if (
                custom_prediction !== undefined &&
                custom_prediction !== null &&
                custom_prediction !== '' &&
                Number.isFinite(Number(custom_prediction))
            ) {
                return Number(custom_prediction);
            }
            if (this._overridePrediction !== undefined && Number.isFinite(Number(this._overridePrediction))) {
                const val = Number(this._overridePrediction);
                this._overridePrediction = undefined;
                return val;
            }
            if (typeof window !== 'undefined' && window.BinaryBotCustomPrediction !== undefined) {
                const val = Number(window.BinaryBotCustomPrediction);
                window.BinaryBotCustomPrediction = undefined;
                if (Number.isFinite(val)) return val;
            }
            const predVarName = getPredictionVariableName();
            if (predVarName) {
                const liveVal = this.getInterpreterVariable(predVarName);
                if (liveVal !== undefined && liveVal !== null && Number.isFinite(Number(liveVal))) {
                    return Number(liveVal);
                }
            }
            return this.tradeOptions?.prediction;
        }

        getInterpreterVariable(name) {
            try {
                const dbot = window?.DBot;
                if (!dbot?.interpreter?.bot?.tradeEngine) return undefined;
                const interpreter = dbot.interpreter.getInterpreter?.();
                if (!interpreter || typeof interpreter.getProperty !== 'function') return undefined;
                const scopeCandidates = [
                    interpreter.stateStack &&
                        interpreter.stateStack[interpreter.stateStack.length - 1] &&
                        interpreter.stateStack[interpreter.stateStack.length - 1].scope &&
                        interpreter.stateStack[interpreter.stateStack.length - 1].scope.object,
                    interpreter.globalObject,
                    interpreter.globalScope && interpreter.globalScope.object,
                    interpreter.global,
                ];
                for (const candidate of scopeCandidates) {
                    if (!candidate || typeof candidate !== 'object') continue;
                    try {
                        const raw = interpreter.getProperty(candidate, name);
                        if (raw === undefined) continue;
                        const unwrapped = interpreter.pseudoToNative ? interpreter.pseudoToNative(raw) : raw;
                        if (unwrapped !== undefined) return unwrapped;
                    } catch (e) {
                        // continue checking scopes
                    }
                }
            } catch (e) {
                // noop
            }
            return undefined;
        }

        setMarketRotation(settings) {
            const markets = Array.isArray(settings?.markets)
                ? settings.markets.filter(symbol => typeof symbol === 'string' && /^[A-Z0-9_]{2,12}$/.test(symbol))
                : [];
            if (!settings?.enabled || markets.length < 2) {
                this.market_rotation = null;
                return;
            }
            this.market_rotation = {
                everyTrades: Math.max(1, Math.min(100, Math.round(Number(settings.everyTrades) || 1))),
                markets,
            };
            this._rotationTradeIndex = 0;
            globalObserver.emit('ui.log.success', {
                log_type: 'market_rotation',
                extra: { markets: markets.join(', '), every_trades: this.market_rotation.everyTrades },
            });
        }

        setMarketOutcomeRouting(settings) {
            const supported = new Set(['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100', 'JD10', 'JD50', 'JD100']);
            const onWin = String(settings?.onWin || '').toUpperCase();
            const onLoss = String(settings?.onLoss || '').toUpperCase();
            if (!settings?.enabled || !supported.has(onWin) || !supported.has(onLoss) || onWin === onLoss) {
                this.market_outcome_routing = null;
                return;
            }
            this.market_outcome_routing = { onWin, onLoss };
            this.market_rotation = null;
        }

        setMaximumTrades(count) {
            const value = Math.round(Number(count));
            this.ai_max_trades = Number.isInteger(value) && value >= 1 && value <= 1000 ? value : null;
        }

        applyMarketOutcome(contract) {
            const routing = this.market_outcome_routing;
            const reportedProfit = Number(contract?.profit);
            const profit = Number.isFinite(reportedProfit)
                ? reportedProfit
                : Number(contract?.sell_price) - Number(contract?.buy_price);
            if (!routing || !Number.isFinite(profit)) return;
            const nextSymbol = profit > 0 ? routing.onWin : routing.onLoss;
            if (!nextSymbol) return;
            routing.currentSymbol = nextSymbol;
            if (this.tradeOptions?.symbol === nextSymbol) return;
            this.tradeOptions = { ...this.tradeOptions, symbol: nextSymbol };
            // Move the bot's tick monitor as well as its contract symbol so the
            // next entry decision is driven by the selected market's live ticks.
            if (typeof this.watchTicks === 'function') {
                Promise.resolve(this.watchTicks(nextSymbol)).catch(() => {});
            }
            globalObserver.emit('ui.log.success', {
                log_type: 'market_outcome_routing',
                extra: { outcome: profit > 0 ? 'win' : 'loss', next_market: nextSymbol },
            });
        }

        // Called once per purchase cycle, before the trade options are read, so the
        // first cycle uses the declared market and later cycles follow the list.
        applyMarketRotation() {
            const rotation = this.market_rotation;
            if (!rotation || rotation.markets.length < 2) return;
            const index = this._rotationTradeIndex || 0;
            const group = Math.floor(index / rotation.everyTrades);
            const next_symbol = rotation.markets[group % rotation.markets.length];
            this._rotationTradeIndex = index + 1;
            if (next_symbol && this.tradeOptions?.symbol !== next_symbol) {
                this.tradeOptions = { ...this.tradeOptions, symbol: next_symbol };
            }
        }

        async purchase(contract_type, custom_prediction) {
            this.applyMarketRotation();
            const routed = this.contract_outcome_routing?.current;
            if (routed) {
                // This route is intentionally applied to both the contract definition
                // and stake at purchase time; the previous result selects the exact
                // next action, rather than relying on a martingale approximation.
                contract_type = routed.contractType;
                custom_prediction = routed.barrier;
                this.tradeOptions.amount = routed.stake;
            }
            if (this.vh_state.enabled && this.vh_state.is_virtual) {
                return this.virtualPurchase(contract_type, custom_prediction);
            }
            return this.realPurchase(contract_type, custom_prediction);
        }

        setContractOutcomeRouting(settings) {
            const allowedTypes = new Set(['DIGITOVER', 'DIGITUNDER']);
            const normalize = value => {
                const contractType = String(value?.contractType || '').toUpperCase();
                const barrier = Number(value?.barrier);
                const stake = Number(value?.stake);
                const barrierValid = contractType === 'DIGITOVER'
                    ? Number.isInteger(barrier) && barrier >= 0 && barrier <= 8
                    : contractType === 'DIGITUNDER' && Number.isInteger(barrier) && barrier >= 1 && barrier <= 9;
                if (!allowedTypes.has(contractType) || !barrierValid || !Number.isFinite(stake) || stake < 0.35 || stake > 10000) return null;
                return { contractType, barrier, stake };
            };
            const initial = normalize(settings?.initial);
            const onWin = normalize(settings?.onWin);
            const onLoss = normalize(settings?.onLoss);
            if (!settings?.enabled || !initial || !onWin || !onLoss) {
                this.contract_outcome_routing = null;
                return;
            }
            this.contract_outcome_routing = { initial, onWin, onLoss, current: initial };
            this.tradeOptions = { ...this.tradeOptions, amount: initial.stake };
        }

        async purchaseHedge(contract_type_1, pred_1, contract_type_2, pred_2) {
            this.applyMarketRotation();
            if (this.vh_state.enabled && this.vh_state.is_virtual) {
                // Both legs are simulated on the same ticks and the pair counts as one cycle.
                return this.virtualPurchaseHedge(contract_type_1, pred_1, contract_type_2, pred_2);
            }
            return this.realPurchaseHedge(contract_type_1, pred_1, contract_type_2, pred_2);
        }

        async virtualPurchase(contract_type, custom_prediction) {
            return this.beginVirtualTrade([
                { contract_type, prediction: this.resolveLivePrediction(custom_prediction) },
            ]);
        }

        async virtualPurchaseHedge(contract_type_1, pred_1, contract_type_2, pred_2) {
            return this.beginVirtualTrade([
                { contract_type: contract_type_1, prediction: this.resolveLivePrediction(pred_1) },
                { contract_type: contract_type_2, prediction: this.resolveLivePrediction(pred_2) },
            ]);
        }

        async beginVirtualTrade(legs) {
            this.applyAlternateMarketsToCurrentTradeOptions();

            const { duration, duration_unit, symbol } = this.tradeOptions;
            if (this.vh_state.ai_either_mode) {
                const pip = this.$scope?.ticksService?.pipSizes?.[symbol];
                if (!Number.isInteger(pip) || pip < 0 || pip > 100) throw new Error('Market precision unavailable for virtual trade.');
                this.vh_state.ai_virtual_account = api_base.account_info?.loginid || (typeof window !== 'undefined' && window.localStorage?.getItem('active_loginid')) || '';
                if (!this.vh_state.ai_virtual_account) throw new Error('Account unavailable for virtual trade.');
            }

            let target_ticks = 0;
            if (duration_unit === 't') {
                target_ticks = duration;
            } else {
                const duration_seconds = duration * (duration_unit === 'm' ? 60 : 1);
                target_ticks = Math.ceil(duration_seconds);
            }

            const configured_stake = Number(this.tradeOptions.amount) || 1;
            if (!this.vh_state.initial_stake || this.vh_state.initial_stake === 0) {
                this.vh_state.initial_stake = configured_stake;
            }
            if (!this.vh_state.current_stake || this.vh_state.current_stake === 0) {
                this.vh_state.current_stake = configured_stake;
            }

            this.vh_state.virtual_trade_active = true;
            this.vh_state.virtual_tick_count = 0;
            this.vh_state.virtual_target_duration = target_ticks;
            this.vh_state.virtual_legs = legs;
            this.vh_state.virtual_contract_type = legs[0].contract_type;
            this.vh_state.virtual_prediction = legs[0].prediction;
            this.vh_state.virtual_entry_spot = 0;
            this.vh_state.entry_spot_captured = false;
            this.vh_state.last_tick_epoch = null;

            this.setInterpreterVariable('BinaryBotPrivateLastTradeVirtual', true);

            this.store.dispatch(purchaseSuccessful());
            this.store.dispatch(openContractReceived());

            this.vh_state.virtual_tick_subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data?.msg_type === 'tick' && data?.tick?.symbol === symbol) {
                    this.processVirtualTick({
                        quote: data.tick.quote,
                        symbol: data.tick.symbol,
                        epoch: data.tick.epoch,
                    });
                }
            });
            api_base.pushSubscription(this.vh_state.virtual_tick_subscription);
            if (!api_base.api.sent_requests?.some(req => req.ticks === symbol)) {
                api_base.api.send({ ticks: symbol, subscribe: 1 });
            }

            return new Promise((resolve, reject) => {
                this.vh_state.virtual_resolve = resolve;
                this.vh_state.virtual_reject = reject;
                const vtTimeout = () => {
                    if (this.vh_state.virtual_trade_active) {
                        if (this.$scope?.paused_) {
                            this.vh_state.virtual_timeout = setTimeout(vtTimeout, 1000);
                            return;
                        }
                        this.resetVirtualTrade();
                        reject(new Error('Virtual trade timed out'));
                    }
                };
                this.vh_state.virtual_timeout = setTimeout(vtTimeout, 8000);
            });
        }

        processVirtualTick(tick_data) {
            if (!this.vh_state.virtual_trade_active) return;
            if (this.$scope?.paused_ || (this.vh_state.ai_either_mode && this.$scope?.stopped)) return;
            if (this.vh_state.ai_either_mode) {
                const currentAccount = api_base.account_info?.loginid || (typeof window !== 'undefined' && window.localStorage?.getItem('active_loginid')) || '';
                if (!currentAccount || currentAccount !== this.vh_state.ai_virtual_account) {
                    this.resetVirtualTrade();
                    globalObserver.emit('bot.stop_button_click');
                    return;
                }
            }

            const symbol = this.tradeOptions?.symbol;
            if (!symbol || tick_data.symbol !== symbol) return;

            const tick_epoch = tick_data.epoch;
            if (tick_epoch && tick_epoch === this.vh_state.last_tick_epoch) return;
            this.vh_state.last_tick_epoch = tick_epoch;

            const { virtual_target_duration } = this.vh_state;
            const legs = this.getVirtualLegs();
            // A pair settles only when every leg is a digit contract; mixed pairs use the
            // full tick duration because a CALL/PUT leg expires after N ticks.
            const isDigitTrade = legs.every(leg => !['CALL', 'PUT'].includes(leg.contract_type));

            if (!this.vh_state.entry_spot_captured) {
                this.vh_state.virtual_entry_spot = tick_data.quote;
                this.vh_state.entry_spot_captured = true;

                if (isDigitTrade && virtual_target_duration === 1) {
                    this.settleVirtualTrade(tick_data);
                }
                return;
            }

            this.vh_state.virtual_tick_count++;
            const current_tick_count = this.vh_state.virtual_tick_count;

            const settle_after = isDigitTrade ? virtual_target_duration - 1 : virtual_target_duration;

            if (current_tick_count >= settle_after) {
                this.settleVirtualTrade(tick_data);
            }
        }

        getVirtualLegs() {
            const legs = this.vh_state.virtual_legs;
            if (Array.isArray(legs) && legs.length > 0) return legs;
            return [
                {
                    contract_type: this.vh_state.virtual_contract_type,
                    prediction: this.vh_state.virtual_prediction,
                },
            ];
        }

        settleVirtualTrade(tick_data) {
            if (this.$scope?.paused_ || (this.vh_state.ai_either_mode && this.$scope?.stopped)) return;
            const raw_end_spot = tick_data.quote;
            const raw_entry_spot = this.vh_state.virtual_entry_spot;

            const pip_size = this.getPipSize() || 0;
            const end_spot_str = Number(raw_end_spot).toFixed(pip_size);
            const entry_spot_str = Number(raw_entry_spot).toFixed(pip_size);

            const end_spot = Number(end_spot_str);
            const entry_spot = Number(entry_spot_str);

            const legs = this.getVirtualLegs();
            const trade_contract_type = legs.map(leg => leg.contract_type).join('+');
            const prediction_barrier = parseInt(legs[0].prediction, 10);

            const last_digit = Number(end_spot_str.slice(-1));
            const stake = this.vh_state.current_stake || this.tradeOptions.amount || 1;
            // Each leg carries the full configured stake, so a pair risks twice the stake
            // per cycle and doubles under martingale.
            const combined = combineVirtualLegs(legs, stake, entry_spot_str, end_spot_str);

            const simulated_contract = {
                ask_price: stake * legs.length,
                payout: combined.payout,
                profit: combined.profit,
                status: 'sold',
                is_sold: true,
                entry_spot: entry_spot_str,
                exit_spot: end_spot_str,
                last_digit,
                prediction_barrier,
                is_virtual: true,
                contract_type: trade_contract_type,
                symbol: this.tradeOptions.symbol,
            };

            this.updateVirtualTotals(simulated_contract);
            this.store.dispatch(sell());

            const isFastExecution =
                typeof window === 'undefined' || window.__tpExecutionFast !== false;
            const restartDelay = isFastExecution ? 10 : 650;

            setTimeout(() => {
                const resolve = this.vh_state.virtual_resolve;
                this.resetVirtualTrade();
                if (resolve) resolve();

                try {
                    if (typeof console !== 'undefined') {
                        console.debug('[Virtual Hook] Skipping afterPromise for virtual trade');
                    }
                } catch (e) {
                    /* noop */
                }

                if (!this.vh_state.ai_either_mode) {
                    setTimeout(() => {
                        this.store.dispatch(start());
                    }, restartDelay);
                }
            }, 0);
        }

        resetVirtualTrade() {
            if (this.vh_state.virtual_timeout) {
                clearTimeout(this.vh_state.virtual_timeout);
            }
            if (this.vh_state.virtual_tick_subscription) {
                this.vh_state.virtual_tick_subscription.unsubscribe();
            }
            this.vh_state.virtual_trade_active = false;
            this.vh_state.virtual_tick_count = 0;
            this.vh_state.virtual_legs = null;
            this.vh_state.virtual_resolve = null;
            this.vh_state.virtual_reject = null;
            this.vh_state.last_tick_epoch = null;
            this.vh_state.entry_spot_captured = false;
        }

        updateVirtualTotals(contract) {
            const win = contract.profit > 0;
            const targetVirtualWins = Math.max(1, Number(this.vh_state.ai_either_mode ? this.vh_state.ai_virtual_win_target : this.vh_state.return_after_virtual_wins) || 1);
            let switchedToReal = false;

            if (this.vh_state.ai_either_mode) {
                this.vh_state.loss_count = win ? 0 : (this.vh_state.loss_count || 0) + 1;
                this.vh_state.virtual_win_count = win ? (this.vh_state.virtual_win_count || 0) + 1 : 0;
                if (this.vh_state.loss_count >= this.vh_state.ai_virtual_loss_target ||
                    this.vh_state.virtual_win_count >= this.vh_state.ai_virtual_win_target) {
                    this.vh_state.is_virtual = false;
                    this.vh_state.loss_count = 0;
                    this.vh_state.virtual_win_count = 0;
                    this.vh_state.needs_stake_reset = false;
                    switchedToReal = true;
                }
            } else if (this.vh_state.threshold > 0) {
                if (win) {
                    this.vh_state.loss_count = 0;
                    this.vh_state.current_stake = this.vh_state.initial_stake;
                } else {
                    this.vh_state.loss_count++;
                    if (this.vh_state.loss_count >= this.vh_state.threshold) {
                        this.vh_state.is_virtual = false;
                        this.vh_state.needs_stake_reset = true;
                        this.vh_state.real_loss_count = 0;
                        this.resetStakeVariableForRealTrading();
                        switchedToReal = true;
                    }
                }
            } else if (win) {
                this.vh_state.virtual_win_count = (this.vh_state.virtual_win_count || 0) + 1;
                this.vh_state.loss_count = 0;
                this.vh_state.current_stake = this.vh_state.initial_stake;
                if (this.vh_state.virtual_win_count >= targetVirtualWins) {
                    this.vh_state.is_virtual = false;
                    this.vh_state.virtual_win_count = 0;
                    this.vh_state.real_loss_count = 0;
                    this.vh_state.needs_stake_reset = true;
                    this.resetStakeVariableForRealTrading();
                    switchedToReal = true;
                }
            } else {
                this.vh_state.virtual_win_count = 0;
                this.vh_state.loss_count = (this.vh_state.loss_count || 0) + 1;
            }

            globalObserver.emit('ui.log.success', {
                log_type: 'virtual_hook',
                extra: {
                    event: 'virtual_settled',
                    is_win: win,
                    contract_type: contract.contract_type,
                    barrier: Number.isNaN(contract.prediction_barrier) ? null : contract.prediction_barrier,
                    digit: contract.last_digit,
                    win_progress: `${ switchedToReal ? targetVirtualWins : this.vh_state.virtual_win_count || 0}/${targetVirtualWins}`,
                    switched_to_real: switchedToReal,
                    ...(this.vh_state.ai_either_mode ? { loss_progress: `${this.vh_state.loss_count || 0}/${this.vh_state.ai_virtual_loss_target}` } : {}),
                },
            });

            const now = Math.floor(Date.now() / 1000);
            const virtual_id = `virtual_${now}_${Math.random()}`;
            const entrySpotNum = Number(contract.entry_spot);
            const exitSpotNum = Number(contract.exit_spot);
            const virtual_contract = {
                ask_price: Number(contract.ask_price),
                buy_price: Number(contract.ask_price),
                sell_price: contract.profit > 0 ? Number(contract.payout) : 0,
                payout: contract.payout,
                profit: Number(contract.profit),
                status: 'sold',
                is_sold: true,
                is_virtual: true,
                is_completed: true,
                contract_type: contract.contract_type,
                symbol: contract.symbol,
                entry_spot: entrySpotNum,
                exit_spot: exitSpotNum,
                entry_tick: entrySpotNum,
                exit_tick: exitSpotNum,
                transaction_ids: { buy: virtual_id },
                date_start: now,
                entry_tick_time: now,
                exit_tick_time: now + (this.vh_state.virtual_target_duration || 1),
                display_name: win ? localize('Virtual Win') : localize('Virtual Loss'),
                underlying: this.tradeOptions.symbol,
                currency: this.tradeOptions.currency || 'USD',
                shortcode: `${contract.contract_type}_S0P_${this.tradeOptions.symbol.toUpperCase()}`,
                id: virtual_id,
                contract_id: virtual_id,
            };

            if (this.vh_state.ai_either_mode) {
                globalObserver.emit('bot.ai_virtual_contract', {
                    accountKey: this.vh_state.ai_virtual_account,
                    display_name: resolveMarketDisplayName(contract.symbol),
                    underlying_symbol: contract.symbol,
                    contract_type: contract.contract_type,
                    entry_spot: contract.entry_spot,
                    exit_spot: contract.exit_spot,
                    currency: this.tradeOptions.currency || 'USD',
                    outcome: win ? 'won' : 'lost',
                });
            } else {
                globalObserver.emit('bot.contract', { ...virtual_contract, is_sold: true });
            }
        }

        setInterpreterVariable(name, value) {
            try {
                const dbot = window?.DBot;
                if (!dbot?.interpreter?.bot?.tradeEngine) return;

                const interpreter = dbot.interpreter.getInterpreter?.() || {};
                if (!interpreter || typeof interpreter.setProperty !== 'function') return;

                const val = interpreter.nativeToPseudo ? interpreter.nativeToPseudo(value) : value;

                // JSInterpreter globals live on the global pseudo-object (Interpreter.Object).
                // `interpreter.globalObject` is the canonical one; the others are fallbacks for
                // the restoreStateSnapshot path where `interpreter.global` is re-assigned.
                const scopeCandidates = [
                    interpreter.globalObject,
                    interpreter.globalScope && interpreter.globalScope.object,
                    interpreter.global,
                    interpreter.stateStack &&
                        interpreter.stateStack[0] &&
                        interpreter.stateStack[0].scope &&
                        interpreter.stateStack[0].scope.object,
                ];

                for (const candidate of scopeCandidates) {
                    if (!candidate || typeof candidate !== 'object') continue;
                    try {
                        interpreter.setProperty(candidate, name, val);
                        return;
                    } catch (e) {
                        // not the right scope, try the next candidate
                    }
                }
            } catch (e) {
                // noop
            }
        }

        resetStakeVariableForRealTrading() {
            const initialStake = this.vh_state.initial_stake || 1;
            getStakeVariableCandidates().forEach(name => this.setInterpreterVariable(name, initialStake));
        }

        onRealContractSettled(contract) {
            this.applyMarketOutcome(contract);
            if (this.contract_outcome_routing) {
                const profit = Number(contract?.profit);
                if (Number.isFinite(profit)) {
                    const outcome = profit > 0 ? 'onWin' : 'onLoss';
                    this.contract_outcome_routing.current = this.contract_outcome_routing[outcome];
                    this.tradeOptions = { ...this.tradeOptions, amount: this.contract_outcome_routing.current.stake };
                    globalObserver.emit('ui.log.success', {
                        log_type: 'contract_outcome_routing',
                        extra: {
                            outcome: profit > 0 ? 'win' : 'loss',
                            next_contract: this.contract_outcome_routing.current.contractType,
                            barrier: this.contract_outcome_routing.current.barrier,
                            stake: this.contract_outcome_routing.current.stake,
                        },
                    });
                }
            }
            if (!this.vh_state?.enabled || this.vh_state?.is_virtual) return;

            const win = contract?.profit > 0;

            if (this.vh_state.ai_either_mode) {
                if (Number(contract?.profit) < 0) {
                    this.vh_state.is_virtual = true;
                    this.vh_state.loss_count = 0;
                    this.vh_state.virtual_win_count = 0;
                }
                return; // Only the XML after-purchase stack changes real stake/prediction.
            }

            if (this.vh_state.needs_stake_reset) {
                this.vh_state.needs_stake_reset = false;
                this.resetStakeVariableForRealTrading();
            }

            this.vh_state.real_trade_count = (this.vh_state.real_trade_count || 0) + 1;

            if (this.vh_state.threshold > 0) {
                if (win) {
                    this.vh_state.is_virtual = true;
                    this.vh_state.loss_count = 0;
                    this.vh_state.step_count = 0;
                    this.vh_state.current_stake = this.vh_state.initial_stake;
                }
                return;
            }

            const enterLosses = Math.max(1, Number(this.vh_state.enter_after_actual_losses) || 2);
            if (win) {
                this.vh_state.real_loss_count = 0;
            } else {
                this.vh_state.real_loss_count = (this.vh_state.real_loss_count || 0) + 1;
                if (this.vh_state.real_loss_count >= enterLosses) {
                    this.vh_state.is_virtual = true;
                    this.vh_state.virtual_win_count = 0;
                    this.vh_state.real_loss_count = 0;
                    globalObserver.emit('ui.log.success', {
                        log_type: 'virtual_hook',
                        extra: {
                            event: 'entered_virtual',
                            enter_losses: enterLosses,
                            return_wins: this.vh_state.return_after_virtual_wins || 1,
                        },
                    });
                }
            }
        }

        applyAlternateMarketsToCurrentTradeOptions() {
            if (this.market_outcome_routing) return this.tradeOptions;
            try {
                const force_symbol = window?.DBot?.__force_symbol;
                if (force_symbol && force_symbol !== 'disable' && this.tradeOptions?.symbol !== force_symbol) {
                    this.tradeOptions = { ...this.tradeOptions, symbol: force_symbol };
                    return this.tradeOptions;
                }

                const settings = (window && window.DBot && window.DBot.__alt_markets) || {};
                const enabled = !!settings.enabled;
                const every = Number(settings.every || 0);
                if (!enabled || !every || !this.tradeOptions?.symbol) return this.tradeOptions;

                const next_run_index = (typeof this.getTotalRuns === 'function' ? this.getTotalRuns() : 0) + 1;
                if (next_run_index % every !== 0) return this.tradeOptions;

                const helper_instance = ApiHelpers?.instance;
                const list = helper_instance?.active_symbols?.getSymbolsForBot?.() || [];
                const cont = list.filter(s => (s?.group || '').startsWith('Continuous Indices'));
                if (!cont.length) return this.tradeOptions;

                const values = cont.map(s => s.value);
                const current = this.tradeOptions.symbol;
                const idx = Math.max(0, values.indexOf(current));
                const next_symbol = values[(idx + 1) % values.length];
                if (next_symbol && next_symbol !== current) {
                    this.tradeOptions = { ...this.tradeOptions, symbol: next_symbol };
                }
            } catch (e) {
                // noop
            }
            return this.tradeOptions;
        }

        async realPurchase(contract_type, custom_prediction) {
            this.setInterpreterVariable('BinaryBotPrivateLastTradeVirtual', false);

            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            const resolvedPrediction = this.resolveLivePrediction(custom_prediction);
            const effectiveTradeOptions =
                resolvedPrediction !== undefined
                    ? { ...this.tradeOptions, prediction: resolvedPrediction }
                    : this.tradeOptions;

            const onSuccess = response => {
                const { buy } = response;

                contractStatus({
                    id: 'contract.purchase_received',
                    data: buy.transaction_id,
                    buy,
                });

                this.contractId = buy.contract_id;
                this.store.dispatch(purchaseSuccessful());

                if (this.is_proposal_subscription_required) {
                    this.renewProposalsOnPurchase();
                }

                delayIndex = 0;
                const resolvedLongcode = buy.longcode || buildPurchaseLongcode(contract_type, effectiveTradeOptions);
                log(LogTypes.PURCHASE, {
                    longcode: resolvedLongcode,
                    transaction_id: buy.transaction_id,
                });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type,
                    buy_price: buy.buy_price,
                });
            };

            if (this.is_proposal_subscription_required) {
                this.applyAlternateMarketsToCurrentTradeOptions();
                try {
                    this.makeProposals({ ...this.options, ...this.tradeOptions });
                    this.checkProposalReady && this.checkProposalReady();
                } catch {}

                const { id, askPrice } = this.selectProposal(contract_type);

                const action = () => api_base.api.send({ buy: id, price: askPrice });

                this.isSold = false;

                contractStatus({
                    id: 'contract.purchase_sent',
                    data: askPrice,
                });

                if (!this.options.timeMachineEnabled) {
                    return doUntilDone(action).then(onSuccess);
                }

                return recoverFromError(
                    action,
                    (errorCode, makeDelay) => {
                        if (errorCode !== 'DisconnectError') {
                            this.renewProposalsOnPurchase();
                        } else {
                            this.clearProposals();
                        }

                        const unsubscribe = this.store.subscribe(() => {
                            const { scope, proposalsReady } = this.store.getState();
                            if (scope === BEFORE_PURCHASE && proposalsReady) {
                                makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                unsubscribe();
                            }
                        });
                    },
                    ['PriceMoved', 'InvalidContractProposal'],
                    delayIndex++
                ).then(onSuccess);
            }

            this.applyAlternateMarketsToCurrentTradeOptions();

            // If this is the first real trade after switching from virtual, use initial_stake.
            // The interpreter Stake variable was reset to initial_stake by
            // resetStakeVariableForRealTrading(), and after_purchase blocks are skipped
            // during virtual trades, so the first real martingale step starts from a
            // clean base (previous real stake × factor) instead of an inflated value.
            if (this.vh_state.needs_stake_reset) {
                this.tradeOptions.amount = this.vh_state.initial_stake || this.tradeOptions.amount || 1;
            }

            const finalTradeOptions =
                resolvedPrediction !== undefined
                    ? { ...this.tradeOptions, prediction: resolvedPrediction }
                    : this.tradeOptions;
            const trade_option = tradeOptionToBuy(contract_type, finalTradeOptions);
            const action = () => api_base.api.send(trade_option);

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            if (!this.options.timeMachineEnabled) {
                return doUntilDone(action).then(onSuccess);
            }

            return recoverFromError(
                action,
                (errorCode, makeDelay) => {
                    if (errorCode === 'DisconnectError') {
                        this.clearProposals();
                    }
                    const unsubscribe = this.store.subscribe(() => {
                        const { scope } = this.store.getState();
                        if (scope === BEFORE_PURCHASE) {
                            makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                            unsubscribe();
                        }
                    });
                },
                ['PriceMoved', 'InvalidContractProposal'],
                delayIndex++
            ).then(onSuccess);
        }

        getPurchaseReference = () => purchase_reference;
        regeneratePurchaseReference = () => {
            purchase_reference = getUUID();
        };

        async realPurchaseHedge(contract_type_1, pred_1, contract_type_2, pred_2) {
            this.setInterpreterVariable('BinaryBotPrivateLastTradeVirtual', false);

            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            this.applyAlternateMarketsToCurrentTradeOptions();

            if (this.vh_state.needs_stake_reset) {
                this.tradeOptions.amount = this.vh_state.initial_stake || this.tradeOptions.amount || 1;
            }

            const p1 = pred_1 !== undefined && pred_1 !== null && Number.isFinite(Number(pred_1)) ? Number(pred_1) : undefined;
            const p2 = pred_2 !== undefined && pred_2 !== null && Number.isFinite(Number(pred_2)) ? Number(pred_2) : undefined;

            const opts1 = p1 !== undefined ? { ...this.tradeOptions, prediction: p1 } : { ...this.tradeOptions };
            const opts2 = p2 !== undefined ? { ...this.tradeOptions, prediction: p2 } : { ...this.tradeOptions };

            const buyReq1 = tradeOptionToBuy(contract_type_1, opts1);
            const buyReq2 = tradeOptionToBuy(contract_type_2, opts2);

            this.isSold = false;
            this.expectedHedgeIds = new Set();
            this.hedgeSettledContracts = [];

            contractStatus({
                id: 'contract.purchase_sent',
                data: Number(this.tradeOptions.amount || 0) * 2,
            });

            // Fire BOTH leg purchases at the exact same time in parallel
            const [res1, res2] = await Promise.all([
                doUntilDone(() => api_base.api.send(buyReq1)),
                doUntilDone(() => api_base.api.send(buyReq2)),
            ]);

            const legs = [
                { buy: res1?.buy, contract_type: contract_type_1, opts: opts1 },
                { buy: res2?.buy, contract_type: contract_type_2, opts: opts2 },
            ].filter(item => item.buy && item.buy.contract_id);

            legs.forEach(item => {
                this.expectedHedgeIds.add(item.buy.contract_id);
            });

            this.contractId = legs[0]?.buy?.contract_id || '';

            legs.forEach(({ buy, contract_type, opts }) => {
                contractStatus({
                    id: 'contract.purchase_received',
                    data: buy.transaction_id,
                    buy,
                });

                const resolvedLongcode = buy.longcode || buildPurchaseLongcode(contract_type, opts);
                log(LogTypes.PURCHASE, {
                    longcode: resolvedLongcode,
                    transaction_id: buy.transaction_id,
                });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type,
                    buy_price: buy.buy_price,
                });
            });

            delayIndex = 0;
            this.store.dispatch(purchaseSuccessful());

            if (this.is_proposal_subscription_required) {
                this.renewProposalsOnPurchase();
            }

            return [res1, res2];
        }
    };
