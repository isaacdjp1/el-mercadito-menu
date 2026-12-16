"use client";
import QRCode from "qrcode";

export const tableUrl = (base: string, code: string) => `${base}/menu?table=${code}`;

export function qrDataUrl(url: string, size = 512) {
  return QRCode.toDataURL(url, { width: size, margin: 1, errorCorrectionLevel: "M", color: { dark: "#121211", light: "#ffffff" } });
}

/** A printable 1200×1600 PNG card: brand, table name, QR, bilingual prompt. */
export async function tableCardPng(name: string, url: string): Promise<Blob> {
  const W = 1200;
  const H = 1600;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#faf9f6";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#3d8c4a";
  ctx.fillRect(0, 0, W, 18);

  ctx.textAlign = "center";
  ctx.fillStyle = "#121211";
  ctx.font = "500 64px Jost, Futura, 'Century Gothic', sans-serif";
  ctx.fillText("El Mercadito", W / 2, 150);
  ctx.fillStyle = "#6b6963";
  ctx.font = "600 26px Inter, sans-serif";
  ctx.fillText("LEAMINGTON · DINE-IN", W / 2, 200);

  ctx.fillStyle = "#121211";
  ctx.font = "500 120px Jost, Futura, sans-serif";
  ctx.fillText(name, W / 2, 370);

  const img = new Image();
  img.src = await qrDataUrl(url, 820);
  await img.decode();
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, (W - 900) / 2, 430, 900, 900, 40);
  ctx.fill();
  ctx.drawImage(img, (W - 820) / 2, 470, 820, 820);

  ctx.fillStyle = "#121211";
  ctx.font = "600 46px Inter, sans-serif";
  ctx.fillText("Scan to order · Escanea para pedir", W / 2, 1420);
  ctx.fillStyle = "#6b6963";
  ctx.font = "400 30px Inter, sans-serif";
  ctx.fillText("Pay at the counter · Paga en el mostrador", W / 2, 1475);

  return new Promise((res) => c.toBlob((b) => res(b!), "image/png"));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const fileSafe = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
