import { ShieldCheckIcon } from "lucide-react";

import { EmergencyNotice } from "@/components/shared/emergency-notice";
import { IconTile } from "@/components/shared/icon-tile";

import { AiNoticeForm } from "./ai-notice-form";

const points = [
  "It's an AI, not a doctor. It gives general information and suggests which doctor to see. It doesn't diagnose or prescribe.",
  "Your messages go to an AI provider in the United States under zero data retention: they aren't kept or used for training.",
  "We don't store the conversation. It's gone when you start a new chat or leave the page.",
  "Don't share names, phone numbers or ID numbers. The assistant doesn't need them.",
];

// AI-04. Shown before the first chat, and again when the notice changes.
export function AiNoticeCard() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-lg">
        <IconTile icon={ShieldCheckIcon} size="lg" />
        <h2 className="mt-4 text-lg font-semibold">
          Before you use the assistant
        </h2>
        <ul className="mt-4 grid list-disc gap-2 pl-5 text-sm text-muted-foreground">
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <EmergencyNotice className="mt-4 rounded-xl bg-warning-soft p-3 text-sm text-warning" />
        <div className="mt-6">
          <AiNoticeForm />
        </div>
      </div>
    </div>
  );
}
