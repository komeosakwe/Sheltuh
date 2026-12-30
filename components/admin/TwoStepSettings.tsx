"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { getTwoStepStatus, TwoStepError, twoStepMessage, type TwoStepFailure } from "@/lib/auth/two-step";
import { adminButtonClass, adminTagClass, T } from "./admin-ui";
import { TwoStepCard, TwoStepRemove, TwoStepSetup } from "./TwoStep";

type State =
  | { view: "loading" }
  | { view: "failed"; kind: TwoStepFailure }
  | { view: "off" }
  | { view: "setup" }
  | { view: "on"; factorId: string }
  | { view: "remove"; factorId: string };

/**
 * /admin/two-step: whether the signed-in admin's two-step sign-in is on, with setting it up and
 * removing it. After a change, the new status is said (a polite status) and focus goes to the card's heading.
 */
export default function TwoStepSettings() {
  const [state, setState] = useState<State>({ view: "loading" });
  const [said, setSaid] = useState("");
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);

  useEffect(() => {
    let current = true;
    getTwoStepStatus().then(
      ({ factorId }) => current && setState(factorId ? { view: "on", factorId } : { view: "off" }),
      (error: unknown) => current && setState({ view: "failed", kind: error instanceof TwoStepError ? error.kind : "failed" }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  // Once a form has closed, its focus has nowhere to be: the status card's heading takes it.
  useEffect(() => {
    if (!focusHeading.current || (state.view !== "on" && state.view !== "off")) return;
    focusHeading.current = false;
    headingRef.current?.focus();
  }, [state]);

  const settle = useCallback((message: string) => {
    focusHeading.current = true;
    setSaid(message);
    setState({ view: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  const back = useCallback((to: State) => {
    focusHeading.current = true;
    setState(to);
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <p role="status" className={said ? `${T.bodyM} font-medium text-foreground` : "sr-only"}>
        {said}
      </p>

      {state.view === "loading" && <LoadingState text="Loading…" announce={!said} />}

      {state.view === "failed" && (
        <div className="flex flex-col items-start gap-4">
          <p role="alert" className={`${T.bodyM} text-danger error-icon`}>
            {state.kind === "expired" ? "Couldn’t load two-step sign-in. Try again." : twoStepMessage(state.kind)}
          </p>
          <button
            type="button"
            onClick={() => {
              setState({ view: "loading" });
              setAttempt((n) => n + 1);
            }}
            className={adminButtonClass("outline")}
          >
            Try again
          </button>
        </div>
      )}

      {(state.view === "off" || state.view === "on") && (
        <TwoStepCard labelledBy="two-step-status">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="two-step-status" ref={headingRef} tabIndex={-1} className={`${T.h4} outline-offset-4`}>
                Authenticator app
              </h2>
              <span className={adminTagClass}>{state.view === "on" ? "On" : "Off"}</span>
            </div>
            <p className={`${T.bodyM} text-muted`}>
              {state.view === "on"
                ? "You’ll enter a code from your authenticator app when you sign in to admin."
                : "Add a second step to your admin sign-in: a 6-digit code from an app on your phone."}
            </p>
          </div>
          <div>
            {state.view === "off" ? (
              <button type="button" onClick={() => setState({ view: "setup" })} className={adminButtonClass("primary")}>
                Set up
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setState({ view: "remove", factorId: state.factorId })}
                className={adminButtonClass("outline")}
              >
                Remove
              </button>
            )}
          </div>
        </TwoStepCard>
      )}

      {state.view === "setup" && (
        <TwoStepSetup onDone={() => settle("Two-step sign-in is on.")} onCancel={() => back({ view: "off" })} />
      )}

      {state.view === "remove" && (
        <TwoStepRemove
          factorId={state.factorId}
          onRemoved={() => settle("Two-step sign-in is off.")}
          onCancel={() => back({ view: "on", factorId: state.factorId })}
        />
      )}
    </div>
  );
}
