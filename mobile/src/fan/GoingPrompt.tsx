import type { RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Sheet } from "~/ui/Sheet";
import type { GoingAsk } from "./useImGoing";

export const GOING_PROMPT_TITLE = "Are you going too?";
export const GOING_PROMPT_GOING_TITLE = "You’re going";

/** What the prompt says for each `ask` (useImGoing), and its one button. */
export function goingPromptWords(ask: GoingAsk, external: boolean, ticketsOnSale: boolean): { title: string; body: string; button: string | null } {
  switch (ask) {
    case "going":
      return { title: GOING_PROMPT_GOING_TITLE, body: "You’re in the count for this one. Tap Going on the page to undo it.", button: null };
    case "say":
      return {
        title: GOING_PROMPT_TITLE,
        body: external ? "Say you’re going and you’ll add to the count." : "Show other ticket holders you’re going.",
        button: "I’m going",
      };
    case "profile":
      return { title: GOING_PROMPT_TITLE, body: "You’ve got a ticket. Make your Who’s going profile on sheltuh.com.au to join the list.", button: null };
    case "ticket":
      return ticketsOnSale
        ? { title: GOING_PROMPT_TITLE, body: "Who’s going is for ticket holders. Get a ticket to join them.", button: "Get tickets" }
        : { title: GOING_PROMPT_TITLE, body: "Who’s going is for ticket holders. Tickets aren’t on sale right now.", button: null };
  }
}

/**
 * The going row's prompt (tap "Who's going?" or "{n} going" on an event page): "Are you going too?", with what the
 * API lets this account do about it. An event sold elsewhere, or a ticket holder with a profile: "I'm going" (the
 * Going button's own call). A Sheltüh-ticketed event without a ticket: Who's Going is for ticket holders only, so it
 * leads to the tickets instead. A sheet: the scrim, back and close dismiss it.
 */
export function GoingPrompt({
  visible,
  ask,
  external,
  ticketsOnSale,
  title,
  onClose,
  onGoing,
  onTickets,
  returnFocusTo,
}: {
  visible: boolean;
  ask: GoingAsk;
  external: boolean;
  /** The page has a Tickets button to lead to. */
  ticketsOnSale: boolean;
  /** The event's. */
  title: string;
  onClose: () => void;
  onGoing: () => void;
  onTickets: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const words = goingPromptWords(ask, external, ticketsOnSale);
  const act = ask === "say" ? onGoing : onTickets;
  return (
    <Sheet visible={visible} title={words.title} subtitle={title} onClose={onClose} returnFocusTo={returnFocusTo}>
      <View testID="going-prompt" style={styles.body}>
        <AppText variant="fBodyM" tone="muted">
          {words.body}
        </AppText>
        {words.button ? (
          <Button
            variant="signal"
            label={words.button}
            accessibilityLabel={ask === "say" ? `I’m going to ${title}` : undefined}
            onPress={() => {
              onClose();
              act();
            }}
          />
        ) : (
          <Button variant="outline" label="Done" onPress={onClose} />
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { rowGap: space(3), paddingBottom: space(2) },
});
