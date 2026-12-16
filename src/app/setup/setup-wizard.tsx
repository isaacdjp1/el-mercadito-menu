"use client";
import { useState } from "react";
import type { Lang } from "@/lib/types";
import type { ConnectionStatus } from "@/lib/server/setup";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Spinner } from "@/components/ui";
import { AuthShell, passwordOk } from "@/components/auth-shell";

type Boss = { full_name: string; email: string; username: string; password: string; password_confirm: string; preferred_language: Lang };
type Step = "intro" | "code" | 0 | 1 | "review" | "done";
type Created = { bosses: { full_name: string; email: string | null; username: string | null }[] };

const emptyBoss = (lang: Lang): Boss => ({ full_name: "", email: "", username: "", password: "", password_confirm: "", preferred_language: lang });
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SetupWizard({ ready, connection, demoCodeFile }: { ready: boolean; connection: ConnectionStatus | null; demoCodeFile: string | null }) {
  const { lang, s } = useStaffLang();
  const T = s.setup;
  const [step, setStep] = useState<Step>("intro");
  const [code, setCode] = useState("");
  const [bosses, setBosses] = useState<[Boss, Boss]>([emptyBoss(lang), emptyBoss(lang)]);
  const [tables, setTables] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const errText = (err: unknown) => {
    const code = (err as { code?: string }).code;
    return code === "SETUP_LOCKED" ? T.errLocked
      : code === "BAD_SETUP_CODE" ? T.errBadCode
      : code === "NO_SETUP_CODE" ? T.errNoCode
      : code === "SETUP_CLOSED" ? T.errClosed
      : code === "SETUP_IN_PROGRESS" ? T.errBusy
      : (err as Error).message;
  };

  const checkBoss = (i: 0 | 1): string | null => {
    const b = bosses[i];
    if (!b.full_name.trim() || !b.email.trim() || !b.username.trim() || !b.password) return T.required;
    if (!EMAIL.test(b.email.trim())) return T.email;
    if (!USERNAME.test(b.username)) return T.usernameHint;
    if (!passwordOk(b.password)) return T.weak;
    if (b.password !== b.password_confirm) return T.mismatch;
    if (i === 1) {
      const a = bosses[0];
      if (a.email.trim().toLowerCase() === b.email.trim().toLowerCase() || a.username === b.username || a.password === b.password) return T.sameAsFirst;
    }
    return null;
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/setup/verify", { method: "POST", json: { code } });
      setStep(0);
    } catch (err) {
      setError(errText(err));
    }
    setBusy(false);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Created>("/api/setup/complete", { method: "POST", json: { code, bosses, starter_tables: tables } });
      setCreated(r);
      setBosses([emptyBoss(lang), emptyBoss(lang)]); // don't keep passwords in memory
      setStep("done");
    } catch (err) {
      setError(errText(err));
    }
    setBusy(false);
  };

  const setBoss = (i: 0 | 1, patch: Partial<Boss>) => setBosses((prev) => (i === 0 ? [{ ...prev[0], ...patch }, prev[1]] : [prev[0], { ...prev[1], ...patch }]));

  const errorBox =
    error ? (
      <p role="alert" className="rounded-xl bg-st-cancel-bg px-3.5 py-2.5 text-sm text-st-cancel">
        {error}
      </p>
    ) : null;

  return (
    <AuthShell>
      <p className="eyebrow text-leaf">{T.eyebrow}</p>
      <h2 className="mt-2 font-display text-3xl leading-tight font-medium">{T.title}</h2>

      {step === "intro" && (
        <div className="mt-4 grid gap-5">
          <p className="text-sm text-ink-3">{T.intro}</p>
          <Connection connection={connection} T={T} />
          {ready && (
            <button className="btn-primary btn-xl" onClick={() => {
                // Each Boss starts with the language the setup is being done in.
                setBosses(([a, b]) => [{ ...a, preferred_language: lang }, { ...b, preferred_language: lang }]);
                setStep("code");
              }} disabled={connection?.mode === "supabase" && connection.schema !== "ok"}>
              {T.start}
            </button>
          )}
        </div>
      )}

      {step === "code" && (
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            verify();
          }}
        >
          <div>
            <h3 className="font-semibold">{T.codeTitle}</h3>
            <p className="mt-1 text-sm text-ink-3">{T.codeHint}</p>
            {demoCodeFile && <p className="mt-2 rounded-lg bg-st-new-bg/60 p-2 text-xs text-ink-2">{T.codeDemoHint(demoCodeFile)}</p>}
          </div>
          <input
            className="input font-mono tracking-widest uppercase"
            name="setup-code"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={T.codePlaceholder}
            aria-label={T.codeTitle}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          {errorBox}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost" onClick={() => setStep("intro")}>
              {T.back}
            </button>
            <button className="btn-primary" disabled={busy || !code.trim()}>
              {busy ? <Spinner /> : T.verify}
            </button>
          </div>
        </form>
      )}

      {(step === 0 || step === 1) && (
        <form
          key={step}
          className="mt-6 grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            const problem = checkBoss(step);
            if (problem) return setError(problem);
            setError(null);
            setStep(step === 0 ? 1 : "review");
          }}
        >
          <div>
            <h3 className="font-semibold">{T.bossTitle(step + 1)}</h3>
            <p className="mt-1 text-sm text-ink-3">{T.bossHint}</p>
          </div>
          <BossFields boss={bosses[step]} onChange={(p) => setBoss(step, p)} T={T} idPrefix={`b${step}`} showLabel={s.login.show} />
          {errorBox}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setError(null);
                setStep(step === 0 ? "code" : 0);
              }}
            >
              {T.back}
            </button>
            <button className="btn-primary">{T.next}</button>
          </div>
        </form>
      )}

      {step === "review" && (
        <div className="mt-6 grid gap-4">
          <div>
            <h3 className="font-semibold">{T.reviewTitle}</h3>
            <p className="mt-1 text-sm text-ink-3">{T.reviewHint}</p>
          </div>
          <ul className="grid gap-2">
            {bosses.map((b, i) => (
              <li key={i} className="rounded-xl border border-line bg-white p-3 text-sm">
                <p className="font-semibold">
                  {i + 1}. {b.full_name}
                </p>
                <p className="text-ink-3">
                  @{b.username} · {b.email}
                </p>
                <p className="mt-1 text-xs font-semibold text-leaf">★ {T.fullAccess}</p>
              </li>
            ))}
          </ul>
          {connection?.mode === "supabase" && (
            <label>
              <span className="label">{T.tables}</span>
              <input className="input" type="number" min={0} max={60} value={tables} onChange={(e) => setTables(Math.max(0, Math.min(60, Number(e.target.value) || 0)))} />
              <span className="mt-1 block text-xs text-ink-4">{T.tablesHint}</span>
            </label>
          )}
          {errorBox}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => setStep(1)}>
              {T.back}
            </button>
            <button className="btn-primary" disabled={busy} onClick={create}>
              {busy ? <Spinner /> : T.create}
            </button>
          </div>
        </div>
      )}

      {step === "done" && created && (
        <div className="mt-6 grid gap-4" role="status">
          <h3 className="font-display text-2xl text-leaf-dp">✓ {T.doneTitle}</h3>
          <p className="text-sm text-ink-3">{T.doneText}</p>
          <ul className="grid gap-2">
            {created.bosses.map((b) => (
              <li key={b.username} className="rounded-xl bg-leaf-l p-3 text-sm">
                <p className="font-semibold">{b.full_name}</p>
                <p className="text-ink-3">
                  @{b.username} · {b.email}
                </p>
                <p className="mt-1 text-xs font-semibold text-leaf-dp">★ {T.fullAccess}</p>
              </li>
            ))}
          </ul>
          <a href="/login" className="btn-primary btn-xl text-center">
            {T.signIn}
          </a>
        </div>
      )}
    </AuthShell>
  );
}

