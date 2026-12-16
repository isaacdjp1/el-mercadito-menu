"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Spinner } from "@/components/ui";
import { AuthShell, passwordOk } from "@/components/auth-shell";
import { PasswordField } from "@/app/admin/staff/staff-admin";

export function ChangePasswordForm({ forced, home, login }: { forced: boolean; home: string; login: string }) {
  const { s } = useStaffLang();
  const T = s.account;
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <AuthShell>
      <h2 className="font-display text-3xl font-medium">{T.changeTitle}</h2>
      {forced && !done && <p className="mt-2 rounded-xl bg-st-new-bg p-3 text-sm text-st-new">{T.changeForced}</p>}
      {done ? (
        <>
          <p role="status" className="mt-6 rounded-xl bg-leaf-l p-4 text-sm text-leaf-dp">
            {T.changed}
          </p>
          <a href={home} className="btn-primary btn-xl mt-6 w-full">
            {T.continue}
          </a>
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
              await api("/api/account/password", { method: "POST", json: { current, next: pw } });
              setDone(true);
            } catch (err) {
              setError((err as { code?: string }).code === "BAD_PASSWORD" ? T.errCurrent : (err as Error).message);
            }
            setBusy(false);
          }}
        >
          <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
          <PasswordField id="cur-pw" label={T.currentPassword} value={current} onChange={setCurrent} autoComplete="current-password" showRules={false} />
          <PasswordField id="new-pw" label={T.newPassword} value={pw} onChange={setPw} />
          <PasswordField id="new-pw2" label={T.confirmPassword} value={pw2} onChange={setPw2} showRules={false} />
          {error && (
            <p role="alert" className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">
              {error}
            </p>
          )}
          <button className="btn-primary btn-xl" disabled={busy}>
            {busy ? <Spinner /> : T.save}
          </button>
          {!forced && (
            <Link href={home} className="text-center text-sm font-semibold text-ink-3 hover:text-ink">
              {s.common.cancel}
            </Link>
          )}
        </form>
      )}
    </AuthShell>
  );
}
