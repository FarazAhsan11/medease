import type { InferUITools, UIMessage } from "ai";

import type { AssistantTools } from "./assistant-tools";

// The messages the chat route streams and the page shows. `emergency` is the
// server's own banner (AI-02), sent without calling the model.
export type ChatDataParts = {
  emergency: { source: "check" };
};

export type ChatUIMessage = UIMessage<
  never,
  ChatDataParts,
  InferUITools<AssistantTools>
>;

// Errors the route answers with, as { error: code }, and what the page says.
export const chatErrorMessages = {
  signed_out: "Your session has ended. Log in again to keep chatting.",
  forbidden: "The assistant is for patients.",
  second_factor: "Confirm your sign-in with your authenticator app first.",
  consent: "Please review and accept our updated documents first.",
  notice_required: "Please read and accept the AI assistant notice first.",
  invalid: "That message couldn't be sent. Start a new chat and try again.",
  too_long: "That message is too long. Please keep it shorter.",
  conversation_full:
    "This conversation has reached its length limit. Start a new chat to continue.",
  rate_limited_hour:
    "You've sent a lot of messages in the last hour. Please wait a while before sending more.",
  rate_limited_day:
    "You've reached today's limit for the assistant. You can book a doctor any time.",
  unavailable:
    "The assistant isn't available right now. Please try again later, or book a doctor.",
} as const;

export type ChatErrorCode = keyof typeof chatErrorMessages;

const fallbackMessage = chatErrorMessages.unavailable;

// The transport throws with the response body as the message.
export function chatErrorMessage(error: Error | undefined) {
  if (!error) return null;

  try {
    const { error: code } = JSON.parse(error.message) as { error?: string };
    if (code && code in chatErrorMessages) {
      return chatErrorMessages[code as ChatErrorCode];
    }
  } catch {
    // Not one of ours: a network failure or a stream that broke off.
  }

  return fallbackMessage;
}
