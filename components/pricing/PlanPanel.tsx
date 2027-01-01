import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import PlanTick from "./PlanTick";

/**
 * One side of the plan card (PlanCard): the plan's name for assistive tech (the switch shows it), its price or the
 * words that stand in for one, the line under it, what's planned, and its one action at the card's foot: an email to
 * support, or a page of the site (a path, as managed marketing's /marketing).
 */
const actionClass = buttonClass("solid", "md", "mt-auto min-h-13 w-full pricing-action squircle");

export default function PlanPanel({
  id,
  name,
  figure,
  note,
  features,
  action,
  href,
}: {
  id: string;
  name: string;
  figure: string;
  note: string;
  features: readonly string[];
  action: string;
  href: string;
}) {
  return (
    <section aria-labelledby={id} className="flex grow flex-col">
      <h2 id={id} className="sr-only">
        {name}
      </h2>
      <p className="pricing-figure">{figure}</p>
      <p className="mb-7 text-grey-300">{note}</p>
      <ul className="mb-7 flex flex-col gap-3.5 pricing-list">
        {features.map((feature) => (
          <li key={feature} className="flex items-center gap-3">
            <PlanTick />
            {feature}
          </li>
        ))}
      </ul>
      {href.startsWith("/") ? (
        <Link href={href} className={actionClass}>
          {action}
        </Link>
      ) : (
        <a href={href} className={actionClass}>
          {action}
        </a>
      )}
    </section>
  );
}
