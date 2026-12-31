import { act, fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import SalesCrm from "@/components/admin/sales/SalesCrm";
import type { SalesActivity, SalesCard, SalesCrm as Crm, SalesLogKind } from "@/lib/sales";
import { fakeAuthValue, FakeAuthProvider } from "./fakeAuth";
import { salesCard } from "./sales";
import { addressChanged } from "./sales-navigation";

/** Mounts /admin/sales with made-up people. A test file mocks `@/lib/api/sales` and `next/navigation` (`fakeNavigation`) itself. */

/** Noon on Wednesday 20 January 2027 in Melbourne. */
export const NOW = Date.parse("2027-01-20T01:00:00Z");
export const TODAY = "2027-01-20";
export const at = (day: string) => `${day}T01:00:00.000Z`;

/** Contacted on these days and quiet since. */
export const tried = (...days: string[]): Partial<SalesActivity> => ({
  tries: days.length, emails: days.length, contactedAt: at(days[0]), lastTryAt: at(days[days.length - 1]), reached: "contacted",
  latest: { kind: "email", note: "", at: at(days[days.length - 1]) },
});
export const replied = (day: string, note = ""): Partial<SalesActivity> => ({ replied: true, latest: { kind: "reply", note, at: at(day) }, reached: "talking" });

/** Someone called what their id is, with an address and where it came from. */
export const someone = (id: string, extra: Parameters<typeof salesCard>[0] = {}): SalesCard =>
  salesCard({ id, org: id, name: "Sam Lee", email: `${id.toLowerCase().replace(/\W/g, "")}@example.test`, emailSource: "Their website", createdAt: at("2027-01-01"), ...extra });

export const crmOf = (people: SalesCard[], extra: Partial<Crm> = {}): Crm => ({
  me: "me",
  admins: [{ id: "me", name: "Alex Kim" }, { id: "other", name: "Morgan Shaw" }],
  people,
  targets: { host: 4, venue: 2, sponsor: 2, funding: 0 },
  emails: { week: 3, replies: 1 },
  ...extra,
});

/** What jsdom hasn't got: modal dialogs, scrolling, a screen's width; and Next's, telling useSearchParams about history changes. */
export function stubBrowser({ width = 1440 }: { width?: number } = {}) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = /min-width:\s*([\d.]+)(px|rem)/.exec(query);
    const max = /max-width:\s*([\d.]+)(px|rem)/.exec(query);
    const px = (found: RegExpExecArray) => Number(found[1]) * (found[2] === "rem" ? 16 : 1);
    return { matches: (min !== null || max !== null) && (!min || width >= px(min)) && (!max || width <= px(max)), addEventListener() {}, removeEventListener() {} };
  });
  for (const name of ["pushState", "replaceState"] as const) {
    const real = History.prototype[name];
    vi.spyOn(window.history, name).mockImplementation((...args) => {
      real.apply(window.history, args);
      addressChanged();
    });
  }
}

/** Opens the page at a view: "?view=pipeline". */
export async function showSales(query = "", auth = fakeAuthValue({ isAdmin: true })) {
  // The last test's page may still be going back from what it had open.
  await settle();
  window.history.replaceState(null, "", `/admin/sales${query}`);
  const view = await act(async () =>
    render(
      <FakeAuthProvider value={auth}>
        <SalesCrm />
      </FakeAuthProvider>,
    ),
  );
  return view;
}

export const press = async (target: HTMLElement | string | RegExp) =>
  act(async () => void fireEvent.click(target instanceof HTMLElement ? target : screen.getByRole("button", { name: target })));
export const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** The browser's Back button. */
export const goBack = async () => {
  await act(async () => window.history.back());
  await settle();
};
/** A toast waits for the dialog that's closing. */
export const toast = async (text: string) => void (await screen.findByText(text));
/** Focus moves in effects and on the next frame. */
export const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 40))));

/** The answer to logging something: they've been contacted, or have replied, just now. */
export function logged(person: SalesCard, kind: SalesLogKind, note = "") {
  const now = new Date(Date.now()).toISOString();
  const { activity } = person;
  const outreach = kind !== "reply" && kind !== "note";
  return {
    entry: { id: `${person.id}-${kind}`, personId: person.id, kind, note, createdAt: now, by: "Alex Kim" },
    person: {
      ...person,
      ...(outreach && person.stage === "todo" && { stage: "contacted" as const }),
      ...(kind === "reply" && { stage: "talking" as const }),
      ...(kind !== "note" && { nextDate: null, nextStep: "" }),
      activity: {
        ...activity,
        ...(outreach && { tries: activity.tries + 1, emails: activity.emails + Number(kind === "email"), contactedAt: activity.contactedAt ?? now, lastTryAt: now }),
        ...(kind === "reply" && { replied: true }),
        ...(kind !== "note" && { latest: { kind, note, at: now } }),
      },
    },
  };
}
