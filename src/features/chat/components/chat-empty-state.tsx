import { MessageCircleHeartIcon } from "lucide-react";

import { IconTile } from "@/components/shared/icon-tile";
import { chatSuggestions } from "@/features/chat/data/suggestions";

type ChatEmptyStateProps = {
  // Sends a suggestion as the first message. Without it (guests) the
  // suggestions are only examples.
  onSuggestion?: (text: string) => void;
};

export function ChatEmptyState({ onSuggestion }: ChatEmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
      <IconTile icon={MessageCircleHeartIcon} size="lg" />
      <h2 className="mt-4 text-lg font-semibold">How are you feeling today?</h2>
      <p className="mt-1 max-w-md text-sm text-muted-foreground">
        Describe your symptoms and our assistant will ask a couple of follow-up
        questions before suggesting the right specialist.
      </p>
      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {chatSuggestions.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={!onSuggestion}
            // Guests render this on the server, where no handler may pass.
            onClick={onSuggestion && (() => onSuggestion(suggestion))}
            className="rounded-xl border bg-background px-4 py-3 text-left text-sm text-muted-foreground transition-colors not-disabled:hover:border-primary/40 not-disabled:hover:bg-secondary not-disabled:hover:text-secondary-foreground disabled:cursor-default"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );
}
