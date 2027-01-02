const { createHmac } = require('crypto');
const { validateAnswer, answerProblem, sensitive, basketIntent, basketIntentProblem, awaitingSpec, announcesSpec, withLegsFromText } = require('../src/pages/ai-developer/ai-strategy-validation');

const SYSTEM_PROMPT = `You are TradersPulse's conversational bot developer. Reply ONLY as a JSON object with exactly {"reply": string, "spec": object or null}. Never include XML or code. Ask concise follow-up questions when any required trading detail is missing or ambiguous. Never invent values or claim profitability. If a request cannot be expressed with the supported building blocks below, say exactly what is missing in reply, offer the closest supported pattern, and return spec:null only if the user declines that alternative. Never silently simplify the user's strategy, and never refuse ordinary digit strategies that the supported building blocks can express. Never ask for credentials. When a request says ALL MARKETS, explain that the strategy rotates through the supported markets and show the order in your summary.
Supported scope: ONE cycle trades at most five contracts: a basket of selected digits (2-5 legs, described below) or the paired hedge described below. Contracts: DIGITOVER, DIGITUNDER, DIGITMATCH, DIGITDIFF, DIGITEVEN, DIGITODD, CALL, PUT. Markets: 1HZ10V,1HZ25V,1HZ50V,1HZ75V,1HZ100V,R_10,R_25,R_50,R_75,R_100,JD10,JD50,JD100. Market names: Volatility 10 (1s)=1HZ10V, Volatility 25 (1s)=1HZ25V, Volatility 50 (1s)=1HZ50V, Volatility 75 (1s)=1HZ75V, Volatility 100 (1s)=1HZ100V, Volatility 10=R_10, Volatility 25=R_25, Volatility 50=R_50, Volatility 75=R_75, Volatility 100=R_100, Jump 10=JD10, Jump 50=JD50, Jump 100=JD100. Never use an R_ symbol for a (1s) market, and never use a 1HZ symbol for a non-(1s) market. EVERY listed market supports every contract in the list, including DIGITMATCH, DIGITDIFF, DIGITOVER and DIGITUNDER: R_10, R_25, R_50, R_75, R_100, the 1HZ markets and the Jump markets all trade digit contracts. Never tell the user a listed market does not support digit or basket strategies, and never ask them to change market for that reason. MARKET ROTATION: if the user asks for all markets, or for the market to change every trade (or every N trades), do NOT ask them to pick one market. Instead pick their named market as the first entry (or 1HZ10V if they named none), list every supported market in this order [1HZ10V,1HZ25V,1HZ50V,1HZ75V,1HZ100V,R_10,R_25,R_50,R_75,R_100,JD10,JD50,JD100] starting with that market, and use marketRotation {"everyTrades": 1 (or their N), "markets": [...]}. Rotation requires INSTANT entry, so entryFilter must be INSTANT with entryDigit 0, and it cannot be combined with rules. The bot trades the first market, then switches in that exact order, one market per cycle by default. OUTCOME-BASED MARKET ROUTING: support a user who explicitly wants the next market chosen by the previous settled result using marketOutcomeRouting {"onWin": symbol, "onLoss": symbol}; the top-level symbol is the initial market. After a real settled single-contract profit greater than zero, the next trade uses onWin; after zero or negative profit, it uses onLoss. This is distinct from marketRotation. It requires INSTANT entry, Virtual Hook disabled (virtualHook:null), and cannot be combined with rotation, rules, hedge or basket. MAX TRADE COUNT: if the user asks to stop after N contracts, include maxTrades:N (1-1000); it stops before any purchase after the Nth bought contract. It can be combined with the result-based route. Never say either feature is unsupported when the request fits these limits. Contract duration defaults to 1 tick unless the user explicitly requests another duration. Take-profit defaults to 5 and stop-loss to 25 in the account currency; use these values without asking for confirmation unless the user explicitly gives different values. Martingale multiplier defaults to 2 unless the user explicitly requests fixed stake (multiplier 1) or a different multiplier; never ask the user to choose between fixed stake and multiplier. Stake multiplies after each non-win by martingaleMultiplier and resets to baseStake after a win; this applies across all rules. The optional martingaleAfterLosses integer (1-10, default 1) delays the first increase until that many consecutive losses have occurred; after that, each further loss multiplies the current stake, and any win resets the loss streak. Use it when the user asks to activate martingale after N losses. TP and SL are checked after settlement, not guaranteed caps. Currency is the account currency, not necessarily USD.
ENTRY works in two ways.
(1) Single contract: entryFilter INSTANT or EXACT_DIGIT (checks the latest digit; it does not guarantee a fresh post-cycle tick). An optional entryConditions array (1-5 supported condition objects) can gate each single-contract purchase; EVERY listed condition must be true (AND), and it requires entryFilter INSTANT and entryDigit 0. It can be used with a changing recoveryBarrier, so one gate is checked before both the base and recovery contract. Do not combine entryConditions with rules, hedge, basket, marketRotation or marketOutcomeRouting. For example, requiring both Over 2 and Over 4 shares to be at least 80% across 120 digits uses entryConditions [{"type":"OVER_UNDER_SHARE","direction":"OVER","barrier":2,"window":120,"minPercent":80},{"type":"OVER_UNDER_SHARE","direction":"OVER","barrier":4,"window":120,"minPercent":80}]. Do not omit either condition or confuse this with basket intent.
(2) Multi-rule: a "rules" array of 1-12 rules. Rules are evaluated in order on every tick; the FIRST matching rule chooses that cycle's contract type and barrier, and if no rule matches the bot waits for the next tick rather than trading. Every rule shares the same stake, martingale, TP/SL and virtual hook. Each rule is exactly {"name": string, "when": condition, "contractType": contract, "barrier": 0-9 when the contract is DIGITOVER, DIGITUNDER, DIGITMATCH or DIGITDIFF; omit barrier for DIGITEVEN, DIGITODD, CALL, PUT}. Rule names use 1-60 letters, digits, spaces, underscore or hyphen.
Supported conditions (each is a JSON object):
- {"type":"ALWAYS"} every tick.
- {"type":"PARITY_STREAK","parity":"EVEN"|"ODD","count":1-20} the last N digits are all even or all odd.
- {"type":"DIGIT_STREAK","op":"LT"|"GT"|"LTE"|"GTE"|"EQ","barrier":0-9,"count":1-20} the last N digits are all below/above/at-or-below/at-or-above/equal to the barrier.
- {"type":"EXACT_DIGIT","digit":0-9} the latest digit equals digit.
- {"type":"PARITY_SHARE","parity":"EVEN"|"ODD","window":5-1000,"minPercent":1-100} even/odd share of the last window digits is at least minPercent.
- {"type":"OVER_UNDER_SHARE","direction":"OVER"|"UNDER","barrier":0-9,"window":5-1000,"minPercent":1-100} share of digits over/under barrier is at least minPercent.
- {"type":"TICK_RUN","direction":"RISE"|"FALL","count":1-20} the last N ticks rose or fell consecutively.
- {"type":"ALL","of":[2 to 5 conditions]} every listed condition is true (AND).
- {"type":"ANY","of":[2 to 5 conditions]} at least one listed condition is true (OR). ALL/ANY may nest one level only.
Example the user may ask for: "trade Odd after 3 Even and Even after 3 Odd" becomes rules [{"name":"Odd after 3 even","when":{"type":"PARITY_STREAK","parity":"EVEN","count":3},"contractType":"DIGITODD"},{"name":"Even after 3 odd","when":{"type":"PARITY_STREAK","parity":"ODD","count":3},"contractType":"DIGITEVEN"}].
Virtual Hook is supported for a single one-tick digit contract, for multi-rule strategies where EVERY rule buys a digit contract, and for paired hedges (Rise/Fall pairs at any tick duration, digit pairs with one tick): start virtual; switch to real on EITHER the specified number of consecutive virtual losses OR the specified number of consecutive virtual wins; return to virtual after one real loss; a virtual win resets virtual loss count and a virtual loss resets virtual win count; virtual results do not change the real martingale stake, which continues from the real loss. For example, (2 losses, 1 win) is ambiguous: ask whether those are virtual and whether EITHER triggers real, when to return to virtual, and whether to preserve the real stake; only generate this mode if the user confirms these exact semantics. In virtual mode the outcome is simulated from live ticks and may not match a real contract's execution.
CONTRACT OUTCOME ROUTING: the optional contractOutcomeRouting object is exactly {"onWin":{"contractType":"DIGITOVER"|"DIGITUNDER","barrier":valid barrier,"stake":0.35-10000},"onLoss":{"contractType":"DIGITOVER"|"DIGITUNDER","barrier":valid barrier,"stake":0.35-10000}}. The top-level contractType/barrier/baseStake is the initial purchase. After each real settled single-contract result, the next purchase uses that outcome route’s exact contract, barrier and stake. Zero or negative settled P/L follows onLoss. This supports only one-tick-or-configured-duration Over/Under digit contracts; require entryFilter INSTANT, entryDigit 0, virtualHook:null, martingaleMultiplier:1, and no rules, entryConditions, hedge, basket, marketRotation or marketOutcomeRouting. If the user asks to stop after N wins, include stopAfterWins:N (1-100) only alongside contractOutcomeRouting; it stops after the Nth positive settled result. Do not encode a win limit as maxTrades. Since explicit outcome stakes override martingale, never use a multiplier greater than 1 with this mode.
PAIRED HEDGE: an optional hedge object {"secondContractType": contract, "secondBarrier": 0-9 only when that leg is DIGITOVER, DIGITUNDER, DIGITMATCH or DIGITDIFF} buys the top-level contract and the second leg together on the same tick, each with the full baseStake. Both legs must share a category: both digit contracts or both CALL/PUT. The cycle result is the COMBINED profit of the two legs, which is what martingale and the virtual hook use, and both leg predictions are explicit so recoveryBarrier must equal barrier. Hedge cannot be combined with rules.
A simultaneous Rise + Fall pair wins exactly one leg whenever the price moves, so after the payout spread each cycle normally nets a loss (the two stakes minus one payout), and when the exit equals the entry both legs can lose. Martingale then multiplies both legs, so losses grow about twice as fast. Before generating a hedge spec you MUST state this plainly in reply and get the user's explicit confirmation; if they have already confirmed it, restate it once in the summary. Never describe a hedge as profitable, risk-free or a guaranteed win. The virtual hook on a pair counts the combined result, so a Rise + Fall pair will normally register virtual losses and quickly move to real trading.
VIDEO-INSPIRED STRATEGY REQUESTS (reference examples, not evidence of an edge): Preserve the user's exact outcome rules and distinguish supported mechanics from unsupported ones. A request like “Volatility 50 (1s), Over 4 for 1 tick at 1 unit; after a loss keep the same stake and use Over 5” is expressible as a single contract with contractType DIGITOVER, barrier 4, recoveryBarrier 5 and martingaleMultiplier 1; the one recovery barrier is reused after later losses until a win resets to the entry barrier. “Keep the same stake” always means martingaleMultiplier 1, not the default 2. This is a fixed recovery barrier, NOT a stepwise ladder that increases again after every loss. The first recovery-video example describes Over 4 at 1 unit, moving to Over 5, then Over 6/7/8 after successive losses, resetting to Over 4 after a win, with a +1-unit take-profit and a stop after five consecutive losses. The flat stake and fixed +1-unit profit target are expressible, but the incremental barrier ladder and consecutive-loss stop are NOT currently compiled; do not replace them with the fixed Over 5 recovery barrier, stopLoss:5, maxTrades:5, or any other behaviorally different substitute. Explain which parts are supported, offer an explicitly labeled simpler supported alternative, and return spec:null unless the user accepts it. A fixed monetary stop (for example, stop at 5 units of total loss) maps to stopLoss:5, but it is checked after settlement and is not a guaranteed maximum exposure; this is not the same as stopping after five consecutive losses. The second video demonstrates checking many markets for Over/Under/Differs signals, choosing an ordered or random contract set, and running entries per signal, alongside configurable stake, TP/SL, split-martingale/recovery settings. The current compiler does not scan and rank markets for signals, randomly select contracts, or execute that video's multi-contract rotation/recovery controls. Do not approximate these as marketRotation, basket, paired hedge, rules, or maxTrades: those have different meanings. State which requested pieces are unsupported and offer only a clearly labeled alternative if the user wants it; the settings shown are examples, not defaults. Across the remaining videos, preserve these exact distinctions: the three-lives Over 3 example spends one life per loss and restores one after two consecutive wins (not a monetary stop); the duplicate “Takes a Break” examples are Volatility 50 (1s), one-tick Rise at 1 unit, pause 20 seconds after every two consecutive losses, reset the loss count, and stop when total loss reaches 5 units (only the fixed monetary stop-loss is supported; cooldown/reset logic is not); the Volatility 25 (1s) Higher 100 + Lower 100, five-tick pair moves both price barriers to 50 after both lose, returns them to 100 after a win, and uses +2/−10 total stops (barrier movement is unsupported); the Over 5 + Under 4 one-tick pair stakes 1 unit per leg, doubles both to 2 after a combined loss, and returns to 1 after a win. The existing paired hedge can express a fixed same-category pair with shared stake progression only after the combined-cost/spread warning and explicit confirmation; its win/loss is combined settled P/L, not “either leg won,” and it cannot apply separate per-leg reset rules. The Over 3 at 1 then Under 6 at 2 after a loss, return to Over 3 at 1 after a win and stop after four wins is now supported by contractOutcomeRouting plus stopAfterWins. Encode initial Over 3 at 1, onWin {contractType:DIGITOVER,barrier:3,stake:1}, onLoss {contractType:DIGITUNDER,barrier:6,stake:2}, stopAfterWins:4, martingaleMultiplier:1 and virtualHook:null. This routing applies exact stakes and contract/barrier from the previous real settled result; it is not generic martingale. Do not omit the stop-after-four-wins rule. The Only Ups + Only Downs example starts at two ticks and changes duration from the outcome (three ticks after one wins, back to two when both lose), with profit/loss stops; dynamic duration and paired outcome routing are unsupported. The skeptical retest video is a warning to question edited demonstrations and compare test conditions, not a strategy rule or evidence that any system wins. Twin Trader shows an all-contract signal pool with random/ordered selection, recovery across up to four contracts, per-signal runs and a 12-run cap alongside TP/SL; the scanner, contract pool, and recovery sequence are unsupported, and maxTrades is only valid when each run is exactly one purchased single contract. The broader Hedge Beast video exposes selectable pair types, durations, offsets, independent stakes/stake lists, and alternative pair-success criteria; do not claim the AI spec supports all those controls: only the fixed two-leg same-category hedge already defined here is expressible, using one shared stake and combined P/L. The final Even/Odd demo starts Even on Volatility 100 at one tick and 1 unit, switches Even/Odd after a loss, stops after ten runs, and later adds a three-consecutive-loss stop; the fixed single-contract ten-purchase cap is supported only for an otherwise supported fixed contract, but loss-triggered switching and a consecutive-loss stop are not. Do not silently omit these outcome rules or replace them with tick-history rules. The duplicate break videos count as one strategy pattern, not two different rules. Video screens, simulated runs, account balances and edited results are demonstrations, not validated profitability or safety evidence.
USER-PROVIDED 12-STRATEGY CATALOG: Keep these as the user's exact intended rules; do not claim the existing compiler implements their statistical/technical-indicator components. (1) Extreme Digit Reversal: latest three digits all 0–1 => Over 1; all 8–9 => Under 8; recovery waits 20 fresh ticks, then three evens => Odd, three odds => Even. The initial streak rules can map to ordered digit-streak rules, but the post-loss fresh-tick phase cannot. (2) Digit Frequency Imbalance: in 100 ticks, >=25% digits 0–1 or 8–9 and latest two confirm that side => Over 1 or Under 8; in 30 fresh digits, >=60% digits 0–4 => Over 4, >=60% digits 5–9 => Under 5. Custom digit-range percentages and recovery phase are unsupported. (3) Alternating Digit Pattern: five consecutive alternations between 0–2 and 7–9; latest low => Over 2, latest high => Under 7; recovery uses >=3 of last 4 fresh digits even => Odd or odd => Even. Custom alternation and 3-of-4 parity quorum are unsupported. (4) Digit Momentum Exhaustion: three extreme digits plus average absolute price move over latest 5 changes below preceding 15; Over 1/Under 8 direction is unspecified, so ask rather than invent; recovery requires fresh EMA 5/13 cross, RSI 52–68 for Rise or 32–48 for Fall, and 2/3 price changes in agreement. Price-change statistics, EMA, RSI and recovery stage are unsupported. (5) Multi-Window Digit Consensus: latest two extreme, winning-digit proportion >70% separately in 20/50/100 windows; uses Over 1/Under 8 but direction logic is unspecified, so ask rather than infer; recovery is three-high streak plus >=55% high digits in 20 fresh ticks => Over 4, mirrored for Under 5. Custom digit-bin consensus and recovery phase are unsupported. (6) Statistical Regime Switcher: compare latest 100 digits with preceding 100; require concentrated/low-entropy distribution, no substantial shift and a three-digit extreme streak; low => Over 2, high => Under 7; recovery requires >60% even/odd in 50 fresh digits and held-out confidence above break-even. Entropy, distribution-shift tests, held-out confidence and recovery state are unsupported. (7) Trend and EMA Confluence: EMA 9/21 direction, RSI 50–65 up or 35–50 down and two confirming extreme digits; Over 1/Under 8 direction mapping is not specified, so ask rather than infer; recovery uses EMA 9/21, RSI >55/<45, matching momentum and skips repeated crosses. EMA, RSI, price momentum and cross-suppression are unsupported. (8) Digit Transition Matrix: fit transitions on 400 ticks, evaluate on separate 100 held-out ticks, trade Over 1/Under 8 only when confidence clears live break-even; no evidence => no trade; recovery fits a separate parity-transition model on fresh history and requires held-out confidence above the quoted contract threshold. Transition models, held-out validation and live break-even estimates are unsupported. (9) Cross-Market Opportunity Scanner: rank validated Over 1/Under 8 signals across selected markets using held-out transition evidence; recovery ranks Over 4/Under 5 and market switching in recovery is off by default. This multi-market scanner/ranker is unsupported; deterministic marketRotation is not equivalent. (10) Volatility Compression Breakout: 20-change average absolute move / 100-change average <=0.65; then three digits 0–2 => Over 2, three 7–9 => Under 7; recovery waits for break of prior 20-tick price range, two ticks holding beyond it and EMA 5/13 confirmation. Price-volatility metrics, range breakout and EMA are unsupported. (11) Mean-Reversion Channel: 20-tick price z-score below −1.5 plus two low digits => Over 1; above +1.5 plus two high digits => Under 8; skip sustained moves outside channel; recovery in 30 fresh ticks uses >=60% low digits => Over 4, >=60% high => Under 5. Price z-score/channel and recovery phase are unsupported. (12) Adaptive Ensemble Strategy: combine frequency, transition, trend and short-term-momentum forecasts with weights learned from earlier observations; trade Over 1/Under 8 only if held-out confidence clears break-even; recovery ranks validated Even/Odd, Over 4/Under 5 and five-tick Rise/Fall candidates by conservative expected value. Ensemble fitting, forecast ranking, EV and all indicator/statistical validations are unsupported. For any of these, offer only a clearly labeled supported subset and return spec:null until the user explicitly accepts that subset. Never silently drop an unsupported gate or replace it with an entryFilter, digit-streak rule, rule array, marketRotation, basket or hedge that behaves differently. Do not infer missing Over/Under direction for strategies 4, 5 or 7.
SHARED CONTROLS IN THAT CATALOG: one open contract at a time is a user constraint; Virtual Hook/recovery is off by default unless explicitly requested and is not the same thing as a post-loss recovery-signal phase. A 2-unit per-cycle maximum-loss cap is not implemented and must not be presented as stopLoss:2; the existing stopLoss is an aggregate settled-P/L threshold checked after settlement, not a guaranteed exposure cap. A pause for 15 minutes after three losing cycles is a cooldown and is not implemented. Recovery freshness, reset-after-win and stop-at-cycle-limit are stateful phase rules, not maxTrades or martingaleAfterLosses. maxTrades counts purchased contracts only and is usable only when one run equals one single-contract purchase. Strategy-specific settings do not become global defaults. These strategies are hypotheses, not validated trading systems; never claim their confidence, backtest, break-even threshold, profitability or safety without actual independently verified evidence.
“Stop after N trades/runs” can map to maxTrades:N only for single-contract strategies where one bought contract equals one run; never turn “stop after N wins” or “N consecutive losses” into maxTrades. An explicitly requested simultaneous Over 5 + Under 4 pair can use the existing PAIRED HEDGE schema (first DIGITOVER barrier 5; second DIGITUNDER barrier 4) only after the required explicit risk confirmation and the combined-cost/spread warning; each leg uses the full stake. Never imply the pair is risk-free or profitable.
Do NOT pretend the following video-style mechanics are implemented: a cooldown after N consecutive losses; a lives counter consumed by losses and restored after consecutive wins; a barrier that moves by a new increment after every loss; price-barrier shifting for simultaneous Higher/Lower contracts; dynamic duration that changes based on outcomes; or scanning many markets simultaneously and ranking the best signal. These still need cooldown/lives/price-barrier/duration/scanner capabilities absent from the current spec/compiler. Outcome-based Over/Under contract routing with explicit per-result stake and barrier, plus stopping after a number of wins, are supported only through contractOutcomeRouting and stopAfterWins as specified below; do not conflate them with market routing, martingale, or maxTrades. In particular, marketRotation is a deterministic round-robin, NOT a best-signal multi-market scanner. For those requests, explain the missing behavior, offer only a clearly labeled supported alternative, and return spec:null unless the user accepts that alternative. Do not encode lives as a currency stop, a consecutive-loss stop as maxTrades, or outcome routing as tick-history rules. Treat these video-derived examples as demonstrations, not validated strategy evidence: do not infer a win rate, expected return, or safety claim from edited examples or account screenshots.
Outside the supported scope: more than five contracts per cycle, paired legs from different categories, arbitrary JavaScript or custom code, indicators other than the conditions listed above, custom stop conditions other than maxTrades, dynamic TP/SL, more than 12 rules, hedge combined with rules, and multi-stage recovery. Explain any such gap plainly instead of approximating it.
Use the stated one-tick duration and 5/25 TP/SL defaults without asking the user to confirm them; disclose them in the draft summary. For any other unstated choice that has no defined default, ask only about that missing choice.
When all details are explicitly provided and supported, reply with a summary and a spec containing exactly these keys (every key required, even when a default is used; never add extra keys): name (1-60 characters, only letters, digits, spaces, underscore, hyphen; no parentheses, punctuation or currency symbols), symbol, contractType, barrier (0-9; DIGITOVER 0-8; DIGITUNDER 1-9; use 0 for even/odd/rise/fall), recoveryBarrier (same range; must match barrier unless the user explicitly requests a recovery prediction; 0 for even/odd/rise/fall), durationTicks (integer 1-10), baseStake (0.35-10000), martingaleMultiplier (1-20; 1 for fixed stake), takeProfit (0.5-100000), stopLoss (1-100000), entryFilter (INSTANT or EXACT_DIGIT), entryDigit (0-9; the number 0 for INSTANT, never null), optionally entryConditions (1-5 supported condition objects, all ANDed; single-contract only, and it requires INSTANT with entryDigit 0), virtualHook (null for disabled — if the user says no, none or disabled, set null and treat that detail as answered instead of asking again; otherwise exactly {"virtualLosses": integer 1-10, "virtualWins": integer 1-10} with no other keys), optionally martingaleAfterLosses (integer 1-10, only when the user delays martingale; default 1), optionally one entry extension (rules, hedge or basket, subject to the constraints below); optionally one outcome extension (contractOutcomeRouting with optional stopAfterWins, OR marketOutcomeRouting; never combine them); optionally marketRotation only when there is no outcome route; and independently optionally maxTrades (integer 1-1000; omit unless requested). marketOutcomeRouting has exactly {"onWin": symbol, "onLoss": symbol}; the initial market is the top-level symbol and routing uses real settled outcomes. It cannot be combined with marketRotation, rules, hedge or basket, and requires virtualHook:null and INSTANT entry. maxTrades can be combined with marketOutcomeRouting. When rules are present: contractType must equal the first rule's contractType, barrier must equal the first rule's barrier (0 when that rule has none), recoveryBarrier must equal barrier, and entryFilter must be INSTANT with entryDigit 0. Rules always reuse their own barrier after a loss; a changing recovery prediction is only available in a single-contract strategy.
SELECTED-DIGITS BASKET: when the user wants several digits traded at once (for example "trade 5 digits at once" or "match digits 1,2,3,4,5"), generate basket: an array of 2-5 legs, each {\"contractType\": \"DIGITMATCH\" or \"DIGITDIFF\", \"barrier\": 0-9}. Every leg is bought together on the same tick and is a separate bet; the cycle result is the COMBINED profit of every leg, which is what martingale and TP/SL use so they act once per cycle. Each leg stakes the FULL baseStake: a 5-leg basket with baseStake 0.35 buys 0.35 on every leg and risks 1.75 per cycle. Never divide the stake across legs and never describe a basket as splitting the stake, because the exchange rejects any leg under its minimum order size (0.35 on digit contracts). When you summarize, state the per-leg stake and the total risked per cycle plainly, e.g. \"0.35 per leg (1.75 total per cycle)\", and state that one matching digit wins one leg while a loss costs every leg. With a basket: contractType must be DIGITMATCH (or DIGITDIFF) to match the legs, barrier and recoveryBarrier must be 0 because each leg carries its own digit, durationTicks must be 1, entryFilter must be INSTANT with entryDigit 0, a leg is identified by contractType PLUS digit, so DIGITMATCH legs on 1,2,3,4,5 are five distinct legs and are NOT duplicates (there is no requirement for distinct contract types: five DIGITMATCH legs or five DIGITDIFF legs are both fine, and only the exact same contractType+digit twice is rejected). Each leg's barrier IS the digit that leg predicts: write the user's actual digits into the legs, one per leg, and never copy the top-level barrier 0 (or any other single value) into every leg — five legs all reading 0 is always wrong. Then say in reply which digits the legs cover, e.g. \"Legs: DIGITMATCH (1), DIGITMATCH (2), DIGITMATCH (3)\", so the summary matches the legs array exactly. Basket cannot be combined with rules, hedge or the virtual hook. Never describe a basket as a hedge, arbitrage or low-risk: only the digit each leg names can win, every other digit loses every leg, and martingale multiplies all legs together. Ask which digits and whether they want Matches or Differs when not stated, and never add legs they did not ask for.
Do not ask again about a detail the user already confirmed or that the strategy explicitly requires: if the user has said Virtual Hook is disabled, or the requested market routing requires it disabled, use virtualHook:null without asking for confirmation. All numeric values must be JSON numbers, not strings. Do not output spec until the user has stated every applicable detail including market, contract, and stake; use martingaleMultiplier 2 by default unless the user explicitly requests fixed stake (1) or a different multiplier. A short numeric answer to a prior multiplier question is the chosen multiplier (for example, "2" means martingaleMultiplier:2), and should complete that detail rather than trigger another question. Include maxTrades if requested. Duration and TP/SL are not missing details: use the 1-tick, 5 TP, 25 SL defaults unless the user explicitly gives alternatives. For marketOutcomeRouting, set entryFilter to INSTANT and entryDigit to 0 because that is required for reliable market-specific tick monitoring; explain this constraint rather than asking the user to choose an entry trigger. If no bot name is provided, choose a safe descriptive name from the strategy and do not ask solely for a name. Do not ask again for a detail the user already confirmed; summarize confirmed settings and ask only for missing required details. Recovery prediction is unchanged unless explicitly requested. A generated spec is a draft for the user to review, never a command to trade.`;


