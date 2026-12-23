import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { ApiError, isRouteMissing, type ApiClient } from "~/api/client";
import { getBlockedCount, getPrivacy, savePrivacy } from "~/api/privacy";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { MenuRow, MenuRows } from "~/fan/MenuRow";
import type { MemberPrivacy } from "~/shared";
import { AppText } from "~/ui/AppText";
import { DialogSheet } from "~/ui/DialogSheet";
import { StateMessage } from "~/ui/StateMessage";
import { ToggleRow } from "~/ui/Toggle";
import { SettingsScreen } from "./SettingsScreen";

/** Asked before Been to is shown (our addition: F6 has only the switch): what turning it on lets others see. */
export const SHOW_BEEN_TO = {
  title: "Show Been to?",
  body: "People who can see your profile will see past events where your ticket was scanned, even ones where you didn’t show yourself as going.",
};
const CHANGE_FAILED = "Couldn’t change that. Try again.";

/** F6's three settings, in its order and words. */
export const PRIVACY_ROWS: readonly { key: keyof MemberPrivacy; title: string; help: string }[] = [
  {
    key: "showAsGoing",
    title: "Show me as going",
    help: "People who open an event can see your photo in Who’s going. Off: you’re counted, but not shown.",
  },
  { key: "showBeenTo", title: "Show Been to on my profile", help: "Off: only you can see the events you went to." },
  { key: "openFollows", title: "Anyone can follow me", help: "Off: you approve each new follower first." },
];

/**
 * Privacy (App v8 F6): the three choices, each saved as it's flipped (and put back, with why, if it can't be), then
 * Blocked people with how many there are. Turning Been to on asks first; turning it off never does.
 */
export function PrivacyScreen() {
  const api = useApiClient();
  const router = useRouter();
  const { state: auth } = useAuth();
  const account = auth.status === "signed-in" ? auth.userId : null;
  const unconfirmed = auth.status === "signed-in" && !auth.emailConfirmed;
  const blocked = useBlockedCount(unconfirmed ? null : api, account);
  return (
    <SettingsScreen title="Privacy">
      {unconfirmed ? (
        <ConfirmEmailState purpose="to choose what other members see" />
      ) : (
        <MenuRows>
          {api && account ? <Choices key={account} api={api} /> : null}
          <MenuRow title="Blocked people" icon="privacy" badge={blocked} onPress={() => router.push("/settings/blocked")} />
        </MenuRows>
      )}
    </SettingsScreen>
  );
}

/** Read each time the page comes into view (back from unblocking someone). Unknown (not read, or it failed): no badge. */
function useBlockedCount(api: ApiClient | null, account: string | null): string | undefined {
  const [count, setCount] = useState<{ account: string; text: string } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!api || !account) return;
      const controller = new AbortController();
      getBlockedCount(api, controller.signal).then(
        (text) => {
          if (!controller.signal.aborted) setCount({ account, text });
        },
        () => {
          if (!controller.signal.aborted) setCount(null);
        },
      );
      return () => controller.abort();
    }, [api, account]),
  );
  return count && count.account === account ? count.text : undefined;
}

/** A server from before these choices (it has no route for them): nothing to try again. */
export const CHOICES_NOT_READY = {
  title: "These choices aren’t ready yet",
  body: "To hide your whole profile for now, turn off Show my profile in Edit profile.",
};

type ChoicesState = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ready"; settings: MemberPrivacy };

function Choices({ api }: { api: ApiClient }) {
  const { recheckSession } = useAuth();
  const [state, setState] = useState<ChoicesState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<keyof MemberPrivacy | null>(null);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<{ key: keyof MemberPrivacy; text: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    getPrivacy(api, controller.signal).then(
      (settings) => {
        if (!controller.signal.aborted) setState({ status: "ready", settings });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        if (error instanceof ApiError && error.status === 401) void recheckSession().catch(() => undefined);
        setState(isRouteMissing(error) ? { status: "missing" } : { status: "error", message: loadErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [api, attempt, recheckSession]);

  if (state.status === "loading") return <TabPlaceholder label="Loading your privacy settings" />;
  const tryAgain = {
    label: "Try again",
    onPress: () => {
      setState({ status: "loading" });
      setAttempt((n) => n + 1);
    },
  };
  if (state.status === "missing") return <StateMessage title={CHOICES_NOT_READY.title} body={CHOICES_NOT_READY.body} action={tryAgain} />;
  if (state.status === "error") {
    return (
      <StateMessage
        alert
        title="Couldn’t load your settings"
        body={state.message}
        action={tryAgain}
      />
    );
  }
  const { settings } = state;
  // One change at a time, and only that one is sent.
  const change = (key: keyof MemberPrivacy, value: boolean) => {
    if (saving) return;
    setSaving(key);
    setFailed(null);
    setState({ status: "ready", settings: { ...settings, [key]: value } });
    savePrivacy(api, { [key]: value }).then(
      (saved) => {
        if (!mounted.current) return;
        setSaving(null);
        setState({ status: "ready", settings: saved });
      },
      (error: unknown) => {
        const text = error instanceof ApiError && error.status < 500 && error.message ? error.message : CHANGE_FAILED;
        AccessibilityInfo.announceForAccessibility(text);
        if (!mounted.current) return;
        if (error instanceof ApiError && error.status === 401) void recheckSession().catch(() => undefined);
        setSaving(null);
        setState({ status: "ready", settings });
        setFailed({ key, text });
      },
    );
  };
  const flip = (key: keyof MemberPrivacy, value: boolean) => {
    if (key !== "showBeenTo" || !value) return change(key, value);
    if (!saving) setAsking(true);
  };
  return (
    <>
      {PRIVACY_ROWS.map(({ key, title, help }) => [
        <ToggleRow key={key} row title={title} help={help} value={settings[key]} disabled={saving === key} onChange={(value) => flip(key, value)} />,
        failed?.key === key ? (
          <AppText key={`${key}:failed`} variant="fBodyS" tone="danger">
            {failed.text}
          </AppText>
        ) : null,
      ])}
      <DialogSheet
        visible={asking}
        title={SHOW_BEEN_TO.title}
        body={SHOW_BEEN_TO.body}
        secondary={{ label: "Cancel", onPress: () => setAsking(false) }}
        primary={{
          label: "Show",
          hint: "Shows Been to on your profile",
          onPress: () => {
            setAsking(false);
            change("showBeenTo", true);
          },
        }}
        dismissLabel="Cancel"
        onDismiss={() => setAsking(false)}
      />
    </>
  );
}
