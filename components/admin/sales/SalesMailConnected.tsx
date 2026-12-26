"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { connectSalesMailbox } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { actionErrorText } from "../action-error";
import { adminButtonClass, T } from "../admin-ui";

/** Back from Google: links the mailbox, once. The one-time code is taken out of the address bar first. */
export default function SalesMailConnected() {
  const { getAccessToken } = useAuth();
  const started = useRef(false);
  const [result, setResult] = useState<{ email: string } | { error: string } | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const [code, state] = [params.get("code"), params.get("state")];
    window.history.replaceState(null, "", window.location.pathname);
    const linking = code && state ? connectSalesMailbox(code, state, getAccessToken) : Promise.reject(new Error("no code"));
    linking.then(
      ({ email }) => setResult({ email }),
      (err: unknown) => setResult({ error: actionErrorText(err, "Gmail wasn’t connected. Go back and try again.") }),
    );
  }, [getAccessToken]);

  if (!result) return <LoadingState text="Connecting Gmail…" />;
  return (
    <div className="flex flex-col items-start gap-6">
      {"email" in result ? (
        <p role="status" className={T.bodyM}>{`${result.email} is connected. We’re reading your sales emails now, so give it a few minutes.`}</p>
      ) : (
        <Notice tone="danger" role="alert">
          {result.error}
        </Notice>
      )}
      <Link href="/admin/sales" className={adminButtonClass("primary")}>
        Back to sales
      </Link>
    </div>
  );
}