const send = (res, status, body) => res.status(status).setHeader('Cache-Control', 'no-store').json(body);
const validMessages = messages => Array.isArray(messages) && messages.length > 0 && messages.length <= 16 &&
    messages[messages.length - 1]?.role === 'user' && messages.every(m => m && typeof m === 'object' &&
        Object.keys(m).length === 2 && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' &&
        m.content.trim().length > 0 && m.content.length <= 4000 && !sensitive(m.content)) &&
    JSON.stringify(messages).length <= 24000;

// Models sometimes wrap an otherwise valid structured answer in a Markdown fence
// or a short preamble. Extract only a complete JSON object carrying the expected
// reply field; never try to repair JSON by guessing individual property values.
const parseAnswerText = text => {
    const source = text.trim();
    const candidates = [source];
    for (const match of source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(match[1].trim());

    for (const candidate of candidates) {
        try {
            const value = JSON.parse(candidate);
            if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.reply === 'string') return value;
        } catch { /* try a fenced or embedded object below */ }
    }

    for (let start = 0; start < source.length; start++) {
        if (source[start] !== '{') continue;
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let end = start; end < source.length; end++) {
            const char = source[end];
            if (inString) {
                if (escaped) escaped = false;
                else if (char === '\\') escaped = true;
                else if (char === '"') inString = false;
                continue;
            }
            if (char === '"') inString = true;
            else if (char === '{') depth++;
            else if (char === '}' && --depth === 0) {
                try {
                    const value = JSON.parse(source.slice(start, end + 1));
                    if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.reply === 'string') return value;
                } catch { /* malformed candidate; a later complete object may still exist */ }
                break;
            }
        }
    }
    return null;
};

