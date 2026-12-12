import { WAVE_SPEED, WAVE_TRAVEL } from './arcade';
import type { Orientation } from './ball-rotation';
import { H, W } from './pool';

type Ctx = CanvasRenderingContext2D;
export type ArcadePoint = { x: number; y: number };
export type ArcadeEffect = ArcadePoint & {
  kind: 'fountain' | 'vortex' | 'seed' | 'wave';
  age: number;
  angle?: number;
  points?: readonly ArcadePoint[];
  reach?: number;
};
export type CueTrailStyle = 'none' | 'banana' | 'lilac';
export type ChallengeBallKind = 'gold' | 'lilac';
const TAU = 2 * Math.PI;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

// Only the fixed pieces of art are cached. No browser API is needed on the server.
const outlines = new Map<string, Path2D>();
function path(d: string) {
  let p = outlines.get(d);
  if (!p) { p = new Path2D(d); outlines.set(d, p); }
  return p;
}
function paint(c: Ctx, d: string, fill: string, edge?: string, width = 1) {
  const p = path(d);
  c.fillStyle = fill; c.fill(p);
  if (edge) { c.lineWidth = width; c.strokeStyle = edge; c.stroke(p); }
}
function stroke(c: Ctx, d: string, color: string, width: number) {
  c.strokeStyle = color; c.lineWidth = width; c.stroke(path(d));
}
function oval(c: Ctx, x: number, y: number, rx: number, ry: number, color: string, angle = 0) {
  c.beginPath(); c.ellipse(x, y, rx, ry, angle, 0, TAU); c.fillStyle = color; c.fill();
}
function ring(c: Ctx, x: number, y: number, r: number, color: string, width: number) {
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.strokeStyle = color; c.lineWidth = width; c.stroke();
}

type TrailSample = ArcadePoint & { distance: number };
// The same distance on the cloth is visible at any frame rate. A cue placed by hand
// may jump between two snapshots, so never connect separate positions across the table.
function recentPoints(points: readonly ArcadePoint[], length: number) {
  const end = points[points.length - 1];
  if (!end) return [];
  const out: TrailSample[] = [{ ...end, distance: 0 }];
  for (let i = points.length - 2; i >= Math.max(0, points.length - 100); i--) {
    const previous = out[out.length - 1], p = points[i];
    const dx = p.x - previous.x, dy = p.y - previous.y, step = Math.hypot(dx, dy);
    if (step < .25) continue;
    if (step > 180) break;
    const distance = Math.min(length, previous.distance + step);
    const t = (distance - previous.distance) / step;
    out.push({ x: previous.x + t * dx, y: previous.y + t * dy, distance });
    if (distance >= length) break;
  }
  return out;
}

function clipCloth(c: Ctx) {
  c.beginPath(); c.rect(0, 0, W, H); c.clip();
}

