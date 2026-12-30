"use client";

import { useEffect } from "react";
import DashDialog from "@/components/dashboard/ui/DashDialog";
import { adminButtonClass, adminTextButtonClass } from "../admin-ui";

/** Asked before a sheet or a record with something half-typed closes. */
export default function SalesDiscard({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  return (
    <DashDialog open={open} onClose={onKeep} title="Discard what you’ve typed?" subtitle="It hasn’t been saved.">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className={adminButtonClass("outline")} onClick={onDiscard}>
          Discard
        </button>
        <button type="button" className={adminTextButtonClass} onClick={onKeep}>
          Keep typing
        </button>
      </div>
    </DashDialog>
  );
}

/** Which part of an open form has something typed that isn't saved. "email" is kept, so it's never asked about; "close" is why someone's being closed. */
export type TypedPart = "add" | "details" | "address" | "note" | "reminder" | "email" | "close";
export type OnTyped = (part: TypedPart, typed: boolean) => void;

/** Tells the page while `part` has something typed, so it asks before closing over it. */
export function useTyped(part: TypedPart, typed: boolean, onTyped: OnTyped) {
  useEffect(() => {
    onTyped(part, typed);
    return () => onTyped(part, false);
  }, [part, typed, onTyped]);
}