type SetupDict = ReturnType<typeof useStaffLang>["s"]["setup"];

function BossFields({ boss, onChange, T, idPrefix, showLabel }: { boss: Boss; onChange: (p: Partial<Boss>) => void; T: SetupDict; idPrefix: string; showLabel: string }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <label>
        <span className="label">{T.fullName}</span>
        <input className="input" name={`${idPrefix}-name`} autoComplete="name" required maxLength={80} value={boss.full_name} onChange={(e) => onChange({ full_name: e.target.value })} />
      </label>
      <label>
        <span className="label">{T.email}</span>
        <input className="input" name={`${idPrefix}-email`} type="email" autoComplete="email" autoCapitalize="none" required value={boss.email} onChange={(e) => onChange({ email: e.target.value })} />
      </label>
      <label>
        <span className="label">{T.username}</span>
        <input
          className="input"
          name={`${idPrefix}-username`}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={boss.username}
          onChange={(e) => onChange({ username: e.target.value.toLowerCase().replace(/\s/g, "") })}
        />
        <span className="mt-1 block text-xs text-ink-4">{T.usernameHint}</span>
      </label>
      <label>
        <span className="label">{T.password}</span>
        <input className="input" name={`${idPrefix}-password`} type={show ? "text" : "password"} autoComplete="new-password" required value={boss.password} onChange={(e) => onChange({ password: e.target.value })} />
      </label>
      <label>
        <span className="label">{T.passwordConfirm}</span>
        <input className="input" name={`${idPrefix}-password-confirm`} type={show ? "text" : "password"} autoComplete="new-password" required value={boss.password_confirm} onChange={(e) => onChange({ password_confirm: e.target.value })} />
        <span className="mt-1 block text-xs text-ink-4">{T.passwordHint}</span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
        {showLabel}
      </label>
      <fieldset>
        <legend className="label">{T.language}</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup">
          {(["en", "es"] as Lang[]).map((l) => (
            <button
              type="button"
              key={l}
              role="radio"
              aria-checked={boss.preferred_language === l}
              onClick={() => onChange({ preferred_language: l })}
              className={`rounded-xl border px-3 py-2 text-sm font-semibold ${boss.preferred_language === l ? "border-ink bg-ink text-snow" : "border-line bg-white"}`}
            >
              {l === "en" ? "English" : "Español"}
            </button>
          ))}
        </div>
      </fieldset>
    </>
  );
}

