import type { ReactNode } from "react";
import DotsMark from "@/components/brand/DotsMark";
import { AlertIcon } from "@/components/dashboard/ui/icons";
import FilterDropdown from "@/components/ui/FilterDropdown";
import { EVENT_TIMING_LABELS, eventCycle, needsYou, type SalesAdmin, type SalesCard, type SalesTodo, type SalesWhose } from "@/lib/sales";
import { T } from "../admin-ui";
import { datedText, dayText, dueText, isLate, reminderText, stepLabel } from "./sales-text";

/** The track chips are 40px tall with a mouse, as everything else you press here is. */
export const chipsClass = "lg-fine:[&_button]:min-h-10";

/** The one mark that means "needs you" (docs/design/sales-crm.md §1), always beside words. */
export const NeedsYouDots = () => <DotsMark size="xs" className="text-signal" />;

/** The words on a line that needs you: two dots, then why. They wrap under themselves, not under the dots. */
export function NeedsYou({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex min-w-0 items-start align-top gap-1 ${className}`.trim()}>
      {/* As tall as the first line, so the dots are in the middle of it. */}
      <span className="flex h-lh shrink-0 items-center">
        <NeedsYouDots />
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

/**
 * Where someone is around their own event, in words on the admin tag's cream
 * (adminTagClass, a row's height): "Event soon". Only when it's close or just
 * been, unless `always`; never for someone who asked us to stop.
 */
export function EventTag({ person, today, always = false }: { person: SalesCard; today: string; always?: boolean }) {
  const { timing } = eventCycle(person, today);
  if (person.doNotContact || (!always && (timing === "later" || timing === "none"))) return null;
  return (
    <span data-sales-event={timing} className={`inline-flex shrink-0 items-center rounded-full bg-hover px-2 py-1 whitespace-nowrap ${T.tag} text-foreground`}>
      {EVENT_TIMING_LABELS[timing]}
    </span>
  );
}

/** What to do for someone and why, the same on Today and in their record. A late one starts with the dots. */
export function StepWords({ todo, today }: { todo: SalesTodo; today: string }) {
  const { person, task } = todo;
  const label = stepLabel(task);
  const isReminder = task.about === "reminder";
  const notYet = task.from > today;
  // "Quiet 7 days" isn't true before the day.
  const why = !isReminder && task.why !== label && !(notYet && task.what === "Check in") ? task.why : "";
  return (
    <>
      {needsYou(todo, today) && isLate(task, today) && (
        <p className={T.monoS}>
          <NeedsYou>{dueText(task.day, today)}</NeedsYou>
        </p>
      )}
      <p className={`break-words ${T.bodySStrong}`}>{isReminder ? reminderText(person, today) : notYet ? `${label}, ${datedText(task.from, today)}` : label}</p>
      {why && <p className="break-words">{why}</p>}
      {!isReminder && person.nextDate && <p className="break-words">{reminderText(person, today)}</p>}
    </>
  );
}

/** An address, which may go onto a second line after its "@". */
export function EmailText({ children }: { children: string }) {
  const at = children.lastIndexOf("@") + 1;
  return at === 0 ? (
    children
  ) : (
    <>
      {children.slice(0, at)}
      <wbr />
      {children.slice(at)}
    </>
  );
}

/** Buttons that fill in a date: "1 month". `spoken` starts what's read out, with the day after it. */
export function DayChoices({ choices, value, onChoose }: { choices: readonly { label: string; spoken: string; day: string }[]; value: string; onChoose: (day: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {choices.map(({ label, spoken, day }) => (
        <button
          key={label}
          type="button"
          aria-label={`${spoken}, ${dayText(day)}`}
          aria-pressed={value === day}
          onClick={() => onChoose(day)}
          className={`inline-flex min-h-11 items-center rounded-control border border-foreground px-4 lg-fine:min-h-10 ${T.bodySStrong} ${value === day ? "bg-foreground text-background" : "hover:bg-hover"}`}
        >
          {label}
        </button>
      ))}
    </div>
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
