"use client";
import { useState } from "react";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { cashRound } from "@/lib/pricing";
import { formatCents } from "@/lib/config";
import { PageHeader } from "../shell";
import { SoundSettings } from "./sound-settings";

export function SettingsAdmin({ initial, sound }: { initial: { tax_rate_bps: number; tax_label: string; default_prep_minutes: number }; sound: Parameters<typeof SoundSettings>[0]["initial"] }) {
  const { lang, s } = useStaffLang();
  const [rate, setRate] = useState((initial.tax_rate_bps / 100).toString());
  const [label, setLabel] = useState(initial.tax_label);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [prep, setPrep] = useState(initial.default_prep_minutes);
  const [prepMsg, setPrepMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const savePrep = async () => {
    setPrepMsg(null);
    try {
      const r = await api<{ default_prep_minutes: number }>("/api/admin/settings", { method: "PATCH", json: { default_prep_minutes: prep } });
      setPrep(r.default_prep_minutes);
      setPrepMsg({ ok: true, text: s.settings.saved });
    } catch (e) {
      setPrepMsg({ ok: false, text: (e as Error).message });
    }
  };
  const bps = Math.round(parseFloat(rate.replace(",", ".") || "0") * 100);

  const save = async () => {
    setMsg(null);
    try {
      const r = await api<{ tax_rate_bps: number; tax_label: string }>("/api/admin/settings", {
        method: "PATCH",
        json: { tax_rate_bps: bps, tax_label: label.trim() },
      });
      setRate((r.tax_rate_bps / 100).toString());
      setMsg({ ok: true, text: s.settings.saved });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  return (
    <>
      <PageHeader title={s.settings.title} />
      <div className="grid max-w-3xl gap-6">
        <SoundSettings initial={sound} />
        <section className="card p-6">
          <h2 className="font-display text-2xl font-medium">{s.settings.taxTitle}</h2>
          <p className="mt-1 text-sm text-ink-3">{s.settings.taxHelp}</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <label>
              <span className="label">{s.settings.taxRate}</span>
              <input className="input tabular-nums" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.,]/g, ""))} />
            </label>
            <label>
              <span className="label">{s.settings.taxLabel}</span>
              <input className="input" maxLength={20} value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <div className="flex items-end">
              <button className="btn-primary w-full" onClick={save} disabled={!(bps >= 0 && bps <= 5000) || !label.trim()}>
                {s.common.save}
              </button>
            </div>
          </div>
          {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-leaf" : "text-st-cancel"}`}>{msg.text}</p>}
        </section>

        <section className="card p-6" data-testid="default-prep">
          <h2 className="font-display text-2xl font-medium">{s.flow.defaultPrep}</h2>
          <p className="mt-1 text-sm text-ink-3">{s.flow.defaultPrepHelp}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button className="btn-ghost btn-sm min-w-11" disabled={prep <= 5} onClick={() => setPrep(prep - 5)}>
              −5
            </button>
            <span className="min-w-20 text-center font-display text-3xl font-medium tabular-nums">
              {prep} <span className="text-base text-ink-3">{s.flow.min}</span>
            </span>
            <button className="btn-ghost btn-sm min-w-11" disabled={prep >= 240} onClick={() => setPrep(prep + 5)}>
              +5
            </button>
            <button className="btn-primary ml-auto" onClick={savePrep} disabled={prep === initial.default_prep_minutes && !prepMsg}>
              {s.common.save}
            </button>
          </div>
          {prepMsg && <p className={`mt-3 text-sm ${prepMsg.ok ? "text-leaf" : "text-st-cancel"}`}>{prepMsg.text}</p>}
        </section>

        <section className="card p-6">
          <h2 className="font-display text-2xl font-medium">{s.settings.roundingTitle}</h2>
          <p className="mt-1 text-sm text-ink-3">{s.settings.roundingHelp}</p>
          <table className="mt-4 w-full max-w-sm text-sm tabular-nums">
            <thead>
              <tr className="text-left text-xs text-ink-4">
                <th className="py-1 font-semibold">{s.pay.method.CARD}</th>
                <th className="py-1 font-semibold">{s.pay.method.CASH}</th>
              </tr>
            </thead>
            <tbody>
              {[699, 1001, 1002, 1003, 1004, 1006, 1008].map((c) => (
                <tr key={c} className="border-t border-line">
                  <td className="py-1.5">{formatCents(c, lang)}</td>
                  <td className="py-1.5 font-semibold">{formatCents(cashRound(c), lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
