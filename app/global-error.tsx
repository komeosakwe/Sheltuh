"use client";

import ErrorMessage from "@/components/ErrorMessage";
import { bootzy, instrument, plexMono } from "./fonts";
import "./globals.css";

/**
 * The root layout itself threw: this replaces the whole document, so it
 * brings its own <html>, fonts and styles (none of the layout's providers,
 * header or footer: one of them may be what broke). Always the Light theme.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en-AU" className={`${bootzy.variable} ${instrument.variable} ${plexMono.variable} h-full`}>
      <body className="min-h-full bg-background text-foreground antialiased">
        <title>Something went wrong — Sheltüh</title>
        <main>
          <ErrorMessage error={error} retry={retry} />
        </main>
      </body>
    </html>
  );
}
