#!/usr/bin/env node
/**
 * El Mercadito — Kitchen Print Agent (v1.0.0)
 *
 * Runs on the Windows PC next to the kitchen receipt printer. It asks the
 * El Mercadito server every few seconds for new KITCHEN tickets, prints each
 * one exactly once, and reports the result. No dependencies: Node.js 18+.
 *
 *   node el-mercadito-print-agent.mjs pair --server https://www.elmercaditomenu.com --code ABCD-EFGH
 *   node el-mercadito-print-agent.mjs run
 *   node el-mercadito-print-agent.mjs printers        (lists Windows printers)
 *   node el-mercadito-print-agent.mjs sample --width 80  (prints a sample, no server)
 *   node el-mercadito-print-agent.mjs status
 *
 * Security: the agent never sees an admin password or a database key. Pairing
 * trades a one-time code for a random device token, stored only on this PC
 * (data folder below); the server keeps just its hash. Remove the printer in
 * Admin → Devices & Printers to revoke it.
 *
 * Reliability: the server keeps the queue. A job the agent claimed but never
 * reported goes back to the queue after 90 s; failures are retried with
 * backoff; a local journal of printed job ids means a ticket printed just
 * before a crash or network loss is reported, not printed again.
 *
 * Data folder: %ProgramData%\ElMercaditoPrintAgent (Windows) or
 * ~/.el-mercadito-print-agent, or EM_PRINT_AGENT_DIR.
 * Debug/test: EM_PRINT_FILE_DIR=<folder> writes each ticket there instead of printing.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

export const VERSION = "1.0.0";
const IS_WIN = process.platform === "win32";

// ───────────────────────────── Ticket layout ────────────────────────────────

const ESC = 0x1b;
const GS = 0x1d;
export const COLUMNS = { 58: 32, 80: 48 };

const PC850 = {
  "Ç": 0x80, "ü": 0x81, "é": 0x82, "â": 0x83, "ä": 0x84, "à": 0x85, "ç": 0x87, "ê": 0x88, "ë": 0x89, "è": 0x8a, "ï": 0x8b, "î": 0x8c,
  "Ä": 0x8e, "É": 0x90, "ô": 0x93, "ö": 0x94, "ò": 0x95, "û": 0x96, "ù": 0x97, "Ö": 0x99, "Ü": 0x9a, "á": 0xa0, "í": 0xa1, "ó": 0xa2,
  "ú": 0xa3, "ñ": 0xa4, "Ñ": 0xa5, "ª": 0xa6, "º": 0xa7, "¿": 0xa8, "¡": 0xad, "«": 0xae, "»": 0xaf, "Á": 0xb5, "Â": 0xb6, "À": 0xb7,
  "Ê": 0xd2, "Ë": 0xd3, "È": 0xd4, "Í": 0xd6, "Î": 0xd7, "Ó": 0xe0, "Ô": 0xe2, "Ò": 0xe3, "Ú": 0xe9, "Û": 0xea, "Ù": 0xeb, "°": 0xf8, "·": 0xfa,
};

/** Characters the printer may not have, as safe look-alikes. */
export function plain(s) {
  return String(s ?? "")
    .replace(/[×✕]/g, "x")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function asciiOnly(s) {
  return plain(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿]/g, "?")
    .replace(/[¡]/g, "!")
    .replace(/[^\x20-\x7e]/g, "?");
}

/** Text → printer bytes (PC850 keeps Spanish accents; ASCII for printers that can't). */
export function encode(s, encoding = "PC850") {
  if (encoding === "ASCII") return Buffer.from(asciiOnly(s), "latin1");
  const out = [];
  for (const ch of plain(s)) {
    const c = ch.codePointAt(0);
    if (c >= 0x20 && c <= 0x7e) out.push(c);
    else if (PC850[ch] !== undefined) out.push(PC850[ch]);
    else out.push(...Buffer.from(asciiOnly(ch) || "?", "latin1"));
  }
  return Buffer.from(out);
}