export function drawCueTrail(c: Ctx, points: readonly ArcadePoint[], style: CueTrailStyle) {
  if (style === 'none' || points.length < 2) return;
  const length = 79, samples = recentPoints(points, length);
  if (samples.length < 2) return;
  const banana = style === 'banana';
  const head = samples[0], tail = samples[samples.length - 1];
  const edges = samples.map((p,i) => {
    const a = samples[Math.max(0,i-1)], b = samples[Math.min(samples.length-1,i+1)];
    const dx = b.x-a.x, dy = b.y-a.y, distance = Math.hypot(dx,dy) || 1;
    const taper = 1 - p.distance / tail.distance;
    return { x:p.x,y:p.y, nx:-dy*taper/distance, ny:dx*taper/distance };
  });
  c.save(); clipCloth(c);
  // Fill each continuous tapered ribbon once. Stacked translucent line caps
  // would otherwise show up as a row of bright dots at low cue speeds.
  for (const outer of [true,false]) {
    const width = outer ? 4 : 1.4;
    const shade = c.createLinearGradient(head.x,head.y,tail.x,tail.y);
    const color = outer ? (banana ? '243,177,52' : '184,143,241') :
      (banana ? '255,236,146' : '248,218,255');
    shade.addColorStop(0,'rgba('+color+','+(outer ? '.64' : '.94')+')');
    shade.addColorStop(1,'rgba('+color+',0)');
    c.beginPath();
    for (const [i,e] of edges.entries()) {
      if (i === 0) c.moveTo(e.x+width*e.nx,e.y+width*e.ny);
      else c.lineTo(e.x+width*e.nx,e.y+width*e.ny);
    }
    for (let i=edges.length-1;i>=0;i--) {
      const e=edges[i]; c.lineTo(e.x-width*e.nx,e.y-width*e.ny);
    }
    c.closePath(); c.fillStyle = shade; c.fill();
  }
  let segment = 1;
  for (let d=17;d<tail.distance;d+=16) {
    while (samples[segment].distance<d) segment++;
    const a=samples[segment-1], b=samples[segment];
    const t=(d-a.distance)/(b.distance-a.distance), strength=1-d/length;
    const side=(Math.floor(d/16)%2 ? 1 : -1);
    c.save(); c.translate(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t);
    c.rotate(Math.atan2(b.y-a.y,b.x-a.x)); c.translate(0,side*2.2);
    c.scale(.5+.5*strength,side*(.5+.5*strength)); c.globalAlpha*=strength;
    if (banana) {
      paint(c,'M-4.8-.9Q-.8 2.9 4.4-2.4Q3.4 1.9.2 3Q-3.7 3.9-4.8-.9Z',
        '#ffd25f','#a77537',.7);
    } else {
      paint(c,'M-4.5 3Q-4.4-.2-.3-.7Q2-3.7 5-2.8Q4.6.5.7 1.2Q-1.6 3.6-4.5 3Z',
        '#ecd2ff','#9469a7',.7);
    }
    c.restore();
  }
  c.restore();
}

function fountain(c: Ctx, effect: ArcadeEffect) {
  const t = clamp(effect.age / .56);
  if (t >= 1) return;
  const reach = effect.reach ?? 102, travel = 1 - (1 - t) ** 2.7;
  const lead = Math.max(4, reach * travel), drain = lead * t ** 1.9;
  c.translate(effect.x, effect.y); c.rotate(effect.angle ?? 0);
  c.globalAlpha *= (1 - t) ** .65;
  const alpha = c.globalAlpha;
  for (let i = -2; i <= 2; i++) {
    const angle = i * .26, spread = 1 - .09 * Math.abs(i);
    c.save(); c.rotate(angle);
    const tip = lead * spread, start = drain * spread;
    const curl = (i*1.8+Math.sin(i*1.7+.85)*4.3)*travel;
    const drift = (i%2 ? -1 : 1)*(tip-start)*.11;
    const width = (4-Math.abs(i)*.55) * (1-t*.48), mid = start + (tip-start)*.48;
    c.beginPath(); c.moveTo(start,curl*t-width);
    c.bezierCurveTo(mid,drift-width*.6,tip*.82,curl-2,tip,curl-1.7);
    c.quadraticCurveTo(tip+5,curl,tip+.4,curl+1.7);
    c.bezierCurveTo(tip*.8,curl+.2,mid,drift+width*.54,start,curl*t+width);
    c.closePath(); c.fillStyle = i%2 ? '#ffc33a' : '#ffdd57'; c.fill();
    c.strokeStyle = 'rgba(176,113,21,.8)'; c.lineWidth=.8; c.stroke();
    c.beginPath(); c.moveTo(start+1,curl*t-width*.5);
    c.bezierCurveTo(mid,drift-width*.45,tip*.8,curl-1.15,tip-1,curl-.86);
    c.strokeStyle='#fff2a1'; c.lineWidth=1.2; c.stroke();
    oval(c,tip+6,curl+.8,2.9-.8*t,1.8-.5*t,'#ffe06a',.12*i);
    c.restore();
  }
  for (let i = 0; i < 12; i++) {
    const a = -.67 + i * .12, d = lead * (.57 + ((i * 7) % 11) * .045);
    const x = d * Math.cos(a), y = d * Math.sin(a) + 4 * t * t;
    const size = (1.7 + (i % 3) * .55) * (1 - .4 * t);
    oval(c, x, y, size * 1.35, size * .72, i % 3 ? '#ffc433' : '#fff2a3', a + .28);
  }
  c.globalAlpha = alpha * (1 - t);
  ring(c, 0, 0, 3 + 12 * travel, '#fff5a5', 2.1);
}

