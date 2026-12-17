"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { RealtimeConfig } from "@/lib/server/env";
import type { AccountRow } from "@/lib/server/accounts";
import type { EmployeePublic, Role } from "@/lib/types";
import { ROLES } from "@/lib/types";
import { api, clock, elapsed, useLive, useNow } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import type { StaffDict } from "@/lib/i18n-staff";
import { Modal, StationBadge, StatusPill, Toggle } from "@/components/ui";
import { PageHeader } from "../shell";

export const ROLE_STYLE: Record<Role, string> = {
  ADMIN: "bg-ink text-snow",
  KITCHEN: "bg-amber-100 text-amber-900",
  BARISTA: "bg-stone-200 text-stone-800",
};
const ROLE_ICON: Record<Role, string> = { ADMIN: "★", KITCHEN: "🍳", BARISTA: "☕" };

/** One of the two Boss accounts created by the initial setup. */
export function PrimaryBadge({ s }: { s: StaffDict }) {
  return (
    <span title={s.accounts.primaryHint} className="inline-flex items-center rounded border border-ink px-1.5 py-0.5 text-[0.6rem] font-bold tracking-wider whitespace-nowrap uppercase">
      {s.accounts.primaryBoss}
    </span>
  );
}

export function RoleBadge({ role, s }: { role: Role; s: StaffDict }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[0.65rem] font-bold tracking-wider whitespace-nowrap uppercase ${ROLE_STYLE[role]}`}>
      <span aria-hidden>{ROLE_ICON[role]}</span>
      {s.roles[role]}
    </span>
  );
}

export function fmtWhen(iso: string | null, lang: "en" | "es", never: string) {
  if (!iso) return never;
  return new Date(iso).toLocaleString(lang === "es" ? "es-MX" : "en-CA", {
    timeZone: "America/Toronto",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type StatusFields = Pick<AccountRow, "active" | "locked" | "online" | "pending_invite" | "reset_requested_at" | "must_change_password"> & {
  on_shift?: unknown;
};

/** Status chips for an account, most important first. */
export function AccountStatus({ r, s }: { r: StatusFields; s: StaffDict }) {
  const A = s.accounts;
  const chips: [string, string][] = [];
  if (!r.active) chips.push([A.deactivated, "bg-st-cancel-bg text-st-cancel"]);
  else {
    chips.push(r.online ? [A.online, "bg-leaf-l text-leaf-dp"] : [A.offline, "bg-paper text-ink-3"]);
    if (r.on_shift) chips.push([A.onShift, "bg-leaf text-snow"]);
    if (r.locked) chips.push([A.locked, "bg-st-new-bg text-st-new"]);
    if (r.pending_invite) chips.push([A.invitePending, "bg-sky-100 text-sky-900"]);
    if (r.reset_requested_at) chips.push([A.resetRequested, "bg-st-new-bg text-st-new"]);
    if (r.must_change_password) chips.push([A.mustChange, "bg-paper text-ink-2"]);
  }
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map(([label, cls]) => (
        <span key={label} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold whitespace-nowrap ${cls}`}>
          {label === A.online && <span className="size-1.5 rounded-full bg-leaf" aria-hidden />}
          {label}
        </span>
      ))}
    </span>
  );
}

