import { createUIMessageStream } from "ai";

import type { ChatUIMessage } from "./chat-message";

// AI-02. The reply when the server's check matches and the model can't be
// reached: the fixed banner (a data part the page draws) and one plain
// sentence, so the conversation history still reads as an answer.
export const EMERGENCY_REPLY_TEXT =
  "What you describe may need urgent care. Please call Rescue 1122 or Edhi 115, or go to the nearest hospital now. Don't wait for a reply here.";

export function emergencyReply() {
  return createUIMessageStream<ChatUIMessage>({
    execute: ({ writer }) => {
      writer.write({ type: "data-emergency", data: { source: "check" } });
      writer.write({ type: "text-start", id: "emergency" });
      writer.write({
        type: "text-delta",
        id: "emergency",
        delta: EMERGENCY_REPLY_TEXT,
      });
      writer.write({ type: "text-end", id: "emergency" });
    },
  });
}
