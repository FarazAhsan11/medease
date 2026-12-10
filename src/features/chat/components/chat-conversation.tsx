"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { Loader2Icon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";

import { MAX_CONVERSATION_MESSAGES } from "../lib/assistant-config";
import { chatErrorMessage, type ChatUIMessage } from "../lib/chat-message";
import { ChatComposer } from "./chat-composer";
import { ChatEmptyState } from "./chat-empty-state";
import { ChatHeader } from "./chat-header";
import { ChatMessageItem } from "./chat-message-item";

const transport = new DefaultChatTransport<ChatUIMessage>({ api: "/api/chat" });

// AI-01. The conversation lives only in this component's state: nothing is
// stored, and "New chat" or leaving the page clears it.
export function ChatConversation() {
  const {
    messages,
    sendMessage,
    setMessages,
    status,
    stop,
    error,
    clearError,
  } = useChat<ChatUIMessage>({ transport });
  const endRef = useRef<HTMLDivElement>(null);

  const busy = status === "submitted" || status === "streaming";
  // Each message gets a reply, so one more send needs room for two.
  const full = messages.length + 2 > MAX_CONVERSATION_MESSAGES;
  const errorMessage = chatErrorMessage(error);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  function send(text: string) {
    if (error) clearError();
    void sendMessage({ text });
  }

  function newChat() {
    void stop();
    clearError();
    setMessages([]);
  }

  return (
    <>
      <ChatHeader
        action={
          messages.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground"
              onClick={newChat}
            >
              <RotateCcwIcon aria-hidden />
              New chat
            </Button>
          )
        }
      />
      <p aria-live="polite" className="sr-only">
        {busy ? "The assistant is replying." : ""}
      </p>
      <div className="flex flex-1 flex-col overflow-y-auto">
        {messages.length === 0 ? (
          <ChatEmptyState onSuggestion={busy ? undefined : send} />
        ) : (
          <div className="grid gap-5 p-5">
            {messages.map((message) => (
              <ChatMessageItem key={message.id} message={message} />
            ))}
            {status === "submitted" && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" aria-hidden />
                Thinking…
              </p>
            )}
            {errorMessage && (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage}
              </p>
            )}
            {full && !busy && (
              <p className="text-sm text-muted-foreground">
                This conversation has reached its length limit. Start a new chat
                to continue.
              </p>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>
      <ChatComposer
        onSend={send}
        onStop={() => void stop()}
        busy={busy}
        disabled={full}
      />
    </>
  );
}