function vortex(c: Ctx, e: ArcadeEffect, time: number) {
  const angle = e.angle ?? 0, length = 65;
  let points = e.points;
  if (!points || points.length < 2) {
    points = [{ x: e.x - Math.cos(angle)*length, y: e.y - Math.sin(angle)*length }, e];
  }
  const trail = recentPoints(points, length);
  if (trail.length < 2) return;
  const reach = trail[trail.length - 1].distance;
  if (reach < 1) return;
  let segment = 1;
  const wave: ArcadePoint[] = [];
  for (let d = 0; d <= reach; d += 2.2) {
    while (segment < trail.length - 1 && trail[segment].distance < d) segment++;
    const p = trail[segment - 1], q = trail[segment], step = q.distance - p.distance;
    const dx = (q.x - p.x) / step, dy = (q.y - p.y) / step;
    const phase = d * .235 + time * 12;
    const envelope = Math.sin(Math.PI * d / reach) ** .55;
    const height = Math.cos(phase) * envelope * 6.3;
    const twist = Math.sin(phase) * envelope * 6.65;
    wave.push({x:p.x + dx * (d - p.distance + twist) - dy * height,
      y:p.y + dy * (d - p.distance + twist) + dx * height});
  }
  c.beginPath(); c.moveTo(wave[0].x, wave[0].y);
  for (const p of wave.slice(1)) c.lineTo(p.x, p.y);
  c.strokeStyle = 'rgba(3,77,56,.8)'; c.lineWidth = 5.1; c.stroke();
  c.strokeStyle = '#81eaa1'; c.lineWidth = 2.9; c.stroke();
  c.strokeStyle = '#e0f8b0'; c.lineWidth = .95; c.stroke();
}

function seed(c: Ctx, e: ArcadeEffect, time: number) {
  c.translate(e.x, e.y); c.rotate(e.angle ?? 0);
  const swing = Math.sin(time * 22) * .85;
  c.strokeStyle = 'rgba(255,201,91,.72)'; c.lineWidth = 2.8;
  c.beginPath(); c.moveTo(-17, swing); c.quadraticCurveTo(-11,-1.2,-5,0); c.stroke();
  c.strokeStyle = '#ffeda5'; c.lineWidth = 1.1;
  c.beginPath(); c.moveTo(-12,1.2); c.lineTo(-4,.65); c.stroke();
  paint(c,'M-5.5 .2Q-1.7-5.3 3.1-3.2Q5.7-2.1 5.4 .2Q4.7 3.3 1.6 3.6Q-1.8 3.6-5.5 .2Z',
    '#edb347','#654521',1.1);
  stroke(c,'M-1.6-1.7Q.2-2.8 2.5-2.1','#fff3b2',1);
  stroke(c,'M-.2 1.8Q2.5 2.2 3.3 .8','#bc792c',.85);
}

function goldenWave(c: Ctx, e: ArcadeEffect) {
  const reach = e.reach ?? WAVE_TRAVEL;
  const t = clamp(e.age * WAVE_SPEED / reach);
  if (t >= 1) return;
  const r = Math.max(2, reach * t);
  c.translate(e.x, e.y);
  c.globalAlpha *= (1 - t) ** .8;
  const alpha = c.globalAlpha;
  ring(c, 0, 0, r, 'rgba(255,202,61,.3)', 10 - 6 * t);
  ring(c, 0, 0, r, '#ffe58a', 2.8 - t);
  if (r > 14) ring(c, 0, 0, r - 9, 'rgba(255,228,116,.66)', 1.2);
  c.globalAlpha = alpha * .9;
  for (let i = 0; i < 16; i++) {
    const a = i * TAU / 16 + .13, ox = Math.cos(a) * r, oy = Math.sin(a) * r;
    const size = (2.4 + (i % 3) * .9) * (1 - .4 * t);
    c.beginPath(); c.moveTo(ox - size, oy); c.quadraticCurveTo(ox,oy,ox,oy - size * 1.3);
    c.quadraticCurveTo(ox,oy,ox + size,oy); c.quadraticCurveTo(ox,oy,ox,oy + size * 1.3);
    c.quadraticCurveTo(ox,oy,ox - size,oy); c.fillStyle = '#fff6c2'; c.fill();
  }
}

