import { z } from "zod";

import {
  MAX_CONVERSATION_LENGTH,
  MAX_CONVERSATION_MESSAGES,
  MAX_MESSAGE_LENGTH,
  MAX_REPLY_LENGTH,
} from "../lib/assistant-config";

// What the browser sends: the conversation so far, as the AI SDK's UI messages.
// Only text is read from it. Tool results and banners from earlier replies are
// dropped, so a forged one can't steer the model.
const partSchema = z.looseObject({
  type: z.string().max(64),
  text: z.string().max(8000).optional(),
});

const messageSchema = z.looseObject({
  role: z.enum(["user", "assistant"]),
  parts: z.array(partSchema).max(50),
});

export const chatRequestSchema = z.object({
  messages: z.array(messageSchema).min(1).max(MAX_CONVERSATION_MESSAGES),
});

export type ChatTurn = { role: "user" | "assistant"; text: string };

export type ChatRequestProblem = "invalid" | "too_long" | "conversation_full";

// The conversation as plain turns, or what's wrong with it.
export function readChatTurns(
  body: unknown,
): { turns: ChatTurn[] } | { problem: ChatRequestProblem } {
  if (
    body &&
    typeof body === "object" &&
    "messages" in body &&
    Array.isArray(body.messages) &&
    body.messages.length > MAX_CONVERSATION_MESSAGES
  ) {
    return { problem: "conversation_full" };
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) return { problem: "invalid" };

  const turns = parsed.data.messages
    .map((message) => ({
      role: message.role,
      text: message.parts
        .flatMap((part) =>
          part.type === "text" && part.text ? [part.text] : [],
        )
        .join("\n")
        .trim(),
    }))
    .filter((turn) => turn.text.length > 0);

  const last = turns.at(-1);
  if (!last || last.role !== "user") return { problem: "invalid" };
  if (last.text.length > MAX_MESSAGE_LENGTH) return { problem: "too_long" };

  // Earlier turns came from this page, so anything longer was forged; it
  // would only add to the cost of every call.
  const limit = (turn: ChatTurn) =>
    turn.role === "user" ? MAX_MESSAGE_LENGTH : MAX_REPLY_LENGTH;
  if (turns.some((turn) => turn.text.length > limit(turn))) {
    return { problem: "invalid" };
  }
  const total = turns.reduce((sum, turn) => sum + turn.text.length, 0);
  if (total > MAX_CONVERSATION_LENGTH) return { problem: "conversation_full" };

  return { turns };
}
