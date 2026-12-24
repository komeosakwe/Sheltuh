import { useState } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { StateMessage } from "~/ui/StateMessage";

/**
 * The API said 401. Supabase decides whether the session is over: if it is, the app goes to sign-in by
 * itself; if Supabase can't be reached, that's said; never a sign-out from here.
 */
export function SessionCheck({ onValid }: { onValid: () => void }) {
  const auth = useAuth();
  const [checking, setChecking] = useState(false);
  const [offline, setOffline] = useState(false);
  const check = () => {
    if (checking) return;
    setChecking(true);
    setOffline(false);
    auth
      .recheckSession()
      .then((result) => {
        if (result === "signed-in") onValid();
        else if (result === "offline") setOffline(true);
      })
      .catch(() => setOffline(true))
      .finally(() => setChecking(false));
  };
  return (
    <StateMessage
      alert
      title="Sheltüh didn’t accept this sign-in"
      body={
        offline
          ? "Couldn’t reach Sheltüh to check it. Check your connection, then try again."
          : "Check again: if the session has ended (say, after a sign-out or a new password on the website), you’ll be asked to sign in."
      }
      action={{ label: checking ? "Checking…" : "Check again", onPress: check }}
    />
  );
}