function Connection({ connection, T }: { connection: ConnectionStatus | null; T: SetupDict }) {
  if (!connection) return <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{T.statusBad}</p>;
  if (connection.mode === "demo")
    return (
      <div className="rounded-xl border border-dashed border-st-new/40 bg-st-new-bg/50 p-3 text-sm text-ink-2">
        <p className="font-semibold">{T.statusTitle}</p>
        <p className="mt-1">{T.statusDemo}</p>
        <p className="mt-2 text-xs text-ink-3">{T.envHelp}</p>
      </div>
    );
  const checks: [string, string][] = [
    [T.checkEnv, connection.env.url && connection.env.publicKey && connection.env.secretKey ? "ok" : "missing"],
    [T.checkDb, connection.database],
    [T.checkSchema, connection.schema],
    [T.checkAuth, connection.auth],
    [T.checkStorage, connection.storage],
  ];
  const allOk = checks.every(([, v]) => v === "ok");
  return (
    <div className={`rounded-xl p-3 text-sm ${allOk ? "bg-leaf-l text-leaf-dp" : "bg-st-cancel-bg text-st-cancel"}`} role="status">
      <p className="font-semibold">{T.statusTitle}</p>
      <p className="mt-1">{allOk ? T.statusOk : T.statusBad}</p>
      <ul className="mt-2 grid gap-0.5 text-xs">
        {checks.map(([label, v]) => (
          <li key={label}>
            {v === "ok" ? "✓" : "✗"} {label}
          </li>
        ))}
      </ul>
      {!allOk && connection.problem && <p className="mt-2 text-xs">{connection.problem}</p>}
    </div>
  );
}
