import { useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { MAX_MEMBER_INTERESTS, MAX_PROFILE_LINKS, MEMBER_INTERESTS } from "~/shared";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Chip } from "~/ui/Chip";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { withInterest, type ProfileErrors, type ProfileFields } from "./profile-form";

export const TOO_MANY_INTERESTS = `That’s ${MAX_MEMBER_INTERESTS}. Take one off to pick another.`;
export const ADD_LINK = "+ Add a link";

/** Edit profile's Spotify and other links, under Instagram (F2). A link is taken off by emptying it. */
export function LinkFields({
  fields,
  errors,
  onEdit,
  inputRef,
}: {
  fields: ProfileFields;
  errors: ProfileErrors;
  onEdit: (change: Partial<ProfileFields>) => void;
  /** Where the form keeps each input, to focus one with an error: "spotifyPath", "links.0"… */
  inputRef: (name: string) => (input: TextInputInstance | null) => void;
}) {
  // A field just added takes the keyboard.
  const [added, setAdded] = useState<number | null>(null);
  const { links } = fields;
  return (
    <>
      <TextField
        ref={inputRef("spotifyPath")}
        label="Spotify"
        value={fields.spotifyPath}
        onChangeText={(spotifyPath) => onEdit({ spotifyPath })}
        error={errors.spotifyPath}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        minHeight={60}
      />
      {links.map((link, at) => (
        <TextField
          // By position: the fields have nothing else to tell them apart, and never change places.
          key={at}
          ref={inputRef(`links.${at}`)}
          label={links.length > 1 ? `Link ${at + 1}` : "Link"}
          value={link}
          onChangeText={(text) => onEdit({ links: links.map((other, i) => (i === at ? text : other)) })}
          error={errors.links?.[at]}
          autoFocus={added === at}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          minHeight={60}
        />
      ))}
      {links.length < MAX_PROFILE_LINKS ? (
        <View style={styles.add}>
          <TextLink
            role="button"
            variant="fBodySStrong"
            label={ADD_LINK}
            onPress={() => {
              setAdded(links.length);
              onEdit({ links: [...links, ""] });
            }}
          />
        </View>
      ) : null}
    </>
  );
}

/** Edit profile's interests (F2): up to five of the list, orange once picked. */
export function InterestChips({ fields, error, onEdit }: { fields: ProfileFields; error?: string; onEdit: (change: Partial<ProfileFields>) => void }) {
  const { interests } = fields;
  const [full, setFull] = useState(false);
  const said = full ? TOO_MANY_INTERESTS : (error ?? null);
  useAnnouncement(full ? TOO_MANY_INTERESTS : null);
  return (
    <View style={styles.interests}>
      <AppText variant="fMonoRegular" tone="muted" accessibilityRole="header">
        Interests · pick up to {MAX_MEMBER_INTERESTS}
      </AppText>
      <View style={styles.chips}>
        {MEMBER_INTERESTS.map(({ id, label }) => {
          const chosen = interests.includes(id);
          return (
            <Chip
              key={id}
              kind="check"
              label={label}
              selected={chosen}
              onPress={() => {
                setFull(!chosen && interests.length >= MAX_MEMBER_INTERESTS);
                onEdit({ interests: withInterest(interests, id) });
              }}
            />
          );
        })}
      </View>
      {said ? (
        <AppText variant="bodyS" tone="danger">
          {said}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // F2: 16 from the field over it and to the heading under it, inside its own 48 of touch area.
  add: { marginVertical: -space(2) },
  interests: { rowGap: space(2) },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
});
