import Link from "next/link";
import { monthlyPrice } from "@/lib/plans";
import { PRO_HREF } from "./pro-copy";

/** Where a Pro report would be, for a host who could buy it: one quiet line, and only while Pro is on sale. */
export default function ProNote({ priceCents, children }: { priceCents: number; children: string }) {
  return (
    <p data-pro-note="" className="text-sm text-muted">
      {children} with Pro, {monthlyPrice(priceCents)}.{" "}
      <Link
        href={PRO_HREF}
        className="font-semibold text-foreground underline underline-offset-4 hover:decoration-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        About Pro
      </Link>
    </p>
  );
}
