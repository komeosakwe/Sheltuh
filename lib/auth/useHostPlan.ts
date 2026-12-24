"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ApiError, isApiConfigured, type GetToken } from "@/lib/api/client";
import { getMyPlan } from "@/lib/api/pro";
import type { HostPlan } from "@/lib/api/types";
import { accountKey } from "./account";
import { createAccountStore } from "./account-store";
import { useAuth } from "./AuthContext";
import { isTransientFailure } from "./transient-failure";
import { useAccountToken } from "./useAccountToken";

type PlanResult =
  | { kind: "plan"; plan: HostPlan }
  /** The API has no plan for this account, or no plans at all: the same as Free with nothing on offer. */
  | { kind: "none" }
  | { kind: "failed"; transient: boolean };

function isHostPlan(value: unknown): value is HostPlan {
  return typeof value === "object" && value !== null && "plan" in value && "billing" in value && typeof value.billing === "object" && value.billing !== null;
}

async function fetchPlan(getToken: GetToken): Promise<PlanResult> {
  try {
    const plan: unknown = await getMyPlan(getToken);
    return isHostPlan(plan) ? { kind: "plan", plan } : { kind: "none" };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { kind: "none" };
    return { kind: "failed", transient: isTransientFailure(err) };
  }
}

/** The signed-in account's plan, shared by every reader on the page (lib/auth/account-store.ts). */
const planStore = createAccountStore<PlanResult>({ isFailure: (result) => result.kind === "failed" && result.transient });

const noSnapshot = () => null;

export interface HostPlanLoad {
  status: "loading" | "ready" | "failed";
  /** Null until it has loaded, when it failed, and when the API has none: show nothing about Pro. */
  plan: HostPlan | null;
  /** Asks the API again because the person did (Try again): whatever comes back is shown, a failure too. */
  refetch: () => Promise<void>;
  /** Asks again quietly, after something that may have changed it: a passing failure keeps the plan already here. */
  recheck: () => Promise<void>;
}

/**
 * The host's own plan (GET /api/organisers/me/plan). `enabled`: they have an
 * organiser record; without one the API has nothing to say, so it isn't asked.
 * A failure is only for /dashboard/pro to show; everywhere else no plan means
 * the page looks as it does on Free. An answer of "none" isn't asked for again
 * until the page is reloaded (or `refetch`).
 */
export function useHostPlan(enabled = true): HostPlanLoad {
  const auth = useAuth();
  const account = accountKey(auth);
  const getToken = useAccountToken(auth);
  const settled = useSyncExternalStore(planStore.subscribe, planStore.snapshot, noSnapshot);
  const signedOutByUser = auth.status === "signed-out" && auth.signedOutBy === "user";

  useEffect(() => {
    if (!enabled || !isApiConfigured || account === null) return;
    const known = planStore.snapshot();
    if (known?.account === account && known.value.kind === "none") return;
    void planStore.loadWithToken(account, getToken, fetchPlan);
  }, [enabled, account, getToken]);

  useEffect(() => {
    if (signedOutByUser) planStore.clear();
  }, [signedOutByUser]);

  const refetch = useCallback(async () => {
    if (!isApiConfigured || account === null) return;
    await planStore.loadWithToken(account, getToken, fetchPlan, { force: true });
  }, [account, getToken]);

  const recheck = useCallback(async () => {
    if (!isApiConfigured || account === null) return;
    await planStore.loadWithToken(account, getToken, fetchPlan, { recheck: true });
  }, [account, getToken]);

  if (!enabled || !isApiConfigured) return { status: "ready", plan: null, refetch, recheck };
  if (account === null || settled?.account !== account) return { status: "loading", plan: null, refetch, recheck };
  if (settled.value.kind === "failed") return { status: "failed", plan: null, refetch, recheck };
  return { status: "ready", plan: settled.value.kind === "plan" ? settled.value.plan : null, refetch, recheck };
}

/** Whether there's anything to show about Pro at all: they have it, can buy it, or have a subscription to manage. */
export function hasPlanToShow(plan: HostPlan | null): plan is HostPlan {
  return plan !== null && (plan.plan === "pro" || plan.billing.available || plan.billing.canManage);
}