/** Word wrap; every line is indented by `indent` and never exceeds `width` characters. */
export function wrap(text, width, indent = 0) {
  const room = Math.max(1, width - indent);
  const pad = " ".repeat(indent);
  const lines = [];
  let line = "";
  for (let w of plain(text).split(" ").filter(Boolean)) {
    while (w.length > room) {
      if (line) lines.push(line);
      line = "";
      lines.push(w.slice(0, room));
      w = w.slice(room);
    }
    if (!line) line = w;
    else if (line.length + 1 + w.length <= room) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return (lines.length ? lines : [""]).map((l) => (l ? pad + l : l));
}

const T = {
  en: { ticket: "KITCHEN TICKET", order: "ORDER", table: "TABLE", received: "Received", reprint: "*** REPRINT ***", reprinted: "Reprinted", test: "*** TEST PRINT ***", notes: "SPECIAL INSTRUCTIONS", note: "NOTE" },
  es: { ticket: "TICKET DE COCINA", order: "PEDIDO", table: "MESA", received: "Recibido", reprint: "*** REIMPRESION ***", reprinted: "Reimpreso", test: "*** PRUEBA DE IMPRESION ***", notes: "INSTRUCCIONES ESPECIALES", note: "NOTA" },
};
const TYPE = { en: { DINE_IN: "FOR HERE", TAKEAWAY: "TAKEAWAY" }, es: { DINE_IN: "PARA AQUI", TAKEAWAY: "PARA LLEVAR" } };

/**
 * Builds the ticket as a list of styled lines, then as ESC/POS bytes and as
 * plain text (the text is also what a non-ESC/POS Windows printer gets).
 */
export function layout(payload, opts = {}) {
  const width = COLUMNS[opts.width ?? 80] ?? 48;
  const lang = opts.language === "es" ? "es" : "en";
  const L = T[lang];
  const lines = [];
  const add = (text, style = {}) => {
    const w = style.double ? Math.floor(width / 2) : width;
    for (const l of wrap(text, w, style.indent ?? 0)) lines.push({ text: l, ...style });
  };
  const rule = () => lines.push({ text: "-".repeat(width) });

  add(payload.restaurant || "EL MERCADITO", { align: "center", double: true, bold: true });
  add(payload.kind === "TEST" ? L.test : L.ticket, { align: "center", bold: true });
  if (payload.kind === "REPRINT") add(L.reprint, { align: "center", bold: true, tall: true });
  rule();
  if (payload.order_number != null) add(`${L.order} #${payload.order_number}`, { align: "center", double: true, bold: true });
  if (payload.table) {
    const table = /^\s*bar\s*$/i.test(payload.table) ? "BAR" : payload.table.replace(/^Table\b/i, L.table).toUpperCase();
    add(table, { align: "center", double: true });
  }
  if (payload.order_type && TYPE[lang][payload.order_type]) add(TYPE[lang][payload.order_type], { align: "center", double: true, bold: true });
  add(`${L.received}: ${payload.received_local ?? ""}`);
  if (payload.kind === "REPRINT" && payload.reprinted_local) add(`${L.reprinted}: ${payload.reprinted_local}`);
  rule();
  for (const it of payload.items ?? []) {
    if (it.station && it.station !== "KITCHEN") continue; // never anything but kitchen items
    add(`${it.quantity} x ${String(it.name ?? "").toUpperCase()}`, { bold: true, tall: true });
    for (const c of it.choices ?? []) add(c.label ? `${c.label}: ${c.value}` : c.value, { indent: 3 });
    for (const x of it.extras ?? []) add(`+ ${x}`, { indent: 3 });
    if (it.notes) add(`! ${L.note}: ${it.notes}`, { indent: 3, bold: true });
    lines.push({ text: "" });
  }
  if (payload.order_notes) {
    rule();
    add(L.notes, { bold: true });
    add(payload.order_notes);
  }
  rule();
  add(payload.order_number != null ? `${L.ticket} · #${payload.order_number}` : L.ticket, { align: "center" });
  return { lines, width };
}

export function renderText(payload, opts = {}) {
  const { lines, width } = layout(payload, opts);
  return lines
    .map((l) => {
      const text = l.text;
      if (l.align !== "center") return text;
      const padding = Math.max(0, Math.floor((width - text.length) / 2));
      return " ".repeat(padding) + text;
    })
    .join("\n") + "\n\n\n";
}

export function renderEscPos(payload, opts = {}) {
  const encoding = opts.encoding === "ASCII" ? "ASCII" : "PC850";
  const { lines } = layout(payload, opts);
  const parts = [Buffer.from([ESC, 0x40])]; // initialise
  if (encoding === "PC850") parts.push(Buffer.from([ESC, 0x74, 0x02])); // code page PC850
  for (const l of lines) {
    parts.push(Buffer.from([ESC, 0x61, l.align === "center" ? 1 : 0]));
    parts.push(Buffer.from([ESC, 0x45, l.bold ? 1 : 0]));
    parts.push(Buffer.from([GS, 0x21, l.double ? 0x11 : l.tall ? 0x01 : 0x00]));
    parts.push(encode(l.text, encoding), Buffer.from([0x0a]));
  }
  parts.push(Buffer.from([ESC, 0x61, 0, ESC, 0x45, 0, GS, 0x21, 0]));
  parts.push(Buffer.from([0x0a, 0x0a, 0x0a, 0x0a])); // feed past the cutter
  parts.push(Buffer.from([GS, 0x56, 0x42, 0x03])); // partial cut (ignored by printers without a cutter)
  return Buffer.concat(parts);
}

// ───────────────────────────── Printing ─────────────────────────────────────

function run(cmd, args, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message || "failed").toString().trim().slice(0, 300)));
      else resolve(stdout.toString());
    });
  });
}

