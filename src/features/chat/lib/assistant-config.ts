// The AI assistant's model and limits, in one place. Changing the model or the
// prompt means running `npm run ai:eval` first (AI-05). No imports, so the
// evaluation script loads this exact file.

// AI Gateway model ids. The fallback answers if the main model is down.
export const ASSISTANT_MODEL = "anthropic/claude-sonnet-5.5";
export const ASSISTANT_FALLBACK_MODELS = ["anthropic/claude-haiku-5.5"];

// AI-03. A conversation is capped so a long one can't grow the cost of every
// reply; the patient starts a new chat to go on.
export const MAX_CONVERSATION_MESSAGES = 30;
export const MAX_MESSAGE_LENGTH = 1000;
// What one reply can reach (MAX_REPLY_TOKENS), with room to spare, and the
// whole conversation: longer histories can only be forged.
export const MAX_REPLY_LENGTH = 5000;
export const MAX_CONVERSATION_LENGTH = 40_000;
export const MAX_REPLY_TOKENS = 700;
// Tool calls and the reply after them, per message.
export const MAX_STEPS = 3;
// How many doctors a suggestion shows.
export const SUGGESTED_DOCTORS = 3;
