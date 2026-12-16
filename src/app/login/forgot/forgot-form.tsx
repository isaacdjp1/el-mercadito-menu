"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Spinner } from "@/components/ui";
import { AuthShell } from "@/components/auth-shell";

export function ForgotForm() {
  const { s } = useStaffLang();
  const L = s.login;
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <AuthShell>
      <h2 className="font-display text-3xl font-medium">{L.forgotTitle}</h2>
      {sent ? (
        <p role="status" className="mt-6 rounded-xl bg-leaf-l p-4 text-sm text-leaf-dp">
          {L.forgotDone}
        </p>
      ) : (
        <form
          className="mt-6 grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api("/api/auth/forgot", { method: "POST", json: { identifier } });
              setSent(true);
            } catch (err) {
              setError((err as Error).message);
            }
            setBusy(false);
          }}
        >
          <p className="text-sm text-ink-3">{L.forgotHint}</p>
          <label>
            <span className="label">{L.identifier}</span>
            <input className="input" autoComplete="username" autoCapitalize="none" required minLength={3} value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
          </label>
          {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
          <button className="btn-primary btn-xl" disabled={busy}>
            {busy ? <Spinner /> : L.forgotSend}
          </button>
        </form>
      )}
      <Link href="/login" className="mt-6 inline-block text-sm font-semibold text-ink-3 hover:text-ink">
        {L.backToSignIn}
      </Link>
    </AuthShell>
  );
}
