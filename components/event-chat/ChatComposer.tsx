"use client";

import { useImperativeHandle, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import MessageField from "@/components/messages/MessageField";
import { Button } from "@/components/ui/Button";
import { EVENT_CHAT_MESSAGE_MAX_LENGTH } from "@/lib/event-chat-rules";
import { composerProblem, tooLongText } from "@/lib/event-chat-view";
import { messageLength, normaliseMessage, validateMessage } from "@/lib/message-text";

/**
 * The chat's message box (docs/design/event-chat.md §5.6), on the DM Composer's patterns: one row that grows, a
 * hidden label naming the event, the counter from 450 characters, and an orange Send beside it. A send is optimistic:
 * the text goes to the list at once ("Sending…") and the box clears, so Send is never busy or disabled. An empty box
 * only says "Write a message first." (`onEmpty`); over 500 the box keeps the text and says by how much. Ctrl/Cmd+Enter
 * sends, Enter is a new line. Focus stays in the box. `notice`: the line above the row (busy, poll notices).
 */
export default function ChatComposer({
  eventTitle,
  value,
  onChange,
  onSend,
  onEmpty,
  notice,
  inputRef,
}: {
  eventTitle: string;
  value: string;
  onChange: (value: string) => void;
  /** The text to send, as the API stores it. */
  onSend: (body: string) => void;
  onEmpty: () => void;
  notice?: ReactNode;
  inputRef?: Ref<HTMLTextAreaElement | null>;
}) {
  const [fieldError, setFieldError] = useState<{ text: string; announced: boolean } | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  useImperativeHandle<HTMLTextAreaElement | null, HTMLTextAreaElement | null>(inputRef, () => boxRef.current, []);

  function send() {
    const problem = composerProblem(value, messageLength(value));
    const inBox = document.activeElement === boxRef.current;
    if (problem === "empty") {
      setFieldError(null);
      onEmpty();
      boxRef.current?.focus();
      return;
    }
    const invalid =
      problem === "too_long" ? tooLongText(messageLength(value)) : validateMessage(value, { max: EVENT_CHAT_MESSAGE_MAX_LENGTH });
    if (invalid) {
      setFieldError({ text: invalid, announced: inBox });
      if (!inBox) boxRef.current?.focus();
      return;
    }
    setFieldError(null);
    onSend(normaliseMessage(value));
    boxRef.current?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send();
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-2">
      {notice}
      <MessageField
        id="event-chat-message"
        label={`Message the ${eventTitle} chat`}
        labelHidden
        value={value}
        onChange={(next) => {
          onChange(next);
          if (fieldError) setFieldError(null);
        }}
        error={fieldError?.text}
        errorAnnounced={fieldError?.announced}
        rows={1}
        autoGrow
        filled
        max={EVENT_CHAT_MESSAGE_MAX_LENGTH}
        placeholder="Write a message…"
        inputRef={boxRef}
        onSubmitShortcut={send}
        trailing={
          <Button type="submit" variant="signal" size="sm" className="label-tag min-h-11 shrink-0 px-5">
            Send
          </Button>
        }
      />
    </form>
  );
}
