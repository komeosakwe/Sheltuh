import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { setMyGoing } from "~/api/going";
import { getMemberProfile, updateMyProfile } from "~/api/profile";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { whenLine } from "~/fan/figma-labels";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { MenuRow } from "~/fan/MenuRow";
import { adaptPublicEvent, type ProfileRecord, type SheltuhEvent } from "~/shared";
import { AppText } from "~/ui/AppText";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { ToggleRow } from "~/ui/Toggle";
import { useNow } from "~/ui/useNow";
import { SUSPENDED_PROFILE } from "./EditProfileScreen";
import { SettingsScreen, SettingsSection } from "./SettingsScreen";
import { useMyProfile } from "./useMyProfile";

export const SHOW_PROFILE = "Show my profile to other members";
export const SHOW_PROFILE_HELP = "People on Who’s going lists with you can see your photo, bio, Instagram and what you’re going to. Never your email.";
const CHANGE_FAILED = "Couldn’t change that. Try again.";

const messageOf = (error: unknown) => (error instanceof ApiError && error.status < 500 && error.message ? error.message : CHANGE_FAILED);

/**
 * Privacy (App v8 F6): whether other members may open the account's profile, and "Show me as going". The API keeps
 * the second per event (each list is joined on its own), so it's a switch for each event the account is on the list
 * of, not one for everything as the Figma draws. Then the blocked people and the privacy policy. (The Figma's Been to
 * and followers switches have no API.)
 */
export function PrivacyScreen() {
  const api = useApiClient();
  const router = useRouter();
  const { state: auth } = useAuth();
  const { state, reload, refresh, set } = useMyProfile(api);
  // Back from making the profile: read it again.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );
  const unconfirmed = auth.status === "signed-in" && !auth.emailConfirmed;
  return (
    <SettingsScreen title="Privacy">
      {unconfirmed ? (
        <ConfirmEmailState purpose="to choose what other members see" />
      ) : state.status === "loading" ? (
        <TabPlaceholder label="Loading your privacy settings" />
      ) : state.status === "error" ? (
        <StateMessage alert title="Couldn’t load your settings" body={state.message} action={{ label: "Try again", onPress: reload }} />
      ) : !state.profile ? (
        <StateMessage
          title="No profile yet"
          body="Other members can’t see you anywhere. Make a profile to join Who’s going lists."
          action={{ label: "Make a profile", onPress: () => router.push("/settings/profile") }}
        />
      ) : state.profile.suspended ? (
        <AppText variant="fBodyS" tone="muted">
          {SUSPENDED_PROFILE}
        </AppText>
      ) : api ? (
        <>
          <ShowProfile api={api} profile={state.profile} onProfile={set} />
          {state.profile.profileId ? <ShowGoing api={api} profileId={state.profile.profileId} /> : null}
        </>
      ) : null}
      <View>
        <MenuRow title="Blocked people" icon="privacy" onPress={() => router.push("/settings/blocked")} />
        <MenuRow title="Privacy policy" detail="Opens in your browser" onPress={() => openSitePage(privacyUrl())} last />
      </View>
    </SettingsScreen>
  );
}

/** Said, and shown under the switch, when a change didn't save (the switch goes back). */
function Failure({ text }: { text: string | null }) {
  return text ? (
    <AppText variant="fBodyS" tone="danger">
      {text}
    </AppText>
  ) : null;
}

function ShowProfile({ api, profile, onProfile }: { api: ApiClient; profile: ProfileRecord; onProfile: (profile: ProfileRecord) => void }) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const change = (visible: boolean) => {
    setWanted(visible);
    setFailed(null);
    updateMyProfile(api, { profileVisible: visible }).then(
      (saved) => {
        setWanted(null);
        onProfile(saved);
      },
      (error: unknown) => {
        const text = messageOf(error);
        setWanted(null);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };
  return (
    <View>
      <ToggleRow title={SHOW_PROFILE} help={SHOW_PROFILE_HELP} value={wanted ?? profile.profileVisible ?? false} disabled={wanted !== null} onChange={change} />
      <Failure text={failed} />
    </View>
  );
}

type GoingState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; events: SheltuhEvent[] };

/** The events the account shows as going to (its own profile's list), each with its switch. */
function ShowGoing({ api, profileId }: { api: ApiClient; profileId: string }) {
  const [state, setState] = useState<GoingState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  useEffect(() => {
    const controller = new AbortController();
    getMemberProfile(api, profileId, controller.signal).then(
      (mine) => {
        if (!controller.signal.aborted) setState({ status: "ready", events: mine.upcomingEvents.map(adaptPublicEvent) });
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error)) setState({ status: "error", message: loadErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [api, profileId, attempt]);
  return (
    <SettingsSection title="Show me as going" body="Off takes you off that event’s Who’s going list and out of its count.">
      {state.status === "loading" ? (
        <TabPlaceholder label="Loading the events you’re shown on" />
      ) : state.status === "error" ? (
        <View accessibilityRole="alert">
          <AppText variant="fBodyS" tone="danger">
            {state.message}
          </AppText>
          <TextLink
            role="button"
            label="Try again"
            onPress={() => {
              setState({ status: "loading" });
              setAttempt((n) => n + 1);
            }}
          />
        </View>
      ) : state.events.length === 0 ? (
        <AppText variant="fBodyS">You’re not on any Who’s going lists right now.</AppText>
      ) : (
        state.events.map((event) => <GoingToggle key={event.id} api={api} event={event} when={whenLine(event, now)} />)
      )}
    </SettingsSection>
  );
}

function GoingToggle({ api, event, when }: { api: ApiClient; event: SheltuhEvent; when: string }) {
  // On the list, or it wouldn't be here. Turned off it stays, so it can be turned back on.
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const change = (next: boolean) => {
    setOn(next);
    setBusy(true);
    setFailed(null);
    setMyGoing(api, { id: event.id, ticketingMode: event.ticketingMode }, next, "whos").then(
      () => setBusy(false),
      (error: unknown) => {
        const text = messageOf(error);
        setOn(!next);
        setBusy(false);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };
  return (
    <View>
      <ToggleRow title={event.title} help={when} value={on} disabled={busy} onChange={change} />
      <Failure text={failed} />
    </View>
  );
}
