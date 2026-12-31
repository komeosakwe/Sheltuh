import { useState } from "react";
import { AppHeader } from "~/ui/AppHeader";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { useAuth } from "./AuthProvider";

/**
 * The app opened with a session it couldn't refresh for want of a connection: still signed in on this phone, so
 * it offers a retry, never sign-in. A refresh that works (this retry, or Supabase's own) goes on to the door.
 * `onBack`: a way out of the door's side (back to Me), so it's never a dead end.
 */
export function OfflineSession({ onBack }: { onBack?: () => void } = {}) {
  const auth = useAuth();
  const [checking, setChecking] = useState(false);
  const retry = () => {
    if (checking) return;
    setChecking(true);
    void auth.retrySession().finally(() => setChecking(false));
  };
  return (
    <>
      <AppHeader title="Sheltüh" back={onBack ? { label: "Me", onPress: onBack } : undefined} />
      <Screen>
        <StateMessage
          alert
          title="Couldn’t reach Sheltüh"
          body="You’re still signed in on this phone. Check your connection, then try again."
          action={{ label: checking ? "Checking…" : "Try again", onPress: retry }}
        />
      </Screen>
    </>
  );
}