/** World coordinates and simulation seconds; points, when supplied, are oldest first. */
export function drawArcadeEffects(c: Ctx, effects: readonly ArcadeEffect[], time?: number) {
  if (!effects.length) return;
  c.save(); clipCloth(c); c.lineJoin = c.lineCap = 'round';
  for (const effect of effects) {
    if (effect.age < 0) continue;
    c.save();
    switch (effect.kind) {
      case 'fountain': fountain(c, effect); break;
      case 'vortex': vortex(c, effect, time ?? effect.age); break;
      case 'seed': seed(c, effect, time ?? effect.age); break;
      case 'wave': goldenWave(c, effect); break;
    }
    c.restore();
  }
  c.restore();
}

function ballBadge(c: Ctx, kind: ChallengeBallKind) {
  if (kind === 'lilac') {
    paint(c, 'M-1 2Q-1.3 7.9-7.9 7Q-6.8 2-1 2Z', '#5da473', '#415f55', .8);
    paint(c, 'M0-2C-2.1-4.2-4.9-7.2-6.7-5.1C-8.5-2.8-5.8-.7-2.3 0C-5.2.3-7.5 2.4-6 4.8C-3.7 7.4-.8 4 0 2.1C.8 4.6 3.4 7.1 5.4 5.3C7.4 3.2 4.6.6 2.3 0C5.7-1.1 7.8-3.5 5.7-5.5C3.3-7 1-3.9 0-2Z',
      '#e9c3fa', '#67387a', 1);
    stroke(c, 'M-4.9-3.8Q-2.3-2.6-1.2-.7M3.9-4Q2.7-2.2 1.1-1M3.9 3.3L1.6 1.2M-4 3.9L-1.8 1.8',
      '#c68de0', .85);
    oval(c, 0, .25, 1.85, 1.65, '#865283');
    oval(c, -.2, -.15, 1.4, 1.25, '#ffd764');
  } else {
    paint(c, 'M-7.9-2.6Q-7.4-3.1-6.9-2.5C-5.5.5-3.8 1.8-.6 2.1C2.9 2.4 5.9-.2 7.1-4.8L8.45-4.7C8.5-.4 6.1 4.15 2.35 5.9C-2.8 8.1-7.5 4.6-8.15-.95Z',
      '#ffe261', '#805023', 1.25);
    stroke(c, 'M-5.7 1.25Q-.3 7.1 6.15-.65', '#fff4a6', 1.2);
    stroke(c, 'M7.6-4.15L8.5-6L9.8-6.7', '#81562b', 1.7);
    stroke(c, 'M-8.3-2.15L-7.1-2.65', '#72502c', 1.15);
  }
}

function projectBadge(c: Ctx, kind: ChallengeBallKind, x: number, y: number, z: number,
  ax: number, ay: number, bx: number, by: number, size: number) {
  if (z < .09) return;
  c.save(); c.globalAlpha *= clamp((z - .09) * 4.5);
  c.transform(ax * size, ay * size, bx * size, by * size, x * 10.8, y * 10.8);
  ballBadge(c, kind); c.restore();
}

