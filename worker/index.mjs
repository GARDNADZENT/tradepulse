import 'dotenv/config';
import { createRequire } from 'node:module';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import {
    RISK_MANAGER_AI_BOTS,
    evaluateAIScannerMarket,
    evaluateSameDigitMarkets,
    marketsForBot,
    sameDigitSignal,
} from '../src/pages/ai-bots/ai-bot-presets.ts';
import { advanceVirtualRecovery } from '../src/pages/ai-bots/virtual-recovery.ts';
import { advanceBatchSettlement, hasAmbiguousOrder, hasPersistedOpenContracts, isVirtualTradeTimedOut, restoreOpenContracts } from './runner-state.mjs';

const require = createRequire(import.meta.url);
const { rest, decryptToken, encryptToken, isConfigured, safeError, table } = require('../server/cloud-trader.js');
const VERSION = '0.1.0';
const WORKER_ID = (process.env.CLOUD_TRADER_WORKER_ID || `${hostname()}-${randomUUID().slice(0, 8)}`).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);
const TRADING_SWITCH = process.env.CLOUD_TRADER_ENABLE_TRADING === 'true';
const REAL_SWITCH = process.env.CLOUD_TRADER_ENABLE_REAL_TRADING === 'true';
let VAULT_READY = false;
try { encryptToken('runner-health-check'); VAULT_READY = isConfigured(); } catch { VAULT_READY = false; }
const ENABLE_TRADING = TRADING_SWITCH && VAULT_READY;
const ENABLE_REAL = ENABLE_TRADING && REAL_SWITCH;
const APP_ID = String(process.env.DERIV_LEGACY_APP_ID || process.env.NEXT_PUBLIC_DERIV_LEGACY_APP_ID || '').trim();
const WS_URL = process.env.DERIV_WS_URL || `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(APP_ID)}`;
const HEARTBEAT_MS = 10000;
const POLL_MS = 2500;
const MAX_HISTORY = 1200;
const PUBLIC_STAKE_LIMIT = 2;

if (!/^\d{1,12}$/.test(APP_ID)) throw new Error('Set a numeric DERIV_LEGACY_APP_ID for the persistent runner.');
if (typeof WebSocket === 'undefined') throw new Error('This Node runtime must provide the built-in WebSocket API (Node 22+).');

const contexts = new Map();
let stopping = false;
let pollInProgress = false;

const nowIso = () => new Date().toISOString();
const updateAccount = async (loginid, patch) => rest(`${table}?loginid=eq.${encodeURIComponent(loginid)}`, {
    method: 'PATCH', prefer: 'return=minimal', body: { ...patch, updated_at: nowIso() },
});
const claimLease = async loginid => rest('rpc/claim_cloud_trader_runner_lease', {
    method: 'POST', body: { p_loginid: loginid, p_worker_id: WORKER_ID },
});
const releaseLease = async loginid => rest('rpc/release_cloud_trader_runner_lease', {
    method: 'POST', body: { p_loginid: loginid, p_worker_id: WORKER_ID },
});
const writeHeartbeat = async () => rest('cloud_trader_runner_workers?on_conflict=worker_id', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: [{
        worker_id: WORKER_ID,
        last_heartbeat_at: nowIso(),
        worker_version: VERSION,
        can_execute_trades: ENABLE_TRADING,
        can_execute_real_trades: ENABLE_REAL,
        updated_at: nowIso(),
    }],
});

