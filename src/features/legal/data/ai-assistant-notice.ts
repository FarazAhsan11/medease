import { siteConfig } from "@/config/site";

import type { LegalDocument } from "./legal-types";

const { name } = siteConfig;

// AI-04. Accepted once before the first chat; raising the version asks again.
export const aiAssistantNotice: LegalDocument = {
  slug: "ai-assistant-notice",
  title: "AI Assistant Notice",
  summary:
    "What the AI assistant is, what it can't do, and what happens to the messages you send it.",
  version: "1.0",
  updated: "10 December 2026",
  sections: [
    {
      title: "It is an AI, not a doctor",
      body: [
        `The ${name} assistant is a computer program. It gives general information about symptoms and suggests which kind of doctor to see. It does not diagnose, prescribe or replace a consultation, and it can be wrong.`,
        "Decisions about your health should be made with a doctor. If the assistant's suggestion doesn't feel right, book a doctor anyway.",
      ],
    },
    {
      title: "It is not for emergencies",
      body: [
        "If you or someone with you has chest pain, trouble breathing, signs of a stroke, heavy bleeding, a seizure, or thoughts of self-harm, call Rescue 1122 or Edhi 115, or go to the nearest hospital now. Don't wait for the assistant.",
      ],
    },
    {
      title: "Where your messages go",
      body: [
        [
          "Your messages are sent through Vercel's AI Gateway to Anthropic, which runs the AI model, in the United States.",
          "Both are used under zero data retention: they process your messages to write the reply and don't keep them or use them to train models.",
          `${name} doesn't store the conversation either. It stays in your browser tab and is gone when you start a new chat, reload or close the page.`,
          "We keep only a count of how many messages you send each day, to apply the daily limit, and technical details such as how long a reply took. Never what you wrote.",
        ],
        "Don't include names, phone numbers, ID card numbers or other details that identify you or someone else. The assistant doesn't need them.",
      ],
    },
    {
      title: "Limits",
      body: [
        "To keep the assistant available for everyone, there is a limit on messages per day and on how long one conversation can be. Start a new chat to continue a long conversation.",
      ],
    },
  ],
};
