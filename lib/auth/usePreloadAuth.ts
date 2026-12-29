"use client";

import { useEffect } from "react";
import { preloadSupabaseBrowserClient } from "@/lib/supabase/lazy-browser";

/**
 * For a form that signs in or changes an account (sign in, sign up, reset,
 * confirm): starts loading Supabase's SDK when it shows, so submitting doesn't
 * wait for the download (lib/supabase/lazy-browser.ts). Nothing in the demo.
 */
export function usePreloadAuth(): void {
  useEffect(() => {
    preloadSupabaseBrowserClient();
  }, []);
}
