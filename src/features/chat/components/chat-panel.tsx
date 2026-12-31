import { SignInPrompt } from "@/components/shared/sign-in-prompt";
import { patientRoutes, publicRoutes } from "@/config/routes";
import { ChatEmptyState } from "@/features/chat/components/chat-empty-state";
import { ChatHeader } from "@/features/chat/components/chat-header";
import { hasAcceptedAiNotice } from "@/features/consent/data/consents";
import { isAssistantAvailable } from "@/lib/env.server";
import { cn } from "@/lib/utils";

import { AiNoticeCard } from "./ai-notice-card";
import { ChatComingSoon } from "./chat-coming-soon";
import { ChatConversation } from "./chat-conversation";

type ChatPanelProps = {
  // Guests see the assistant but must log in before chatting.
  locked?: boolean;
  className?: string;
};

export async function ChatPanel({ locked = false, className }: ChatPanelProps) {
  if (!isAssistantAvailable()) {
    const { findDoctor } = locked ? publicRoutes : patientRoutes;
    return <ChatComingSoon findDoctorHref={findDoctor} />;
  }

  return (
    <div
      className={cn(
        "flex min-h-[520px] flex-col overflow-hidden rounded-2xl border bg-card shadow-soft",
        className,
      )}
    >
      {locked ? <LockedChat /> : <PatientChat />}
    </div>
  );
}

function LockedChat() {
  return (
    <>
      <ChatHeader />
      <div className="flex flex-1 flex-col overflow-y-auto">
        <ChatEmptyState />
      </div>
      <div className="border-t p-4">
        <SignInPrompt
          title="Log in to start chatting"
          description="Your conversation isn't stored: it stays in your browser until you leave."
          href={patientRoutes.talkToAi}
          className="bg-background"
        />
      </div>
    </>
  );
}

// AI-04: the notice comes first, and again when its version changes.
async function PatientChat() {
  if (!(await hasAcceptedAiNotice())) {
    return (
      <>
        <ChatHeader />
        <AiNoticeCard />
      </>
    );
  }

  return <ChatConversation />;
}
