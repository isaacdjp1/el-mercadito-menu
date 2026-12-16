// Personal notification sounds: each employee's own MP3, volume and mute.
// Needs the dev server (demo mode):  node tests/e2e/personal-sounds.mjs
import { mp3Bytes, framesFor } from "../fixtures/mp3.mjs";
const B = process.env.BASE_URL ?? "http://localhost:3000";
let f = 0, p = 0;
const ok = (c, m, x) => { console.log(c ? "  ✓" : "  ✗", m, c ? "" : JSON.stringify(x ?? "")); if (c) p++; else f++; };

async function login(email) {
  const r = await fetch(`${B}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "demo1234" }) });
  return r.headers.get("set-cookie").split(";")[0];
}
function client(cookie) {
  const call = async (path, o = {}) => {
    const headers = { cookie, ...(o.headers ?? {}) };
    let body = o.body;
    if (o.json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(o.json); }
    const res = await fetch(B + path, { method: o.method ?? "GET", headers, body });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, headers: res.headers, data: type.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  };
  call.upload = (bytes, name = "sound.mp3", type = "audio/mpeg", extra = {}) => {
    const fd = new FormData();
    fd.set("file", new File([bytes], name, { type }));
    return call("/api/me/sound", { method: "POST", body: fd, ...extra });
  };
  return call;
}

console.log("■ Each employee has their own sound");
const S = client(await login("sofia@demo.local")); // Barista
const K = client(await login("ana@demo.local")); // Kitchen
const A = client(await login("admin@demo.local")); // Boss
for (const c of [S, K, A]) await c("/api/me/sound", { method: "DELETE" }); // clean slate
await A("/api/admin/sound", { method: "DELETE" });

let s = (await S("/api/me/sound")).data;
ok(s.sound === null && s.restaurant === null && s.volume_pct === 80 && s.muted === false, "no personal and no restaurant sound → built-in chime, volume 80 %", s);

const bar = mp3Bytes(framesFor(2));
const kit = mp3Bytes(framesFor(3.5));
const up1 = await S.upload(bar, "barra.mp3");
const up2 = await K.upload(kit, "cocina.mp3");
ok(up1.status === 200 && up1.data.sound?.name === "barra.mp3" && Math.abs(up1.data.sound.duration_ms - 2000) < 60, "Barista uploads a 2 s MP3", up1.data);
ok(up2.status === 200 && up2.data.sound?.name === "cocina.mp3" && Math.abs(up2.data.sound.duration_ms - 3500) < 60, "Kitchen uploads a 3.5 s MP3", up2.data);
s = (await S("/api/me/sound")).data;
const k = (await K("/api/me/sound")).data;
ok(s.sound.name === "barra.mp3" && k.sound.name === "cocina.mp3", "each GET returns only that employee's own sound");
const fs = await S(s.sound.url), fk = await K(k.sound.url);
ok(fs.status === 200 && fs.data.length === bar.length && fk.data.length === kit.length, "each file route streams the employee's own MP3", [fs.data.length, bar.length, fk.data.length, kit.length]);
ok(fs.headers.get("content-type") === "audio/mpeg" && /private/.test(fs.headers.get("cache-control")) && fs.headers.get("x-content-type-options") === "nosniff", "served as private audio/mpeg with nosniff");
const cross = await K(s.sound.url); // Kitchen asks for the Barista's file URL
ok(cross.status !== 200 || cross.data.length === kit.length, "Kitchen using the Barista's file URL still only gets Kitchen's own file");
ok((await fetch(B + s.sound.url)).status === 401 && (await fetch(`${B}/api/me/sound`)).status === 401, "signed-out: 401 for settings and file");
ok((await A("/api/me/sound")).data.sound === null, "the Boss's personal sound is separate too (none set)");

console.log("■ Nobody can change another employee's sound");
const tamper = await S("/api/me/sound", { method: "PATCH", json: { volume_pct: 10, employee_id: "x" } });
ok(tamper.status === 400, "PATCH with an employee_id is rejected (strict schema)", tamper);
ok((await S("/api/me/sound", { method: "PATCH", json: { staff_id: "x" } })).status === 400, "PATCH with unknown fields only is rejected");
ok((await S("/api/me/sound", { method: "PATCH", json: {} })).status === 400, "PATCH with nothing to change is rejected");
ok((await S("/api/me/sound", { method: "PATCH", json: { volume_pct: 101 } })).status === 400 && (await S("/api/me/sound", { method: "PATCH", json: { volume_pct: 12.5 } })).status === 400, "volume must be a whole number 0–100");
await S("/api/me/sound", { method: "PATCH", json: { volume_pct: 35, muted: true } });
const k2 = (await K("/api/me/sound")).data;
ok(k2.volume_pct === 80 && k2.muted === false && k2.sound.name === "cocina.mp3", "Barista's volume/mute change leaves Kitchen untouched", k2);
const evil = await S("/api/me/sound", { method: "PATCH", json: { muted: false }, headers: { origin: "https://evil.example" } });
ok(evil.status === 403, "cross-site PATCH refused", evil.status);
const evilUp = await S.upload(bar, "x.mp3", "audio/mpeg", { headers: { origin: "https://evil.example" } });
ok(evilUp.status === 403, "cross-site upload refused", evilUp.status);
ok((await S("/api/me/sound", { method: "DELETE", headers: { origin: "https://evil.example" } })).status === 403, "cross-site restore refused");

console.log("■ Upload validation");
const bad = async (bytes, name, type, code, label) => { const r = await K.upload(bytes, name, type); ok(r.status === 400 && (!code || r.data.code === code), label, [r.status, r.data]); };
await bad(new TextEncoder().encode("hello, not audio"), "notes.mp3", "audio/mpeg", null, "a text file renamed .mp3 is rejected");
await bad(new TextEncoder().encode("RIFF....WAVEfmt "), "sound.wav", "audio/wav", null, "a WAV file is rejected");
await bad(mp3Bytes(framesFor(6)), "long.mp3", "audio/mpeg", null, "an MP3 longer than 5 s is rejected");
const big = new Uint8Array(3 * 1024 * 1024 + 4096); big.set(mp3Bytes(framesFor(1)));
await bad(big, "big.mp3", "audio/mpeg", null, "a file over 3 MB is rejected");
await bad(new Uint8Array(0), "empty.mp3", "audio/mpeg", null, "an empty file is rejected");
ok((await K("/api/me/sound")).data.sound.name === "cocina.mp3", "after failed uploads Kitchen's sound is unchanged");

console.log("■ Persistence, replace, restore, restaurant default");
const S2 = client(await login("sofia@demo.local")); // sign in again (new session, e.g. another device)
s = (await S2("/api/me/sound")).data;
ok(s.sound?.name === "barra.mp3" && s.volume_pct === 35 && s.muted === true, "after signing in again: same sound, volume and mute", s);
const oldUrl = s.sound.url;
const rep = await S2.upload(mp3Bytes(framesFor(1)), "nuevo.mp3");
ok(rep.status === 200 && rep.data.sound.name === "nuevo.mp3" && rep.data.sound.url !== oldUrl, "replace: new sound and a new file URL (no stale cache)");
ok((await S2(rep.data.sound.url)).data.length === mp3Bytes(framesFor(1)).length, "the replacement file is served");
const fd = new FormData(); fd.set("file", new File([mp3Bytes(framesFor(1.5))], "casa.mp3", { type: "audio/mpeg" }));
const rest = await A("/api/admin/sound", { method: "POST", body: fd });
ok(rest.status === 200, "the Boss sets a restaurant default sound", rest.status);
s = (await S2("/api/me/sound")).data;
ok(s.sound?.name === "nuevo.mp3" && s.restaurant?.url, "personal sound takes priority; the restaurant default is still known", s);
const del = await S2("/api/me/sound", { method: "DELETE" });
ok(del.status === 200 && del.data.sound === null && del.data.restaurant?.url, "restore default: back to the restaurant sound", del.data);
ok((await S2(oldUrl)).status === 404 && (await S2(rep.data.sound.url)).status === 404, "the removed personal file is no longer served");
ok((await K("/api/me/sound")).data.sound?.name === "cocina.mp3", "Barista restoring the default leaves Kitchen's sound in place");
ok((await S2("/api/me/sound")).data.volume_pct === 35, "volume preference survives restoring the default sound");

// tidy up the demo data
await S2("/api/me/sound", { method: "PATCH", json: { volume_pct: 80, muted: false } });
for (const c of [S2, K]) await c("/api/me/sound", { method: "DELETE" });
await A("/api/admin/sound", { method: "DELETE" });
console.log(f ? `\n${p} passed, ${f} failed` : `\nall ${p} personal-sound checks passed`);
process.exit(f ? 1 : 0);
