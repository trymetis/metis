import "server-only";
import { boolean, choice, decide, score, type TokenUsage } from "@tanstack/ai";

import { getDecision, isDecisionRefusal } from "@/services/decision";

import { type DecisionAnswer, OTHER_OPTION_TEXT, parseDecisionAnswer } from "./decision";
import { DECISION_OTHER_OPTION_ID, type DecisionQuestion } from "./schema";

function criterion(item: { name: string; description?: string }): string {
  return item.description ? `${item.name}: ${item.description}` : item.name;
}

function decisionQuestion(question: DecisionQuestion) {
  const { instructions } = question;
  switch (question.type) {
    case "boolean":
      return boolean({ instructions });
    case "choice":
      return choice({
        instructions,
        options: {
          ...Object.fromEntries(question.options.map((o) => [o.id, criterion(o)])),
          ...(question.other ? { [DECISION_OTHER_OPTION_ID]: OTHER_OPTION_TEXT } : {}),
        },
      });
    case "score":
      return score({ instructions, levels: question.levels.map(criterion) });
  }
}

export interface AskOutcome {
  model: string;
  usage?: TokenUsage;
  answers: Map<string, DecisionAnswer | null> | null;
}

export async function askDecision(
  questions: readonly DecisionQuestion[],
  state: object,
  signal?: AbortSignal,
): Promise<AskOutcome> {
  const { adapter } = getDecision();
  try {
    const { meta, ...answers } = await decide({
      adapter,
      state,
      questions: Object.fromEntries(
        questions.map((question) => [question.id, decisionQuestion(question)]),
      ),
      abortSignal: signal,
      debug: false,
    });
    const byId = new Map<string, unknown>(Object.entries(answers));
    return {
      model: meta.model,
      usage: meta.usage,
      answers: new Map(
        questions.map((question) => [question.id, parseDecisionAnswer(byId.get(question.id))]),
      ),
    };
  } catch (err) {
    if (isDecisionRefusal(err)) return { model: adapter.model, answers: null };
    throw err;
  }
}
