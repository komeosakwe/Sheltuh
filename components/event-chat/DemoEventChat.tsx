import DemoNotice from "@/components/DemoNotice";
import MessageField from "@/components/messages/MessageField";
import { COMPOSER_BAR_CLASS, THREAD_HEADER_CLASS, THREAD_MESSAGES_CLASS, THREAD_PAGE_CLASS } from "@/components/messages/shared";
import { Button } from "@/components/ui/Button";
import { EVENT_CHAT_MESSAGE_MAX_LENGTH } from "@/lib/event-chat-rules";

/**
 * An event chat in demo mode (no API; docs/design/event-chat.md §5.7): the panel with the demo's notice above the
 * DM demo's composer, which can't be used. Nothing calls the API.
 */
export default function DemoEventChat() {
  return (
    <div className={THREAD_PAGE_CLASS}>
      <header className={THREAD_HEADER_CLASS}>
        <h1 className="heading-h4">Event chat</h1>
      </header>
      <section aria-label="Messages" className={THREAD_MESSAGES_CLASS} />
      <div className={`${COMPOSER_BAR_CLASS} flex flex-col gap-3`}>
        <DemoNotice>Chat isn&rsquo;t available in this demo.</DemoNotice>
        <MessageField
          id="event-chat-demo-message"
          label="Message the chat"
          labelHidden
          value=""
          onChange={() => undefined}
          rows={1}
          autoGrow
          filled
          disabled
          max={EVENT_CHAT_MESSAGE_MAX_LENGTH}
          placeholder="Write a message…"
          trailing={
            <Button type="button" variant="signal" size="sm" disabled className="label-tag min-h-11 shrink-0 px-5">
              Send
            </Button>
          }
        />
      </div>
    </div>
  );
}
