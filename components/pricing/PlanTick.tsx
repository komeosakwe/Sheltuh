import { CheckIcon } from "@/components/checkout/icons";

/**
 * /pricing's tick: an 18px disc with a tick cut out of it. `solid` is the foreground colour (black on the page, white
 * in the plan card); `planned` is grey, for a plan that isn't on sale yet. With a `label` it is an image with that
 * name (a comparison cell); without one it is decoration beside its own words (the plan card's list).
 */
export default function PlanTick({ tone = "solid", label }: { tone?: "solid" | "planned"; label?: string }) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`inline-flex size-4.5 shrink-0 items-center justify-center rounded-full align-middle text-background ${
        tone === "planned" ? "bg-grey-500" : "bg-foreground"
      }`}
    >
      <CheckIcon className="size-3" />
    </span>
  );
}