const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Sends raw bytes to a Windows printer through the spooler (winspool, RAW datatype). */
async function printWindowsRaw(printer, bytes) {
  const file = path.join(os.tmpdir(), `em-ticket-${process.pid}-${Date.now()}.bin`);
  fs.writeFileSync(file, bytes);
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class EmRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int l, DOCINFO d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int c, out int w);
  public static void Send(string printer, byte[] data) {
    IntPtr h; if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("Printer not found: " + printer + " (" + Marshal.GetLastWin32Error() + ")");
    try {
      var di = new DOCINFO { pDocName = "El Mercadito kitchen ticket", pDataType = "RAW" };
      if (StartDocPrinter(h, 1, di) == 0) throw new Exception("StartDocPrinter failed (" + Marshal.GetLastWin32Error() + ")");
      StartPagePrinter(h); int w; bool ok = WritePrinter(h, data, data.Length, out w); EndPagePrinter(h); EndDocPrinter(h);
      if (!ok || w != data.Length) throw new Exception("WritePrinter failed (" + Marshal.GetLastWin32Error() + ")");
    } finally { ClosePrinter(h); }
  }
}
"@
[EmRaw]::Send(${psQuote(printer)}, [System.IO.File]::ReadAllBytes(${psQuote(file)}))
`;
  try {
    await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function printWindowsText(printer, text) {
  const file = path.join(os.tmpdir(), `em-ticket-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(file, text, "utf8");
  try {
    await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `Get-Content -Raw -Encoding UTF8 ${psQuote(file)} | Out-Printer -Name ${psQuote(printer)}`]);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

function printNetwork(host, port, bytes, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const fail = (e) => {
      sock.destroy();
      reject(new Error(`Network printer ${host}:${port}: ${e.message ?? e}`));
    };
    sock.setTimeout(timeoutMs, () => fail(new Error("timed out")));
    sock.once("error", fail);
    sock.once("connect", () => sock.end(bytes));
    sock.once("close", (hadError) => !hadError && resolve());
  });
}

export async function listPrinters() {
  if (!IS_WIN) return [];
  try {
    const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-Printer | Select-Object -ExpandProperty Name"], 15_000);
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 50);
  } catch {
    return [];
  }
}

