"use client";

import type { ReactNode } from "react";
import { useDashFrame } from "@/components/dashboard/ui/DashFrameContext";

/**
 * The Accept ticket page's column (AcceptTicketFlow; Latte's 1201 Accept frames): centred, 480px at most (the
 * ticket's width in the frames), its parts 24 apart. Outside the account frame (AccountShell; the page's error and
 * loading states in tests, say) the column brings its own space around it.
 */
export default function AcceptColumn({ children }: { children: ReactNode }) {
  const framed = useDashFrame() !== null;
  return <div className={`mx-auto flex w-full max-w-120 flex-col gap-6 ${framed ? "" : "px-4 py-10 md:py-16"}`.trim()}>{children}</div>;
}
