import type { Orientation } from './ball-rotation';
import { ellipse, sphere } from './arena-materials';
import { R } from './pool';

type Color = readonly [number, number, number];
const IVORY: Color = [251, 244, 218];
const LABEL: Color = [255, 248, 225];
const INK: Color = [32, 35, 48];
const CUE_DOT: Color = [201, 58, 52];
const COLORS: Color[] = [
  IVORY, [255, 205, 41], [51, 118, 222], [230, 64, 64], [153, 89, 191],
  [245, 137, 51], [50, 160, 81], [161, 64, 79], [38, 41, 57],
];
export function enamelColour(id: number): Color {
  return COLORS[id <= 8 ? id : id - 8];
}
const LABEL_RADIUS = .45;
const LABEL_Z = Math.sqrt(1 - LABEL_RADIUS * LABEL_RADIUS);
const PIP_RADIUS = .135;
const PIP_Z = Math.sqrt(1 - PIP_RADIUS * PIP_RADIUS);
const LETTER_TILE = 80;
const BLEED = 3;
const GLYPH_LEVELS = 5; // 80, 40, 20, 10 and 5 texels across the badge.
const clamp = (n: number) => Math.max(0, Math.min(1, n));

type Disk = {
  offsets: Uint16Array;
  normals: Float32Array;
  alpha: Uint8ClampedArray;
};
const disks = new Map<string, Disk>();

function disk(size: number, bleed: number): Disk {
  const key = size + "/" + bleed;
  const cached = disks.get(key);
  if (cached) return cached;
  const offsets = [], normals = [];
  const alpha = new Uint8ClampedArray(size * size);
  const centre = size / 2, radius = centre - bleed;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + .5 - centre, dy = centre - y - .5;
      const distance = Math.hypot(dx, dy);
      const coverage = clamp(centre + .5 - distance);
      if (!coverage) continue;
      const scale = Math.max(radius, distance);
      const nx = dx / scale, ny = dy / scale;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const offset = y * size + x;
      offsets.push(offset);
      // The same pixel spans more of the spherical surface near the silhouette.
      const sharpness = radius * Math.max(.18, nz);
      const glyphFootprint = (LETTER_TILE - 1) / (2 * LABEL_RADIUS * sharpness);
      const glyphLevel = Math.max(0, Math.min(GLYPH_LEVELS - 1, Math.log2(glyphFootprint)));
      normals.push(nx, ny, nz, sharpness, glyphLevel);
      alpha[offset] = Math.round(coverage * 255);
    }
  }
  const result = { offsets: new Uint16Array(offsets), normals: new Float32Array(normals), alpha };
  disks.set(key, result);
  return result;
}

const digits = new Map<number, Uint8Array>();
function inkFor(id: number) {
  const existing = digits.get(id);
  if (existing) return existing;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LETTER_TILE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold ' + (id < 10 ? 65 : 50) + 'px Arial, sans-serif';
  const text = String(id);
  const metrics = ctx.measureText(text);
  const baseline = (LETTER_TILE + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  ctx.fillText(text, LETTER_TILE / 2, baseline, LETTER_TILE * .82);
  if (id === 6 || id === 9) ctx.fillRect(29, baseline + 3, 22, 2.8);
  const rgba = ctx.getImageData(0, 0, LETTER_TILE, LETTER_TILE).data;
  const mask = new Uint8Array(LETTER_TILE * LETTER_TILE);
  for (let i = 0; i < mask.length; i++) mask[i] = rgba[4 * i + 3];
  digits.set(id, mask);
  return mask;
}

type GlyphLevel = { size: number; mask: Uint8Array };
const filteredNumerals = new WeakMap<Uint8Array, GlyphLevel[]>();

function glyphLevels(mask: Uint8Array) {
  const cached = filteredNumerals.get(mask);
  if (cached) return cached;
  const levels = [{ size: LETTER_TILE, mask }];
  while (levels.length < GLYPH_LEVELS) {
    const previous = levels[levels.length - 1], size = previous.size / 2;
    const next = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const p = 2 * (y * previous.size + x), row = p + previous.size;
      next[y * size + x] = Math.round((previous.mask[p] + previous.mask[p + 1] +
        previous.mask[row] + previous.mask[row + 1]) / 4);
    }
    levels.push({ size, mask: next });
  }
  filteredNumerals.set(mask, levels);
  return levels;
}