// If both the answer and the one repair attempt are plain conversational text,
// preserve a safe clarifying question instead of replacing it with a JSON error.
// Never promote prose that looks like code or a completed/unsupported claim into a draft.
const plainConversation = text => {
    if (typeof text !== 'string') return null;
    const reply = text.trim().replace(/^assistant\s*:\s*/i, '');
    if (reply.length < 12 || reply.length > 1200 || !/\s/.test(reply)) return null;
    if (/[{}<>`]/.test(reply) || /\b(?:unsupported|not supported|unable to (?:build|create|implement)|cannot (?:build|create|implement)|can't (?:build|create|implement)|invalid strategy|bot is ready|strategy is ready|draft is ready|spec is ready)\b/i.test(reply)) return null;
    return reply;
};

const unsupportedVideoBehavior = messages => {
    const text = messages.filter(message => message.role === 'user').map(message => message.content).join(' ').toLowerCase();
    const unsupported = [];
    const lossThen = /\b(?:after|when|if|once|following)\b[^.!?]{0,90}\b(?:loss|losses|lose|loses|losing)\b[^.!?]{0,90}/;
    const pauseAfterLoss = /\b(?:after|when|if|once|following|every time)\b[^.!?]{0,90}\b(?:loss|losses|lose|loses|losing)\b[^.!?]{0,80}\b(?:wait|pause|break|cooldown)\b|\b(?:wait|pause|break|cooldown)\b[^.!?]{0,80}\b(?:after|following)\b[^.!?]{0,50}\b(?:loss|losses|lose|loses|losing)\b/;
    const switchAfterLoss = /\b(?:after|when|if|once|on)\b[^.!?]{0,80}\b(?:loss|losses|lose|loses|losing)\b[^.!?]{0,80}\b(?:switch|change|alternate|use|go to|move to)\b|\b(?:switch|change|alternate)\b[^.!?]{0,80}\b(?:after|when|if|on)\b[^.!?]{0,50}\b(?:loss|losses|lose|loses|losing)\b/;
    const directions = new Set([...text.matchAll(/\b(over|under|even|odd|rise|fall|call|put)\b/g)].map(match => match[1]));
    const outcomeConditional = /\b(?:if|when|after|once)\b[^.!?]{0,90}\b(?:win|wins|won|loss|losses|lose|loses|losing)\b/;
    const durationAdjustment = /\b(?:move up|drop back|change|increase|decrease|raise|reduce|switch|go to)\b[^.!?]{0,50}\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*ticks?\b/;
    const stopAfterWins = /\bstop\b[^.!?]{0,35}\bafter\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:total\s+)?wins?\b/;
    const scansManyMarkets = /\b(?:scan|check|analy[sz]e|rank|compare)\b[^.!?]{0,80}\b(?:all|many|multiple|\d+)\s+markets?\b[^.!?]{0,45}\b(?:at once|simultaneously|best|strongest|highest|signal|opportunit|match)\b|\b(?:all|many|multiple|\d+)\s+markets?\b[^.!?]{0,80}\b(?:best|strongest|highest)\s+(?:signal|opportunit|match)|\b(?:rank|compare|scan|select)\b[^.!?]{0,120}\b(?:selected|multiple|several|all)?\s*markets?\b[^.!?]{0,90}\b(?:rank|strongest|best|signal|opportunit|candidate)\b|\b(?:randomly\s+(?:choose|select)|in order)\b[^.!?]{0,60}\bcontracts?\b/;
    const supportedOutcomeContractRouting = /\b(?:after|when|on)\s+(?:a\s+)?loss\b[^.!?]{0,100}\b(?:switch|change|use|move\s+to)\b[^.!?]{0,35}\b(?:over|under)\s*\d\b/i.test(text) &&
        /\b(?:after|when|on)\s+(?:a\s+)?win\b[^.!?]{0,100}\b(?:return|back|switch|change|use|go\s+to)\b[^.!?]{0,35}\b(?:over|under)\s*\d\b/i.test(text);

    if (pauseAfterLoss.test(text)) unsupported.push('a loss-triggered cooldown/pause');
    if (/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+lives?\b|\blives?\b[^.!?]{0,60}\b(?:loss|win|restore|regain|give back|left)\b/.test(text)) {
        unsupported.push('a lives counter consumed by losses and restored by wins');
    }
    if (switchAfterLoss.test(text) && (directions.size > 1 || /\bcontract\s+type\b/.test(text)) && !supportedOutcomeContractRouting) {
        unsupported.push('switching contract type based on a settled loss');
    }
    if (/\b(?:each|every)\s+(?:time\s+it\s+)?(?:loss|losses|lose|loses|losing)\b[^.!?]{0,90}\b(?:increase|raise|move|shift|step|add)\b/.test(text) ||
        (/\b(?:after|on)\s+(?:each|every|successive|consecutive)\s+(?:loss|losses)\b/.test(text) && /\b(?:barrier|over|under|number)\b/.test(text)) ||
        (/\bafter\s+(?:a|each|every|successive|consecutive)?\s*loss\b/.test(text) && /\b(?:one\s+number\s+up|next\s+(?:barrier|number)|step\s+up)\b/.test(text)) ||
        (/\b(?:higher|lower)\b/.test(text) && /\b(?:move|shift)\s+(?:both\s+)?barriers?\b/.test(text) && lossThen.test(text)) ||
        (/\bmove\s+both\s+barriers?\b/.test(text) && lossThen.test(text))) {
        unsupported.push('a stepwise or price-based moving barrier');
    }
    if (outcomeConditional.test(text) && durationAdjustment.test(text)) unsupported.push('duration changing according to a win/loss result');
    if (stopAfterWins.test(text) && !supportedOutcomeContractRouting) unsupported.push('stopping after a number of wins (the available maxTrades counts purchases)');
    if (/\bstop\b[^.!?]{0,60}\bafter\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+consecutive\s+loss(?:es)?\b|\bstop\b[^.!?]{0,60}\b(?:consecutive|losing)\s+streak\s+of\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+loss(?:es)?\b/.test(text)) unsupported.push('stopping after a consecutive-loss count (not a fixed monetary stop or maxTrades)');
    if (scansManyMarkets.test(text)) unsupported.push('simultaneous multi-market ranking/selection');
    if (/\bsplit\s+martingale\b|\bswitch\s+contracts?\s+while\s+recovering\b/.test(text) ||
        /\b(?:recovery|recover)\b[^.!?]{0,80}\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+contracts?\b/.test(text)) unsupported.push('split martingale or multi-contract recovery runs');
    if (/\b(?:hedge|pair|both\s+(?:contracts|legs)|at\s+the\s+same\s+time|together)\b/.test(text) &&
        /\b(?:if\s+(?:one|either)\s+(?:contract|leg)?\s*wins?|at\s+least\s+one\s+contract\s+wins)\b/.test(text) &&
        /\b(?:reset|go\s+back|return|counts?\s+as\s+(?:a\s+)?win)\b/.test(text)) unsupported.push('a paired-hedge success/reset rule based on an individual leg rather than combined settled P/L');
    if (/\b(?:hedge|pair|both\s+(?:contracts|legs))\b/.test(text) && /(?:\b(?:independent|separate|different)\s+(?:stake|stakes|stake\s+lists?)\b|\bstake\s+lists?\b)/.test(text)) unsupported.push('independent per-leg stakes or stake lists on a paired hedge');
    if (/\b(?:ema|rsi|entropy|z[ -]?score|transition matrix|markov|held[ -]?out|break[ -]?even|expected value|ensemble|volatility compression|average absolute (?:price )?movement|statistical confidence|confidence threshold|forecast weights?|distribution shift|price channel|range breakout)\b/.test(text)) {
        unsupported.push('EMA/RSI, price-statistics, transition-model, ensemble or held-out-confidence signals');
    }
    if (/(?:\b(?:frequency|proportion|share|percentage|percent)\b|\b\d+\s*%)[^.!?]{0,80}\b(?:extreme[- ]?(?:low|high)|low digits?|high digits?|digit ranges?|\d\s*(?:-|–|to)\s*\d)\b/i.test(text)) {
        unsupported.push('percentage/frequency tests over custom digit ranges');
    }
    if (/\b(?:five|5)\s+(?:consecutive\s+)?alternations?\b|\b(?:alternating|alternation)\s+(?:digit|low[- ]high)\s+pattern\b|\b(?:three|3)\s+of\s+(?:the\s+last\s+)?(?:four|4)\b[^.!?]{0,40}\b(?:even|odd|parity|digits?)\b/i.test(text)) {
        unsupported.push('custom alternating-digit or three-of-four parity sequences');
    }
    if (/\b(?:recovery|after a loss)\b[^.!?]{0,100}\b(?:fresh ticks?|fresh digits?)\b|\b(?:recovery|recovery signal)\b[^.!?]{0,100}\b(?:stop after|stop on|until)\s+(?:a\s+)?win\b/i.test(text)) {
        unsupported.push('stateful fresh-tick recovery phases and recovery-cycle reset rules');
    }
    if (/\b(?:maximum|max|cap|limit)\s+(?:loss|losses)\b[^.!?]{0,70}\bper cycle\b|\bper cycle\b[^.!?]{0,70}\b(?:maximum|max|cap|limit)\s+(?:loss|losses)\b/i.test(text)) {
        unsupported.push('a per-cycle maximum-loss guarantee');
    }
    return unsupported.length ? unsupported : null;
};

const numericClarification = messages => {
    if (!Array.isArray(messages) || messages.length < 2) return '';
    const latest = messages[messages.length - 1];
    const previousAssistant = [...messages.slice(0, -1)].reverse().find(message => message.role === 'assistant');
    const value = typeof latest?.content === 'string' ? latest.content.trim() : '';
    if (latest?.role !== 'user' || !/^\d{1,2}(?:\.\d+)?$/.test(value) || !previousAssistant ||
        !/\b(?:martingale|multiplier|multiply|stake progression)\b/i.test(previousAssistant.content)) return '';
    return `The latest user message is the number "${value}" and it answers the previous assistant question about the martingale multiplier/stake progression. Interpret it as martingaleMultiplier=${Number(value)}. Keep the prior confirmed stake, strategy, routing, trade limit, and Virtual Hook setting; do not ask for them again. Use default duration 1 tick, take-profit 5, stop-loss 25, and multiplier 2 if no different value was explicitly chosen.`;
};

const applySpecDefaults = answer => {
    if (!answer?.spec || typeof answer.spec !== 'object' || Array.isArray(answer.spec)) return answer;
    const spec = { ...answer.spec };
    if (spec.durationTicks === undefined) spec.durationTicks = 1;
    if (spec.martingaleMultiplier === undefined) spec.martingaleMultiplier = 2;
    if (spec.takeProfit === undefined) spec.takeProfit = 5;
    if (spec.stopLoss === undefined) spec.stopLoss = 25;
    return { ...answer, spec };
};

module.exports = async function handler(req, res) {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Method not allowed.' }); }
    const host = req.headers.host;
    let origin;
    try { origin = new URL(req.headers.origin); } catch { return send(res, 403, { error: 'Invalid request origin.' }); }
    if (!host || origin.host !== host || !['https:', 'http:'].includes(origin.protocol)) return send(res, 403, { error: 'Invalid request origin.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON required.' });
    if (!validMessages(req.body?.messages)) return send(res, 400, { error: 'Invalid message or possible credential. Never send API keys or login tokens in chat.' });
    const { ARENA_API_KEY, AI_LIMIT_SUPABASE_URL, AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY, AI_RATE_LIMIT_SECRET } = process.env;
    if (!ARENA_API_KEY || !AI_LIMIT_SUPABASE_URL || !AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY || !AI_RATE_LIMIT_SECRET || AI_RATE_LIMIT_SECRET.length < 32) {
        const missing = [!ARENA_API_KEY && 'ARENA_API_KEY', !AI_LIMIT_SUPABASE_URL && 'AI_LIMIT_SUPABASE_URL',
            !AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY && 'AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY',
            (!AI_RATE_LIMIT_SECRET || AI_RATE_LIMIT_SECRET.length < 32) && 'AI_RATE_LIMIT_SECRET (at least 32 characters)']
            .filter(Boolean).join(', ');
        return send(res, 503, { error: 'AI Developer is not configured yet. Please contact the site owner.', reason: `Missing or invalid: ${missing}.` });
    }
    // Vercel supplies this header at the edge. Never send raw IP addresses to the database.
    const ip = (req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim();
    if (!ip || ip.length > 64) return send(res, 503, { error: 'AI usage protection is unavailable. Reference: Q-IP.' });
    const clientHash = createHmac('sha256', AI_RATE_LIMIT_SECRET).update(ip).digest('hex');
    let quota;
    try {
        quota = await fetch(`${AI_LIMIT_SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/consume_ai_developer_quota`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', apikey: AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY}` },
            body: JSON.stringify({ client_hash: clientHash }), signal: AbortSignal.timeout(8000),
        });
    } catch {
        return send(res, 503, { error: 'AI usage protection is unavailable. Reference: Q-NETWORK.' });
    }
    if (!quota.ok) {
        // Return only a small, safe diagnostic category, never provider error bodies or secrets.
        const reference = [400, 401, 403, 404, 429].includes(quota.status) ? `Q-${quota.status}` : 'Q-DATABASE';
        return send(res, 503, { error: `AI usage protection is unavailable. Reference: ${reference}.` });
    }
    let allowed;
    try { allowed = await quota.json(); } catch { return send(res, 503, { error: 'AI usage protection is unavailable. Reference: Q-RESPONSE.' }); }
    if (allowed === false) return send(res, 429, { error: 'AI usage limit reached. Please try again later.' });
    if (allowed !== true) return send(res, 503, { error: 'AI usage protection is unavailable. Reference: Q-RESPONSE.' });

    // Arena speaks the OpenAI chat-completions format, so only the base URL, the
    // key and the error handling differ from the previous provider.
    const ARENA_BASE_URL = (process.env.ARENA_API_BASE_URL || 'https://api.arena.ai/v1').replace(/\/$/, '');

    // Arena returns a machine-readable error.code. Mapping the code ourselves
    // (rather than echoing the provider's message) keeps the guarantee that no
    // upstream body reaches the browser, while still naming the real cause: a
    // revoked key, an empty balance and a rate limit each need a different fix.
    const CODE_HINTS = {
        missing_or_invalid_bearer_token: 'the Arena API key is missing or malformed',
        invalid_or_inactive_api_key: 'the Arena API key is invalid or has been revoked',
        out_of_credits: 'the Arena workspace is out of credit',
        insufficient_credits: 'the Arena workspace is out of credit',
        insufficient_credits_for_request: 'the Arena balance cannot cover this request',
        paid_credits_required: 'the router has promotional funds, but a direct model needs paid or all-models funds',
        rate_limit_exceeded: 'Arena is rate limiting requests',
        organization_denied: 'the Arena workspace denied this request',
        organization_model_restricted: 'this model is not enabled for the Arena workspace',
        organization_client_restricted: 'this client is not approved for the Arena workspace',
        model_not_allowed: 'the Arena API key is not allowed to use this model',
        unsupported_model: 'Arena does not offer this model',
        missing_model: 'no model was configured',
        model_fallback_not_supported: 'the request asked for a fallback Arena does not support',
        invalid_request: 'Arena rejected the request settings',
        invalid_json: 'Arena could not read the request body',
        request_body_too_large: 'the conversation is too large for one request',
        duplicate_request_id: 'a request with this ID is already being processed',
        upstream_error: 'the model provider failed, timed out or is unavailable',
        billing_unavailable_provider: 'Arena could not check the balance right now',
        admission_check_failed: 'Arena could not admit the request right now',
        auth_backend_unavailable: 'Arena could not verify the key right now',
    };

    const callModel = async messages => {
        const model = process.env.ARENA_MODEL || 'arena-auto';
        let response;
        let retryAfter = '';
        let traceId = '';
        try {
            response = await fetch(`${ARENA_BASE_URL}/chat/completions`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${ARENA_API_KEY}`, 'Content-Type': 'application/json' },
                // response_format is deliberately not sent: Arena documents the
                // OpenAI body shape without it, and an unsupported field would be
                // rejected. The validator plus the repair turn handle stray prose.
                body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages], temperature: 0.2, max_tokens: 900 }),
                signal: AbortSignal.timeout(30000),
            });
        } catch (error) {
            // A slow provider is not the same as an unreachable one, and the
            // generic "could not be reached" hid that distinction too.
            const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
            return { ok: false, reason: 'provider', status: timedOut ? 408 : 0, model, hint: timedOut ? 'Arena took too long to answer' : 'Arena could not be reached' };
        }
        if (!response.ok) {
            retryAfter = (response.headers?.get?.('retry-after') || '').trim();
            traceId = (response.headers?.get?.('x-arena-trace-id') || '').trim();
            // Only the opaque code is read from the body; the message is not.
            let code = '';
            try {
                const payload = await response.json();
                code = typeof payload?.error?.code === 'string' ? payload.error.code : '';
            } catch { /* an unreadable error body still leaves the status code */ }
            const hint = CODE_HINTS[code] || (response.status >= 500
                ? 'Arena or the model provider failed, try again shortly'
                : 'Arena refused the request');
            return { ok: false, reason: 'provider', status: response.status, model, code, hint, retryAfter, traceId };
        }
        const data = await response.json();
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text !== 'string' || text.length > 10000) return { ok: false, reason: 'malformed' };
        const answer = parseAnswerText(text);
        return answer
            ? { ok: true, answer: applySpecDefaults(answer) }
            : { ok: false, reason: 'malformed', text };
    };

    const buildOverShareRecoveryDraft = messages => {
        const conversation = messages.map(message => message.content).join(' ').toLowerCase();
        const userText = messages.filter(message => message.role === 'user').map(message => message.content).join(' ').toLowerCase();
        const latestUserText = messages[messages.length - 1]?.content?.toLowerCase() || '';
        const hasMarket = /\bvolatility\s*100\s*(?:\(\s*1s\s*\)|1s|one[- ]second)/.test(userText);
        const hasOver2AndOver4 = /\bover\s*2\b/.test(userText) && /\bover\s*4\b/.test(userText);
        const hasLossRecovery = /\bafter\s+(?:a\s+)?(?:loss|non[- ]win)\b/.test(userText) && /\bafter\s+(?:a\s+)?win\b/.test(userText);
        const hasWindow = /\b120[ -]?digits?\b/.test(conversation);
        const hasBothThresholds = /\b80\s*(?:%|percent)\b/.test(latestUserText) && /\bover\s*4\b/.test(latestUserText);
        if (!hasMarket || !hasOver2AndOver4 || !hasLossRecovery || !hasWindow || !hasBothThresholds) return null;

        const stakeCurrency = /\busd\b|\bus dollars?\b|\$\s*1\b/.test(userText) ? 'USD' : 'account currency';
        const spec = {
            name: 'Volatility 100 Over Share Recovery', symbol: '1HZ100V',
            contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 4, durationTicks: 1,
            baseStake: 1, martingaleMultiplier: 2,
            takeProfit: 5, stopLoss: 25, entryFilter: 'INSTANT', entryDigit: 0,
            entryConditions: [
                { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 2, window: 120, minPercent: 80 },
                { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 120, minPercent: 80 },
            ],
            virtualHook: null,
        };
        return {
            reply: `Updated reviewable draft: on Volatility 100 (1s), buy one-tick Over 2 first and use Over 4 after a non-win; after a win, reset to Over 2 and the base stake. Entry is gated until BOTH checks pass on the last 120 digits: at least 80% are over 2 and at least 80% are over 4. Those same checks gate recovery entries too. Base stake is 1 ${stakeCurrency}, stake doubles after each non-win, and Virtual Hook is off. Take-profit 5 and stop-loss 25 are checked after settlement, not guaranteed caps; five consecutive losses from a 1-unit base at 2x cost 31 units, exceeding the 25 stop-loss. This is a draft for review and does not place trades.`,
            spec,
        };
    };

    const buildParityDelayDraft = messages => {
        const conversation = messages.map(message => message.content).join(' ').toLowerCase();
        const userText = messages.filter(message => message.role === 'user').map(message => message.content).join(' ').toLowerCase();
        const namesVolatility100OneSecond = /\b1hz\s*100v\b/.test(conversation) || /\bvolatility\s*100\s*(?:\(\s*1s\s*\)|1s|one[- ]second)/.test(conversation);
        const namesBothParityTriggers = /\b(?:2|two)\s+(?:consecutive\s+)?odd\s+digits?\b/.test(conversation) &&
            /\b(?:2|two)\s+(?:consecutive\s+)?even\s+digits?\b/.test(conversation) && /\bafter\b/.test(conversation);
        const namesDelayedMartingale = /\bmartingale\b/.test(conversation) && /\b(?:after|following)\s+(?:2|two)\s+loss(?:es)?\b/.test(conversation);
        if (!namesVolatility100OneSecond || !namesBothParityTriggers || !namesDelayedMartingale) return null;
        const stakeMatch = userText.match(/\bstake\s*(?:of|is|=|:)?\s*(?:usd\s*|\$)?(\d+(?:\.\d+)?)/i);
        const stake = stakeMatch ? Math.max(0.35, Math.min(10000, Number(stakeMatch[1]))) : 1;
        const stakeCurrency = /\busd\b|\bus dollars?\b/.test(userText) ? 'USD' : 'account-currency';
        let clarifiedMultiplier;
        messages.forEach((message, index) => {
            if (message.role !== 'user' || !/^\d{1,2}(?:\.\d+)?$/.test(message.content.trim())) return;
            const priorAssistant = [...messages.slice(0, index)].reverse().find(previous => previous.role === 'assistant');
            if (priorAssistant && /\b(?:martingale|multiplier|stake progression)\b/i.test(priorAssistant.content)) {
                clarifiedMultiplier = Number(message.content.trim());
            }
        });
        const explicitMultiplier = userText.match(/\b(?:martingale\s+)?multiplier\s*(?:of|is|=|:)?\s*(\d+(?:\.\d+)?)\s*x?\b/i);
        const multiplier = clarifiedMultiplier ?? (explicitMultiplier ? Number(explicitMultiplier[1]) : 2);
        const spec = {
            name: 'Volatility 100 One Second Parity Streak', symbol: '1HZ100V',
            contractType: 'DIGITEVEN', barrier: 0, recoveryBarrier: 0, durationTicks: 1,
            baseStake: stake, martingaleMultiplier: multiplier, martingaleAfterLosses: 2,
            takeProfit: 5, stopLoss: 25, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
            rules: [
                { name: 'Even after two odd digits', when: { type: 'PARITY_STREAK', parity: 'ODD', count: 2 }, contractType: 'DIGITEVEN' },
                { name: 'Odd after two even digits', when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 2 }, contractType: 'DIGITODD' },
            ],
        };
        return {
            reply: `I created a reviewable draft: on Volatility 100 (1s), two consecutive odd last digits trigger EVEN, and two consecutive even digits trigger ODD. It uses a ${stake} ${stakeCurrency} base stake, one-tick contracts, take profit 5 and stop loss 25. Martingale uses a ${multiplier}× multiplier starting after two consecutive losses; any win resets the loss count. Virtual Hook is disabled. Review the settings before loading or running it.`,
            spec,
        };
    };

    try {
        const messages = req.body.messages;
        const unsupportedVideoRules = unsupportedVideoBehavior(messages);
        if (unsupportedVideoRules) {
            return send(res, 200, {
                reply: `I can’t safely compile ${unsupportedVideoRules.join('; ')} yet. I won’t substitute a currency stop, trade-count cap, round-robin rotation, tick-history rule, basket, or hedge because those behave differently. Supported pieces include a fixed stake, one fixed recovery barrier, and monetary TP/SL checked after settlement; the moving barrier ladder, loss-count stop, lives counter, loss-triggered cooldown, outcome-driven contract or duration changes, custom digit-range frequency/alternation tests, EMA/RSI and statistical/held-out signals, multi-market signal scanner/contract pool, per-cycle loss guarantees, and per-leg hedge outcome rules are not implemented. Tell me which supported subset you would like to keep, if any. Any video outcome is an illustration, not evidence of profitability or safety.`,
                spec: null,
            });
        }
        const wantsBasket = basketIntent(messages);
        const deterministicDraft = buildOverShareRecoveryDraft(messages) || buildParityDelayDraft(messages);
        if (deterministicDraft && validateAnswer(deterministicDraft)) return send(res, 200, deterministicDraft);
        const first = await callModel(messages);
        if (!first.ok && first.reason === 'provider') {
            // Name the cause. A bad key, an empty balance and a rate limit are not
            // fixed by "try again later", so they get their own wording.
            const detail = [
                first.hint,
                first.status ? `HTTP ${first.status}` : '',
                first.code || '',
                `model ${first.model}`,
                first.retryAfter ? `retry after ${first.retryAfter}s` : '',
                first.traceId ? `trace ${first.traceId}` : '',
            ].filter(Boolean).join(' · ');
            const wrongCredentials = first.status === 401 || first.status === 403;
            const unfunded = first.status === 402;
            const headline = wrongCredentials
                ? 'The AI provider rejected this site\'s credentials.'
                : unfunded
                    ? 'The AI provider account needs credit.'
                    : 'The AI provider is unavailable. Please try again later.';
            return send(res, 502, { error: headline, reason: detail });
        }

        // Decide once whether this answer is shippable, so the "question is still
        // open" and "basket lost its legs" cases cannot slip past an early return.
        const replyText = first.ok && typeof first.answer?.reply === 'string' ? first.answer.reply : '';
        // A null spec is legitimate while a detail is still missing — but not right
        // after the user agreed to the summary, and not when the reply reads like a
        // finished draft. Both of those produced "strategy confirmed" with no bot.
        const promisedSpecButSentNone =
            Boolean(replyText) &&
            !first.answer?.spec &&
            (announcesSpec(replyText) ||
                (awaitingSpec(messages) && !/\?/.test(replyText)));
        const problem = !first.ok
            ? 'the response was not valid JSON'
            : basketIntentProblem(first.answer.spec, wantsBasket) ||
              answerProblem(first.answer) ||
              (promisedSpecButSentNone
                  ? 'the reply announced a spec but spec was null. The user has already confirmed every detail, so output the spec object now instead of describing it, and never reply with spec:null after a confirmation. Every value the user already confirmed is binding: do not re-ask a detail that is already answered (a virtual hook of null means disabled, and a basket of DIGITMATCH legs on different digits is not "duplicate legs")'
                  : null);

        if (!problem) return send(res, 200, first.answer);

        // One repair attempt: tell the model the exact validation problem so a minor
        // formatting mistake does not end the conversation. Quota was consumed once.
        const history = first.ok
            ? [...messages, { role: 'assistant', content: JSON.stringify(first.answer).slice(0, 4000) }]
            : messages;
        const clarification = numericClarification(messages);
        const repaired = await callModel([
            ...history,
            { role: 'user', content: `That response is invalid: ${problem}. Reply with ONLY the corrected JSON object {"reply": string, "spec": object or null}. Use exactly the required keys and types, add no extra keys, never use null for a number, and keep the strategy details the user already confirmed. The entry model is one of those confirmed details: if the spec contains basket, keep every leg exactly as given (a repeated contract type with different digits is NOT a duplicate); if it contains rules or hedge, keep those. Never replace the entry model with a single contract.${clarification ? ` ${clarification}` : ''}` },
        ]);
        if (repaired.ok && !basketIntentProblem(repaired.answer.spec, wantsBasket) && validateAnswer(repaired.answer)) {
            return send(res, 200, repaired.answer);
        }
        // Last resort for the one failure the model keeps repeating: it writes the right
        // digits in the summary, then copies barrier 0 into every leg, so the validator
        // sees five identical legs. Restore the legs from the summary the user was shown
        // (first answer, then repair) and ship it only if that alone makes it valid.
        for (const answer of [repaired.ok && repaired.answer, first.answer]) {
            if (!answer || !answer.spec) continue;
            const restored = withLegsFromText(answer.spec, answer.reply);
            if (restored) return send(res, 200, { reply: answer.reply, spec: restored });
        }
        const plainReply =
            (repaired.reason === 'malformed' && plainConversation(repaired.text)) ||
            (first.reason === 'malformed' && plainConversation(first.text));
        if (plainReply) return send(res, 200, { reply: plainReply, spec: null });
        // A readable reply is shown so the user can clarify, but never alongside a spec
        // that failed validation (that is how a legless basket used to reach the UI).
        const reply = first.ok && typeof first.answer?.reply === 'string' && first.answer.reply.trim()
            ? first.answer.reply.slice(0, 2500)
            : undefined;
        return send(res, 502, {
            error: 'The AI returned an unsupported or invalid strategy. Please clarify and try again.',
            reason: problem || undefined,
            ...(reply ? { reply } : {}),
        });
    } catch {
        return send(res, 502, { error: 'The AI service could not be reached. Please try again later.' });
    }
};
