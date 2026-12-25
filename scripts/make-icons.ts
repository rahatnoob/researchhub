// Draws the app icons (public/icons/*.png) used when the app is installed
// on a phone or desktop. Plain code, no image package: a few shapes and a
// tiny PNG encoder (zlib comes with Node). Run: npx tsx scripts/make-icons.ts
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const INDIGO = [79, 70, 229]; // indigo-600
const WHITE = [255, 255, 255];

function crc32(buf: Buffer) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size: number, pixel: (x: number, y: number) => number[]) {
  const rows: Buffer[] = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4); // filter byte 0, then RGBA
    for (let x = 0; x < size; x++) row.set(pixel(x + 0.5, y + 0.5), 1 + x * 4);
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Inside a rounded rectangle? (all values as fractions of the icon size)
function inRoundRect(x: number, y: number, left: number, top: number, w: number, h: number, r: number) {
  const cx = Math.min(Math.max(x, left + r), left + w - r);
  const cy = Math.min(Math.max(y, top + r), top + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= left && x <= left + w && y >= top && y <= top + h;
}

// A white "paper" with three lines, on indigo. `inset` shrinks the drawing
// for the maskable icon (phones may cut its corners to a circle).
function draw(size: number, { rounded, scale }: { rounded: boolean; scale: number }) {
  return png(size, (px, py) => {
    const x = px / size;
    const y = py / size;
    const background = rounded ? inRoundRect(x, y, 0, 0, 1, 1, 0.2) : true;
    if (!background) return [0, 0, 0, 0];
    // map into the (scaled) drawing area around the centre
    const u = 0.5 + (x - 0.5) / scale;
    const v = 0.5 + (y - 0.5) / scale;
    const paper = inRoundRect(u, v, 0.28, 0.2, 0.44, 0.6, 0.05);
    const line = [0.36, 0.48, 0.6].some((ly, i) => v >= ly && v <= ly + 0.05 && u >= 0.35 && u <= (i === 2 ? 0.55 : 0.65));
    return [...(paper && !line ? WHITE : INDIGO), 255];
  });
}

writeFileSync("public/icons/icon-192.png", draw(192, { rounded: true, scale: 1 }));
writeFileSync("public/icons/icon-512.png", draw(512, { rounded: true, scale: 1 }));
writeFileSync("public/icons/maskable-512.png", draw(512, { rounded: false, scale: 0.75 }));
writeFileSync("public/icons/apple-touch-icon.png", draw(180, { rounded: false, scale: 0.9 }));
console.log("Icons written to public/icons/");
