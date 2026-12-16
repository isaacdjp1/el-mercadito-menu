"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Spinner } from "@/components/ui";
import { AuthShell, passwordOk } from "@/components/auth-shell";
import { PasswordField } from "@/app/admin/staff/staff-admin";

type Info = { kind: "INVITE" | "RESET"; full_name: string; login: string | null };

export function SetupForm({ token }: { token: string }) {
  const { s } = useStaffLang();
  const T = s.account;
  const [info, setInfo] = useState<Info | null>(null);
  const [bad, setBad] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Keep the secret out of the address bar and browser history.
    if (token) window.history.replaceState(null, "", "/account/setup");
    api<Info>(`/api/account/setup?token=${encodeURIComponent(token)}`)
      .then(setInfo)
      .catch(() => setBad(true));
  }, [token]);

  if (bad)
    return (
      <AuthShell>
        <p role="alert" className="rounded-xl bg-st-cancel-bg p-4 text-sm text-st-cancel">
          {T.badLink}
        </p>
        <Link href="/login" className="btn-ghost mt-6 w-full">
          {T.goSignIn}
        </Link>
      </AuthShell>
    );
  if (!info)
    return (
      <AuthShell>
        <Spinner />
      </AuthShell>
    );

  return (
    <AuthShell>
      <h2 className="font-display text-3xl font-medium">{info.kind === "INVITE" ? T.inviteTitle(info.full_name) : T.resetTitle(info.full_name)}</h2>
      {done ? (
        <>
          <p role="status" className="mt-6 rounded-xl bg-leaf-l p-4 text-sm text-leaf-dp">
            {T.setupDone}
          </p>
          <Link href="/login" className="btn-primary btn-xl mt-6 w-full">
            {T.goSignIn}
          </Link>
        </>
      ) : (
        <form
          className="mt-6 grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!passwordOk(pw)) return setError(T.errRules);
            if (pw !== pw2) return setError(T.mismatch);
            setBusy(true);
            setError(null);
            try {
              await api("/api/account/setup", { method: "POST", json: { token, password: pw } });
              setDone(true);
            } catch (err) {
              if ((err as { code?: string }).code === "BAD_TOKEN") setBad(true);
              else setError((err as Error).message);
            }
            setBusy(false);
          }}
        >
          <p className="text-sm text-ink-3">{T.setupHint}</p>
          {info.login && (
            <p className="rounded-xl bg-paper px-3 py-2 text-sm">
              {T.yourLogin} <b>{info.login}</b>
            </p>
          )}
          <input type="text" name="username" autoComplete="username" value={info.login ?? ""} readOnly hidden />
          <PasswordField id="setup-pw" label={T.newPassword} value={pw} onChange={setPw} />
          <PasswordField id="setup-pw2" label={T.confirmPassword} value={pw2} onChange={setPw2} showRules={false} />
          {error && (
            <p role="alert" className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">
              {error}
            </p>
          )}
          <button className="btn-primary btn-xl" disabled={busy}>
            {busy ? <Spinner /> : T.setPassword}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
