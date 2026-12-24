// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganiserItem from "@/components/admin/OrganiserItem";
import OrganiserProAccess from "@/components/admin/OrganiserProAccess";
import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";
import type { AdminOrganiserRecord } from "@/lib/api/types";
import { addDays, melbourneToday } from "@/lib/analytics-format";
import { accessLogged, adminPlan, adminRecord, FREE_ACCESS, PLANS } from "../e2e/pro-mocks";

const api = { adminGetHostPlan: vi.fn(), adminGiveFreePro: vi.fn(), adminEndFreePro: vi.fn() };
vi.mock("@/lib/api/pro", () => ({
  adminGetHostPlan: (...a: unknown[]) => api.adminGetHostPlan(...a),
  adminGiveFreePro: (...a: unknown[]) => api.adminGiveFreePro(...a),
  adminEndFreePro: (...a: unknown[]) => api.adminEndFreePro(...a),
}));
const adminListOrganisers = vi.fn();
vi.mock("@/lib/api/admin", () => ({ adminListOrganisers: (...a: unknown[]) => adminListOrganisers(...a) }));

/** Signing in again, as its own tests cover it (tests/InlineReauth.test.tsx): one button here. */
vi.mock("@/components/auth/InlineReauth", () => ({
  default: ({ onSignedIn }: { onSignedIn: () => void }) => (
    <button type="button" onClick={onSignedIn}>
      Signed in again
    </button>
  ),
}));

const getToken = async () => "token";
let claimLock: () => boolean;
/** The card's lock and sign-in place, free unless a test says otherwise. */
const lock = { inFlight: null, claim: () => claimLock(), release: vi.fn() };
const reauth = { withForm: true, claim: vi.fn(), release: vi.fn() };
const onChanged = vi.fn();
const NONE = adminPlan(PLANS.free);
const TRIAL = adminPlan(PLANS.trial, FREE_ACCESS);

beforeEach(() => {
  for (const fn of [...Object.values(api), adminListOrganisers, onChanged, lock.release, reauth.claim, reauth.release]) fn.mockReset();
  claimLock = vi.fn(() => true);
  api.adminGetHostPlan.mockResolvedValue(NONE);
});
afterEach(cleanup);

