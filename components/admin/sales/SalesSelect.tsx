import type { SelectHTMLAttributes } from "react";
import { ChevronDownIcon } from "@/components/dashboard/ui/icons";
import { adminInputClass } from "../admin-ui";

/** A form's dropdown in a sales sheet: the browser's own list, with its words and its chevron 16px in, as the fields beside it are. */
export default function SalesSelect(props: Omit<SelectHTMLAttributes<HTMLSelectElement>, "className">) {
  return (
    <span className="relative flex">
      <select {...props} className={`${adminInputClass} cursor-pointer appearance-none truncate pr-12`} />
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2" />
    </span>
  );
}
