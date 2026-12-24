import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { deleteProfileImage, putProfileImage, type ProfileImage } from "~/api/profile";
import { useAuth } from "~/auth/AuthProvider";
import type { ProfileRecord } from "~/shared";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { hasExtras } from "./profile-form";
import { pickProfileImage, UnreadableImageError } from "./pick-image";

const WORDS = {
  avatar: { name: "photo", title: "Profile photo", saved: "Photo saved", removed: "Photo removed" },
  cover: { name: "cover", title: "Cover photo", saved: "Cover saved", removed: "Cover removed" },
} as const;
export const CHOOSE = "Choose a photo";
export const UNREADABLE = "That image couldn’t be read. Try another one.";
export const PICKER_FAILED = "Couldn’t open your photos. Try again.";
export const imageFailed = (image: ProfileImage) => `Couldn’t change your ${WORDS[image].name}. Try again.`;

/**
 * Edit profile's Change photo and Change cover (F2). Each saves as soon as it's chosen, apart from the form's Save:
 * the server answers with the profile. With one there already, a question offers another or taking it off. No Change
 * cover on a server that doesn't have covers yet.
 */
export function ProfileImageButtons({
  api,
  profile,
  disabled,
  onBusy,
  onProfile,
  onFailed,
}: {
  api: ApiClient | null;
  profile: ProfileRecord;
  /** The form is saving. */
  disabled: boolean;
  /** The form's Save waits meanwhile: each answers with the whole profile. */
  onBusy: (busy: boolean) => void;
  onProfile: (profile: ProfileRecord) => void;
  /** What went wrong, or null as another try starts. */
  onFailed: (text: string | null) => void;
}) {
  const { recheckSession } = useAuth();
  const [busy, setBusy] = useState<ProfileImage | null>(null);

  const run = async (image: ProfileImage, change: (api: ApiClient) => Promise<ProfileRecord | null>, done: string) => {
    if (!api || busy) return;
    onFailed(null);
    setBusy(image);
    onBusy(true);
    try {
      const next = await change(api);
      if (next) {
        onProfile(next);
        announceQueued(done);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) void recheckSession().catch(() => undefined);
      if (error instanceof UnreadableImageError) onFailed(UNREADABLE);
      else if (!(error instanceof ApiError)) onFailed(PICKER_FAILED);
      else onFailed(error.fieldErrors?.[image] ?? (error.status < 500 && error.message ? error.message : imageFailed(image)));
    } finally {
      setBusy(null);
      onBusy(false);
    }
  };

  const choose = (image: ProfileImage) =>
    void run(
      image,
      async (client) => {
        const jpeg = await pickProfileImage(image);
        return jpeg && putProfileImage(client, image, jpeg);
      },
      WORDS[image].saved,
    );
  const remove = (image: ProfileImage) =>
    void run(
      image,
      async (client) => {
        await deleteProfileImage(client, image);
        return image === "avatar"
          ? { ...profile, hasAvatar: false, avatarUrl: undefined, avatarThumbUrl: undefined }
          : { ...profile, hasCover: false, coverUrl: undefined, coverSmallUrl: undefined };
      },
      WORDS[image].removed,
    );

  const button = (image: ProfileImage, there: boolean) => {
    const { name, title } = WORDS[image];
    return (
      <Button
        hug
        size="s"
        tight
        variant="outline"
        label={image === "avatar" && !there ? "Add photo" : `Change ${name}`}
        hint="Opens your photos"
        busy={busy === image}
        busyLabel="Saving…"
        disabled={disabled || (busy !== null && busy !== image)}
        onPress={() => {
          if (!there) return choose(image);
          // The system's own question: the photo picker can't open over a sheet of ours that's still closing.
          Alert.alert(title, undefined, [
            { text: CHOOSE, onPress: () => choose(image) },
            { text: `Remove ${name}`, style: "destructive", onPress: () => remove(image) },
            { text: "Cancel", style: "cancel" },
          ]);
        }}
      />
    );
  };
  return (
    <View style={styles.buttons}>
      {button("avatar", profile.hasAvatar === true)}
      {hasExtras(profile) ? button("cover", profile.hasCover === true) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Beside the photo, from the right; one under the other where there isn't room for both.
  buttons: { flex: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space(1) },
});
