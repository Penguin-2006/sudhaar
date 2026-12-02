"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export function SignInButton({ callbackURL = "/dashboard" }: { callbackURL?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await authClient.signIn.social({ provider: "github", callbackURL });
        setBusy(false);
      }}
      className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50"
    >
      {busy ? "Redirecting..." : "Sign in with GitHub"}
    </button>
  );
}

export function SignOutButton() {
  return (
    <button
      type="button"
      onClick={async () => {
        await authClient.signOut();
        window.location.href = "/";
      }}
      className="text-sm text-neutral-600 underline hover:text-neutral-900"
    >
      Sign out
    </button>
  );
}
