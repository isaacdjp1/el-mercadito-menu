"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AccountRow, accountDetail } from "@/lib/server/accounts";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { PageHeader } from "../../shell";
import { AccountForm, AccountStatus, fmtWhen, LinkDialog, PrimaryBadge, ResetDialog, RoleBadge } from "../staff-admin";

type Detail = Awaited<ReturnType<typeof accountDetail>>;

export function AccountDetail({ detail, row, meId }: { detail: Detail; row: AccountRow; meId: string }) {
  const { lang, s } = useStaffLang();
  const A = s.accounts;
  const router = useRouter();
  const e = detail.employee;
  const isMe = e.id === meId;
  const [editing, setEditing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const when = (iso: string | null) => fmtWhen(iso, lang, A.never);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setFlash(null);
    try {
      await fn();
      setFlash({ ok: true, text: ok });
      router.refresh();
    } catch (err) {
      setFlash({ ok: false, text: (err as Error).message });
    }
    setBusy(false);
  };

  return (
    <>
      <Link href="/admin/staff" className="text-sm font-semibold text-ink-3 hover:text-ink">
        {A.back}
      </Link>
      <PageHeader
        eyebrow={[e.username && `@${e.username}`, e.email].filter(Boolean).join(" · ")}
        title={e.full_name}
        actions={
          <Link href={`/admin/analytics/employees/${e.id}`} className="btn-ghost">
            {A.viewSales}
          </Link>
        }
      />
      {flash && (
        <p role="status" className={`mb-4 rounded-xl p-3 text-sm ${flash.ok ? "bg-leaf-l text-leaf-dp" : "bg-st-cancel-bg text-st-cancel"}`}>
          {flash.text}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <section className="card p-5" aria-labelledby="acct">
          <h2 id="acct" className="font-display text-xl font-medium">
            {A.profile}
          </h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <RoleBadge role={e.role} s={s} />
            {e.primary_admin_slot ? <PrimaryBadge s={s} /> : null}
            <AccountStatus r={row} s={s} />
          </div>
          {e.primary_admin_slot ? <p className="mt-2 text-xs text-ink-3">{A.primaryHint}</p> : null}
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-ink-3">{A.lastLogin}</dt>
            <dd className="tabular-nums">{when(e.last_login_at)}</dd>
            <dt className="text-ink-3">{A.lastSeen}</dt>
            <dd className="tabular-nums">{when(e.last_seen_at)}</dd>
            <dt className="text-ink-3">{A.passwordChanged}</dt>
            <dd className="tabular-nums">{when(e.password_changed_at)}</dd>
            <dt className="text-ink-3">{A.failedAttempts}</dt>
            <dd className="tabular-nums">{e.failed_login_count}</dd>
            <dt className="text-ink-3">{A.createdAt}</dt>
            <dd className="tabular-nums">{when(e.created_at)}</dd>
            {detail.created_by_name && (
              <>
                <dt className="text-ink-3">{A.createdBy}</dt>
                <dd>{detail.created_by_name}</dd>
              </>
            )}
          </dl>
          <div className="mt-5 grid gap-2">
            <button className="btn-ghost" disabled={busy} onClick={() => setEditing(true)}>
              {A.edit}
            </button>
            <button className="btn-ghost" disabled={busy || !e.active} onClick={() => setResetting(true)}>
              {A.resetPassword}
            </button>
            {row.locked && (
              <button className="btn-ghost" disabled={busy} onClick={() => act(() => api(`/api/admin/employees/${e.id}/unlock`, { method: "POST" }), A.unlocked)}>
                {A.unlock}
              </button>
            )}
            {!isMe && (
              <button
                className="btn-ghost"
                disabled={busy || !e.active}
                onClick={() => confirm(A.signOutConfirm(e.full_name)) && act(() => api(`/api/admin/employees/${e.id}/sessions`, { method: "DELETE" }), A.signedOut)}
              >
                {A.signOutEverywhere}
              </button>
            )}
            {!isMe &&
              !e.primary_admin_slot &&
              (e.active ? (
                <button
                  className="btn-ghost text-st-cancel"
                  disabled={busy}
                  onClick={() =>
                    confirm(A.deactivateConfirm(e.full_name)) &&
                    act(() => api(`/api/admin/employees/${e.id}`, { method: "PATCH", json: { active: false } }), A.saved)
                  }
                >
                  {A.deactivate}
                </button>
              ) : (
                <button className="btn-leaf" disabled={busy} onClick={() => act(() => api(`/api/admin/employees/${e.id}`, { method: "PATCH", json: { active: true } }), A.saved)}>
                  {A.activate}
                </button>
              ))}
          </div>
        </section>

        <section className="card p-5 xl:col-span-2" aria-labelledby="audit">
          <h2 id="audit" className="font-display text-xl font-medium">
            {A.audit}
          </h2>
          <ul className="mt-3 divide-y divide-line text-sm">
            {detail.audit.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 py-2">
                <span className="w-32 shrink-0 text-ink-3 tabular-nums">{when(l.created_at)}</span>
                <span className={l.action === "LOGIN_FAILED" || l.action === "ACCOUNT_LOCKED" || l.action === "LOGIN_BLOCKED" ? "font-semibold text-st-cancel" : ""}>
                  {A.actions[l.action] ?? l.action}
                  {l.action === "ROLE_CHANGED" && l.details ? ` (${s.roles[l.details.from as keyof typeof s.roles] ?? ""} → ${s.roles[l.details.to as keyof typeof s.roles] ?? ""})` : ""}
                </span>
                {l.actor_id && l.actor_id !== e.id && <span className="text-ink-3">{A.by(l.actor_name ?? "?")}</span>}
              </li>
            ))}
            {detail.audit.length === 0 && <li className="py-6 text-center text-ink-3">{A.noAudit}</li>}
          </ul>
        </section>

        <section className="card p-5 xl:col-span-2" aria-labelledby="orders">
          <h2 id="orders" className="font-display text-xl font-medium">
            {A.orderActivity} <span className="text-base text-ink-3">· {A.ordersTouched(detail.orders_touched)}</span>
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {detail.activity.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-4 whitespace-nowrap text-ink-3 tabular-nums">{when(a.created_at)}</td>
                    <td className="py-2 pr-4">
                      <Link href={`/admin/orders/${a.order_id}`} className="font-semibold tabular-nums hover:text-leaf">
                        #{a.order_number}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-ink-3">{a.table_name}</td>
                    <td className="py-2">{a.action.replaceAll("_", " ").toLowerCase()}</td>
                  </tr>
                ))}
                {detail.activity.length === 0 && (
                  <tr>
                    <td className="py-6 text-center text-ink-3">{A.noActivity}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card p-5" aria-labelledby="shifts">
          <h2 id="shifts" className="font-display text-xl font-medium">
            {A.shifts}
          </h2>
          <ul className="mt-3 space-y-2 text-sm">
            {detail.shifts.map((sh) => (
              <li key={sh.id} className="flex justify-between gap-2">
                <span className="tabular-nums">{when(sh.started_at)}</span>
                <span className={sh.ended_at ? "text-ink-3 tabular-nums" : "font-semibold text-leaf"}>{sh.ended_at ? `→ ${when(sh.ended_at)}` : A.onShiftNow}</span>
              </li>
            ))}
            {detail.shifts.length === 0 && <li className="text-ink-3">{A.noShifts}</li>}
          </ul>
        </section>
      </div>

      {editing && (
        <AccountForm
          emp={e}
          isMe={isMe}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setFlash({ ok: true, text: A.saved });
            router.refresh();
          }}
        />
      )}
      {resetting && (
        <ResetDialog
          emp={e}
          onClose={() => setResetting(false)}
          onDone={(l) => {
            setResetting(false);
            if (l) setLink(l);
            router.refresh();
          }}
        />
      )}
      {link && <LinkDialog title={A.resetLinkReady} link={link} hours={24} onClose={() => setLink(null)} />}
    </>
  );
}