class DerivSession {
    constructor(token) {
        this.token = token;
        this.ws = null;
        this.nextRequestId = 1;
        this.pending = new Map();
        this.tickListeners = new Set();
        this.contractListeners = new Set();
        this.closed = false;
    }
    async connect() {
        this.ws = new WebSocket(WS_URL);
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Deriv WebSocket connection timed out.')), 15000);
            this.ws.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
            this.ws.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not connect to Deriv WebSocket.')); }, { once: true });
        });
        this.ws.addEventListener('message', event => this.onMessage(event));
        this.ws.addEventListener('close', () => {
            this.closed = true;
            for (const pending of this.pending.values()) {
                clearTimeout(pending.timer);
                pending.reject(new Error('Deriv WebSocket disconnected.'));
            }
            this.pending.clear();
        });
        const auth = await this.request({ authorize: this.token }, 15000);
        this.authorize = auth.authorize;
        if (!this.authorize?.loginid) throw new Error('Deriv did not confirm the runner account.');
        return this.authorize;
    }
    onMessage(event) {
        let data;
        try { data = JSON.parse(String(event.data)); } catch { return; }
        if (data.req_id && this.pending.has(data.req_id)) {
            const pending = this.pending.get(data.req_id);
            this.pending.delete(data.req_id);
            clearTimeout(pending.timer);
            if (data.error) pending.reject(new Error(data.error.message || 'Deriv rejected the request.'));
            else pending.resolve(data);
        }
        if (data.msg_type === 'tick' && data.tick) for (const listener of this.tickListeners) listener(data.tick);
        if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract) {
            for (const listener of this.contractListeners) listener(data.proposal_open_contract);
        }
    }
    request(payload, timeoutMs = 15000) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Deriv WebSocket is not connected.'));
        const reqId = this.nextRequestId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(reqId);
                reject(new Error(`Deriv request ${Object.keys(payload)[0]} timed out.`));
            }, timeoutMs);
            this.pending.set(reqId, { resolve, reject, timer });
            try { this.ws.send(JSON.stringify({ ...payload, req_id: reqId })); }
            catch (error) { clearTimeout(timer); this.pending.delete(reqId); reject(error); }
        });
    }
    async getPipSizes() {
        const result = await this.request({ active_symbols: 'brief', product_type: 'basic' });
        const symbols = result.active_symbols || result.activeSymbols || [];
        return new Map(symbols.map(item => [item.symbol, Number(item.pip) || Number(item.pip_size) || NaN]));
    }
    async loadAndSubscribe(symbol, count = 1000) {
        const result = await this.request({ ticks_history: symbol, count, end: 'latest', style: 'ticks' });
        const history = result.history || {};
        const prices = Array.isArray(history.prices) ? history.prices : [];
        const times = Array.isArray(history.times) ? history.times : [];
        const ticks = prices.map((price, index) => ({ t: Number(times[index]), price: Number(price) }))
            .filter(tick => Number.isFinite(tick.t) && Number.isFinite(tick.price));
        await this.request({ ticks: symbol, subscribe: 1 });
        return ticks;
    }
    async watchContract(contractId) {
        return this.request({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1 });
    }
    close() {
        this.closed = true;
        try { this.ws?.close(); } catch {}
    }
}

const isPublicStrategy = id => [
    'extreme-digit-reversal', 'digit-frequency-imbalance', 'alternating-digit-pattern',
    'digit-momentum-exhaustion', 'multi-window-digit-consensus', 'statistical-regime-switcher',
    'trend-ema-confluence', 'digit-transition-matrix', 'cross-market-opportunity-scanner',
    'volatility-compression-breakout', 'mean-reversion-channel', 'adaptive-ensemble-strategy',
].includes(id);

