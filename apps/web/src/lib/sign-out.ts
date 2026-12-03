import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { logout } from "./api";
import { clearApiCache } from "./offline";

/** Ends the session, drops the cached API data, then reloads the route tree so every page sees a signed-out user. */
export function useSignOut() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try {
      await logout();
      await clearApiCache();
      await router.invalidate();
    } finally {
      setBusy(false);
    }
  }
  return { busy, signOut };
}
