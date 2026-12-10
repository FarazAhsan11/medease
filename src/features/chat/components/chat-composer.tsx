"use client";

import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { useState, type FormEvent, type KeyboardEvent } from "react";

import { EmergencyNotice } from "@/components/shared/emergency-notice";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import { MAX_MESSAGE_LENGTH } from "../lib/assistant-config";

type ChatComposerProps = {
  onSend: (text: string) => void;
  onStop: () => void;
  busy: boolean;
  disabled?: boolean;
};

// Enter sends, Shift+Enter adds a line.
export function ChatComposer({
  onSend,
  onStop,
  busy,
  disabled = false,
}: ChatComposerProps) {
  const [text, setText] = useState("");
  const trimmed = text.trim();
  const canSend = !busy && !disabled && trimmed.length > 0;

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    onSend(trimmed);
    setText("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      send(event);
    }
  }

  return (
    <div className="border-t p-4">
      <form
        method="post"
        onSubmit={send}
        className="flex items-end gap-2 rounded-2xl border bg-background p-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
      >
        <Textarea
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_MESSAGE_LENGTH}
          disabled={disabled}
          aria-label="Describe your symptoms"
          placeholder="Describe your symptoms…"
          className="max-h-40 min-h-9 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
        />
        {busy ? (
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label="Stop the reply"
            onClick={onStop}
          >
            <SquareIcon />
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon"
            aria-label="Send message"
            disabled={!canSend}
          >
            <ArrowUpIcon />
          </Button>
        )}
      </form>
      <EmergencyNotice className="mt-2 justify-center text-muted-foreground" />
    </div>
  );
}