class CloudRunner {
    constructor(row) {
        this.row = row;
        this.loginid = row.loginid;
        this.config = row.bot_config;
        this.session = null;
        this.ticks = new Map();
        this.pipSizes = new Map();
        this.symbols = [];
        this.openContracts = new Map();
        this.processingTick = false;
        this.lastEpochBySymbol = new Map();
        this.desiredState = row.desired_state;
        this.snapshot = row.runner_snapshot || {};
        this.totalPL = Number(this.snapshot.totalPL) || 0;
        this.currentStake = Number(this.snapshot.currentStake) || Number(this.config?.stake) || 0.5;
        this.inRecovery = Boolean(this.snapshot.inRecovery);
        this.recoveryStartedAt = Number(this.snapshot.recoveryStartedAt) || 0;
        this.openingBatch = false;
        this.orderOutcomeUnknown = Boolean(this.snapshot.inFlight);
        this.lastStatusWrite = 0;
        this.stopped = false;
        this.waitUntil = Number(this.snapshot.waitUntil) || 0;
        this.publicCyclePL = Number(this.snapshot.publicCyclePL) || 0;
        this.publicLosingCycles = Number(this.snapshot.publicLosingCycles) || 0;
        this.publicWaitFromTick = Number(this.snapshot.publicWaitFromTick) || 0;
        this.publicWaitSymbol = String(this.snapshot.publicWaitSymbol || '');
        this.virtualLosses = Math.max(0, Math.floor(Number(this.snapshot.virtualLosses) || 0));
        this.virtualLossesRequired = Math.max(1, Math.floor(Number(this.config?.virtualLosses) || 1));
        this.virtualTrade = this.snapshot.virtualTrade || null;
        this.batchState = this.snapshot.batchState || null;
    }
    async start() {
        const hasOpenContracts = hasPersistedOpenContracts(this.snapshot);
        if (!ENABLE_TRADING && this.row.desired_state === 'running' && !hasOpenContracts) throw new Error('Runner execution is disabled. Set CLOUD_TRADER_ENABLE_TRADING=true only after deployment verification.');
        if (this.row.account_type === 'REAL' && !ENABLE_REAL && this.row.desired_state === 'running' && !hasOpenContracts) throw new Error('REAL execution is disabled on this worker.');
        if (!this.config || typeof this.config !== 'object') throw new Error('No saved bot configuration is attached to this Deriv account.');
        if (this.config.strategyId === 'under7-rec-evenodd-virtual' && Number(this.snapshot.virtualLossesRequired) !== this.virtualLossesRequired) {
            this.virtualLosses = 0;
        }
        if (hasAmbiguousOrder(this.snapshot)) {
            throw new Error('An order may have been placed before the worker restarted. The runner stopped to prevent duplicate orders; inspect open Deriv contracts before restarting.');
        }
        const token = decryptToken(this.row.access_token_ciphertext);
        this.session = new DerivSession(token);
        const authorization = await this.session.connect();
        this.session.ws.addEventListener('close', () => {
            if (!this.stopped) void this.fail('Deriv connection closed. New entries are disabled; request a fresh start after checking open contracts.', true);
        });
        if (String(authorization.loginid) !== String(this.loginid) &&
            !(authorization.account_list || []).some(account => String(account.loginid || account.account_id) === String(this.loginid))) {
            throw new Error('The stored Deriv OAuth token no longer authorizes this account. Reauthorize from TradePulse.');
        }
        const isVirtual = /^VRTC/i.test(this.loginid);
        if ((this.row.account_type === 'DEMO') !== isVirtual) throw new Error('The saved account type no longer matches this Deriv login.');
        const marketDefs = marketsForBot(this.config.strategyId);
        this.symbols = (this.config.marketScope === 'ALL' ? marketDefs : marketDefs.filter(market => market.symbol === this.config.marketScope)).map(market => market.symbol);
        if (!this.symbols.length) throw new Error('No valid markets are configured for this saved bot.');
        this.pipSizes = await this.session.getPipSizes();
        for (const symbol of this.symbols) {
            const pip = this.pipSizes.get(symbol);
            if (!Number.isInteger(pip) || pip < 0 || pip > 10) throw new Error(`Deriv did not provide a verified pip size for ${symbol}; no order will be placed.`);
            const history = await this.session.loadAndSubscribe(symbol, Math.max(100, Math.min(MAX_HISTORY, this.historyRequirement())));
            this.ticks.set(symbol, history.slice(-MAX_HISTORY));
        }
        this.session.tickListeners.add(tick => { void this.onTick(tick); });
        this.session.contractListeners.add(contract => { void this.onContract(contract); });
        for (const [contractId, savedContract] of restoreOpenContracts(this.snapshot)) {
            this.openContracts.set(contractId, savedContract);
            await this.session.watchContract(contractId);
        }
        if (this.openContracts.size && !this.batchState) {
            await this.setState('error', 'Open contracts were restored without their batch accounting state. No new entries will run; inspect Deriv history.');
            this.desiredState = 'stopped';
            await updateAccount(this.loginid, { desired_state: 'stopped' });
            this.row.desired_state = 'stopped';
            return;
        }
        this.desiredState = this.row.desired_state;
        let forcedPauseMessage = '';
        if (this.desiredState === 'running' && (!ENABLE_TRADING || (this.row.account_type === 'REAL' && !ENABLE_REAL))) {
            this.desiredState = 'paused';
            forcedPauseMessage = 'Execution is disabled on this worker; open contracts remain monitored and no new entries will start.';
            await updateAccount(this.loginid, { desired_state: 'paused' });
        }
        if (this.row.account_type === 'REAL' && this.desiredState === 'running') {
            const acknowledgedAt = Date.parse(this.row.risk_acknowledged_at || '');
            if (!Number.isFinite(acknowledgedAt) || Date.now() - acknowledgedAt > 5 * 60 * 1000) {
                this.desiredState = 'paused';
                forcedPauseMessage = 'REAL confirmation expired before worker resume; no new trades will start. Confirm again in Telegram.';
                await updateAccount(this.loginid, { desired_state: 'paused' });
            }
        }
        const initialState = this.desiredState === 'paused' ? 'paused' : this.desiredState === 'stopped' ? 'stopping' : 'running';
        const initialMessage = this.desiredState === 'paused' ? (forcedPauseMessage || 'Paused; persisted open contracts remain monitored.')
            : this.desiredState === 'stopped' ? 'Stopped; reconnecting only to monitor persisted open contracts.'
                : 'Connected to Deriv and scanning the saved strategy.';
        await this.setState(initialState, initialMessage);
        await this.saveSnapshot();
    }
    historyRequirement() {
        const preset = RISK_MANAGER_AI_BOTS.find(bot => bot.id === this.config.strategyId);
        return Math.max(100, Number(preset?.analysisTicks) || Number(this.config.entryCount) || 100, Number(this.config.entryCount) || 0, Number(this.config.recoveryCount) || 0);
    }
    async setState(state, message) {
        await updateAccount(this.loginid, { runner_state: state, runner_message: message, last_heartbeat_at: nowIso() });
        this.row.runner_state = state;
        this.row.runner_message = message;
    }
    async saveSnapshot() {
        this.snapshot = {
            totalPL: Number(this.totalPL.toFixed(2)),
            currentStake: Number(this.currentStake.toFixed(2)),
            inRecovery: this.inRecovery,
            recoveryStartedAt: this.recoveryStartedAt,
            openContractIds: [...this.openContracts.keys()],
            openContracts: [...this.openContracts.values()],
            batchState: this.batchState,
            inFlight: Boolean(this.orderOutcomeUnknown),
            waitUntil: this.waitUntil,
            publicCyclePL: this.publicCyclePL,
            publicLosingCycles: this.publicLosingCycles,
            publicWaitFromTick: this.publicWaitFromTick,
            publicWaitSymbol: this.publicWaitSymbol,
            virtualLosses: this.virtualLosses,
            virtualLossesRequired: this.virtualLossesRequired,
            virtualTrade: this.virtualTrade,
            updatedAt: nowIso(),
        };
        await updateAccount(this.loginid, { runner_snapshot: this.snapshot, last_heartbeat_at: nowIso() });
    }
    async refresh(row) {
        this.row = row;
        this.desiredState = row.desired_state;
        if (row.desired_state === 'paused' && row.runner_state !== 'paused') {
            await this.setState('paused', 'Paused by Telegram; open contracts remain monitored.');
        }
        if (row.desired_state === 'running' && row.runner_state !== 'running' && this.openContracts.size === 0) {
            await this.setState('running', 'Connected to Deriv and scanning the saved strategy.');
        }
        if (row.desired_state === 'stopped') {
            if (row.runner_state === 'error') return;
            if (this.openContracts.size) await this.setState('stopping', 'Stop requested; monitoring open contracts to settlement.');
            else await this.stop('Stopped by Telegram.');
        }
        if (this.openContracts.size) {
            const stale = [...this.openContracts.values()].some(item => Date.now() - item.openedAt > 10 * 60 * 1000);
            if (stale) {
                await this.fail('A contract has not settled within 10 minutes. New entries are disabled; check Deriv open contracts.', true);
            }
        }
    }
    allowedToTrade() {
        return !this.stopped && this.desiredState === 'running' && this.openContracts.size === 0 && !this.openingBatch && !this.processingTick && Date.now() >= this.waitUntil && this.totalPL < Number(this.config.takeProfit) && this.totalPL > -Math.abs(Number(this.config.stopLoss));
    }
    async onTick(tick) {
        const symbol = String(tick.symbol || '');
        const price = Number(tick.quote);
        const epoch = Number(tick.epoch);
        if (!this.ticks.has(symbol) || !Number.isFinite(price) || !Number.isFinite(epoch)) return;
        const list = this.ticks.get(symbol);
        if (list.at(-1)?.t === epoch) return;
        list.push({ t: epoch, price });
        if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY);
        if (this.virtualTrade) {
            if (isVirtualTradeTimedOut(this.virtualTrade)) {
                await this.fail('Virtual recovery simulation timed out without enough live ticks. No real contract was placed.', true);
                return;
            }
            if (this.processingTick) return;
            this.processingTick = true;
            try {
                const previous = this.virtualTrade;
                const advanced = advanceVirtualRecovery(previous, symbol, { t: epoch, price });
                this.virtualTrade = advanced.trade.ticksRemaining > 0 ? advanced.trade : null;
                if (advanced.outcome) {
                    if (advanced.outcome === 'lost') this.virtualLosses += 1;
                    await this.saveSnapshot();
                    await this.setState('running', `[VIRTUAL] ${advanced.outcome} · ${this.virtualLosses}/${this.virtualLossesRequired} virtual losses. No contract was purchased.`);
                } else if (advanced.trade !== previous) {
                    await this.saveSnapshot();
                }
            } finally {
                this.processingTick = false;
            }
            return;
        }
        if (!this.allowedToTrade()) return;
        const selectedPreset = RISK_MANAGER_AI_BOTS.find(bot => bot.id === this.config.strategyId);
        if (selectedPreset?.supportsOptionalRecovery) {
            if (this.waitUntil > Date.now()) return;
            if (this.waitUntil > 0) {
                this.waitUntil = 0;
                this.publicLosingCycles = 0;
                this.publicCyclePL = 0;
                this.currentStake = Number(this.config.stake);
            }
            if (this.publicWaitFromTick > 0) {
                const waited = (this.ticks.get(this.publicWaitSymbol) || []).filter(item => item.t > this.publicWaitFromTick).length;
                if (waited < 5) return;
                this.publicWaitFromTick = 0;
                this.publicWaitSymbol = '';
            }
            if (this.inRecovery && this.recoveryStartedAt > 0) {
                const timeoutTicks = Number(selectedPreset.recoveryTimeoutTicks) || 200;
                const fresh = (this.ticks.get(symbol) || []).filter(item => item.t > this.recoveryStartedAt).length;
                if (fresh >= timeoutTicks) {
                    this.inRecovery = false;
                    this.recoveryStartedAt = 0;
                    this.currentStake = Number(this.config.stake);
                    this.publicCyclePL = 0;
                    this.publicLosingCycles += 1;
                    if (this.publicLosingCycles >= 3) {
                        this.waitUntil = Date.now() + 15 * 60 * 1000;
                        this.publicLosingCycles = 0;
                        await this.setState('running', 'Public-strategy recovery timed out; risk pause active for 15 minutes after three losing cycles.');
                    } else {
                        await this.setState('running', `Public-strategy recovery timed out after ${timeoutTicks} fresh ticks; returning to initial signals.`);
                    }
                    await this.saveSnapshot();
                    return;
                }
            }
        }
        if (this.lastEpochBySymbol.get(symbol) === epoch) return;
        this.processingTick = true;
        try {
            const botId = this.config.strategyId;
            const signals = [];
            if (botId === 'same-digit-differ') {
                const board = evaluateSameDigitMarkets({
                    symbols: this.symbols,
                    getTicks: market => this.ticks.get(market) || [],
                    getPipSize: market => this.pipSizes.get(market),
                    count: this.config.entryCount,
                });
                for (const match of board.matches) {
                    const signal = sameDigitSignal(match);
                    signals.push({ symbol: match.symbol, contractType: signal.contractType, barrier: signal.barrier });
                }
            } else {
                const evaluation = evaluateAIScannerMarket({
                    botId,
                    rawTicks: this.ticks.get(symbol),
                    pipSize: this.pipSizes.get(symbol),
                    entryCount: this.config.entryCount,
                    recoveryCount: this.config.recoveryCount,
                    inRecovery: this.inRecovery,
                    recoveryStartedAt: this.recoveryStartedAt,
                    matchDigitCount: this.config.matchDigitCount,
                });
                if (evaluation.matched && Array.isArray(evaluation.legs) && evaluation.legs.length) {
                    for (const leg of evaluation.legs) signals.push({ symbol, contractType: leg.contractType, barrier: leg.barrier });
                } else if (evaluation.matched && evaluation.contractType) {
                    signals.push({ symbol, contractType: evaluation.contractType, barrier: evaluation.barrier });
                }
            }
            if (!signals.length) return;
            if (botId === 'under7-rec-evenodd-virtual' && this.inRecovery && this.virtualLosses < this.virtualLossesRequired) {
                const signal = signals[0];
                const startingTick = this.ticks.get(signal.symbol)?.at(-1);
                const pipSize = this.pipSizes.get(signal.symbol);
                const duration = Number(this.config.ticks);
                if (!startingTick || !Number.isInteger(pipSize) || !Number.isInteger(duration) || duration < 1 || duration > 10 || !['DIGITEVEN', 'DIGITODD'].includes(signal.contractType)) {
                    await this.fail('Virtual recovery signal failed strict validation. No real contract was placed.', true);
                    return;
                }
                this.virtualTrade = {
                    symbol: signal.symbol,
                    marketLabel: signal.symbol,
                    contractType: signal.contractType,
                    pipSize,
                    ticksRemaining: duration,
                    lastTickTime: startingTick.t,
                    entrySpot: startingTick.price,
                    currency: this.row.currency,
                    startedAt: Date.now(),
                };
                await this.saveSnapshot();
                await this.setState('running', `[VIRTUAL] Simulating ${signal.contractType} for ${duration} tick(s) · ${this.virtualLosses}/${this.virtualLossesRequired} virtual losses. No contract purchased.`);
                return;
            }
            const publicPreset = isPublicStrategy(botId);
            if (publicPreset && this.publicCyclePL <= -PUBLIC_STAKE_LIMIT) {
                this.inRecovery = false;
                this.recoveryStartedAt = 0;
                this.currentStake = Number(this.config.stake);
                this.publicCyclePL = 0;
                this.publicLosingCycles += 1;
                if (this.publicLosingCycles >= 3) {
                    this.waitUntil = Date.now() + 15 * 60 * 1000;
                    this.publicLosingCycles = 0;
                    await this.setState('running', 'Public-strategy risk pause: 15 minutes after three losing cycles.');
                    await this.saveSnapshot();
                    return;
                }
            }
            const stake = Math.max(0.35, Number(this.currentStake.toFixed(2)));
            const configuredStopLoss = Math.abs(Number(this.config.stopLoss));
            const sessionLossRemaining = Math.min(configuredStopLoss, Math.max(0, configuredStopLoss + this.totalPL));
            const aggregateStake = signals.length * stake;
            if ((publicPreset && stake > PUBLIC_STAKE_LIMIT) || aggregateStake > sessionLossRemaining) {
                this.lastEpochBySymbol.set(symbol, epoch);
                await this.fail(`No order: aggregate exposure ${aggregateStake.toFixed(2)} exceeds the remaining configured loss limit ${sessionLossRemaining.toFixed(2)}. Update risk settings before a new run.`, true);
                return;
            }
            this.lastEpochBySymbol.set(symbol, epoch);
            await this.executeSignals(signals, stake, publicPreset);
        } catch (error) {
            await this.fail(`Strategy evaluation failed safely: ${safeError(error)}`);
        } finally {
            this.processingTick = false;
        }
    }
    async executeSignals(signals, stake, publicPreset) {
        this.openingBatch = true;
        this.batchState = {
            expected: signals.length, settled: 0, totalProfit: 0, stake, publicPreset,
            wasRecovery: this.inRecovery, symbol: signals[0]?.symbol || '', startedAt: nowIso(),
        };
        await this.saveSnapshot();
        const successful = [];
        try {
            for (const signal of signals) {
                const proposalArgs = {
                    proposal: 1, amount: stake, basis: 'stake', contract_type: signal.contractType,
                    currency: this.row.currency, duration: Number(this.config.ticks), duration_unit: 't', symbol: signal.symbol,
                    ...(signal.barrier === undefined ? {} : { barrier: Number(signal.barrier) }),
                };
                const proposalResponse = await this.session.request(proposalArgs);
                const proposal = proposalResponse.proposal;
                if (!proposal?.id || !Number.isFinite(Number(proposal.ask_price)) || Number(proposal.ask_price) > stake + 0.0001) {
                    throw new Error('Deriv returned an invalid proposal price. No purchase was submitted.');
                }
                // Persist an ambiguous-order latch before sending buy. If the process
                // dies between broker acceptance and database update, it must never
                // blindly repeat this purchase on restart.
                this.orderOutcomeUnknown = true;
                this.snapshot = { ...this.snapshot, inFlight: true, pendingOrder: { symbol: signal.symbol, contractType: signal.contractType, at: nowIso() } };
                await updateAccount(this.loginid, { runner_snapshot: this.snapshot, last_heartbeat_at: nowIso() });
                const bought = await this.session.request({ buy: proposal.id, price: Number(proposal.ask_price) + 0.01 });
                const contractId = String(bought.buy?.contract_id || '');
                if (!contractId || !/^\d+$/.test(contractId)) throw new Error('Deriv did not return a valid purchased contract id.');
                const meta = {
                    contractId, symbol: signal.symbol, contractType: signal.contractType,
                    barrier: signal.barrier, stake, publicPreset, wasRecovery: this.batchState.wasRecovery,
                    batchId: this.batchState.startedAt, openedAt: Date.now(),
                };
                this.openContracts.set(contractId, meta);
                successful.push(contractId);
                this.orderOutcomeUnknown = false;
                this.snapshot = { ...this.snapshot, inFlight: false, pendingOrder: null, openContractIds: [...this.openContracts.keys()] };
                await updateAccount(this.loginid, { runner_snapshot: this.snapshot, last_trade_at: nowIso(), last_heartbeat_at: nowIso() });
                await this.session.watchContract(contractId);
            }
            await this.setState('running', `Purchased ${successful.length} contract${successful.length === 1 ? '' : 's'}; monitoring settlement.`);
        } catch (error) {
            if (successful.length) {
                await this.fail(`One or more contracts were purchased but not all subscriptions were confirmed. No new entries will be made; inspect Deriv open contracts. ${safeError(error)}`, true);
            } else {
                const uncertain = this.orderOutcomeUnknown;
                await this.fail(uncertain
                    ? `Trade request outcome is uncertain. No retry will be made; check Deriv open contracts. ${safeError(error)}`
                    : `Deriv did not provide a valid proposal; no buy request was submitted. Runner stopped safely. ${safeError(error)}`, true);
            }
        } finally {
            this.openingBatch = false;
            if (!this.snapshot.pendingOrder) await this.saveSnapshot();
        }
    }
    async onContract(contract) {
        const contractId = String(contract.contract_id || '');
        const meta = this.openContracts.get(contractId);
        if (!meta) return;
        if (contract.is_sold !== 1 && contract.status !== 'sold') return;
        const profit = Number(contract.profit);
        if (!Number.isFinite(profit)) {
            await this.fail('A Deriv contract settled without a valid profit amount. Check account history before restarting.', true);
            return;
        }
        this.openContracts.delete(contractId);
        if (!this.batchState) {
            await this.saveSnapshot();
            await this.fail('A contract settled without its persisted batch accounting record. New entries are disabled; verify Deriv history.', true);
            return;
        }
        const settlement = advanceBatchSettlement(this.batchState, profit);
        this.batchState = settlement.batch;
        const interimPL = Number((this.totalPL + this.batchState.totalProfit).toFixed(2));
        if (interimPL <= -Math.abs(Number(this.config.stopLoss))) {
            this.desiredState = 'stopped';
            await updateAccount(this.loginid, { desired_state: 'stopped' });
            await this.setState('stopping', 'Stop loss reached during a multi-contract batch; monitoring every open contract to settlement.');
        }
        if (!settlement.complete) {
            await this.saveSnapshot();
            if (this.desiredState === 'paused') await this.setState('paused', 'Paused; remaining batch contracts are still being monitored.');
            return;
        }

        const completedBatch = this.batchState;
        this.batchState = null;
        const batchProfit = Number(completedBatch.totalProfit.toFixed(2));
        this.totalPL = Number((this.totalPL + batchProfit).toFixed(2));
        const preset = RISK_MANAGER_AI_BOTS.find(bot => bot.id === this.config.strategyId);
        const publicPreset = Boolean(preset?.supportsOptionalRecovery);
        const latestEpoch = Number(this.ticks.get(completedBatch.symbol)?.at(-1)?.t || Math.floor(Date.now() / 1000));
        if (batchProfit > 0) {
            this.currentStake = Number(this.config.stake);
            this.inRecovery = false;
            this.recoveryStartedAt = 0;
            this.virtualLosses = 0;
            if (publicPreset) {
                this.publicCyclePL = 0;
                this.publicLosingCycles = 0;
                if (completedBatch.wasRecovery) this.waitUntil = Date.now() + 60_000;
                else { this.publicWaitFromTick = latestEpoch; this.publicWaitSymbol = completedBatch.symbol; }
            }
        } else if (batchProfit < 0) {
            const nextRecoveryStake = Number((completedBatch.stake * Number(this.config.martingale)).toFixed(2));
            this.currentStake = nextRecoveryStake;
            if (publicPreset) {
                this.publicCyclePL = Number((this.publicCyclePL + batchProfit).toFixed(2));
                const cycleLimitReached = this.publicCyclePL <= -PUBLIC_STAKE_LIMIT;
                const nextStakeWouldBreach = this.publicCyclePL - nextRecoveryStake < -PUBLIC_STAKE_LIMIT;
                const shouldRecover = this.config.recoveryEnabled === true && !cycleLimitReached && !nextStakeWouldBreach;
                if (shouldRecover) {
                    this.inRecovery = true;
                    this.recoveryStartedAt = latestEpoch;
                    if (completedBatch.wasRecovery) this.waitUntil = Date.now() + 60_000;
                    else { this.publicWaitFromTick = latestEpoch; this.publicWaitSymbol = completedBatch.symbol; }
                } else {
                    this.publicCyclePL = 0;
                    this.currentStake = Number(this.config.stake);
                    this.inRecovery = false;
                    this.recoveryStartedAt = 0;
                    this.publicLosingCycles += 1;
                    if (completedBatch.wasRecovery) this.waitUntil = Date.now() + 60_000;
                    else { this.publicWaitFromTick = latestEpoch; this.publicWaitSymbol = completedBatch.symbol; }
                    if (this.publicLosingCycles >= 3) {
                        this.waitUntil = Date.now() + 15 * 60 * 1000;
                        this.publicLosingCycles = 0;
                    }
                }
            } else if (this.config.recoveryEnabled === true || preset?.hasRecovery) {
                this.inRecovery = true;
                this.recoveryStartedAt = latestEpoch;
                if (this.config.strategyId === 'under7-rec-evenodd-virtual') this.virtualLosses = 0;
            }
        }
        await this.saveSnapshot();
        if (this.totalPL >= Number(this.config.takeProfit)) {
            await updateAccount(this.loginid, { desired_state: 'stopped' });
            this.desiredState = 'stopped';
            await this.stop(`Take profit reached (${this.totalPL.toFixed(2)} ${this.row.currency}).`);
            return;
        }
        if (this.totalPL <= -Math.abs(Number(this.config.stopLoss))) {
            await updateAccount(this.loginid, { desired_state: 'stopped' });
            this.desiredState = 'stopped';
            await this.stop(`Stop loss reached (${this.totalPL.toFixed(2)} ${this.row.currency}).`);
            return;
        }
        if (this.desiredState === 'stopped' || this.desiredState === 'stopping') {
            if (!this.openContracts.size) await this.stop('Stopped after open contract settlement.');
            return;
        }
        if (this.desiredState === 'paused') await this.setState('paused', 'Paused; batch settled and no new trades will start.');
        else await this.setState('running', `Batch settled (${batchProfit >= 0 ? '+' : ''}${batchProfit.toFixed(2)} ${this.row.currency}); scanning for the next signal.`);
    }

    async fail(message, preserveLatch = true) {
        this.desiredState = 'stopped';
        await updateAccount(this.loginid, {
            desired_state: 'stopped', runner_state: 'error', runner_message: message,
            ...(preserveLatch ? {} : { runner_snapshot: { ...this.snapshot, inFlight: true, errorAt: nowIso() } }),
        });
        this.row.runner_state = 'error';
        this.row.runner_message = message;
        this.stopped = true;
        if (!this.openContracts.size) {
            this.session?.close();
            contexts.delete(this.loginid);
            await releaseLease(this.loginid);
        }
    }
    async stop(message) {
        if (this.stopped && !contexts.has(this.loginid)) return;
        this.stopped = true;
        await this.setState('stopped', message);
        this.session?.close();
        contexts.delete(this.loginid);
        await releaseLease(this.loginid);
    }
}