/** Prints one payload with the device settings from the server (local overrides win). */
export async function printPayload(payload, cfg, local = {}) {
  const width = Number(local.width ?? cfg.paper_width_mm ?? 80);
  const opts = { width, encoding: local.encoding ?? cfg.encoding, language: cfg.language };
  const fileDir = process.env.EM_PRINT_FILE_DIR || local.fileDir;
  if (fileDir) {
    fs.mkdirSync(fileDir, { recursive: true });
    const base = path.join(fileDir, `${Date.now()}-${payload.kind}-${payload.order_number ?? "test"}-${Math.random().toString(36).slice(2, 8)}`);
    fs.writeFileSync(`${base}.txt`, renderText(payload, opts));
    fs.writeFileSync(`${base}.bin`, renderEscPos(payload, opts));
    return;
  }
  const connection = local.connection ?? cfg.connection;
  if (connection === "NETWORK") {
    const host = local.host ?? cfg.network_host;
    if (!host) throw new Error("No printer IP address set (Admin → Devices & Printers)");
    return printNetwork(host, Number(local.port ?? cfg.network_port ?? 9100), renderEscPos(payload, opts));
  }
  const printer = local.printer ?? cfg.printer_name;
  if (!printer) throw new Error("No printer chosen (Admin → Devices & Printers)");
  if (!IS_WIN) throw new Error("Windows printers can only be used on Windows");
  if (connection === "TEXT") return printWindowsText(printer, renderText(payload, opts));
  return printWindowsRaw(printer, renderEscPos(payload, opts));
}

// ───────────────────────────── State on this PC ─────────────────────────────

export function dataDir() {
  if (process.env.EM_PRINT_AGENT_DIR) return process.env.EM_PRINT_AGENT_DIR;
  if (IS_WIN) return path.join(process.env.ProgramData || "C:\\ProgramData", "ElMercaditoPrintAgent");
  return path.join(os.homedir(), ".el-mercadito-print-agent");
}
const file = (n) => path.join(dataDir(), n);
function readJson(n, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(n), "utf8"));
  } catch {
    return fallback;
  }
}
function writeJson(n, v) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = file(`${n}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file(n));
}

/** Job ids printed on this PC (kept so a crash between printing and reporting never prints twice). */
export class Journal {
  constructor() {
    this.state = readJson("journal.json", { printed: [], unreported: [] });
  }
  has(id) {
    return this.state.printed.includes(id);
  }
  printed(id) {
    if (!this.has(id)) this.state.printed.push(id);
    this.state.printed = this.state.printed.slice(-2000);
    if (!this.state.unreported.includes(id)) this.state.unreported.push(id);
    writeJson("journal.json", this.state);
  }
  reported(id) {
    this.state.unreported = this.state.unreported.filter((x) => x !== id);
    writeJson("journal.json", this.state);
  }
}

// ───────────────────────────── Server ───────────────────────────────────────

async function call(server, pathname, body, token) {
  const res = await fetch(new URL(pathname, server), {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function pair({ server, code }) {
  if (!server || !code) throw new Error("Usage: pair --server https://www.elmercaditomenu.com --code ABCD-EFGH");
  const url = new URL(server);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("The server must use https://");
  const printers = await listPrinters();
  const res = await call(url.origin, "/api/print-agent/pair", { code, version: VERSION, host: os.hostname(), printers });
  writeJson("config.json", { server: url.origin, token: res.token, device: res.device, paired_at: new Date().toISOString(), local: readJson("config.json", {}).local ?? {} });
  log(`Paired as "${res.device.name}" (Kitchen). Start it with: node el-mercadito-print-agent.mjs run`);
  return res.device;
}

function singleInstance() {
  const lock = file("agent.lock");
  fs.mkdirSync(dataDir(), { recursive: true });
  let pid = 0;
  try {
    pid = Number(fs.readFileSync(lock, "utf8"));
  } catch {}
  if (pid && pid !== process.pid) {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      alive = e.code === "EPERM";
    }
    if (alive) throw new Error(`Another print agent is already running (pid ${pid}).`);
  }
  fs.writeFileSync(lock, String(process.pid));
  const release = () => {
    try {
      if (Number(fs.readFileSync(lock, "utf8")) === process.pid) fs.rmSync(lock);
    } catch {}
  };
  process.once("exit", release);
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => process.exit(0));
}

/** The main loop. Runs until stopped; survives network loss, printer errors and server restarts. */
export async function runAgent({ once = false } = {}) {
  const cfgFile = readJson("config.json", null);
  if (!cfgFile?.token) throw new Error("Not paired yet. Run: node el-mercadito-print-agent.mjs pair --server <url> --code <code>");
  if (!once) singleInstance();
  const journal = new Journal();
  let printers = [];
  let printersAt = 0;
  let wait = 2_000;
  log(`El Mercadito Print Agent ${VERSION} · ${cfgFile.server} · ${cfgFile.device?.name ?? "kitchen printer"}`);
  for (;;) {
    try {
      // Reports that never reached the server (printed, then the network dropped).
      for (const id of [...journal.state.unreported]) {
        await call(cfgFile.server, `/api/print-agent/jobs/${id}`, { ok: true }, cfgFile.token).catch((e) => {
          if (e.status === 404) return;
          throw e;
        });
        journal.reported(id);
      }
      if (Date.now() - printersAt > 5 * 60_000) {
        printers = await listPrinters();
        printersAt = Date.now();
      }
      const res = await call(cfgFile.server, "/api/print-agent/poll", { version: VERSION, host: os.hostname(), printers }, cfgFile.token);
      for (const job of res.jobs ?? []) {
        if (journal.has(job.id)) {
          log(`job ${job.id} was already printed here; reporting it`);
        } else {
          try {
            await printPayload(job.payload, res.device, cfgFile.local ?? {});
            log(`printed ${job.kind} #${job.payload?.order_number ?? "test"}`);
          } catch (e) {
            log(`print failed (${job.kind} #${job.payload?.order_number ?? "test"}): ${e.message}`);
            await call(cfgFile.server, `/api/print-agent/jobs/${job.id}`, { ok: false, error: String(e.message).slice(0, 300) }, cfgFile.token).catch(() => {});
            continue;
          }
        }
        journal.printed(job.id);
        await call(cfgFile.server, `/api/print-agent/jobs/${job.id}`, { ok: true }, cfgFile.token);
        journal.reported(job.id);
      }
      wait = res.poll_ms ?? 4_000;
    } catch (e) {
      if (e.status === 401) {
        log(`${e.message}`);
        wait = 60_000;
      } else {
        log(`server not reachable (${e.message}); retrying`);
        wait = Math.min(Math.max(wait * 2, 4_000), 30_000);
      }
    }
    if (once) return;
    await sleep(wait);
  }
}

