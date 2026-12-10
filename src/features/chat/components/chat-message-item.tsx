import { BotIcon, Loader2Icon } from "lucide-react";

import { IconTile } from "@/components/shared/icon-tile";

import type { ChatUIMessage } from "../lib/chat-message";
import { ChatDoctorSuggestions } from "./chat-doctor-suggestions";
import { ChatEmergencyBanner } from "./chat-emergency-banner";

type Part = ChatUIMessage["parts"][number];

const isEmergencyPart = (part: Part) =>
  part.type === "data-emergency" || part.type === "tool-flagEmergency";

function MessagePart({ part }: { part: Part }) {
  switch (part.type) {
    case "text":
      return part.text ? (
        <p className="whitespace-pre-wrap">{part.text}</p>
      ) : null;
    case "data-emergency":
    case "tool-flagEmergency":
      return <ChatEmergencyBanner />;
    case "tool-suggestDoctors":
      if (part.state === "output-available") {
        return (
          <ChatDoctorSuggestions
            specialty={part.output.specialty}
            doctors={part.output.doctors}
          />
        );
      }
      if (part.state === "output-error") {
        return (
          <p className="text-muted-foreground">
            Doctors couldn&apos;t be loaded. Use Find a doctor instead.
          </p>
        );
      }
      return (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
          Finding doctors…
        </p>
      );
    default:
      return null;
  }
}

export function ChatMessageItem({ message }: { message: ChatUIMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm whitespace-pre-wrap text-primary-foreground">
          {message.parts.map((part, index) =>
            part.type === "text" ? <span key={index}>{part.text}</span> : null,
          )}
        </div>
      </div>
    );
  }

  // The server's check and the model can both raise the banner: show one.
  const firstEmergency = message.parts.findIndex(isEmergencyPart);

  return (
    <div className="flex gap-3">
      <IconTile icon={BotIcon} size="sm" className="shrink-0" />
      <div className="grid min-w-0 flex-1 gap-3 text-sm">
        {message.parts.map((part, index) =>
          isEmergencyPart(part) && index !== firstEmergency ? null : (
            <MessagePart key={index} part={part} />
          ),
        )}
      </div>
    </div>
  );
}
