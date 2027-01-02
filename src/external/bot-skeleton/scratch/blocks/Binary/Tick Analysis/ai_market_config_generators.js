const SUPPORTED_MARKETS = new Set(['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100', 'JD10', 'JD50', 'JD100']);

export const marketOutcomeRoutingCode = (onWinValue, onLossValue) => {
    const onWin = String(onWinValue || '').trim().toUpperCase();
    const onLoss = String(onLossValue || '').trim().toUpperCase();
    if (!SUPPORTED_MARKETS.has(onWin) || !SUPPORTED_MARKETS.has(onLoss) || onWin === onLoss) return '';
    return `Bot.setMarketOutcomeRouting({enabled: true, onWin: ${JSON.stringify(onWin)}, onLoss: ${JSON.stringify(onLoss)}});\n`;
};

export const contractOutcomeRoutingCode = settings => {
    const route = (type, barrier, stake) => ({
        contractType: String(type || '').toUpperCase(),
        barrier: Math.round(Number(barrier)),
        stake: Number(stake),
    });
    const initial = route(settings.initialType, settings.initialBarrier, settings.initialStake);
    const onWin = route(settings.winType, settings.winBarrier, settings.winStake);
    const onLoss = route(settings.lossType, settings.lossBarrier, settings.lossStake);
    return `Bot.setContractOutcomeRouting({enabled: true, initial: ${JSON.stringify(initial)}, onWin: ${JSON.stringify(onWin)}, onLoss: ${JSON.stringify(onLoss)}});\n`;
};

export const maxTradesCode = value => {
    const count = Math.max(1, Math.min(1000, Math.round(Number(value) || 1)));
    return `Bot.setMaximumTrades(${count});\n`;
};
