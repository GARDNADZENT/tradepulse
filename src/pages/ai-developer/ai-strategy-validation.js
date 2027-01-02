// Strict allowlist for the subset the existing XML compiler can faithfully express.
const symbols = ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100', 'JD10', 'JD50', 'JD100'];
const contracts = ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF', 'CALL', 'PUT'];
const digitContracts = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'];
const predictionContracts = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'];
const keys = ['name', 'symbol', 'contractType', 'barrier', 'recoveryBarrier', 'durationTicks', 'baseStake', 'martingaleMultiplier', 'takeProfit', 'stopLoss', 'entryFilter', 'entryDigit'];
const optionalKeys = ['martingaleAfterLosses'];
const ruleKeys = ['name', 'when', 'contractType', 'barrier'];
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const number = (n, min, max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const sensitive = text => /\b(?:sk-(?:or-v1-)?[a-zA-Z0-9_-]{16,}|pat_[a-zA-Z0-9_-]+|ory_ac_[a-zA-Z0-9_-]+)\b/i.test(text);
const safeName = name => typeof name === 'string' && /^[a-zA-Z0-9 _-]{1,60}$/.test(name);

// Entry conditions the compiler can express. Returns a reason string or null.
function conditionProblem(condition, depth = 0) {
    if (!condition || typeof condition !== 'object' || Array.isArray(condition)) return 'each entry condition must be an object';
    if (typeof condition.type !== 'string') return 'each entry condition needs a type';
    switch (condition.type) {
        case 'ALWAYS':
            return Object.keys(condition).length === 1 ? null : 'ALWAYS takes no other fields';
        case 'PARITY_STREAK':
            return condition.parity === 'EVEN' || condition.parity === 'ODD'
                ? integer(condition.count, 1, 20) ? null : 'PARITY_STREAK count must be an integer from 1 to 20'
                : 'PARITY_STREAK parity must be EVEN or ODD';
        case 'DIGIT_STREAK':
            if (!['LT', 'GT', 'LTE', 'GTE', 'EQ'].includes(condition.op)) return 'DIGIT_STREAK op must be LT, GT, LTE, GTE or EQ';
            if (!integer(condition.barrier, 0, 9)) return 'DIGIT_STREAK barrier must be an integer from 0 to 9';
            return integer(condition.count, 1, 20) ? null : 'DIGIT_STREAK count must be an integer from 1 to 20';
        case 'EXACT_DIGIT':
            return integer(condition.digit, 0, 9) ? null : 'EXACT_DIGIT digit must be an integer from 0 to 9';
        case 'PARITY_SHARE':
            if (condition.parity !== 'EVEN' && condition.parity !== 'ODD') return 'PARITY_SHARE parity must be EVEN or ODD';
            if (!integer(condition.window, 5, 1000)) return 'PARITY_SHARE window must be an integer from 5 to 1000';
            return integer(condition.minPercent, 1, 100) ? null : 'PARITY_SHARE minPercent must be an integer from 1 to 100';
        case 'OVER_UNDER_SHARE':
            if (condition.direction !== 'OVER' && condition.direction !== 'UNDER') return 'OVER_UNDER_SHARE direction must be OVER or UNDER';
            if (!integer(condition.barrier, 0, 9)) return 'OVER_UNDER_SHARE barrier must be an integer from 0 to 9';
            if (!integer(condition.window, 5, 1000)) return 'OVER_UNDER_SHARE window must be an integer from 5 to 1000';
            return integer(condition.minPercent, 1, 100) ? null : 'OVER_UNDER_SHARE minPercent must be an integer from 1 to 100';
        case 'TICK_RUN':
            if (condition.direction !== 'RISE' && condition.direction !== 'FALL') return 'TICK_RUN direction must be RISE or FALL';
            return integer(condition.count, 1, 20) ? null : 'TICK_RUN count must be an integer from 1 to 20';
        case 'ALL':
        case 'ANY': {
            if (depth > 1) return 'nested ALL/ANY groups are limited to two levels';
            if (!Array.isArray(condition.of) || condition.of.length < 2 || condition.of.length > 5)
                return `${condition.type} needs an "of" array of 2 to 5 conditions`;
            if (Object.keys(condition).length !== 2) return `${condition.type} accepts only type and of`;
            for (const child of condition.of) {
                const problem = conditionProblem(child, depth + 1);
                if (problem) return problem;
            }
            return null;
        }
        default:
            return `unsupported entry condition type "${condition.type}"`;
    }
}

function rulesProblem(rules) {
    if (!Array.isArray(rules)) return 'rules must be an array';
    if (rules.length < 1 || rules.length > 12) return 'rules must contain between 1 and 12 rules';
    for (const [index, rule] of rules.entries()) {
        if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return `rule ${index + 1} must be an object`;
        for (const key of Object.keys(rule)) {
            if (!ruleKeys.includes(key)) return `rule ${index + 1} has unexpected key "${key}"`;
        }
        for (const key of ['name', 'when', 'contractType']) {
            if (!(key in rule)) return `rule ${index + 1} is missing "${key}"`;
        }
        if (!safeName(rule.name)) return `rule ${index + 1} name must be 1-60 characters using letters, digits, spaces, underscore or hyphen`;
        const conditionIssue = conditionProblem(rule.when);
        if (conditionIssue) return `rule ${index + 1}: ${conditionIssue}`;
        if (!contracts.includes(rule.contractType)) return `rule ${index + 1} contractType is not supported`;
        if (rule.contractType === 'DIGITOVER' && !integer(rule.barrier, 0, 8)) return `rule ${index + 1} DIGITOVER barrier must be 0 to 8`;
        if (rule.contractType === 'DIGITUNDER' && !integer(rule.barrier, 1, 9)) return `rule ${index + 1} DIGITUNDER barrier must be 1 to 9`;
        if (predictionContracts.includes(rule.contractType) && !integer(rule.barrier, 0, 9)) return `rule ${index + 1} needs a barrier from 0 to 9`;
    }
    return null;
}

// Returns a short, model-facing reason the spec is invalid, or null when valid.
// Used by the server to request one corrected response instead of failing the chat.
function specProblem(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return 'spec must be an object or null';
    for (const k of keys) if (!(k in s)) return `spec is missing required key "${k}"`;
    if (!Object.prototype.hasOwnProperty.call(s, 'virtualHook')) return 'spec is missing required key "virtualHook"';
    for (const k of Object.keys(s)) if (!keys.includes(k) && !optionalKeys.includes(k) && k !== 'virtualHook' && k !== 'rules' && k !== 'entryConditions' && k !== 'hedge' && k !== 'marketRotation' && k !== 'marketOutcomeRouting' && k !== 'contractOutcomeRouting' && k !== 'stopAfterWins' && k !== 'maxTrades' && k !== 'basket') return `spec has unexpected key "${k}"`;
    if (s.martingaleAfterLosses !== undefined && !integer(s.martingaleAfterLosses, 1, 10)) return 'martingaleAfterLosses must be an integer from 1 to 10';
    if (!safeName(s.name)) return 'name must be 1-60 characters using only letters, digits, spaces, underscore or hyphen (no parentheses, punctuation or currency symbols)';
    if (!symbols.includes(s.symbol)) return `symbol must be one of: ${symbols.join(', ')}`;
    if (!contracts.includes(s.contractType)) return 'contractType is not supported';
    if (!integer(s.barrier, 0, 9) || !integer(s.recoveryBarrier, 0, 9)) return 'barrier and recoveryBarrier must be integers from 0 to 9';
    if (!integer(s.durationTicks, 1, 10)) return 'durationTicks must be an integer from 1 to 10';
    if (!number(s.baseStake, 0.35, 10000)) return 'baseStake must be a number from 0.35 to 10000';
    if (!number(s.martingaleMultiplier, 1, 20)) return 'martingaleMultiplier must be a number from 1 to 20';
    if (!number(s.takeProfit, 0.5, 100000)) return 'takeProfit must be a number from 0.5 to 100000';
    if (!number(s.stopLoss, 1, 100000)) return 'stopLoss must be a number from 1 to 100000';
    if (!['INSTANT', 'EXACT_DIGIT'].includes(s.entryFilter)) return 'entryFilter must be INSTANT or EXACT_DIGIT';
    if (!integer(s.entryDigit, 0, 9)) return 'entryDigit must be an integer from 0 to 9 (use the number 0 for INSTANT, never null)';
    if (s.entryConditions !== undefined) {
        if (!Array.isArray(s.entryConditions)) return 'entryConditions must be an array of 1-5 conditions';
        if (s.entryConditions.length < 1 || s.entryConditions.length > 5) return 'entryConditions must contain between 1 and 5 conditions';
        for (const [index, condition] of s.entryConditions.entries()) {
            const issue = conditionProblem(condition);
            if (issue) return `entry condition ${index + 1}: ${issue}`;
        }
        if (s.entryFilter !== 'INSTANT' || s.entryDigit !== 0) return 'entryConditions require entryFilter INSTANT and entryDigit 0';
        if (s.rules !== undefined || s.hedge !== undefined || s.basket !== undefined || s.marketRotation !== undefined || s.marketOutcomeRouting !== undefined)
            return 'entryConditions can only be combined with a single-contract strategy';
    }

    if (s.contractOutcomeRouting !== undefined) {
        const routing = s.contractOutcomeRouting;
        if (!routing || typeof routing !== 'object' || Array.isArray(routing) || Object.keys(routing).length !== 2 || !routing.onWin || !routing.onLoss)
            return 'contractOutcomeRouting must contain exactly onWin and onLoss route objects';
        for (const [outcome, route] of Object.entries(routing)) {
            if (!route || typeof route !== 'object' || Array.isArray(route) || Object.keys(route).length !== 3 ||
                !['contractType', 'barrier', 'stake'].every(key => key in route))
                return `contractOutcomeRouting ${outcome} must contain exactly contractType, barrier and stake`;
            if (!['DIGITOVER', 'DIGITUNDER'].includes(route.contractType)) return `contractOutcomeRouting ${outcome} contractType must be DIGITOVER or DIGITUNDER`;
            if (route.contractType === 'DIGITOVER' && !integer(route.barrier, 0, 8)) return `contractOutcomeRouting ${outcome} Over barrier must be 0 to 8`;
            if (route.contractType === 'DIGITUNDER' && !integer(route.barrier, 1, 9)) return `contractOutcomeRouting ${outcome} Under barrier must be 1 to 9`;
            if (!number(route.stake, 0.35, 10000)) return `contractOutcomeRouting ${outcome} stake must be from 0.35 to 10000`;
        }
        if (s.contractType !== 'DIGITOVER' && s.contractType !== 'DIGITUNDER') return 'contractOutcomeRouting requires a top-level Over or Under contract';
        if (s.entryFilter !== 'INSTANT' || s.entryDigit !== 0) return 'contractOutcomeRouting requires INSTANT entry and entryDigit 0';
        if (s.virtualHook !== null) return 'contractOutcomeRouting requires virtualHook null and routes only real settled results';
        if (s.rules !== undefined || s.hedge !== undefined || s.basket !== undefined || s.entryConditions !== undefined || s.marketRotation !== undefined || s.marketOutcomeRouting !== undefined)
            return 'contractOutcomeRouting supports one single-contract strategy and cannot be combined with other entry or market routing modes';
        if (s.martingaleMultiplier !== 1) return 'contractOutcomeRouting uses explicit per-outcome stakes; set martingaleMultiplier to 1';
    }
    if (s.stopAfterWins !== undefined) {
        if (!integer(s.stopAfterWins, 1, 100)) return 'stopAfterWins must be an integer from 1 to 100';
        if (s.contractOutcomeRouting === undefined) return 'stopAfterWins is supported only with contractOutcomeRouting';
    }

    if (s.marketRotation !== undefined) {
        const rotation = s.marketRotation;
        if (!rotation || typeof rotation !== 'object' || Array.isArray(rotation)) return 'marketRotation must be an object or omitted';
        for (const key of Object.keys(rotation)) {
            if (!['everyTrades', 'markets'].includes(key)) return `marketRotation has unexpected key "${key}"`;
        }
        if (!Array.isArray(rotation.markets)) return 'marketRotation markets must be an array of symbols';
        if (rotation.markets.length < 2 || rotation.markets.length > 12) return 'marketRotation markets must list between 2 and 12 markets';
        if (new Set(rotation.markets).size !== rotation.markets.length) return 'marketRotation markets must not repeat';
        for (const market of rotation.markets) {
            if (!symbols.includes(market)) return `marketRotation market "${market}" is not supported`;
        }
        if (rotation.markets[0] !== s.symbol) return 'marketRotation markets must start with the strategy symbol';
        if (!integer(rotation.everyTrades, 1, 100)) return 'marketRotation everyTrades must be an integer from 1 to 100';
        if (s.rules !== undefined) return 'marketRotation cannot be combined with rules because rules read the tick history of one market';
        if (s.entryFilter !== 'INSTANT' || s.entryDigit !== 0) return 'marketRotation requires entryFilter INSTANT and entryDigit 0';
    }

    if (s.marketOutcomeRouting !== undefined) {
        const routing = s.marketOutcomeRouting;
        if (!routing || typeof routing !== 'object' || Array.isArray(routing)) return 'marketOutcomeRouting must be an object or omitted';
        for (const key of Object.keys(routing)) {
            if (!['onWin', 'onLoss'].includes(key)) return `marketOutcomeRouting has unexpected key "${key}"`;
        }
        if (!symbols.includes(routing.onWin) || !symbols.includes(routing.onLoss)) return 'marketOutcomeRouting onWin and onLoss must be supported market symbols';
        if (routing.onWin === routing.onLoss) return 'marketOutcomeRouting onWin and onLoss must be different markets';
        if (s.marketRotation !== undefined) return 'marketOutcomeRouting cannot be combined with marketRotation';
        if (s.rules !== undefined || s.hedge !== undefined || s.basket !== undefined) return 'marketOutcomeRouting supports a single-contract strategy only';
        if (s.virtualHook !== null) return 'marketOutcomeRouting requires virtualHook to be null because it routes on real settled outcomes';
        if (s.entryFilter !== 'INSTANT' || s.entryDigit !== 0) return 'marketOutcomeRouting requires entryFilter INSTANT and entryDigit 0';
    }

    if (s.maxTrades !== undefined) {
        if (!integer(s.maxTrades, 1, 1000)) return 'maxTrades must be an integer from 1 to 1000';
        if (s.rules !== undefined || s.hedge !== undefined || s.basket !== undefined) return 'maxTrades currently counts single contracts and cannot be combined with rules, hedge or basket';
    }

    const legCategory = ct => (ct === 'CALL' || ct === 'PUT' ? 'callput' : 'digit');
    if (s.hedge !== undefined) {
        const hedge = s.hedge;
        if (!hedge || typeof hedge !== 'object' || Array.isArray(hedge)) return 'hedge must be an object or omitted';
        for (const key of Object.keys(hedge)) {
            if (!['secondContractType', 'secondBarrier'].includes(key)) return `hedge has unexpected key "${key}"`;
        }
        if (!('secondContractType' in hedge)) return 'hedge is missing secondContractType';
        if (!contracts.includes(hedge.secondContractType)) return 'hedge secondContractType is not supported';
        if (legCategory(hedge.secondContractType) !== legCategory(s.contractType))
            return 'hedge legs must share a contract category: both digit contracts or both Rise/Fall';
        if (predictionContracts.includes(hedge.secondContractType)) {
            if (!integer(hedge.secondBarrier, 0, 9)) return 'hedge secondBarrier must be an integer from 0 to 9 for a prediction contract';
            if (hedge.secondContractType === 'DIGITOVER' && hedge.secondBarrier > 8) return 'hedge DIGITOVER secondBarrier must be from 0 to 8';
            if (hedge.secondContractType === 'DIGITUNDER' && hedge.secondBarrier < 1) return 'hedge DIGITUNDER secondBarrier must be from 1 to 9';
        } else if (hedge.secondBarrier !== undefined && hedge.secondBarrier !== 0) {
            return 'hedge secondBarrier must be omitted or 0 when the second leg has no prediction';
        }
        if (s.rules !== undefined) return 'hedge and rules cannot be combined; use one entry model';
        if (s.recoveryBarrier !== s.barrier) return 'with hedge, recoveryBarrier must equal barrier because both leg predictions are explicit';
    }

    if (s.basket !== undefined) {
        const legs = s.basket;
        if (!Array.isArray(legs)) return 'basket must be an array of legs or omitted';
        if (legs.length < 2) return 'basket must contain at least 2 legs';
        if (legs.length > 5) return 'basket may contain at most 5 legs; a cycle trades at most five contracts';
        const seen = new Set();
        for (const [index, leg] of legs.entries()) {
            if (!leg || typeof leg !== 'object' || Array.isArray(leg)) return `basket leg ${index + 1} must be an object`;
            for (const key of Object.keys(leg)) {
                if (!['contractType', 'barrier'].includes(key)) return `basket leg ${index + 1} has unexpected key "${key}"`;
            }
            if (!['DIGITMATCH', 'DIGITDIFF'].includes(leg.contractType))
                return `basket leg ${index + 1} contractType must be DIGITMATCH or DIGITDIFF`;
            if (!integer(leg.barrier, 0, 9)) return `basket leg ${index + 1} barrier must be an integer from 0 to 9`;
            const identity = `${leg.contractType}:${leg.barrier}`;
            if (seen.has(identity)) return `basket leg ${index + 1} repeats ${leg.contractType} ${leg.barrier}`;
            seen.add(identity);
        }
        if (s.rules !== undefined) return 'basket and rules cannot be combined; use one entry model';
        if (s.hedge !== undefined) return 'basket and hedge cannot be combined; a basket is already multi-leg';
        if (s.barrier !== 0 || s.recoveryBarrier !== 0) return 'with a basket, barrier and recoveryBarrier must be 0 because every leg carries its own digit';
        if (s.contractType !== 'DIGITMATCH' && s.contractType !== 'DIGITDIFF')
            return 'with a basket, contractType must be DIGITMATCH (or DIGITDIFF) to match the leg contract type';
        if (s.entryFilter !== 'INSTANT' || s.entryDigit !== 0)
            return 'with a basket, entryFilter must be INSTANT and entryDigit 0 because every signal buys the basket';
        if (s.durationTicks !== 1) return 'basket legs are one-tick digit contracts, so durationTicks must be 1';
        if (s.virtualHook !== null) return 'the virtual hook is not supported with a basket; remove it and ask the user to enable it in the bot panel';
    }

    if (s.rules !== undefined) {
        const issue = rulesProblem(s.rules);
        if (issue) return issue;
        // With rules, the top-level contract is only the trade-definition header and
        // must match the first rule so the review panel and the buy header cannot disagree.
        if (s.contractType !== s.rules[0].contractType) return 'when rules are used, contractType must equal the first rule contractType';
        if ((s.rules[0].barrier ?? 0) !== s.barrier) return 'when rules are used, barrier must equal the first rule barrier (use 0 for even/odd, rise/fall)';
        if (s.entryFilter !== 'INSTANT' || s.entryDigit !== 0) return 'when rules are used, entryFilter must be INSTANT and entryDigit must be 0';
        if (s.recoveryBarrier !== s.barrier) return 'when rules are used, recoveryBarrier must equal barrier because rule barriers do not change after a loss';
        if (s.rules.every(rule => rule.contractType === 'DIGITEVEN' || rule.contractType === 'DIGITODD')) {
            if (!integer(s.barrier, 0, 9)) return 'barrier must be 0 for even/odd rules';
        }
    } else {
        if (s.contractType === 'DIGITOVER' && (s.barrier > 8 || s.recoveryBarrier > 8)) return 'DIGITOVER barrier and recoveryBarrier must be from 0 to 8';
        if (s.contractType === 'DIGITUNDER' && (s.barrier < 1 || s.recoveryBarrier < 1)) return 'DIGITUNDER barrier and recoveryBarrier must be from 1 to 9';
        // Only the contract types with prediction can change prediction after a loss.
        if (!predictionContracts.includes(s.contractType) && (s.barrier !== 0 || s.recoveryBarrier !== 0)) return 'barrier and recoveryBarrier must be 0 for this contract type';
    }

    if (s.virtualHook !== null) {
        const vh = s.virtualHook;
        if (!vh || typeof vh !== 'object' || Array.isArray(vh)) return 'virtualHook must be null or an object with virtualLosses and virtualWins';
        if (Object.keys(vh).length !== 2 || !('virtualLosses' in vh) || !('virtualWins' in vh)) return 'virtualHook must contain exactly virtualLosses and virtualWins, with no other keys';
        if (!integer(vh.virtualLosses, 1, 10) || !integer(vh.virtualWins, 1, 10)) return 'virtualHook virtualLosses and virtualWins must be integers from 1 to 10';
        if (s.hedge !== undefined) {
            const legs = [s.contractType, s.hedge.secondContractType];
            const callPutPair = legs.every(ct => ct === 'CALL' || ct === 'PUT');
            const digitPair = legs.every(ct => digitContracts.includes(ct));
            if (callPutPair) return null; // tick duration 1-10 already validated above
            if (!digitPair || s.durationTicks !== 1) return 'virtualHook supports Rise/Fall pairs at any tick duration, or digit pairs with one tick';
            return null;
        }
        if (s.durationTicks !== 1) return 'virtualHook requires a one-tick contract';
        if (s.rules !== undefined) {
            if (!s.rules.every(rule => digitContracts.includes(rule.contractType))) return 'virtualHook requires that every rule buys a digit contract';
        } else if (!digitContracts.includes(s.contractType)) {
            return 'virtualHook requires a one-tick digit contract';
        }
    }
    return null;
}

function answerProblem(answer) {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return 'the response must be a JSON object with reply and spec';
    if (Object.keys(answer).length !== 2 || !('reply' in answer) || !('spec' in answer)) return 'the response must contain exactly the keys "reply" and "spec"';
    if (typeof answer.reply !== 'string' || !answer.reply.trim() || answer.reply.length > 2500) return 'reply must be a non-empty string of at most 2500 characters';
    if (sensitive(answer.reply)) return 'reply must not contain credentials';
    if (answer.spec !== null) return specProblem(answer.spec);
    return null;
}

/**
 * A conversation asked for more than one digit (a "basket") when the user's own
 * words mention several digits or a leg count. Specs are otherwise independent of
 * the chat, so this can only be applied at the endpoint, never in the UI type guard.
 */
const BASKET_INTENT = new RegExp(
    [
        // "5 legs", "five-leg basket"
        '\\b\\d+\\s*[- ]?\\s*legs?\\b',
        // "basket"
        '\\bbasket\\b',
        // A count alone is not a basket: "120 digits" commonly describes a lookback/filter window.
        // Require selection/trading language or an explicit at-once/together request.
        '\\b(?:\\d+|two|three|four|five)\\s+selected\\s+digits?\\b',
        '\\b(?:trade|select|choose|play|match|want|need)\\s+(?:\\d+|two|three|four|five)\\s+(?:selected\\s+)?digits?\\b',
        '\\b(?:\\d+|two|three|four|five)\\s+(?:selected\\s+)?digits?\\s+(?:at\\s+once|together|simultaneously)\\b',
        // "digits 1,2,3,4,5" / "digits: 1 2 3 4 5" / "match 1,2,3"
        '\\b(?:digits?|matches?|matching)\\s*(?:on|for|of|:|=)?\\s*(?:\\d\\s*[,/+&-]\\s*){1,}',
        // "match 1 2 3 4 5" (space separated, at least three numbers)
        '\\b(?:match|matches|matching)\\s+(?:\\d\\s+){2,}\\d\\b',
    ].join('|'),
    'i'
);
const basketIntent = messages =>
    Array.isArray(messages) &&
    messages.some(
        message => message && message.role === 'user' && typeof message.content === 'string' && BASKET_INTENT.test(message.content)
    );

/**
 * A basket draft must carry its legs. Dropping them turns the user's five selected
 * digits into a single DIGITMATCH on barrier 0, which is a valid but different bot,
 * so the endpoint asks the model to repair instead of returning it.
 */
const basketIntentProblem = (spec, wanted) => {
    if (!wanted || !spec) return null;
    if (spec.basket !== undefined || spec.rules !== undefined || spec.hedge !== undefined) return null;
    return 'the conversation asked for several selected digits, so spec.basket must list 2-5 legs as {\"contractType\":\"DIGITMATCH\" or \"DIGITDIFF\",\"barrier\":0-9}; do not drop the basket and do not return a single-contract spec';
};

/**
 * The user has just agreed to a summary. After that point a null spec is no longer
 * a legitimate "I still need a detail" answer: the model has everything it asked
 * for, so it must emit the draft. Without this, "yes" followed by
 * "Your strategy is confirmed" with spec:null ended the conversation with no bot.
 */
const confirms = message => {
    if (!message || message.role !== 'user' || typeof message.content !== 'string') return false;
    const text = message.content.trim().toLowerCase().replace(/[.!]+$/, '');
    return /^(?:yes|yep|yeah|yup|ok|okay|sure|correct|confirm(?:ed)?|looks good|that'?s (?:right|correct|it)|please (?:do|go ahead|proceed)|go ahead|proceed|do it|perfect|fine|agreed?|lgtm)$/.test(text);
};
const awaitingSpec = messages =>
    Array.isArray(messages) && messages.length > 0 && confirms(messages[messages.length - 1]);

/**
 * A reply that reads like a finished draft but ships spec:null. Matches both the
 * "Here is the final spec" promise and the "your strategy is confirmed" form.
 */
const announcesSpec = reply =>
    typeof reply === 'string' &&
    /\b(?:here(?:'s| is) (?:the|your)|the (?:final )?spec|(?:strategy|bot|draft|spec) (?:is )?(?:ready|confirmed|complete)|confirmed[.:]?\s*(?:here|the spec)|is confirmed)\b/i.test(reply) ||
    /^\s*(?:confirmed|done|ready|finali[sz]ed)\b/i.test(reply);

/**
 * Legs named in a summary, e.g. "Legs: DIGITMATCH (1), DIGITMATCH (2), DIGITMATCH (3)".
 * The model reliably writes the right digits as prose and then copies the top-level
 * barrier (0) into every leg, which the validator correctly rejects as duplicates.
 * A summary the user is looking at is the authoritative list, so the endpoint can
 * restore the legs from it instead of failing the turn.
 */
const legsFromText = text => {
    if (typeof text !== 'string') return null;
    const legs = [];
    const pattern = /\b(DIGITMATCH|DIGITDIFF|MATCH(?:ES)?|DIFFERS?)\b\s*(?:\(|:|\bNO\.?)?\s*(\d)\b/gi;
    let match;
    while ((match = pattern.exec(text)) !== null) {
        const kind = /^DIGITMATCH|^MATCH/i.test(match[1]) ? 'DIGITMATCH' : 'DIGITDIFF';
        const barrier = Number(match[2]);
        if (!Number.isInteger(barrier) || barrier < 0 || barrier > 9) continue;
        legs.push({ contractType: kind, barrier });
    }
    if (legs.length < 2 || legs.length > 5) return null;
    if (legs.some(leg => leg.contractType !== legs[0].contractType)) return null;
    if (new Set(legs.map(leg => leg.barrier)).size !== legs.length) return null;
    return legs;
};

/**
 * The same spec with its legs restored from the summary, but only when that turns an
 * otherwise-invalid draft into a valid one. Nothing else in the spec is touched, so a
 * draft that is wrong for any other reason is still rejected.
 */
const withLegsFromText = (spec, text) => {
    const legs = legsFromText(text);
    if (!legs || !spec || typeof spec !== 'object') return null;
    const candidate = { ...spec, basket: legs };
    return specProblem(candidate) === null ? candidate : null;
};

const validateSpec = s => specProblem(s) === null;
const validateAnswer = a => answerProblem(a) === null;

module.exports = { validateSpec, validateAnswer, specProblem, answerProblem, sensitive, basketIntent, basketIntentProblem, awaitingSpec, announcesSpec, confirms, legsFromText, withLegsFromText };
