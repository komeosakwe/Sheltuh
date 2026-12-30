"use client";

import { useEffect, useRef, useState } from "react";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { getTwoStepStatus, TwoStepError, twoStepMessage, type TwoStepFailure } from "@/lib/auth/two-step";
import { adminButtonClass, T } from "./admin-ui";
import { TwoStepCard, TwoStepPrompt, TwoStepSetup } from "./TwoStep";

type State =
  | { view: "loading" }
  | { view: "failed"; kind: TwoStepFailure }
  | { view: "prompt"; factorId: string }
  | { view: "intro" }
  | { view: "setup" }
  | { view: "done" };

/**
 * Shown in place of the admin pages when the API answers `mfa_required` (AdminShell): an admin whose
 * authenticator app is set up enters a code; one who hasn't set it up yet does that here. Either way the
 * session has then entered a code, and `onPassed` loads the admin pages again (this is unmounted once they
 * load; if the API still asks for a code after that, it starts over).
 */
export default function TwoStepGate({ onPassed }: { onPassed: () => Promise<void> }) {
  const [state, setState] = useState<State>({ view: "loading" });
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    getTwoStepStatus().then(
      ({ factorId }) => current && setState(factorId ? { view: "prompt", factorId } : { view: "intro" }),
      (error: unknown) => current && setState({ view: "failed", kind: error instanceof TwoStepError ? error.kind : "failed" }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  function reload() {
    setState({ view: "loading" });
    setAttempt((n) => n + 1);
  }

  function passed() {
    setState({ view: "done" });
    void onPassed().then(() => {
      if (mounted.current) reload();
    });
  }

  if (state.view === "loading" || state.view === "done") return <LoadingState text="Loading…" announce />;

  if (state.view === "failed") {
    return (
      <div className="flex flex-col items-start gap-4">
        <p role="alert" className={`${T.bodyM} text-danger error-icon`}>
          {state.kind === "expired" ? "Couldn’t load two-step sign-in. Try again." : twoStepMessage(state.kind)}
        </p>
        <button type="button" onClick={reload} className={adminButtonClass("outline")}>
          Try again
        </button>
      </div>
    );
  }

  if (state.view === "prompt") return <TwoStepPrompt factorId={state.factorId} onVerified={passed} onGone={reload} />;

  if (state.view === "setup") return <TwoStepSetup onDone={passed} onCancel={() => setState({ view: "intro" })} />;

  return (
    <TwoStepCard labelledBy="two-step-intro">
      <div className="flex flex-col gap-2">
        <h2 id="two-step-intro" className={T.h4}>
          Set up two-step sign-in
        </h2>
        <p className={`${T.bodyM} text-muted`}>
          Admin needs a second step when you sign in: a 6-digit code from an authenticator app on your phone. It takes
          a minute to set up.
        </p>
      </div>
      <div>
        <button type="button" onClick={() => setState({ view: "setup" })} className={adminButtonClass("primary")}>
          Set up
        </button>
      </div>
    </TwoStepCard>
  );
}