// ───────────────────────────── Command line ─────────────────────────────────

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

const SAMPLE = {
  version: 1,
  kind: "TEST",
  restaurant: "EL MERCADITO",
  order_number: 107,
  table: "Table 4",
  order_type: "TAKEAWAY",
  received_local: "12:45 PM",
  printed_for: "KITCHEN",
  order_notes: "Peanut allergy — please no nuts",
  items: [
    { station: "KITCHEN", quantity: 2, name: "The Canuck", choices: [{ label: "Eggs", value: "Over Easy" }, { label: "Protein", value: "Bacon" }, { label: "Bread", value: "Multigrain" }], extras: ["2x Avocado"], notes: "Well done" },
    { station: "KITCHEN", quantity: 1, name: "Huevos rancheros", choices: [{ label: "Salsa", value: "Picante" }], extras: [], notes: null },
  ],
};

async function main() {
  const a = args(process.argv.slice(2));
  const cmd = a._[0] ?? "run";
  if (cmd === "pair") await pair({ server: a.server, code: a.code });
  else if (cmd === "run") await runAgent();
  else if (cmd === "printers") console.log((await listPrinters()).join("\n") || "(no Windows printers found)");
  else if (cmd === "sample") {
    const cfg = readJson("config.json", {});
    await printPayload(SAMPLE, { ...(cfg.device ?? {}), paper_width_mm: Number(a.width ?? cfg.device?.paper_width_mm ?? 80) }, { ...(cfg.local ?? {}), ...(a.printer ? { printer: a.printer, connection: "WINDOWS" } : {}), ...(a.host ? { host: a.host, connection: "NETWORK" } : {}), ...(a.text ? { connection: "TEXT" } : {}) });
    log("sample sent");
  } else if (cmd === "preview") process.stdout.write(renderText(SAMPLE, { width: Number(a.width ?? 80), language: a.lang }));
  else if (cmd === "status") {
    const cfg = readJson("config.json", null);
    console.log(cfg ? `Paired with ${cfg.server} as "${cfg.device?.name}" since ${cfg.paired_at}. Data: ${dataDir()}` : `Not paired. Data folder: ${dataDir()}`);
  } else {
    console.log("Commands: pair --server URL --code CODE | run | printers | sample [--width 58|80] [--printer NAME | --host IP] | preview [--width 58|80] [--lang es] | status");
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