/** Replaces the whole material, including during a fall. Local +Z faces the camera. */
export function drawChallengeBallMark(c: Ctx, kind: ChallengeBallKind, x: number, y: number, radius: number,
  rotation: number | Readonly<Orientation> = 0) {
  if (radius <= 0) return;
  c.save(); c.translate(x, y); c.scale(radius / 12, radius / 12);
  c.lineCap = c.lineJoin = 'round';
  const lilac = kind === 'lilac';
  const material = c.createRadialGradient(-4.8,-6.7,.1,-1.2,-1,14.4);
  material.addColorStop(0, lilac ? '#f0e7ff' : '#fff4a8');
  material.addColorStop(.27, lilac ? '#c9a0ec' : '#ffdb66');
  material.addColorStop(.63, lilac ? '#9962bd' : '#efb13c');
  material.addColorStop(.87, lilac ? '#68458b' : '#bc802e');
  material.addColorStop(1, lilac ? '#3d3158' : '#76562e');
  c.beginPath(); c.arc(0,0,12,0,TAU); c.clip();
  c.fillStyle = material; c.fillRect(-12,-12,24,24);
  if (typeof rotation === 'number') {
    c.save(); c.rotate(rotation); ballBadge(c, kind); c.restore();
  } else {
    // Project opposing pairs of decals onto the sphere. A decal compresses
    // and disappears at the limb, while the light and shadow stay fixed.
    const [qx,qy,qz,qw] = rotation;
    const xx = 1-2*(qy*qy+qz*qz), xy = 2*(qx*qy-qz*qw), xz = 2*(qx*qz+qy*qw);
    const yx = 2*(qx*qy+qz*qw), yy = 1-2*(qx*qx+qz*qz), yz = 2*(qy*qz-qx*qw);
    const zx = 2*(qx*qz-qy*qw), zy = 2*(qy*qz+qx*qw), zz = 1-2*(qx*qx+qy*qy);
    const side = zx < 0 ? -1 : 1, pole = zy < 0 ? -1 : 1, face = zz < 0 ? -1 : 1;
    projectBadge(c,kind,xy*pole,-yy*pole,zy*pole,xx,-yx,xz*pole,-yz*pole,.7);
    projectBadge(c,kind,xx*side,-yx*side,zx*side,-xz*side,yz*side,-xy,yy,.75);
    projectBadge(c,kind,xz*face,-yz*face,zz*face,xx*face,-yx*face,-xy,yy,1);
  }
  oval(c,-4.4,-7,2.65,1.42,'rgba(255,255,239,.72)',-.42);
  oval(c,-.65,-8.18,1,.54,'rgba(255,255,247,.8)',-.2);
  c.restore();
}

function goalieLeg(c: Ctx, x: number, y: number, turn: number, patched: boolean) {
  c.save(); c.translate(x, y); c.rotate(turn);
  paint(c,'M-2.5-.4Q-.6-1.5 2.1-.2L2.1 5.3L1.1 8.6L-2.4 8.5L-3 4.4Z',
    '#843649','#41283a',1.05);
  if (patched) paint(c,'M-2.6.7L.4 1.45L-.1 4.2L-2.8 3.7Z','#edbd60','#7a513e',.55);
  paint(c,'M-2.5 7.1L1.2 7.4Q2.3 8.1 3.6 8.2Q5.2 8.5 5.1 10L-2.7 10.3Q-3.55 9.3-2.5 7.1Z',
    '#5d5b8d','#37283c',1.05);
  stroke(c,'M-2.65 9.95Q.9 10.2 4.7 9.4','#c4bcda',.68);
  c.restore();
}

function goalieMitten(c: Ctx, x: number, y: number, flip: number, turn: number) {
  c.save(); c.translate(x,y); c.scale(flip,1); c.rotate(turn);
  paint(c,'M-.2 1Q2.3 1.3 4.3-2.3L7-1.2Q6.5 3.4 2.8 5.3L.2 4.8Z',
    '#a54350','#472d38',1);
  paint(c,'M3.9-2.3L6-4.05L8.4-2.75L7.15-.15L4.45-.5Z','#d9ad5e','#533a3e',.8);
  paint(c,'M5.2-3.4Q4.6-5.4 5.4-6L6.2-5.25Q5.9-7.1 7-7.25L7.75-6.4Q8.05-7.4 8.8-7.1L9-5.75Q10.2-5.9 10.05-4.8Q9.5-2.5 8.45-2L6.45-2.2Z',
    '#ffdb94','#513a37',.85);
  c.restore();
}

