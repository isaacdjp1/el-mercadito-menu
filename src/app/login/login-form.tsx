"use client";
import { useState } from "react";
import Link from "next/link";
import type { Role } from "@/lib/types";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Spinner } from "@/components/ui";
import { AuthShell } from "@/components/auth-shell";

export function LoginForm({
  next,
  demoAccounts,
}: {
  next: string | null;
  demoAccounts: { login: string; name: string; role: Role; password: string }[] | null;
}) {
  const { s } = useStaffLang();
  const L = s.login;
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async (id: string, p: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ redirect: string; staff: { must_change_password: boolean } }>("/api/auth/login", {
        method: "POST",
        json: { identifier: id, password: p },
      });
      window.location.assign(r.staff.must_change_password ? r.redirect : (next ?? r.redirect));
    } catch (err) {
      const code = (err as { code?: string }).code;
      setError(code === "BAD_LOGIN" ? L.errBad : code === "DEACTIVATED" ? L.errDeactivated : code === "LOCKED" ? L.errLocked : (err as Error).message);
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h2 className="font-display text-3xl font-medium">{L.title}</h2>
      <p className="mt-1 text-sm text-ink-3">{L.hint}</p>
      <form
        className="mt-8 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          signIn(identifier, password);
        }}
      >
        <label>
          <span className="label">{L.identifier}</span>
          <input
            className="input"
            name="identifier"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </label>
        <div>
          <div className="flex items-baseline justify-between">
            <label htmlFor="pw" className="label">
              {L.password}
            </label>
            <Link href="/login/forgot" className="text-xs font-semibold text-leaf hover:underline">
              {L.forgot}
            </Link>
          </div>
          <div className="relative">
            <input
              id="pw"
              name="password"
              className="input pr-12"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShow(!show)}
              aria-label={show ? L.hide : L.show}
              aria-pressed={show}
              title={show ? L.hide : L.show}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-ink-3 hover:bg-paper"
            >
              {show ? (
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c5 0 9 4.5 10 7a12.6 12.6 0 01-3.2 4.3M6.2 6.2C4 7.7 2.6 9.9 2 12c1 2.5 5 7 10 7 1.6 0 3-.4 4.3-1" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-st-cancel-bg px-3.5 py-2.5 text-sm text-st-cancel">
            {error}
          </p>
        )}
        <button className="btn-primary btn-xl" disabled={busy}>
          {busy ? <Spinner /> : L.signIn}
        </button>
      </form>
      <p className="mt-6 text-center text-xs text-ink-4">{L.noRegistration}</p>

      {demoAccounts && (
        <div className="mt-8 rounded-2xl border border-dashed border-st-new/40 bg-st-new-bg/40 p-4">
          <p className="text-xs font-bold tracking-widest text-st-new uppercase">{L.demoAccounts}</p>
          <p className="mt-1 text-xs text-ink-3">{L.demoOnly}</p>
          <div className="mt-3 grid gap-1.5">
            {demoAccounts.map((a) => (
              <button
                key={a.login}
                disabled={busy}
                onClick={() => signIn(a.login, a.password)}
                className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-left text-sm hover:bg-paper"
              >
                <span className="font-medium">{a.name}</span>
                <span className="text-[0.65rem] font-bold tracking-wider text-ink-3 uppercase">{s.roles[a.role]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
}
