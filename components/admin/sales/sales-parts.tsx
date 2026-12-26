import type { ReactNode } from "react";
import DotsMark from "@/components/brand/DotsMark";
import { AlertIcon } from "@/components/dashboard/ui/icons";
import FilterDropdown from "@/components/ui/FilterDropdown";
import type { SalesAdmin, SalesWhose } from "@/lib/sales";

/** The one mark that means "needs you" (docs/design/sales-crm.md §1), always beside words. */
export const NeedsYouDots = () => <DotsMark size="xs" className="text-signal" />;

/** The words on a line that needs you: two dots, then why. They wrap under themselves, not under the dots. */
export function NeedsYou({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex min-w-0 items-baseline gap-1 ${className}`.trim()}>
      <NeedsYouDots />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

/** Someone who asked us to stop: said in words, wherever they're listed. */
export function DoNotContact({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`.trim()}>
      <AlertIcon className="size-4 text-danger" />
      Do not contact
    </span>
  );
}

/** Nothing to show, in a table's cell. */
export const None = () => (
  <>
    <span aria-hidden="true">–</span>
    <span className="sr-only">none</span>
  </>
);

/** Whose people: the filter Today, Pipeline and the List share. */
export function whoseOptions(admins: readonly SalesAdmin[], me: string, names: ReadonlyMap<string, string>) {
  return [
    { value: "all", label: "Everyone" },
    { value: me, label: "Mine" },
    ...admins.filter((admin) => admin.id !== me).map((admin) => ({ value: admin.id, label: names.get(admin.id) ?? admin.name })),
    { value: "none", label: "No owner" },
  ];
}

export interface WhoseProps {
  whose: SalesWhose;
  onWhose: (whose: SalesWhose) => void;
  admins: readonly SalesAdmin[];
  me: string;
  names: ReadonlyMap<string, string>;
}

export function WhoseFilter({ whose, onWhose, admins, me, names, className }: WhoseProps & { className?: string }) {
  return (
    <FilterDropdown label="Whose" active={whose !== "all"} value={whose} onChange={(event) => onWhose(event.target.value)} className={className}>
      {whoseOptions(admins, me, names).map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </FilterDropdown>
  );
}