const setAccountError = async (row, message) => updateAccount(row.loginid, {
    desired_state: 'stopped', runner_state: 'error', runner_message: message,
    updated_at: nowIso(),
});

const pollAccounts = async () => {
    if (pollInProgress || stopping) return;
    pollInProgress = true;
    try {
        await writeHeartbeat();
        const rows = await rest(`${table}?desired_state=in.(running,paused,stopped)&select=loginid,account_type,currency,access_token_ciphertext,bot_config,desired_state,runner_state,runner_message,runner_snapshot,risk_acknowledged_at&limit=200`);
        const active = new Set();
        for (const row of rows || []) {
            const hasOpenContracts = hasPersistedOpenContracts(row.runner_snapshot);
            const context = contexts.get(row.loginid);
            if (!context && row.desired_state !== 'running' && row.desired_state !== 'paused' && !hasOpenContracts) continue;
            if (!await claimLease(row.loginid)) {
                if (context) {
                    context.stopped = true;
                    context.session?.close();
                    contexts.delete(row.loginid);
                }
                continue;
            }
            active.add(row.loginid);
            if (context) {
                await context.refresh(row);
                continue;
            }
            const runner = new CloudRunner(row);
            contexts.set(row.loginid, runner);
            try { await runner.start(); }
            catch (error) {
                runner.stopped = true;
                runner.session?.close();
                contexts.delete(row.loginid);
                await setAccountError(row, safeError(error));
                await releaseLease(row.loginid);
            }
        }
        for (const [loginid, context] of contexts) {
            if (!active.has(loginid) && context.desiredState !== 'stopped') {
                await context.fail('Account control record disappeared. Runner stopped fail-closed.', true);
                contexts.delete(loginid);
            }
        }
    } catch (error) {
        console.error(`[runner] poll failure: ${safeError(error)}`);
    } finally {
        pollInProgress = false;
    }
};

const shutdown = async signal => {
    if (stopping) return;
    stopping = true;
    console.log(`[runner] ${signal}: stopping safely; active contract ids are persisted.`);
    await Promise.allSettled([...contexts.values()].map(async context => {
        context.session?.close();
        await context.setState(context.openContracts.size ? 'error' : 'stopped', context.openContracts.size
            ? 'Worker shut down while contracts were open. Check Deriv open contracts before restarting.'
            : 'Worker stopped.');
    }));
    process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

console.log(`[runner] ${WORKER_ID} starting · trading=${ENABLE_TRADING} · real=${ENABLE_REAL}`);
await pollAccounts();
setInterval(() => { void pollAccounts(); }, POLL_MS);
setInterval(() => { void writeHeartbeat().catch(error => console.error(`[runner] heartbeat failure: ${safeError(error)}`)); }, HEARTBEAT_MS);
