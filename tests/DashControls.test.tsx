// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashButton, DashButtonLink, dashButtonClass } from "@/components/dashboard/ui/DashButton";
import { DashChip, DashChipLink } from "@/components/dashboard/ui/DashChip";
import { DashField, DashTextareaField } from "@/components/dashboard/ui/DashField";
import DashSelect from "@/components/dashboard/ui/DashSelect";
import ProgressBar from "@/components/dashboard/ui/ProgressBar";
import SettingRow from "@/components/dashboard/ui/SettingRow";
import StatCard from "@/components/dashboard/ui/StatCard";
import DashEmptyState from "@/components/dashboard/ui/DashEmptyState";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import Toggle from "@/components/dashboard/ui/Toggle";

/**
 * The organiser dashboard's shared controls (Latte's dashboard frames, Components 465:7337):
 * their roles, names and states, which carry the meaning (never the colour alone).
 */

afterEach(cleanup);

describe("DashButton", () => {
  it("is the site's .btn at the dashboard's Label/Tag size, 44px (40px from 1024px with a fine pointer), in its three looks", () => {
    expect(dashButtonClass("primary")).toContain("btn-signal");
    expect(dashButtonClass("dark")).toContain("btn-solid");
    expect(dashButtonClass("outline")).toContain("btn-outline");
    for (const variant of ["primary", "dark", "outline"] as const) {
      // brand-supplement.md §1.4: 44px targets, 40px only from 1024px with a fine pointer.
      expect(dashButtonClass(variant).split(" ")).toEqual(expect.arrayContaining(["min-h-11", "lg-fine:min-h-10"]));
      expect(dashButtonClass(variant)).toEqual(expect.stringContaining("label-tag"));
    }
    // A caller's own height replaces the pair: lg-fine: would otherwise take a 44px "Load more" down to 40 with a mouse.
    const own = dashButtonClass("outline", "min-h-11").split(" ");
    expect(own).toContain("min-h-11");
    expect(own).not.toContain("lg-fine:min-h-10");
    // A height only for some pointers (pointer-coarse:min-h-11) keeps the default pair.
    expect(dashButtonClass("outline", "pointer-coarse:min-h-11").split(" ")).toEqual(
      expect.arrayContaining(["min-h-11", "lg-fine:min-h-10", "pointer-coarse:min-h-11"]),
    );
    // The dialogs' call to action: full width, 48px, Label/Button (no Label/Tag).
    expect(dashButtonClass("dark", "", true)).toContain("w-full");
    expect(dashButtonClass("dark", "", true)).not.toContain("label-tag");
  });

  it("acts as a button, keeps focus and ignores clicks while busy", () => {
    const onClick = vi.fn();
    const { rerender } = render(<DashButton onClick={onClick}>Create event</DashButton>);
    const button = screen.getByRole("button", { name: "Create event" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <DashButton onClick={onClick} busy>
        Create event
      </DashButton>,
    );
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is a link when it goes somewhere", () => {
    render(<DashButtonLink href="/dashboard/new">Create event</DashButtonLink>);
    expect(screen.getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
  });
});

describe("DashChip", () => {
  it("says whether a filter is on with aria-pressed, filled when on", () => {
    const onClick = vi.fn();
    render(
      <>
        <DashChip pressed onClick={onClick}>
          All · 6
        </DashChip>
        <DashChip pressed={false}>Live · 3</DashChip>
      </>,
    );
    const all = screen.getByRole("button", { name: "All · 6" });
    const live = screen.getByRole("button", { name: "Live · 3" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    // Black with a white label in both themes (FINAL 816:38075).
    expect(all).toHaveClass("bg-ink", "text-paper", "min-h-8");
    expect(live).toHaveAttribute("aria-pressed", "false");
    expect(live).toHaveClass("bg-background", "border-foreground");
    fireEvent.click(all);
    expect(onClick).toHaveBeenCalled();
  });

  it("marks the tab you're on with aria-current when the chips are links", () => {
    render(
      <>
        <DashChipLink href="/dashboard/e1" current>
          Edit
        </DashChipLink>
        <DashChipLink href="/dashboard/e1/insights" current={false}>
          Insights
        </DashChipLink>
      </>,
    );
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Insights" })).not.toHaveAttribute("aria-current");
  });
});

describe("DashEmptyState", () => {
  it("is roomy unless asked to be compact (the Overview's Upcoming events)", () => {
    const icon = ({ className }: { className?: string }) => <svg data-testid="icon" className={className} />;
    const { container, rerender } = render(
      <DashEmptyState name="x" icon={icon} title="Nothing yet">
        Words.
      </DashEmptyState>,
    );
    expect(container.firstElementChild).toHaveClass("gap-4", "px-6", "py-10");
    expect(screen.getByText("Nothing yet")).toHaveClass("dash-h4");
    expect(screen.getByTestId("icon").parentElement).toHaveClass("size-14");
    rerender(
      <DashEmptyState name="x" icon={icon} title="Nothing yet" compact>
        Words.
      </DashEmptyState>,
    );
    expect(container.firstElementChild).toHaveClass("gap-3", "px-4", "py-5");
    expect(screen.getByTestId("icon").parentElement).toHaveClass("size-10");
  });
});

describe("StatusPill", () => {
  it.each([
    ["green", "pop-up"],
    ["red", "theatre"],
    ["lilac", "live-music"],
    ["yellow", "fashion"],
  ] as const)("the %s tone is the %s tag tint", (tone, tag) => {
    render(<StatusPill tone={tone}>Live</StatusPill>);
    expect(screen.getByText("Live")).toHaveAttribute("data-tag", tag);
  });

  it("grey is surface/muted with text/secondary, not a tag tint (FINAL 816:38087's Ended pill in Dark)", () => {
    render(<StatusPill tone="grey">Ended</StatusPill>);
    expect(screen.getByText("Ended")).toHaveClass("bg-surface", "text-muted");
    expect(screen.getByText("Ended")).not.toHaveAttribute("data-tag");
  });

  it("white and black have no tint of their own", () => {
    render(
      <>
        <StatusPill tone="white">↑ 13%</StatusPill>
        <StatusPill tone="black">Owner</StatusPill>
      </>,
    );
    expect(screen.getByText("Owner")).toHaveClass("bg-foreground", "text-background");
    expect(screen.getByText("Owner")).not.toHaveAttribute("data-tag");
    expect(screen.getByText("↑ 13%")).toHaveClass("bg-card");
  });

  it("is 24px and Medium, or 20px and Regular at size sm (the event cards)", () => {
    render(
      <>
        <StatusPill>Draft</StatusPill>
        <StatusPill size="sm">Ended</StatusPill>
      </>,
    );
    expect(screen.getByText("Draft")).toHaveClass("min-h-6", "px-2");
    expect(screen.getByText("Draft")).not.toHaveClass("font-normal");
    expect(screen.getByText("Ended")).toHaveClass("min-h-5", "px-1.5", "font-normal");
  });

  it("reads its words in place of a symbol", () => {
    const { container } = render(
      <StatusPill tone="green" srText="Up 15% on the week before">
        ↑ 15%
      </StatusPill>,
    );
    expect(container.textContent).toContain("Up 15% on the week before");
    expect(screen.getByText("↑ 15%")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("StatCard", () => {
  it("plain: the number over its label, centred, with a subtle edge", () => {
    const { container } = render(<StatCard value="+86" label="Tickets this week" />);
    const card = container.querySelector("[data-stat-card]");
    expect(card).toHaveAttribute("data-stat-card", "plain");
    expect(card).toHaveClass("border-surface-border", "rounded-card", "items-center");
    expect(card?.textContent).toBe("+86Tickets this week");
    expect(screen.getByText("Tickets this week")).toHaveClass("text-muted");
  });

  it("a tone fills it (orange is the signal fill with black words); Insights' stats are radius 8", () => {
    const { container } = render(
      <>
        <StatCard tone="signal" value="86" label="Tickets" />
        <StatCard tone="lilac" value="3" label="Transfers" />
        <StatCard value="595" label="Page views" radius="control" />
      </>,
    );
    const [orange, lilac, insight] = Array.from(container.querySelectorAll("[data-stat-card]"));
    expect(orange).toHaveClass("bg-signal", "text-signal-foreground");
    expect(lilac).toHaveAttribute("data-tag", "live-music");
    expect(screen.getByText("Transfers")).not.toHaveClass("text-muted");
    expect(insight).toHaveClass("rounded-control");
  });
});

describe("ProgressBar", () => {
  it("is a named progressbar with a label, read with its words, clamped to its range", () => {
    render(<ProgressBar value={86} max={120} label="Tickets sold" valueText="86 of 120 sold" />);
    const bar = screen.getByRole("progressbar", { name: "Tickets sold" });
    expect(bar).toHaveAttribute("aria-valuenow", "86");
    expect(bar).toHaveAttribute("aria-valuemax", "120");
    expect(bar).toHaveAttribute("aria-valuetext", "86 of 120 sold");
    expect(bar.querySelector<HTMLElement>("[data-progress-fill]")?.style.width).toMatch(/^71\.66/);
    cleanup();
    render(<ProgressBar value={150} max={120} label="Tickets sold" valueText="150 of 120 sold" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "120");
  });

  it("is hidden decoration without a label, and empty when nothing is on sale", () => {
    const { container } = render(<ProgressBar value={0} max={0} />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    const bar = container.querySelector("[data-progress-bar]");
    expect(bar).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector<HTMLElement>("[data-progress-fill]")?.style.width).toBe("0%");
  });
});

describe("Toggle and SettingRow", () => {
  function Controlled({ initial = false }: { initial?: boolean }) {
    const [on, setOn] = useState(initial);
    return <SettingRow title="Daily summary" description="One email each morning" checked={on} onCheckedChange={setOn} />;
  }

  it("is a switch named by its row's title and described by its line, toggled by a press", () => {
    render(<Controlled />);
    const toggle = screen.getByRole("switch", { name: "Daily summary" });
    expect(toggle).toHaveAccessibleDescription("One email each morning");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(toggle).toHaveAttribute("data-toggle", "on");
    expect(toggle).toHaveClass("bg-signal");
  });

  it("the off track and knob have edges you can see (the frame's grey alone is 1.1:1), and the tap area is 44px tall", () => {
    render(<Toggle checked={false} onCheckedChange={() => {}} aria-label="New orders" />);
    const toggle = screen.getByRole("switch", { name: "New orders" });
    expect(toggle).toHaveClass("ring-1", "ring-muted", "before:-inset-y-2.5", "h-6", "w-11");
    expect(toggle.querySelector("span")).toHaveClass("ring-1", "ring-muted");
  });

  it("pressing the row's title toggles it", () => {
    render(<Controlled />);
    fireEvent.click(screen.getByText("Daily summary"));
    expect(screen.getByRole("switch", { name: "Daily summary" })).toHaveAttribute("aria-checked", "true");
  });

  it("does nothing when disabled", () => {
    const change = vi.fn();
    render(<Toggle checked onCheckedChange={change} disabled aria-label="New orders" />);
    fireEvent.click(screen.getByRole("switch"));
    expect(change).not.toHaveBeenCalled();
  });
});

describe("DashField", () => {
  it("labels its input, and reads its hint and error with it", () => {
    render(<DashField label="Name" hint="Shown on your events." error="Enter a name." defaultValue="" />);
    const input = screen.getByRole("textbox", { name: "Name" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Enter a name. Shown on your events.");
    expect(input).toHaveClass("min-h-12", "border-control", "border-foreground", "rounded-control");
    // Placeholders at 6.7:1, not the frames' 2.5:1 grey.
    expect(input).toHaveClass("placeholder:text-muted");
  });

  it("keeps a description the caller adds", () => {
    render(
      <>
        <p id="extra">Extra</p>
        <DashField label="Name" aria-describedby="extra" hint="Hint" />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription("Extra Hint");
  });

  it("a dialog's field has the Body/S Strong label, 4px over its input", () => {
    const { container } = render(<DashField labelStyle="dialog" label="Price" defaultValue="A$25.94" />);
    expect(screen.getByText("Price")).toHaveClass("body-s", "font-semibold");
    expect(screen.getByText("Price")).not.toHaveClass("text-muted");
    expect(container.querySelector("[data-dash-field]")).toHaveClass("gap-1");
    expect(screen.getByRole("textbox", { name: "Price" })).toHaveValue("A$25.94");
  });

  it("has a multi-line version for longer text", () => {
    render(<DashTextareaField label="About" defaultValue="Warehouse nights." />);
    const about = screen.getByRole("textbox", { name: "About" });
    expect(about.tagName).toBe("TEXTAREA");
    expect(about).not.toHaveAttribute("aria-invalid");
  });
});

describe("DashSelect", () => {
  it("is a native select named by its label (shown or not)", () => {
    const change = vi.fn();
    render(
      <DashSelect
        label="Period"
        hideLabel
        value="month"
        onChange={(event) => change(event.target.value)}
        options={[
          { value: "week", label: "This week" },
          { value: "month", label: "This month" },
        ]}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Period" });
    expect(select).toHaveValue("month");
    expect(screen.getByText("Period")).toHaveClass("sr-only");
    fireEvent.change(select, { target: { value: "week" } });
    expect(change).toHaveBeenCalledWith("week");
  });
});
