#!/usr/bin/env node
/**
 * Generates the app icons as PNGs.
 *
 * These matter more than usual here: iOS only delivers web push to a site the
 * user has added to their home screen, and without a real apple-touch-icon iOS
 * puts a screenshot of the page on the home screen instead of an icon. So the
 * icons are part of the notification pipeline, not decoration.
 *
 * Drawn procedurally rather than committed as binaries so the design stays
 * reviewable in the diff. Run `pnpm --filter @rogueplanner/web icons` to
 * regenerate.
 */
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUTPUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

const INK = [15, 23, 42]; // slate-900 background
const ACCENT = [56, 189, 248]; // sky-400
const LIGHT = [248, 250, 252]; // slate-50

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, checksum]);
}

function encodePng(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlace

  // Each scanline is prefixed with its filter type; 0 means "store as-is".
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    pixels.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Smooth coverage of a disc at a pixel, for cheap anti-aliasing. */
function discCoverage(x, y, cx, cy, radius) {
  const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
  return Math.min(1, Math.max(0, radius + 0.5 - distance));
}

/** Coverage of a rounded square covering the whole canvas. */
function roundedSquareCoverage(x, y, size, radius) {
  const px = x + 0.5;
  const py = y + 0.5;
  const dx = Math.max(radius - px, px - (size - radius), 0);
  const dy = Math.max(radius - py, py - (size - radius), 0);
  if (dx === 0 || dy === 0) {
    // Straight edges: inside unless outside the canvas.
    return px >= 0 && py >= 0 && px <= size && py <= size ? 1 : 0;
  }
  return Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(dx, dy)));
}

function blend(target, offset, colour, alpha) {
  for (let channel = 0; channel < 3; channel += 1) {
    const existing = target[offset + channel];
    target[offset + channel] = Math.round(
      existing * (1 - alpha) + colour[channel] * alpha,
    );
  }
  target[offset + 3] = Math.round(
    target[offset + 3] * (1 - alpha) + 255 * alpha,
  );
}

/**
 * The mark: two discs on a dark rounded square, joined by a bar. Two players,
 * paired — which is the whole point of the app.
 */
function drawIcon(size, { padded }) {
  const pixels = Buffer.alloc(size * size * 4, 0);

  // A maskable icon needs its content inside the safe zone, because the
  // platform may crop the corners into a circle.
  const inset = padded ? size * 0.1 : 0;
  const canvas = size - inset * 2;

  const discRadius = canvas * 0.15;
  const centreY = size / 2;
  const leftX = inset + canvas * 0.33;
  const rightX = inset + canvas * 0.67;
  const barHalfHeight = canvas * 0.035;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;

      const background = padded
        ? roundedSquareCoverage(x - inset, y - inset, canvas, canvas * 0.22)
        : roundedSquareCoverage(x, y, size, size * 0.22);
      if (background > 0) blend(pixels, offset, INK, background);

      // Connecting bar, drawn before the discs so they sit on top of it.
      if (x >= leftX && x <= rightX && Math.abs(y + 0.5 - centreY) <= barHalfHeight) {
        blend(pixels, offset, ACCENT, 1);
      }

      const left = discCoverage(x, y, leftX, centreY, discRadius);
      if (left > 0) blend(pixels, offset, LIGHT, left);

      const right = discCoverage(x, y, rightX, centreY, discRadius);
      if (right > 0) blend(pixels, offset, ACCENT, right);
    }
  }

  return pixels;
}

mkdirSync(OUTPUT_DIR, { recursive: true });

const targets = [
  { file: 'icon-192.png', size: 192, padded: false },
  { file: 'icon-512.png', size: 512, padded: false },
  { file: 'icon-maskable-512.png', size: 512, padded: true },
  // iOS home-screen icon. Must be a PNG and must not rely on transparency.
  { file: 'apple-touch-icon.png', size: 180, padded: false },
];

for (const { file, size, padded } of targets) {
  const png = encodePng(size, drawIcon(size, { padded }));
  writeFileSync(join(OUTPUT_DIR, file), png);
  process.stdout.write(`wrote ${file} (${size}x${size}, ${png.length} bytes)\n`);
}
