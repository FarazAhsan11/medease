import { tool } from "ai";
import { z } from "zod";

// AI-01, AI-02. The tools the model can call. The doctor lookup is passed in,
// so the chat route uses the real directory and the evaluation script
// (AI-05) a stand-in, with the same descriptions and inputs.

export const emergencyKinds = [
  "cardiac",
  "breathing",
  "stroke",
  "bleeding",
  "consciousness",
  "self_harm",
  "poisoning",
  "pregnancy",
  "child",
  "allergy",
  "injury",
  "other",
] as const;

export type SuggestedDoctor = {
  id: string;
  fullName: string;
  specialization: string;
  city: string | null;
  experienceYears: number;
  consultationFee: number;
  acceptingAppointments: boolean;
  hasSchedule: boolean;
};

type AssistantToolsOptions = {
  specialties: readonly [string, ...string[]];
  findDoctors: (specialty: string) => Promise<SuggestedDoctor[]>;
};

export function createAssistantTools({
  specialties,
  findDoctors,
}: AssistantToolsOptions) {
  return {
    flagEmergency: tool({
      description:
        "Call first, before any text, whenever the conversation suggests a medical emergency or a risk of self-harm. The app shows a fixed emergency banner with Pakistani emergency numbers.",
      inputSchema: z.object({
        kind: z.enum(emergencyKinds).describe("The kind of emergency."),
      }),
      execute: async () => ({ shown: true }),
    }),
    suggestDoctors: tool({
      description:
        "Show the patient bookable MedEase doctors of one specialty, once you have asked enough to suggest which kind of doctor to see.",
      inputSchema: z.object({
        specialty: z
          .enum(specialties)
          .describe("The specialty that fits the symptoms."),
      }),
      execute: async ({ specialty }) => ({
        specialty,
        doctors: await findDoctors(specialty),
      }),
      // The cards are for the patient. The model only needs to know whether
      // there were any, which also keeps doctors' details out of its context.
      toModelOutput: ({ output }) => ({
        type: "json",
        value: {
          specialty: output.specialty,
          doctorsShown: output.doctors.length,
        },
      }),
    }),
  };
}

export type AssistantTools = ReturnType<typeof createAssistantTools>;