/** The ground disk represents the collision area; the keeper's limbs animate within it. */
export function drawGoalie(c: Ctx, x: number, y: number, radius: number, timeSeconds: number, upright = false) {
  if (radius <= 0) return;
  c.save(); c.translate(x,y); if (upright) c.rotate(Math.PI/2);
  c.scale(radius/16,radius/16); c.lineJoin = c.lineCap = 'round';
  const stride = Math.sin(timeSeconds * 6.6), hop = Math.abs(stride);
  oval(c,.3,7.5,12.4-hop*2,5.8-hop*.6,'rgba(20,29,23,.32)');
  ring(c,0,0,15.65,'rgba(255,224,120,.36)',.9);
  c.translate(stride*.6,-hop*1.5); c.rotate(stride*.035);
  goalieLeg(c,-3.5,5,.26+stride*.24,true);
  goalieLeg(c,1.7,4.7,-.25-stride*.24,false);
  goalieMitten(c,-4.15,.3,-1,.08+stride*.12);
  goalieMitten(c,3.4,.9,1,-.1-stride*.14);
  paint(c,'M-4.8-2.9Q-8 .2-6.35 5.9L-6.8 8L-4.25 7.2L-2.9 8.2L-.5 7.45L1.5 8.1L4 7.35L5.65 7.45L5.3 2.2Q5.7-2 3.1-3.7Z',
    '#91384b','#412638',1.15);
  paint(c,'M-2.8-3.1Q-.7.3 1.7-.1L3.1-3.2Z','#eeb47e','#553336',.65);
  paint(c,'M-5.5 3.1L-2.85 3.7L-3.35 5.85L-5.9 5.05Z','#d4a35c','#634337',.55);
  stroke(c,'M1.1 1.5L.5 3.05L2.3 2.6M3.6 4.3L2.3 5.6','#622c3e',.7);
  // Brown fringe, arched eyebrows, a broken-toothed grin, and the patched
  // burgundy outfit are the distinguishing shapes of the original goalkeeper.
  c.translate(.35,-.65);
  paint(c,'M-6.4-9.1Q-7.4-12.2-4.35-14.1Q.3-17 5.7-13.9Q8.5-12.35 7.65-8.25L7.25-5.8Q8.6-5 7.45-3.35Q4.6-.45.35-.75Q-4.15-.8-5.85-4.5Q-8.35-4.9-8.05-7Q-7.8-8.1-6.5-7.6Z',
    '#efad78','#472d2c',1.05);
  paint(c,'M-6.5-6.3Q-7.8-9.4-7.4-10.9L-8.4-11.35L-6.6-12.55L-7-13.9L-4.4-13.7L-3.1-15.25L-1.3-14.7L.1-16.2L1.5-15.1L3.65-15.6L3.8-14.6Q7.4-14.6 8.2-11.45L6-12.1L6.3-10.6L3.4-12.4L2.35-10.95L.3-12.35L-.8-10.55L-2.2-11.35L-3.3-9.4L-4.6-10.2L-5.6-7.1Z',
    '#583727','#3e2b2c',1.05);
  stroke(c,'M-5.4-12.5Q-4.5-13.7-3.35-13.65M-1.8-13.8L-.4-14.7M2.55-13.75L4.45-13.45','#95603c',.72);
  paint(c,'M-3.9-8.45Q-2.52-10.25.05-8.5Q.7-5.7-1.2-5.65Q-3.35-5.7-3.9-8.45ZM1.9-8.25Q4.15-10.55 6.1-8.85Q6.65-6.25 4.5-5.95Q2.6-5.9 1.9-8.25Z',
    '#fff7d8','#56392e',.75);
  oval(c,-.85,-7.35,.8,1.08,'#3e3030'); oval(c,4.95,-7.5,.8,1.1,'#3e3030');
  stroke(c,'M-4.3-10Q-2.4-10.7-.15-9.3M1.9-9.3Q3.7-11 5.8-10.55','#48312e',1.15);
  paint(c,'M-1.75-4.05Q1.1-3.05 4.95-4.85Q3.85-1.55 1.65-1.3Q-.35-1.3-1.75-4.05Z',
    '#694041','#57372c',.7);
  paint(c,'M-.7-3.8Q1.25-3.35 3.9-4.3L3.4-3.4L2.1-3.2L1.65-3.5L1.45-3L-.25-3.15Z','#fff3d4');
  c.restore();
}