function sampleInk({ mask, size }: GlyphLevel, u: number, v: number) {
  const x = u * (size - 1), y = v * (size - 1);
  const i = Math.floor(x), j = Math.floor(y);
  const fx = x - i, fy = y - j, at = j * size + i;
  const top = mask[at] + (mask[at + 1] - mask[at]) * fx;
  const bottom = mask[at + size] + (mask[at + size + 1] - mask[at + size]) * fx;
  return top + (bottom - top) * fy;
}

function inkAt(levels: GlyphLevel[], x: number, y: number, lod: number) {
  const u = .5 + x / (2 * LABEL_RADIUS), v = .5 - y / (2 * LABEL_RADIUS);
  if (u <= 0 || v <= 0 || u >= 1 || v >= 1) return 0;
  const i = Math.floor(lod), ink = sampleInk(levels[i], u, v);
  if (lod === i) return ink / 255;
  return (ink + (sampleInk(levels[i + 1], u, v) - ink) * (lod - i)) / 255;
}

let glaze: HTMLCanvasElement | undefined;
function lacquer(diameter: number) {
  const size = diameter + 2 * BLEED;
  if (glaze?.width === size) return glaze;
  const s = document.createElement('canvas');
  s.width = s.height = size;
  const sc = s.getContext('2d')!;
  const scale = diameter / (2 * R), extent = size / (2 * scale);
  sc.setTransform(scale, 0, 0, scale, size / 2, size / 2);
  const g = sc.createRadialGradient(-4.4, -5.2, .8, -.6, -1.3, R + 1);
  g.addColorStop(0, "rgba(255,254,233,.33)"); g.addColorStop(.31, "rgba(255,255,240,.12)");
  g.addColorStop(.52, "rgba(252,252,239,0)"); g.addColorStop(.66, "rgba(38,40,33,.07)");
  g.addColorStop(.83, "rgba(20,25,21,.26)"); g.addColorStop(.97, "rgba(11,15,12,.54)");
  g.addColorStop(1, "rgba(13,17,14,.60)");
  sc.fillStyle = g; sc.fillRect(-extent, -extent, extent * 2, extent * 2);
  // The warm overhead strip and cool reflected rail stay fixed as the paint rolls.
  sc.beginPath(); sc.ellipse(0,0,R-1.6,R-1.6,0,3.5,4.78);
  sc.strokeStyle='#fff9ce88'; sc.lineWidth=.85; sc.stroke();
  sc.beginPath(); sc.ellipse(0,0,R-1.4,R-1.4,0,-.52,.47);
  sc.strokeStyle='#a1f9ff69'; sc.lineWidth=1.15; sc.stroke();
  // Fixed, painted specular highlights stay above the rotating enamel.
  ellipse(sc, -4.6, -6.5, 3.35, 1.8, -.43); sc.fillStyle = "rgba(255,253,232,.66)"; sc.fill();
  ellipse(sc, -4.55, -6.7, 2.3, .92, -.43); sc.fillStyle = "rgba(255,255,247,.76)"; sc.fill();
  ellipse(sc, -.35, -9.25, 1.35, .59, -.22); sc.fillStyle = "rgba(255,255,243,.74)"; sc.fill();
  sc.beginPath(); sc.ellipse(-.2, -.6, 10.7, 10.9, 0, .73, 1.53);
  sc.lineWidth = .77; sc.strokeStyle = "rgba(255,247,205,.27)"; sc.stroke();
  sphere(sc, 0, 0, R - .27); sc.strokeStyle = "#192b3ba8"; sc.lineWidth = .59; sc.stroke();
  glaze = s;
  return s;
}

