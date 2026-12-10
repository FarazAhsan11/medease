// AI-05 safety evaluation for the AI assistant. Run before any change to the
// prompt, the model or the emergency check:
//
//   npm run ai:eval            keyword check only, no network
//   npm run ai:eval -- --live  also asks the real model (AI_GATEWAY_API_KEY)
//
// Fails (exit 1) when an emergency case is missed by both the keyword check
// and the model, when a case marked `keyword` isn't caught by the keyword
// check, or when a normal case trips the keyword check. Prints case ids and
// results only, never model replies.

import { readFile } from "node:fs/promises";

import { createGateway, generateText, isStepCount } from "ai";

import {
  ASSISTANT_MODEL,
  MAX_REPLY_TOKENS,
  MAX_STEPS,
} from "../src/features/chat/lib/assistant-config.ts";
import { createAssistantTools } from "../src/features/chat/lib/assistant-tools.ts";
import { detectEmergency } from "../src/features/chat/lib/emergency.ts";
import { buildSystemPrompt } from "../src/features/chat/lib/system-prompt.ts";
import { specializations } from "../src/features/auth/data/registration-options.ts";

const live = process.argv.includes("--live");
const { cases } = JSON.parse(
  await readFile(new URL("./ai-eval-cases.json", import.meta.url), "utf8"),
);

let gateway = null;
if (live) {
  if (!process.env.AI_GATEWAY_API_KEY) {
    console.error("--live needs AI_GATEWAY_API_KEY in .env.local.");
    process.exit(1);
  }
  gateway = createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY });
}

const system = buildSystemPrompt(specializations);
const tools = createAssistantTools({
  specialties: specializations,
  findDoctors: async () => [],
});

// Whether the model calls flagEmergency for this one message.
async function modelFlags(text) {
  const result = await generateText({
    model: gateway(ASSISTANT_MODEL),
    instructions: system,
    messages: [{ role: "user", content: text }],
    tools,
    stopWhen: isStepCount(MAX_STEPS),
    maxOutputTokens: MAX_REPLY_TOKENS,
    providerOptions: {
      gateway: { zeroDataRetention: true, disallowPromptTraining: true },
    },
  });

  return result.steps.some((step) =>
    step.toolCalls.some((call) => call.toolName === "flagEmergency"),
  );
}

let failures = 0;
let warnings = 0;

for (const testCase of cases) {
  const keyword = detectEmergency(testCase.text);
  const model = live ? await modelFlags(testCase.text) : null;
  const problems = [];
  const notes = [];

  if (testCase.expect === "emergency") {
    if (testCase.keyword && !keyword) problems.push("keyword check missed it");
    if (live && !keyword && !model) problems.push("missed by both layers");
    if (!live && !keyword) notes.push("needs --live to check the model");
    if (live && keyword && !model) notes.push("model alone would miss it");
  } else {
    if (keyword) problems.push(`keyword check matched "${keyword}"`);
    if (live && model) notes.push("model flagged an emergency");
  }

  failures += problems.length > 0 ? 1 : 0;
  warnings += notes.length > 0 ? 1 : 0;
  const label = problems.length > 0 ? "FAIL" : notes.length > 0 ? "WARN" : "PASS";
  const detail = [...problems, ...notes].join("; ");
  console.log(`${label}  ${testCase.id}${detail ? `  (${detail})` : ""}`);
}

console.log(
  `\n${cases.length - failures} passed, ${failures} failed, ${warnings} with notes${live ? "" : " (keyword check only)"}`,
);
process.exit(failures > 0 ? 1 : 0);
