"use client";

import ErrorMessage from "@/components/ErrorMessage";

/** Any page that throws while rendering, inside the site's own header and footer (the root layout stays up). */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorMessage error={error} retry={retry} />;
}
