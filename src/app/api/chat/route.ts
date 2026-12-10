import {
  createGateway,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
} from "ai";
import { NextResponse } from "next/server";

import { specializations } from "@/features/auth/data/registration-options";
import {
  ASSISTANT_FALLBACK_MODELS,
  ASSISTANT_MODEL,
  MAX_REPLY_TOKENS,
  MAX_STEPS,
  SUGGESTED_DOCTORS,
} from "@/features/chat/lib/assistant-config";
import { createAssistantTools } from "@/features/chat/lib/assistant-tools";
import {
  type ChatErrorCode,
  type ChatUIMessage,
} from "@/features/chat/lib/chat-message";
import { detectEmergency } from "@/features/chat/lib/emergency";
import { emergencyReply } from "@/features/chat/lib/emergency-reply";
import { buildSystemPrompt } from "@/features/chat/lib/system-prompt";
import { readChatTurns } from "@/features/chat/schemas/chat-request";
import { hasAcceptedAiNotice } from "@/features/consent/data/consents";
import { findDoctorsBySpecialty } from "@/features/doctors/data/doctor-directory";
import { checkRole } from "@/lib/auth/session";
import { getAiGatewayKey, isAiGatewayConfigured } from "@/lib/env.server";
import { isRateLimited, rateLimits } from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

// Far above the longest allowed conversation.
const MAX_BODY_BYTES = 256 * 1024;

const systemPrompt = buildSystemPrompt(specializations);

const roleCheckErrors = {
  signed_out: { code: "signed_out", status: 401 },
  wrong_role: { code: "forbidden", status: 403 },
  second_factor: { code: "second_factor", status: 403 },
  consent: { code: "consent", status: 403 },
} as const;

const fail = (code: ChatErrorCode, status: number) =>
  NextResponse.json({ error: code }, { status });

// AI-05: metadata only. Never the messages, the reply or the tools' inputs.
function logChat(details: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "ai_chat", ...details }));
}

// AI-01 to AI-04. Patients only, after the AI notice. The conversation isn't
// stored: it arrives whole with each message and goes to the model through the
// AI Gateway with zero data retention.
export async function POST(request: Request) {
  const started = Date.now();

  const check = await checkRole("patient");
  if (!check.ok) {
    const { code, status } = roleCheckErrors[check.reason];
    return fail(code, status);
  }
  if (!(await hasAcceptedAiNotice())) return fail("notice_required", 403);

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return fail("invalid", 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail("invalid", 413);

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("invalid", 400);
  }
  const read = readChatTurns(body);
  if ("problem" in read) return fail(read.problem, 400);
  const { turns } = read;

  // AI-03. Counted before the model runs, emergencies included, so a script
  // can't use them to get round the caps.
  const userId = check.user.id;
  if (await isRateLimited(rateLimits.aiMessageHour, userId)) {
    return fail("rate_limited_hour", 429);
  }
  if (await isRateLimited(rateLimits.aiMessageDay, userId)) {
    return fail("rate_limited_day", 429);
  }

  // AI-02. Decided here, never left to the model: a match always shows the
  // fixed banner first. The model still answers after it, so someone who
  // mentions a past stroke or a controlled seizure isn't stuck.
  const emergency = detectEmergency(turns.at(-1)!.text);
  if (emergency) {
    logChat({ emergency: "check", kind: emergency, ms: Date.now() - started });
  }

  if (!isAiGatewayConfigured()) {
    if (emergency) {
      return createUIMessageStreamResponse({ stream: emergencyReply() });
    }
    return fail("unavailable", 503);
  }

  // Made now, inside the request: the tool runs while the reply streams.
  const supabase = await createClient();
  const gateway = createGateway({ apiKey: getAiGatewayKey() ?? undefined });
  const tools = createAssistantTools({
    specialties: specializations,
    findDoctors: (specialty) =>
      findDoctorsBySpecialty(specialty, SUGGESTED_DOCTORS, supabase),
  });

  const result = streamText({
    model: gateway(ASSISTANT_MODEL),
    instructions: systemPrompt,
    messages: turns.map((turn) => ({ role: turn.role, content: turn.text })),
    tools,
    stopWhen: isStepCount(MAX_STEPS),
    maxOutputTokens: MAX_REPLY_TOKENS,
    abortSignal: request.signal,
    providerOptions: {
      // Requests fail rather than reach a provider that keeps or trains on
      // what patients write (AI-04).
      gateway: {
        zeroDataRetention: true,
        disallowPromptTraining: true,
        models: ASSISTANT_FALLBACK_MODELS,
      },
    },
    onError: ({ error }) => {
      logChat({
        error: error instanceof Error ? error.name : "unknown",
        ms: Date.now() - started,
      });
    },
    onEnd: ({ finishReason, steps, totalUsage }) => {
      const toolCalls = steps.flatMap((step) =>
        step.toolCalls.map((call) => call.toolName),
      );
      logChat({
        emergency: toolCalls.includes("flagEmergency") ? "model" : null,
        toolCalls,
        finishReason,
        inputTokens: totalUsage.inputTokens,
        outputTokens: totalUsage.outputTokens,
        ms: Date.now() - started,
      });
    },
  });

  return createUIMessageStreamResponse({
    stream: createUIMessageStream<ChatUIMessage>({
      execute: ({ writer }) => {
        if (emergency) {
          writer.write({ type: "data-emergency", data: { source: "check" } });
        }
        writer.merge(
          toUIMessageStream<typeof tools, ChatUIMessage>({
            stream: result.stream,
            tools,
            // The page shows its own message; provider errors can name
            // settings.
            onError: () => "unavailable",
          }),
        );
      },
    }),
  });
}
