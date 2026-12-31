import { BotIcon } from "lucide-react";

import { ComingSoon } from "@/components/shared/coming-soon";
import { EmergencyNotice } from "@/components/shared/emergency-notice";

// Shown until the assistant is switched on (`isAssistantAvailable`).
export function ChatComingSoon({ findDoctorHref }: { findDoctorHref: string }) {
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">Talk to AI</h1>
      <ComingSoon
        icon={BotIcon}
        title="The AI assistant is coming soon"
        description="We're still testing it for safety. Until then, search by specialty to find the right doctor."
        action={{ label: "Find a doctor", href: findDoctorHref }}
      />
      <EmergencyNotice className="justify-center text-muted-foreground" />
    </div>
  );
}