async function open(canGive = true) {
  render(<OrganiserProAccess organiserId="org-1" name="Night Market" canGive={canGive} getToken={getToken} lock={lock} reauth={reauth} onChanged={onChanged} />);
  fireEvent.click(screen.getByRole("button", { name: "Pro plan for Night Market" }));
  await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument());
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("what an organiser has", () => {
  it("is only asked for once opened", async () => {
    render(<OrganiserProAccess organiserId="org-1" name="Night Market" canGive getToken={getToken} lock={lock} reauth={reauth} onChanged={onChanged} />);
    const toggle = screen.getByRole("button", { name: "Pro plan for Night Market" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(api.adminGetHostPlan).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(await screen.findByText("No free Pro access.")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("free access: its last day, when it was given and why", async () => {
    api.adminGetHostPlan.mockResolvedValue(TRIAL);
    await open();
    expect(screen.getByText("31 March 2027")).toBeInTheDocument();
    expect(screen.getByText("Given 4 January 2027. Reason: Trial host")).toBeInTheDocument();
  });

  it("couldn't load: says so, and Try again asks again", async () => {
    api.adminGetHostPlan.mockRejectedValueOnce(new ApiError(500, "Oops"));
    await open();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    click("Try again");
    expect(await screen.findByText("No free Pro access.")).toBeInTheDocument();
  });

  it("the session ran out before it loaded: sign in, and it's asked for again", async () => {
    api.adminGetHostPlan.mockRejectedValueOnce(new SessionExpiredError());
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in again below, then open their plan.");
    click("Signed in again");
    expect(await screen.findByText("No free Pro access.")).toBeInTheDocument();
  });

  it("not approved: none can be given, but what they have can be ended", async () => {
    await open(false);
    expect(screen.getByText("Only an approved organiser can be given it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Give free Pro access…" })).not.toBeInTheDocument();
    cleanup();
    api.adminGetHostPlan.mockResolvedValue(TRIAL);
    await open(false);
    expect(screen.queryByRole("button", { name: "Change the last day…" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "End free Pro access…" })).toBeInTheDocument();
  });
});

describe("giving free access", () => {
  it("needs a last day and a reason, from today to 2 years on", async () => {
    await open();
    click("Give free Pro access…");
    const day = screen.getByLabelText("Last day");
    expect(day).toHaveFocus();
    click("Give free Pro access");
    expect(screen.getByText("Enter the last day.")).toBeInTheDocument();
    expect(screen.getByText("Enter a reason.")).toBeInTheDocument();
    expect(day).toHaveFocus();
    expect(day).toHaveAccessibleDescription(/Enter the last day\./);
    const today = melbourneToday();
    type(/Last day/, addDays(today, -1));
    click("Give free Pro access");
    expect(screen.getByText("Choose today or later.")).toBeInTheDocument();
    type(/Last day/, addDays(today, 800));
    click("Give free Pro access");
    expect(screen.getByText("Choose a day within the next 2 years.")).toBeInTheDocument();
    expect(api.adminGiveFreePro).not.toHaveBeenCalled();
  });

  it("sends both, shows what they have now, and says so", async () => {
    api.adminGiveFreePro.mockResolvedValue(TRIAL);
    await open();
    click("Give free Pro access…");
    const until = addDays(melbourneToday(), 30);
    type(/Last day/, until);
    type(/Reason/, " Trial host ");
    click("Give free Pro access");
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Night Market has Pro free until 31 March 2027."));
    expect(api.adminGiveFreePro).toHaveBeenCalledWith("org-1", { until, reason: "Trial host" }, getToken);
    expect(screen.getByRole("button", { name: "End free Pro access…" })).toBeInTheDocument();
  });

  it("the API's own field errors go with their fields", async () => {
    api.adminGiveFreePro.mockRejectedValue(new ApiError(400, "Invalid", { until: "Choose an earlier day." }));
    await open();
    click("Give free Pro access…");
    type(/Last day/, addDays(melbourneToday(), 30));
    type(/Reason/, "Trial host");
    click("Give free Pro access");
    expect(await screen.findByText("Choose an earlier day.")).toBeInTheDocument();
    expect(screen.getByLabelText("Last day")).toHaveAttribute("aria-invalid", "true");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("the session ran out: signs in here with what was typed kept, then it can be sent", async () => {
    api.adminGiveFreePro.mockRejectedValueOnce(new SessionExpiredError()).mockResolvedValue(TRIAL);
    await open();
    click("Give free Pro access…");
    type(/Last day/, addDays(melbourneToday(), 30));
    type(/Reason/, "Trial host");
    click("Give free Pro access");
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has expired. Sign in again below, then give free Pro access.");
    expect(reauth.claim).toHaveBeenCalledTimes(1);
    expect(lock.release).toHaveBeenCalledTimes(1);
    click("Signed in again");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Reason/)).toHaveValue("Trial host");
    const submit = screen.getByRole("button", { name: "Give free Pro access" });
    expect(submit).toHaveFocus();
    fireEvent.click(submit);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("another change to the record is on its way: isn't sent", async () => {
    claimLock = vi.fn(() => false);
    await open();
    click("Give free Pro access…");
    type(/Last day/, addDays(melbourneToday(), 30));
    type(/Reason/, "Trial host");
    click("Give free Pro access");
    expect(claimLock).toHaveBeenCalled();
    expect(api.adminGiveFreePro).not.toHaveBeenCalled();
  });

  it("not in the database yet (503): says nothing was changed", async () => {
    api.adminGiveFreePro.mockRejectedValue(new ApiError(503, "Unavailable", undefined, { code: "pro_unavailable" }));
    await open();
    click("Give free Pro access…");
    type(/Last day/, addDays(melbourneToday(), 30));
    type(/Reason/, "Trial host");
    click("Give free Pro access");
    expect(await screen.findByRole("alert")).toHaveTextContent("isn’t switched on in the database yet, so nothing was changed.");
  });
});

describe("ending free access", () => {
  beforeEach(() => api.adminGetHostPlan.mockResolvedValue(TRIAL));

  it("asks first, and Cancel changes nothing and goes back to the button", async () => {
    await open();
    click("End free Pro access…");
    expect(screen.getByText("End Night Market’s free Pro access now?")).toBeInTheDocument();
    expect(screen.getByLabelText(/Reason/)).toHaveFocus();
    click("Cancel");
    expect(screen.getByRole("button", { name: "End free Pro access…" })).toHaveFocus();
    expect(api.adminEndFreePro).not.toHaveBeenCalled();
  });

  it("needs a reason, then ends it", async () => {
    api.adminEndFreePro.mockResolvedValue(NONE);
    await open();
    click("End free Pro access…");
    click("End free Pro access");
    expect(screen.getByText("Enter a reason.")).toBeInTheDocument();
    expect(api.adminEndFreePro).not.toHaveBeenCalled();
    type(/Reason/, "Trial over");
    click("End free Pro access");
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Ended Night Market’s free Pro access."));
    expect(api.adminEndFreePro).toHaveBeenCalledWith("org-1", "Trial over", getToken);
    expect(screen.getByText("No free Pro access.")).toBeInTheDocument();
  });

  it("they also pay: says that goes on", async () => {
    api.adminGetHostPlan.mockResolvedValue(adminPlan(PLANS.active, FREE_ACCESS));
    await open();
    click("End free Pro access…");
    expect(screen.getByText(/They keep the Pro they pay for\./)).toBeInTheDocument();
  });
});

describe("on the organiser's card", () => {
  const record = (overrides: Record<string, unknown> = {}) => adminRecord(overrides) as unknown as AdminOrganiserRecord;
  const onUpdated = vi.fn();
  function card(item: AdminOrganiserRecord) {
    return render(
      <ul>
        <OrganiserItem
          item={item}
          getToken={getToken}
          onRemoved={vi.fn()}
          onUpdated={onUpdated}
          onSuspend={vi.fn()}
          reauthOwner={null}
          onClaimReauth={vi.fn()}
        />
      </ul>,
    );
  }
  beforeEach(() => onUpdated.mockReset());

  it("only for an approved or suspended organiser", () => {
    card(record({ status: "pending" }));
    expect(screen.queryByRole("button", { name: /^Pro plan/ })).not.toBeInTheDocument();
    cleanup();
    card(record());
    expect(screen.getByRole("button", { name: /^Pro plan/ })).toBeInTheDocument();
  });

  it("the log names it", () => {
    card(record({ recentEdits: [accessLogged(null, "2027-03-31", "Trial host")] }));
    expect(screen.getByText("Free Pro access")).toBeInTheDocument();
    expect(screen.getByText("Until 31 March 2027")).toBeInTheDocument();
  });

  it.each([
    ["fetches the record again for its log", true],
    ["couldn't fetch it: the change is still announced, with how to see the log", false],
  ])("after a change, %s", async (_, works) => {
    const fresh = record({ recentEdits: [accessLogged("2027-03-31", null, "Trial over")] });
    if (works) adminListOrganisers.mockResolvedValue({ items: [fresh] });
    else adminListOrganisers.mockRejectedValue(new ApiError(500, "Oops"));
    api.adminGetHostPlan.mockResolvedValue(TRIAL);
    api.adminEndFreePro.mockResolvedValue(NONE);
    const before = record();
    card(before);
    fireEvent.click(screen.getByRole("button", { name: /^Pro plan/ }));
    fireEvent.click(await screen.findByRole("button", { name: "End free Pro access…" }));
    type(/Reason/, "Trial over");
    click("End free Pro access");
    const said = "Ended Night Market’s free Pro access.";
    await waitFor(() =>
      works
        ? expect(onUpdated).toHaveBeenCalledWith(fresh, said)
        : expect(onUpdated).toHaveBeenCalledWith(before, `${said} Reload the page to see it in their log.`),
    );
  });

  it("a record that's older than the list's by the time it arrives is left out", async () => {
    let answer: (page: unknown) => void = () => {};
    adminListOrganisers.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    api.adminGetHostPlan.mockResolvedValue(TRIAL);
    api.adminEndFreePro.mockResolvedValue(NONE);
    const card = (item: AdminOrganiserRecord) => (
      <ul>
        <OrganiserItem item={item} getToken={getToken} onRemoved={vi.fn()} onUpdated={onUpdated} onSuspend={vi.fn()} reauthOwner={null} onClaimReauth={vi.fn()} />
      </ul>
    );
    const { rerender } = render(card(record()));
    fireEvent.click(screen.getByRole("button", { name: /^Pro plan/ }));
    fireEvent.click(await screen.findByRole("button", { name: "End free Pro access…" }));
    type(/Reason/, "Trial over");
    click("End free Pro access");
    await waitFor(() => expect(adminListOrganisers).toHaveBeenCalled());
    // The list loads again meanwhile, with something newer.
    const newer = record({ updatedAt: "2027-02-08T05:00:00.000Z", displayName: "Night Market Co" });
    rerender(card(newer));
    answer({ items: [record({ updatedAt: "2027-02-08T04:00:00.000Z" })] });
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(newer, "Ended Night Market’s free Pro access. Reload the page to see it in their log."));
  });
});
