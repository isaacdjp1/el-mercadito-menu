// Generates the home-screen / install icons in public/icons from the leaf mark.
// Run: node scripts/make-icons.mjs   (uses sharp, installed with Next.js)
import sharp from "sharp";
import fs from "node:fs";

const LEAF = "M20.5 3.5c-7.6.2-13.4 3.2-15.4 8.6-1 2.7-.6 5.3.6 7.2L3.5 21.5l1.1 1 2.3-2.3c1.9 1.2 4.5 1.5 7.1.6 5.4-2 8.4-7.9 8.6-15.4l.1-1.9-2.2 0zM8.6 17.9l7.2-7.2-1.1-1.1-7.2 7.2c-.6-1.3-.7-2.9-.1-4.6C9 8.3 13.6 5.8 19.5 5.6c-.2 5.9-2.7 10.5-6.6 12-1.6.7-3.2.6-4.3.3z";
const INK = "#121211", LEAF_COLOR = "#5fb06d";

/** Leaf centred on a full-bleed ink square; `scale` = share of the side the leaf takes. */
const svg = (size, scale) => {
  const leaf = size * scale, off = (size - leaf) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="${INK}"/>
  <g transform="translate(${off} ${off}) scale(${leaf / 24})"><path fill="${LEAF_COLOR}" d="${LEAF}"/></g>
</svg>`);
};

fs.mkdirSync("public/icons", { recursive: true });
const out = [
  ["icon-192.png", 192, 0.6],
  ["icon-512.png", 512, 0.6],
  // Maskable: the platform may crop to a circle, so the leaf stays inside the 80% safe zone.
  ["maskable-512.png", 512, 0.46],
  // iOS adds its own rounded corners; no transparency allowed.
  ["apple-touch-icon.png", 180, 0.58],
];
for (const [name, size, scale] of out) {
  await sharp(svg(size, scale)).png({ compressionLevel: 9 }).toFile(`public/icons/${name}`);
  console.log("public/icons/" + name);
}
