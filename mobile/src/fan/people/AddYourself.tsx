import { useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { ApiError, SignedOutError } from "~/api/client";
import { DISPLAY_NAME_MAX, validateDisplayName } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { useAnnouncement } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { Checkbox } from "~/ui/Checkbox";
import { openSitePage, siteUrl } from "~/ui/legal";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";

export const ADD_YOURSELF_TITLE = "Add yourself to who’s going";
export const SHOW_ME_AS_GOING = "Show me as going";
export const ADDING_YOU = "Adding you…";
export const ADDED = "You’re on the list";
export const ADD_ADULT_ERROR = "Confirm you’re 18 or older to be shown.";
export const ADD_FAILED = "Couldn’t add you. Try again.";
export const ADD_SIGN_IN = "Sign in again to add yourself.";

/**
 * What adding themselves means, said beside the button (the web's ConsentCopy, with the app's own places to undo it).
 * Keep it in step with that and with the Who's Going and Messages sections of the privacy policy.
 */
export const ADD_CONSENT =
  "People signed in to Sheltüh will see your display name and initials on this event’s page. People who aren’t signed in only see how many are going. We never show your email or ticket details. Others who’ve added themselves to this event can send you a message request: one message, and nothing more unless you reply. You can decline, block or report anyone. Your display name is saved so you can add yourself to other events in one tap, and it’s the same on every event you join, so signed-in members can see which events you’ve joined. You can take yourself off on the event’s page at any time, or hide your name on every event in Me, under Privacy.";

/** Why it didn't work: beside a field, or under the form. */
export interface AddYourselfFailure {
  name?: string;
  adult?: string;
  message?: string;
}

/** What a refused "Show me as going" says. */
export function addYourselfFailure(error: unknown): AddYourselfFailure {
  if (error instanceof SignedOutError) return { message: ADD_SIGN_IN };
  if (!(error instanceof ApiError)) return { message: ADD_FAILED };
  const name = error.fieldErrors?.displayName;
  const adult = error.fieldErrors?.adultConfirmed ? ADD_ADULT_ERROR : undefined;
  if (name || adult) return { ...(name ? { name } : {}), ...(adult ? { adult } : {}) };
  switch (error.status) {
    case 401:
      return { message: ADD_SIGN_IN };
    // The server's own words: an email to confirm, a profile that can't be shown, or no ticket any more.
    case 403:
      return { message: error.message || ADD_FAILED };
    case 404:
      return { message: "Who’s going is off for this event." };
    case 429:
      return { message: "That’s a lot of tries. Try again in a few minutes." };
    default:
      return { message: ADD_FAILED };
  }
}

/** The name to start from: the ticket's, when it can be a display name; otherwise it's left for them to type. */
export function startingName(ticketName: string | undefined): string {
  return ticketName && validateDisplayName(ticketName) === null ? ticketName.trim() : "";
}

/**
 * "Add yourself" for a ticket holder with no Who's Going profile (the web's OptInForm): the name others will see,
 * started from their ticket's; 18 or older, which nothing ever ticks for them; what it means; and the one button.
 * `onAdd` answers null once they're on the list, or why not.
 */
export function AddYourself({ ticketName, onAdd }: { ticketName: string | undefined; onAdd: (displayName: string) => Promise<AddYourselfFailure | null> }) {
  const [name, setName] = useState(() => startingName(ticketName));
  const [adult, setAdult] = useState(false);
  const [failure, setFailure] = useState<AddYourselfFailure>({});
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<TextInputInstance>(null);
  useAnnouncement(failure.name ?? failure.adult ?? failure.message);

  const submit = async () => {
    if (busy) return;
    const nameProblem = validateDisplayName(name);
    if (nameProblem || !adult) {
      setFailure({ ...(nameProblem ? { name: nameProblem } : {}), ...(adult ? {} : { adult: ADD_ADULT_ERROR }) });
      if (nameProblem) nameRef.current?.focus();
      return;
    }
    setFailure({});
    setBusy(true);
    const refused = await onAdd(name.trim());
    // Added: what's around it says so, and this form goes.
    if (!refused) return;
    setBusy(false);
    setFailure(refused);
  };

  return (
    <View testID="add-yourself" style={styles.form}>
      <TextField
        ref={nameRef}
        label="Display name"
        value={name}
        onChangeText={(next) => {
          setName(next);
          if (failure.name) setFailure({ ...failure, name: undefined });
        }}
        error={failure.name}
        autoComplete="nickname"
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="done"
        // The rules count to DISPLAY_NAME_MAX characters, not UTF-16 units: far longer is only ever a paste.
        maxLength={DISPLAY_NAME_MAX * 4}
      />
      <View>
        <Checkbox
          label="I’m 18 or older"
          checked={adult}
          onChange={(next) => {
            setAdult(next);
            if (failure.adult) setFailure({ ...failure, adult: undefined });
          }}
        />
        {failure.adult ? (
          <AppText variant="fBodyS" tone="danger">
            {failure.adult}
          </AppText>
        ) : null}
      </View>
      {failure.message ? (
        <AppText variant="fBodyS" tone="danger">
          {failure.message}
        </AppText>
      ) : null}
      <Button variant="signal" label={SHOW_ME_AS_GOING} busy={busy} busyLabel={ADDING_YOU} onPress={() => void submit()} />
      <View>
        <AppText variant="fBodyS" tone="muted">
          {ADD_CONSENT}
        </AppText>
        <TextLink label="How we handle your information" hint="Opens our privacy policy" onPress={() => openSitePage(siteUrl("/privacy#whos-going"))} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { rowGap: space(2) },
});
