import type { ComponentProps } from "react";
import DataTable from "./DataTable";

/** A chart's numbers, one tap away: the keyboard and screen-reader path to what the picture shows. */
export default function NumbersTable({ label, ...table }: { label: string } & ComponentProps<typeof DataTable>) {
  return (
    <details>
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">{label}</summary>
      <div className="mt-4">
        <DataTable {...table} />
      </div>
    </details>
  );
}