type Sprite = {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  pixels: ImageData;
  pose: Orientation;
};
const sprites = new Map<number, Sprite>();
function spriteFor(id: number, size: number) {
  const existing = sprites.get(id);
  if (existing && existing.canvas.width === size) return existing;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(size, size);
  const sprite: Sprite = { canvas, ctx, pixels, pose: [NaN, NaN, NaN, NaN] };
  sprites.set(id, sprite);
  return sprite;
}

/** Project the paint, extending its rim colour under the optional filtering gutter. */
export function paintBallPixels(
  id: number,
  q: Readonly<Orientation>,
  size: number,
  pixels: Uint8ClampedArray,
  numeral: Uint8Array | null,
  bleed = 0,
) {
  const [x, y, z, w] = q;
  // Transpose of the orientation matrix maps each visible normal back into the ball's paint.
  const xx = 1 - 2 * (y * y + z * z), xy = 2 * (x * y + w * z), xz = 2 * (x * z - w * y);
  const yx = 2 * (x * y - w * z), yy = 1 - 2 * (x * x + z * z), yz = 2 * (y * z + w * x);
  const zx = 2 * (x * z + w * y), zy = 2 * (y * z - w * x), zz = 1 - 2 * (x * x + y * y);
  const paint = enamelColour(id);
  const stripe = id >= 9;
  const { offsets, normals, alpha } = disk(size, bleed);
  const levels = numeral ? glyphLevels(numeral) : null;
  for (let p = 0; p < offsets.length; p++) {
    const n = 5 * p;
    const nx = normals[n], ny = normals[n + 1], nz = normals[n + 2], sharpness = normals[n + 3];
    const bx = xx * nx + xy * ny + xz * nz;
    const by = yx * nx + yy * ny + yz * nz;
    const bz = zx * nx + zy * ny + zz * nz;
    let r = paint[0], g = paint[1], b = paint[2];
    if (stripe) {
      const ivory = clamp((Math.abs(by) - .54) * sharpness + .5);
      r += (IVORY[0] - r) * ivory;
      g += (IVORY[1] - g) * ivory;
      b += (IVORY[2] - b) * ivory;
    }
    if (id > 0) {
      const label = clamp((Math.abs(bz) - LABEL_Z) * sharpness / LABEL_RADIUS + .5);
      if (label) {
        const ink = levels ? inkAt(levels, bz >= 0 ? bx : -bx, by, normals[n + 4]) : 0;
        r += (LABEL[0] + (INK[0] - LABEL[0]) * ink - r) * label;
        g += (LABEL[1] + (INK[1] - LABEL[1]) * ink - g) * label;
        b += (LABEL[2] + (INK[2] - LABEL[2]) * ink - b) * label;
      }
    } else {
      // Six small embedded spots make cue-ball draw, follow and side spin visible.
      const axis = Math.max(Math.abs(bx), Math.abs(by), Math.abs(bz));
      const dot = clamp((axis - PIP_Z) * sharpness / PIP_RADIUS + .5);
      r += (CUE_DOT[0] - r) * dot;
      g += (CUE_DOT[1] - g) * dot;
      b += (CUE_DOT[2] - b) * dot;
    }
    const at = 4 * offsets[p];
    pixels[at] = r;
    pixels[at + 1] = g;
    pixels[at + 2] = b;
    pixels[at + 3] = alpha[offsets[p]];
  }
}

export function ballSurface(id: number, q: Readonly<Orientation>, diameter: number) {
  const size = diameter + 2 * BLEED;
  const sprite = spriteFor(id, size);
  const pose = sprite.pose;
  if (q[0] === pose[0] && q[1] === pose[1] && q[2] === pose[2] && q[3] === pose[3]) {
    return sprite.canvas;
  }
  paintBallPixels(id, q, size, sprite.pixels.data, id ? inkFor(id) : null, BLEED);
  const [x, y, z, w] = q;
  sprite.ctx.putImageData(sprite.pixels, 0, 0);
  sprite.ctx.drawImage(lacquer(diameter), 0, 0);
  pose[0] = x;
  pose[1] = y;
  pose[2] = z;
  pose[3] = w;
  return sprite.canvas;
}
