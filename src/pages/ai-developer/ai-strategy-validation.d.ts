import type { AIBasketLeg, AIBotHedge, AIBotSpec, AIEntryCondition, AIEntryRule } from '@/utils/ai-bot-xml-builder';
export type AIStrategy = Required<Pick<AIBotSpec, 'name' | 'symbol' | 'contractType' | 'barrier' | 'recoveryBarrier' | 'durationTicks' | 'baseStake' | 'martingaleMultiplier' | 'takeProfit' | 'stopLoss' | 'entryFilter' | 'entryDigit'>> & {
    virtualHook: { virtualLosses: number; virtualWins: number } | null;
    rules?: AIEntryRule[];
    entryConditions?: AIEntryCondition[];
    hedge?: AIBotHedge;
    basket?: AIBasketLeg[];
    marketRotation?: { everyTrades: number; markets: string[] };
    marketOutcomeRouting?: { onWin: string; onLoss: string };
    contractOutcomeRouting?: {
        onWin: { contractType: 'DIGITOVER' | 'DIGITUNDER'; barrier: number; stake: number };
        onLoss: { contractType: 'DIGITOVER' | 'DIGITUNDER'; barrier: number; stake: number };
    };
    stopAfterWins?: number;
    maxTrades?: number;
    martingaleAfterLosses?: number;
};
export function validateSpec(value: unknown): value is AIStrategy;
export function validateAnswer(value: unknown): value is { reply: string; spec: AIStrategy | null };
export function specProblem(value: unknown): string | null;
export function answerProblem(value: unknown): string | null;
export function sensitive(value: string): boolean;
