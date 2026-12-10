import { BotIcon } from "lucide-react";
import type { ReactNode } from "react";

import { IconTile } from "@/components/shared/icon-tile";

// `action` is the conversation's "New chat" button, when there is one.
export function ChatHeader({ action }: { action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b px-5 py-3">
      <div className="flex items-center gap-3">
        <IconTile icon={BotIcon} tone="solid" />
        <div>
          <h1 className="text-sm font-semibold">MedEase assistant</h1>
          <p className="text-xs text-muted-foreground">
            AI health assistant · not a doctor
          </p>
        </div>
      </div>
      {action}
    </div>
  );
}