export function StaffAdmin({ realtime, meId }: { realtime: RealtimeConfig; meId: string }) {
  const { lang, s } = useStaffLang();
  const A = s.accounts;
  const [rows, setRows] = useState<AccountRow[]>([]);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [resetting, setResetting] = useState<AccountRow | null>(null);
  const [link, setLink] = useState<{ title: string; link: string; hours: number } | null>(null);
  const [roleFilter, setRoleFilter] = useState<Role | "ALL">("ALL");
  const now = useNow(30000);

  const load = useCallback(async () => setRows((await api<{ employees: AccountRow[] }>("/api/admin/employees")).employees), []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(realtime, ["employee_shifts", "station_tickets", "employees"], load);

  const working = rows.filter((r) => r.on_shift);
  const requests = rows.filter((r) => r.active && r.reset_requested_at);
  const shown = rows.filter((r) => roleFilter === "ALL" || r.role === roleFilter);
  const ident = (r: AccountRow) => [r.username && `@${r.username}`, r.email].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        eyebrow={A.eyebrow(rows.filter((r) => r.active).length, rows.filter((r) => r.online).length, working.length)}
        title={A.title}
        actions={
          <button className="btn-leaf" onClick={() => setCreating(true)}>
            {A.newAccount}
          </button>
        }
      />

      {requests.length > 0 && (
        <section className="mb-8 rounded-2xl border border-st-new/30 bg-st-new-bg/50 p-4" aria-labelledby="reset-req">
          <h2 id="reset-req" className="font-semibold text-st-new">
            {A.resetRequests}
          </h2>
          <p className="text-sm text-ink-3">{A.resetRequestsHint}</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {requests.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm">
                <b>{r.full_name}</b>
                <span className="text-xs text-ink-3">{fmtWhen(r.reset_requested_at, lang, A.never)}</span>
                <button className="btn-ghost btn-sm" onClick={() => setResetting(r)}>
                  {A.resetPassword}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mb-8">
        <h2 className="eyebrow mb-3">{A.workingNow}</h2>
        {working.length === 0 ? (
          <p className="text-sm text-ink-3">{A.nobodyWorking}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {working.map((r) => (
              <div key={r.id} className="card p-4">
                <div className="flex items-center gap-2">
                  <span className="size-2 animate-pulse rounded-full bg-leaf" />
                  <span className="font-semibold">{r.full_name}</span>
                  <span className="ml-auto">
                    <RoleBadge role={r.role} s={s} />
{r.primary_admin_slot ? <PrimaryBadge s={s} /> : null}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink-3">{A.since(clock(r.on_shift!.started_at), elapsed(r.on_shift!.started_at, now), r.actions_today)}</p>
                <ul className="mt-3 space-y-1.5">
                  {r.assigned_now.length === 0 && <li className="text-xs text-ink-4">{A.noTickets}</li>}
                  {r.assigned_now.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 text-sm">
                      <b className="tabular-nums">#{t.order_number}</b>
                      <span className="text-ink-3">{t.table_name}</span>
                      <span className="ml-auto">
                        <StatusPill status={t.status} label={s.status[t.status]} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mb-3 flex flex-wrap gap-2" role="tablist">
        {(["ALL", ...ROLES] as const).map((r) => (
          <button
            key={r}
            role="tab"
            aria-selected={roleFilter === r}
            onClick={() => setRoleFilter(r)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${roleFilter === r ? "bg-ink text-snow" : "bg-white ring-1 ring-line"}`}
          >
            {r === "ALL" ? A.everyone : s.roles[r]}
          </button>
        ))}
      </div>

      {/* Phones: cards. Tablets and up: table. */}
      <ul className="grid gap-3 md:hidden [&>*]:min-w-0">
        {shown.map((r) => (
          <li key={r.id} className={`card p-4 ${!r.active ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <Link href={`/admin/staff/${r.id}`} className="font-semibold break-words hover:text-leaf">
                  {r.full_name}
                </Link>
                <p className="truncate text-xs text-ink-3">{ident(r)}</p>
              </div>
              <RoleBadge role={r.role} s={s} />
{r.primary_admin_slot ? <PrimaryBadge s={s} /> : null}
            </div>
            <div className="mt-2">
              <AccountStatus r={r} s={s} />
            </div>
            <p className="mt-2 text-xs text-ink-3">
              {A.colLastLogin}: {fmtWhen(r.last_login_at, lang, A.never)} · {A.today(r.orders_today, r.actions_today)}
            </p>
            <div className="mt-3 flex gap-2">
              <Link href={`/admin/staff/${r.id}`} className="btn-ghost btn-sm">
                {A.manage}
              </Link>
              <button className="btn-ghost btn-sm" onClick={() => setEditing(r)}>
                {A.edit}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <div className="card hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs tracking-wide text-ink-3 uppercase">
            <tr>
              <th className="px-4 py-3">{A.colEmployee}</th>
              <th className="px-4 py-3">{A.colRole}</th>
              <th className="px-4 py-3">{A.colStatus}</th>
              <th className="px-4 py-3">{A.colLastLogin}</th>
              <th className="px-4 py-3">{A.colToday}</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((r) => (
              <tr key={r.id} className={!r.active ? "opacity-60" : ""}>
                <td className="px-4 py-3">
                  <Link href={`/admin/staff/${r.id}`} className="font-semibold hover:text-leaf">
                    {r.full_name}
                  </Link>
                  <p className="text-xs text-ink-3">{ident(r)}</p>
                </td>
                <td className="px-4 py-3">
                  <RoleBadge role={r.role} s={s} />
{r.primary_admin_slot ? <PrimaryBadge s={s} /> : null}
                  <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-ink-3">
                    {r.can_reassign && <span>{A.canReassign}</span>}
                    {r.role === "BARISTA" && <span>{A.canTakePayments}</span>}
                    {r.role !== "ADMIN" && r.can_manage_promotions && <span>{A.canManagePromotions}</span>}
                    {r.role !== "ADMIN" && r.can_edit_prices && <span>{A.canEditPrices}</span>}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <AccountStatus r={r} s={s} />
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-ink-2 tabular-nums">{fmtWhen(r.last_login_at, lang, A.never)}</td>
                <td className="px-4 py-3 text-ink-2 tabular-nums">
                  {A.today(r.orders_today, r.actions_today)}
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {r.assigned_now.map((t) => (
                      <span key={t.id} className="inline-flex items-center gap-1">
                        <StationBadge station={t.station} />
                        <b className="tabular-nums">#{t.order_number}</b>
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <button className="btn-ghost btn-sm" onClick={() => setEditing(r)}>
                    {A.edit}
                  </button>{" "}
                  <Link href={`/admin/staff/${r.id}`} className="btn-ghost btn-sm">
                    {A.manage}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {creating && (
        <AccountForm
          onClose={() => setCreating(false)}
          onSaved={(res) => {
            setCreating(false);
            if (res.invite) setLink({ title: A.inviteReady, link: res.invite.link, hours: 72 });
            load();
          }}
        />
      )}
      {editing && (
        <AccountForm
          emp={editing}
          isMe={editing.id === meId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {resetting && (
        <ResetDialog
          emp={resetting}
          onClose={() => setResetting(null)}
          onDone={(l) => {
            setResetting(null);
            if (l) setLink({ title: A.resetLinkReady, link: l, hours: 24 });
            load();
          }}
        />
      )}
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
    </>
  );
}

/** A strong random password the Boss can hand over privately. */
export function generatePassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  let p = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  if (!/\d/.test(p)) p = p.slice(0, -1) + "7";
  if (!/[A-Za-z]/.test(p)) p = "k" + p.slice(1);
  return p;
}

export function PasswordField({
  value,
  onChange,
  label,
  autoComplete = "new-password",
  withGenerate,
  showRules = true,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  autoComplete?: string;
  withGenerate?: boolean;
  showRules?: boolean;
  id: string;
}) {
  const { s } = useStaffLang();
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            id={id}
            className="input pr-20"
            type={show ? "text" : "password"}
            autoComplete={autoComplete}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            maxLength={72}
            required
          />
          <button
            type="button"
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-semibold text-ink-3 hover:bg-paper"
            onClick={() => setShow(!show)}
            aria-pressed={show}
            aria-controls={id}
            aria-label={show ? s.login.hide : s.login.show}
          >
            {show ? s.accounts.hide : s.accounts.show}
          </button>
        </div>
        {withGenerate && (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => {
              onChange(generatePassword());
              setShow(true);
            }}
          >
            {s.accounts.generate}
          </button>
        )}
      </div>
      {showRules && <p className="mt-1 text-xs text-ink-4">{s.accounts.passwordRules}</p>}
    </div>
  );
}

export function AccountForm({
  emp,
  isMe,
  onClose,
  onSaved,
}: {
  emp?: EmployeePublic;
  isMe?: boolean;
  onClose: () => void;
  onSaved: (r: { invite?: { link: string } | null }) => void;
}) {
  const { s } = useStaffLang();
  const A = s.accounts;
  const [f, setF] = useState({
    full_name: emp?.full_name ?? "",
    email: emp?.email ?? "",
    username: emp?.username ?? "",
    role: (emp?.role ?? "BARISTA") as Role,
    can_reassign: emp?.can_reassign ?? false,
    can_manage_products: emp?.can_manage_products ?? true,
    can_manage_promotions: emp?.can_manage_promotions ?? false,
    can_edit_prices: emp?.can_edit_prices ?? false,
    preferred_language: (emp?.preferred_language ?? "en") as "en" | "es",
    active: emp?.active ?? true,
    mode: "password" as "password" | "invite",
    password: "",
    must_change: true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const station = f.role === "KITCHEN" || f.role === "BARISTA";
  // Your own account and the two primary Bosses keep their role and stay active.
  const locked = !!isMe || !!emp?.primary_admin_slot;

  const submit = async () => {
    if (!f.email.trim() && !f.username.trim()) return setError(A.needIdentifier);
    setBusy(true);
    setError(null);
    const common = {
      full_name: f.full_name,
      email: f.email.trim() || null,
      username: f.username.trim().toLowerCase() || null,
      role: f.role,
      can_reassign: f.can_reassign,
      can_manage_products: f.can_manage_products,
      can_manage_promotions: f.can_manage_promotions,
      can_edit_prices: f.can_edit_prices,
      preferred_language: f.preferred_language,
    };
    try {
      if (emp) {
        await api(`/api/admin/employees/${emp.id}`, { method: "PATCH", json: { ...common, ...(locked ? {} : { active: f.active }) } });
        onSaved({});
      } else {
        const r = await api<{ invite: { link: string } | null }>("/api/admin/employees", {
          method: "POST",
          json: { ...common, access: f.mode === "invite" ? { mode: "invite" } : { mode: "password", password: f.password, must_change: f.must_change } },
        });
        onSaved(r);
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={emp ? `${A.edit} · ${emp.full_name}` : A.newAccount.replace("+ ", "")}>
      <form
        className="grid gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label>
          <span className="label">{A.fullName}</span>
          <input className="input" name="full_name" required minLength={2} maxLength={80} autoComplete="off" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">
              {A.email} <span className="font-normal text-ink-4">({A.optional})</span>
            </span>
            <input className="input" name="email" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </label>
          <label>
            <span className="label">
              {A.username} <span className="font-normal text-ink-4">({A.optional})</span>
            </span>
            <input
              className="input"
              name="username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={f.username}
              onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase().replace(/\s/g, "") })}
            />
          </label>
        </div>
        <p className="-mt-2 text-xs text-ink-4">{A.usernameHint}</p>

        <fieldset>
          <legend className="label">{A.role}</legend>
          <div className="grid grid-cols-3 gap-2" role="radiogroup">
            {(["BARISTA", "KITCHEN", "ADMIN"] as Role[]).map((r) => (
              <button
                type="button"
                role="radio"
                aria-checked={f.role === r}
                key={r}
                disabled={locked}
                onClick={() => setF({ ...f, role: r })}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${f.role === r ? "border-ink bg-ink text-snow" : "border-line bg-white"} disabled:opacity-60`}
              >
                {ROLE_ICON[r]} {s.roles[r]}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-3">{emp?.primary_admin_slot ? A.primaryHint : s.roleHints[f.role]}</p>
        </fieldset>

        {station && (
          <label className="flex items-center justify-between gap-3 rounded-xl bg-paper p-3 text-sm">
            <span>
              <b>{A.canReassign}</b>
              <span className="block text-xs text-ink-3">{A.canReassignHint}</span>
            </span>
            <Toggle checked={f.can_reassign} onChange={(v) => setF({ ...f, can_reassign: v })} label={A.canReassign} />
          </label>
        )}
        {station && (
          <label className="flex items-center justify-between gap-3 rounded-xl bg-paper p-3 text-sm">
            <span>
              <b>{A.canManageProducts}</b>
              <span className="block text-xs text-ink-3">{A.canManageProductsHint}</span>
            </span>
            <Toggle checked={f.can_manage_products} onChange={(v) => setF({ ...f, can_manage_products: v })} label={A.canManageProducts} />
          </label>
        )}
        {station && (
          <label className="flex items-center justify-between gap-3 rounded-xl bg-paper p-3 text-sm">
            <span>
              <b>{A.canManagePromotions}</b>
              <span className="block text-xs text-ink-3">{A.canManagePromotionsHint}</span>
            </span>
            <Toggle checked={f.can_manage_promotions} onChange={(v) => setF({ ...f, can_manage_promotions: v })} label={A.canManagePromotions} />
          </label>
        )}
        {f.role !== "ADMIN" && (
          <label className="flex items-center justify-between gap-3 rounded-xl bg-paper p-3 text-sm">
            <span>
              <b>{A.canEditPrices}</b>
              <span className="block text-xs text-ink-3">{A.canEditPricesHint}</span>
            </span>
            <Toggle checked={f.can_edit_prices} onChange={(v) => setF({ ...f, can_edit_prices: v })} label={A.canEditPrices} />
          </label>
        )}
        <fieldset>
          <legend className="label">{A.language}</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {(["en", "es"] as const).map((l) => (
              <button
                type="button"
                role="radio"
                aria-checked={f.preferred_language === l}
                key={l}
                onClick={() => setF({ ...f, preferred_language: l })}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${f.preferred_language === l ? "border-ink bg-ink text-snow" : "border-line bg-white"}`}
              >
                {l === "en" ? "English" : "Español"}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-3">{A.languageHint}</p>
        </fieldset>

        {!emp && (
          <fieldset className="rounded-xl border border-line p-3">
            <legend className="px-1 text-sm font-semibold">{A.access}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["password", "invite"] as const).map((m) => (
                <label key={m} className={`cursor-pointer rounded-xl border-2 p-3 text-sm ${f.mode === m ? "border-leaf bg-leaf-l" : "border-line"}`}>
                  <input type="radio" name="access" className="sr-only" checked={f.mode === m} onChange={() => setF({ ...f, mode: m })} />
                  <b>{m === "password" ? A.accessPassword : A.accessInvite}</b>
                  <span className="mt-0.5 block text-xs text-ink-3">{m === "password" ? A.accessPasswordHint : A.accessInviteHint}</span>
                </label>
              ))}
            </div>
            {f.mode === "password" && (
              <div className="mt-3 grid gap-3">
                <PasswordField id="new-acct-pw" label={A.password} value={f.password} onChange={(v) => setF({ ...f, password: v })} withGenerate />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={f.must_change} onChange={(e) => setF({ ...f, must_change: e.target.checked })} />
                  {A.forceChange}
                </label>
              </div>
            )}
          </fieldset>
        )}

        {emp && !locked && (
          <label className="flex items-center justify-between gap-3 rounded-xl bg-paper p-3 text-sm">
            <span>
              <b>{A.accountActive}</b>
              <span className="block text-xs text-ink-3">{A.accountActiveHint}</span>
            </span>
            <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={A.accountActive} />
          </label>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">
            {error}
          </p>
        )}
        <button className="btn-primary btn-xl" disabled={busy}>
          {emp ? A.saveChanges : A.create}
        </button>
      </form>
    </Modal>
  );
}

export function ResetDialog({ emp, onClose, onDone }: { emp: EmployeePublic; onClose: () => void; onDone: (link: string | null) => void }) {
  const { s } = useStaffLang();
  const A = s.accounts;
  const [mode, setMode] = useState<"temporary" | "link">("link");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <Modal open onClose={onClose} title={A.resetTitle(emp.full_name)}>
      <form
        className="grid gap-4 p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ link: string | null }>(`/api/admin/employees/${emp.id}/reset`, {
              method: "POST",
              json: mode === "temporary" ? { mode, password } : { mode },
            });
            if (r.link) onDone(r.link);
            else setDone(true);
          } catch (err) {
            setError((err as Error).message);
          }
          setBusy(false);
        }}
      >
        {done ? (
          <>
            <p className="rounded-xl bg-leaf-l p-3 text-sm text-leaf-dp">{A.resetDone}</p>
            <button type="button" className="btn-primary btn-xl" onClick={() => onDone(null)}>
              {A.done}
            </button>
          </>
        ) : (
          <>
            <div className="grid gap-2">
              {(["link", "temporary"] as const).map((m) => (
                <label key={m} className={`cursor-pointer rounded-xl border-2 p-3 text-sm ${mode === m ? "border-leaf bg-leaf-l" : "border-line"}`}>
                  <input type="radio" name="reset" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
                  <b>{m === "link" ? A.resetLink : A.resetTemporary}</b>
                  <span className="mt-0.5 block text-xs text-ink-3">{m === "link" ? A.resetLinkHint : A.resetTemporaryHint}</span>
                </label>
              ))}
            </div>
            {mode === "temporary" && <PasswordField id="reset-pw" label={A.password} value={password} onChange={setPassword} withGenerate />}
            {error && (
              <p role="alert" className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">
                {error}
              </p>
            )}
            <button className="btn-primary btn-xl" disabled={busy}>
              {A.resetPassword}
            </button>
          </>
        )}
      </form>
    </Modal>
  );
}

export function LinkDialog({ title, link, hours, onClose }: { title: string; link: string; hours: number; onClose: () => void }) {
  const { s } = useStaffLang();
  const [copied, setCopied] = useState(false);
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="grid gap-4 p-6">
        <p className="text-sm text-ink-2">{s.accounts.linkHint(hours)}</p>
        <input className="input font-mono text-xs" readOnly value={link} onFocus={(e) => e.target.select()} aria-label={title} data-testid="one-time-link" />
        <div className="flex gap-2">
          <button
            className="btn-leaf flex-1"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
              } catch {
                /* the field stays selectable */
              }
            }}
          >
            {copied ? `✓ ${s.accounts.copied}` : s.accounts.copy}
          </button>
          <button className="btn-ghost" onClick={onClose}>
            {s.accounts.done}
          </button>
        </div>
      </div>
    </Modal>
  );
}
