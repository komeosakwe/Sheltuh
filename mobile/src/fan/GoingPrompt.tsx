import { useState, type RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import type { GoingVia, MyGoing } from "~/api/going";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { Sheet } from "~/ui/Sheet";
import { TextLink } from "~/ui/TextLink";
import { ADD_YOURSELF_TITLE, AddYourself, type AddYourselfFailure } from "./people/AddYourself";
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
              ? "You’ve got a ticket. Add yourself so people can see you’ll be there."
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
      return { title: GOING_PROMPT_TITLE, body: "You’ve got a ticket. Add yourself so people can see you’ll be there.", button: null };
    case "ticket":
      return ticketsOnSale
        ? { title: GOING_PROMPT_TITLE, body: "Who’s going is for ticket holders. Get a ticket to join them.", button: "Get tickets" }
        : { title: GOING_PROMPT_TITLE, body: "Who’s going is for ticket holders. Tickets aren’t on sale right now.", button: null };
  }
}

/** Beside the form: the count alone, with no name. */
export const JUST_COUNT_ME = "Just add me to the count";
/** Already in the count, with a ticket: the list is open to them too. */
export const ADD_MY_NAME = "Add yourself to who’s going";

/** Already going: the undo's label, and what a screen reader hears. */
export const GOING_UNDO = "Undo";

/**
 * The going row's prompt (tap "Who's going?" or "{n} going" on an event page): "Are you going too?", with what the
 * API lets this account do about it. "I'm going" is the Going button's own call: an event sold elsewhere's going, Who's
 * Going for a ticket holder with a profile, and otherwise the ticketless "I'm going" (a count, no names). Going
 * already: Undo (the same call, the other way) or Done. Without the ticketless one (an older server), a
 * Sheltüh-ticketed event without a ticket leads to the tickets instead. A ticket holder with no Who's Going profile
 * adds themselves here (AddYourself), never sent off to make one first. A sheet: the scrim, back and close dismiss it.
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
  ticketName,
  onAddYourself,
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
  /** A ticket holder with no Who's Going profile: the name on their ticket, and the form's own press (AddYourself). */
  ticketName?: string;
  onAddYourself?: (displayName: string) => Promise<AddYourselfFailure | null>;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const words = goingPromptWords(ask, external, ticketsOnSale, { via, blocked });
  const act = ask === "say" ? onGoing : onTickets;
  const canAdd = blocked === "profile" && onAddYourself !== undefined;
  // In the count already: the form only once they ask for it. Closed again with the sheet.
  const [adding, setAdding] = useState(false);
  if (adding && !visible) setAdding(false);
  const add = async (displayName: string) => {
    const refused = onAddYourself ? await onAddYourself(displayName) : null;
    if (!refused) onClose();
    return refused;
  };
  if (canAdd && (ask !== "going" || adding)) {
    return (
      <Sheet visible={visible} keyboard title={ask === "going" ? ADD_YOURSELF_TITLE : words.title} subtitle={title} onClose={onClose} returnFocusTo={returnFocusTo}>
        <View testID="going-prompt" style={styles.body}>
          {ask === "going" ? null : (
            <AppText variant="fBodyM" tone="muted">
              {words.body}
            </AppText>
          )}
          <AddYourself ticketName={ticketName} onAdd={add} />
          {ask === "say" ? (
            <TextLink
              role="button"
              label={JUST_COUNT_ME}
              hint="Only the number shows, never your name"
              onPress={() => {
                onClose();
                onGoing();
              }}
            />
          ) : null}
        </View>
      </Sheet>
    );
  }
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
        {canAdd ? <TextLink role="button" label={ADD_MY_NAME} onPress={() => setAdding(true)} /> : null}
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
