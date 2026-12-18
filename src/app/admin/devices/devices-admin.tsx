"use client";
import { useCallback, useEffect, useState } from "react";
import { api, clock } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Modal, Toggle } from "@/components/ui";
import { PageHeader } from "../shell";

interface Device {
  id: string;
  name: string;
  station: "KITCHEN";
  connection: "WINDOWS" | "NETWORK" | "TEXT";
  printer_name: string | null;
  printer_model: string | null;
  network_host: string | null;
  network_port: number | null;
  paper_width_mm: 58 | 80;
  encoding: "PC850" | "ASCII";
  language: "en" | "es";
  auto_print: boolean;
  active: boolean;
  paired: boolean;
  pairing_open: boolean;
  online: boolean;
  last_seen_at: string | null;
  last_print_at: string | null;
  last_error: string | null;
  agent_version: string | null;
  agent_host: string | null;
  available_printers: string[];
  pending: number;
  failed: number;
}
interface Job {
  id: string;
  device_id: string;
  ticket_id: string | null;
  kind: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  printed_at: string | null;
  order_number: number | null;
  table: string | null;
}

const SERVER = typeof window !== "undefined" ? window.location.origin : "";

export function DevicesAdmin() {
  const { lang, s } = useStaffLang();
  const D = s.devices;
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ name: string; code: string; expires: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ devices: Device[]; jobs: Job[] }>("/api/admin/printers");
      setDevices(r.devices);
      setJobs(r.jobs);
      setError(null);
    } catch (e) {
      const m = (e as Error).message;
      setError(/print_devices|print_jobs|does not exist|schema cache|Internal/i.test(m) ? D.needsMigration : m);
      setDevices([]);
    }
  }, [D.needsMigration]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const id = setInterval(load, 10_000);
    return () => clearInterval(id);
  }, [load]);

  const flash = (m: string) => {
    setNote(m);
    setTimeout(() => setNote(null), 3000);
  };
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) flash(ok);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };

  const add = async () => {
    const name = window.prompt(D.namePrompt, D.defaultName)?.trim();
    if (!name) return;
    try {
      const r = await api<{ device: Device; pairing_code: string; expires_at: string }>("/api/admin/printers", { method: "POST", json: { name } });
      setPairing({ name, code: r.pairing_code, expires: r.expires_at });
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };

  return (
    <div>
      <PageHeader
        eyebrow={D.eyebrow}
        title={s.nav.devices}
        actions={
          <button className="btn-primary" onClick={add} data-testid="printer-add">
            {D.add}
          </button>
        }
      />
      <p className="mb-2 max-w-3xl text-ink-2">{D.intro}</p>
      <p className="mb-6 flex flex-wrap gap-3 text-sm">
        <a className="font-semibold text-leaf underline" href="/print-agent/README.html" target="_blank" rel="noreferrer">
          {D.guide}
        </a>
        <a className="font-semibold text-leaf underline" href="/print-agent/el-mercadito-print-agent.mjs" download>
          {D.download}
        </a>
      </p>
      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel" data-testid="devices-error">{error}</p>}
      {note && <p role="status" className="mb-4 rounded-xl bg-st-ready-bg p-3 text-sm font-semibold text-st-ready">{note}</p>}

      {devices && devices.length === 0 && !error && <p className="rounded-2xl border-2 border-dashed border-line p-8 text-center text-ink-3">{D.none}</p>}
      <div className="grid gap-5 xl:grid-cols-2">
        {(devices ?? []).map((d) => (
          <DeviceCard
            key={d.id}
            d={d}
            D={D}
            lang={lang}
            onSave={(patch) => run(() => api(`/api/admin/printers/${d.id}`, { method: "PATCH", json: patch }), D.saved)}
            onTest={() => run(() => api(`/api/admin/printers/${d.id}`, { method: "POST", json: { action: "test" } }), D.testSent)}
            onCode={async () => {
              try {
                const r = await api<{ pairing_code: string; expires_at: string }>(`/api/admin/printers/${d.id}`, { method: "POST", json: { action: "pairing_code" } });
                setPairing({ name: d.name, code: r.pairing_code, expires: r.expires_at });
              } catch (e) {
                setError((e as Error).message);
              }
              await load();
            }}
            onRemove={() => window.confirm(D.removeConfirm) && run(() => api(`/api/admin/printers/${d.id}`, { method: "POST", json: { action: "revoke" } }))}
          />
        ))}
      </div>

      <h2 className="mt-10 mb-3 font-display text-2xl font-medium">{D.jobs}</h2>
      {jobs.length === 0 ? (
        <p className="text-sm text-ink-3">{D.noJobs}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
          <table className="w-full min-w-[40rem] text-left text-sm" data-testid="print-jobs">
            <thead className="border-b border-line text-xs tracking-wide text-ink-4 uppercase">
              <tr>
                <th className="px-4 py-2.5">{D.colTime}</th>
                <th className="px-4 py-2.5">{D.colOrder}</th>
                <th className="px-4 py-2.5">{D.colKind}</th>
                <th className="px-4 py-2.5">{D.colStatus}</th>
                <th className="px-4 py-2.5">{D.colTries}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {jobs.map((j) => (
                <tr key={j.id} data-testid="print-job" data-status={j.status} data-kind={j.kind}>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">{clock(j.created_at)}</td>
                  <td className="px-4 py-2.5">{j.order_number ? `#${j.order_number} · ${j.table ?? ""}` : "—"}</td>
                  <td className="px-4 py-2.5">{D.kind[j.kind] ?? j.kind}</td>
                  <td className="px-4 py-2.5">
                    <span className={`font-semibold ${j.status === "FAILED" ? "text-st-cancel" : j.status === "PRINTED" ? "text-st-ready" : "text-ink-2"}`}>{D.status[j.status] ?? j.status}</span>
                    {j.last_error && <span className="block max-w-xs truncate text-xs text-ink-4" title={j.last_error}>{j.last_error}</span>}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{j.attempts}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {(j.status === "FAILED" || j.status === "CANCELLED") && (
                      <button className="btn-ghost btn-sm" onClick={() => run(() => api(`/api/admin/print-jobs/${j.id}`, { method: "POST", json: { action: "retry" } }))}>
                        {D.retry}
                      </button>
                    )}
                    {(j.status === "PENDING" || j.status === "FAILED") && (
                      <button className="btn-ghost btn-sm ml-1" onClick={() => run(() => api(`/api/admin/print-jobs/${j.id}`, { method: "POST", json: { action: "cancel" } }))}>
                        {D.cancel}
                      </button>
                    )}
                    {j.ticket_id && (
                      <button className="btn-ghost btn-sm ml-1" data-testid="job-reprint" onClick={() => run(() => api(`/api/tickets/${j.ticket_id}`, { method: "POST", json: { action: "reprint" } }), s.kitchen.reprinted)}>
                        {D.reprint}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!pairing} onClose={() => setPairing(null)} title={`${D.pairTitle} · ${pairing?.name ?? ""}`}>
        {pairing && (
          <div className="grid gap-4">
            <p className="text-ink-2">{D.pairHelp}</p>
            <p className="rounded-2xl bg-paper py-5 text-center font-mono text-4xl font-bold tracking-[0.2em]" data-testid="pairing-code">
              {pairing.code}
            </p>
            <p className="text-center text-sm text-ink-3">{D.expires(clock(pairing.expires))}</p>
            <div>
              <p className="mb-1 text-xs font-semibold tracking-wide text-ink-4 uppercase">{D.command}</p>
              <pre className="overflow-x-auto rounded-xl bg-ink p-3 text-xs text-snow">{`node el-mercadito-print-agent.mjs pair --server ${SERVER} --code ${pairing.code}`}</pre>
            </div>
            <button className="btn-primary" onClick={() => setPairing(null)}>
              {D.close}
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}

function DeviceCard({
  d,
  D,
  lang,
  onSave,
  onTest,
  onCode,
  onRemove,
}: {
  d: Device;
  D: ReturnType<typeof useStaffLang>["s"]["devices"];
  lang: "en" | "es";
  onSave: (patch: Partial<Device>) => void;
  onTest: () => void;
  onCode: () => void;
  onRemove: () => void;
}) {
  const [f, setF] = useState({
    name: d.name,
    connection: d.connection,
    printer_name: d.printer_name ?? "",
    printer_model: d.printer_model ?? "",
    network_host: d.network_host ?? "",
    network_port: d.network_port ?? 9100,
    paper_width_mm: d.paper_width_mm,
    language: d.language ?? lang,
    encoding: d.encoding,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const when = (t: string | null) => (t ? clock(t) : D.never);

  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm" data-testid="printer-card" data-online={d.online}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold">{d.name}</h3>
          <p className="text-sm text-ink-3">{D.station}</p>
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${
            !d.paired ? "bg-paper text-ink-3" : d.online ? "bg-st-ready-bg text-st-ready" : "bg-amber-100 text-amber-900"
          }`}
          data-testid="printer-state"
        >
          <span className={`size-2 rounded-full ${!d.paired ? "bg-ink-4" : d.online ? "bg-st-ready" : "bg-amber-500"}`} />
          {!d.paired ? D.notPaired : d.online ? D.online : D.offline}
        </span>
      </header>
      <p className="mt-2 text-sm text-ink-2">
        {D.lastSeen(when(d.last_seen_at))} · {D.lastPrint(when(d.last_print_at))}
        {d.agent_host && <span className="block text-ink-3">{D.agent(d.agent_host, d.agent_version ?? "?")}</span>}
      </p>
      <p className="mt-1 flex gap-3 text-sm">
        <span>{D.pending(d.pending)}</span>
        <span className={d.failed ? "font-semibold text-st-cancel" : ""}>{D.failed(d.failed)}</span>
      </p>
      {d.last_error && (
        <p className="mt-2 rounded-lg bg-st-cancel-bg px-3 py-2 text-xs text-st-cancel">
          {D.lastError}: {d.last_error}
        </p>
      )}

      <div className="mt-4 grid gap-3">
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          {D.autoPrint}
          <Toggle checked={d.auto_print} onChange={(v) => onSave({ auto_print: v })} label={D.autoPrint} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          {D.active}
          <Toggle checked={d.active} onChange={(v) => onSave({ active: v })} label={D.active} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="font-medium">{s_name(lang)}</span>
            <input className="input" value={f.name} maxLength={60} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="font-medium">{D.connection}</span>
            <select className="input" value={f.connection} onChange={(e) => set("connection", e.target.value as Device["connection"])} data-testid="printer-connection">
              <option value="WINDOWS">{D.connWindows}</option>
              <option value="NETWORK">{D.connNetwork}</option>
              <option value="TEXT">{D.connText}</option>
            </select>
          </label>
          {f.connection === "NETWORK" ? (
            <>
              <label className="grid gap-1 text-sm">
                <span className="font-medium">{D.host}</span>
                <input className="input" value={f.network_host} placeholder="192.168.1.50" onChange={(e) => set("network_host", e.target.value)} />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="font-medium">{D.port}</span>
                <input className="input" type="number" min={1} max={65535} value={f.network_port} onChange={(e) => set("network_port", Number(e.target.value))} />
              </label>
            </>
          ) : (
            <label className="grid gap-1 text-sm sm:col-span-2">
              <span className="font-medium">{D.printer}</span>
              {d.available_printers.length ? (
                <select className="input" value={f.printer_name} onChange={(e) => set("printer_name", e.target.value)} data-testid="printer-select">
                  <option value="">{D.printerPick}</option>
                  {d.available_printers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              ) : (
                <input className="input" value={f.printer_name} placeholder="POS-80" onChange={(e) => set("printer_name", e.target.value)} />
              )}
              <span className="text-xs text-ink-4">{D.printerHint}</span>
            </label>
          )}
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{D.paper}</span>
            <select className="input" value={f.paper_width_mm} onChange={(e) => set("paper_width_mm", Number(e.target.value) as 58 | 80)}>
              <option value={80}>80 mm</option>
              <option value={58}>58 mm</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{D.language}</span>
            <select className="input" value={f.language} onChange={(e) => set("language", e.target.value as "en" | "es")}>
              <option value="en">English</option>
              <option value="es">Español</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{D.encoding}</span>
            <select className="input" value={f.encoding} onChange={(e) => set("encoding", e.target.value as Device["encoding"])}>
              <option value="PC850">{D.encPc850}</option>
              <option value="ASCII">{D.encAscii}</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{D.model}</span>
            <input className="input" value={f.printer_model} maxLength={120} onChange={(e) => set("printer_model", e.target.value)} />
          </label>
        </div>
      </div>

      <footer className="mt-5 flex flex-wrap gap-2">
        <button
          className="btn-primary"
          data-testid="printer-save"
          onClick={() =>
            onSave({
              name: f.name.trim(),
              connection: f.connection,
              printer_name: f.printer_name.trim() || null,
              printer_model: f.printer_model.trim() || null,
              network_host: f.network_host.trim() || null,
              network_port: f.connection === "NETWORK" ? f.network_port || 9100 : null,
              paper_width_mm: f.paper_width_mm,
              language: f.language,
              encoding: f.encoding,
            })
          }
        >
          {D.save}
        </button>
        <button className="btn-ghost" onClick={onTest} disabled={!d.paired} data-testid="printer-test">
          {D.test}
        </button>
        <button className="btn-ghost" onClick={onCode} data-testid="printer-code">
          {D.newCode}
        </button>
        <button className="btn-ghost text-st-cancel" onClick={onRemove}>
          {D.remove}
        </button>
      </footer>
    </section>
  );
}

const s_name = (lang: "en" | "es") => (lang === "es" ? "Nombre" : "Name");
