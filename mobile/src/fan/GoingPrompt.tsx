import type { RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import type { GoingVia, MyGoing } from "~/api/going";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { Sheet } from "~/ui/Sheet";
import { TextLink } from "~/ui/TextLink";
import type { GoingAsk } from "./useImGoing";

export const GOING_PROMPT_TITLE = "Are you going too?";
export const GOING_PROMPT_GOING_TITLE = "You’re going";

/** What the prompt says for each `ask` (useImGoing), and its one button. */
export function goingPromptWords(
  ask: GoingAsk,
  external: boolean,
  ticketsOnSale: boolean,
  { via = null, blocked = null }: { via?: GoingVia | null; blocked?: MyGoing["blocked"] } = {},
): { title: string; body: string; button: string | null } {
  switch (ask) {
    case "going":
      return {
        title: GOING_PROMPT_GOING_TITLE,
        body: via === "whos" ? "You’re on the Who’s going list for this one." : "You’re in the count for this one.",
        button: null,
      };
    case "say":
      if (via === "interest") {
        return {
          title: GOING_PROMPT_TITLE,
          body:
            blocked === "profile"
              ? "Say you’re going to add to the count, or make a profile in Me to join the list."
              : "Say you’re going and you’ll add to the count. Only the number shows, never your name.",
          button: "I’m going",
        };
      }
      return {
        title: GOING_PROMPT_TITLE,
        body: external ? "Say you’re going and you’ll add to the count." : "Show other ticket holders you’re going.",
        button: "I’m going",
      };
    case "profile":
      return { title: GOING_PROMPT_TITLE, body: "You’ve got a ticket. Make a profile in Me to join the list.", button: null };
    case "ticket":
      return ticketsOnSale
        ? { title: GOING_PROMPT_TITLE, body: "Who’s going is for ticket holders. Get a ticket to join them.", button: "Get tickets" }
        : { title: GOING_PROMPT_TITLE, body: "Who’s going is for ticket holders. Tickets aren’t on sale right now.", button: null };
  }
}

/** Already going: the undo's label, and what a screen reader hears. */
export const GOING_UNDO = "Undo";

/**
 * The going row's prompt (tap "Who's going?" or "{n} going" on an event page): "Are you going too?", with what the
 * API lets this account do about it. "I'm going" is the Going button's own call: an event sold elsewhere's going, Who's
 * Going for a ticket holder with a profile, and otherwise the ticketless "I'm going" (a count, no names). Going
 * already: Undo (the same call, the other way) or Done. Without the ticketless one (an older server), a
 * Sheltüh-ticketed event without a ticket leads to the tickets instead. A sheet: the scrim, back and close dismiss it.
 */
export function GoingPrompt({
  visible,
  ask,
  external,
  ticketsOnSale,
  title,
  via = null,
  blocked = null,
  onClose,
  onGoing,
  onTickets,
  onList,
  returnFocusTo,
}: {
  visible: boolean;
  ask: GoingAsk;
  external: boolean;
  /** The page has a Tickets button to lead to. */
  ticketsOnSale: boolean;
  /** The event's. */
  title: string;
  /** Which going a press changes (useImGoing's). */
  via?: GoingVia | null;
  blocked?: MyGoing["blocked"];
  onClose: () => void;
  /** The Going button's press: says going, or (going already) undoes it. */
  onGoing: () => void;
  onTickets: () => void;
  /** Opens the Who's going list, when the event has one. */
  onList?: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const words = goingPromptWords(ask, external, ticketsOnSale, { via, blocked });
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
        ) : ask === "going" ? (
          <ButtonPair gap={space(1)}>
            <Button
              paired
              variant="outline"
              label={GOING_UNDO}
              accessibilityLabel={`Not going to ${title}`}
              hint="Takes you out of the count"
              onPress={() => {
                onClose();
                onGoing();
              }}
            />
            <Button paired variant="signal" label="Done" onPress={onClose} />
          </ButtonPair>
        ) : (
          <Button variant="outline" label="Done" onPress={onClose} />
        )}
        {onList ? (
          <TextLink
            label="See who’s going"
            onPress={() => {
              onClose();
              onList();
            }}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { rowGap: space(3), paddingBottom: space(2) },
});
