import { drawBananaTrick } from './banana-trick-art';
import { MAGNET_RADIUS, isBananaTrick } from './super-shots';
import { drawGoalie } from "./arcade-art";
import { ellipse, line, linear, sparkle, sphere } from "./arena-materials";
import { POCKETS } from "./pocket-fall";
import type { SuperVisual } from "./super-shots";

type Ctx = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
type Pulse = SuperVisual["pulses"][number];

const tau = Math.PI * 2;
const ink = "#27313a";
const paths = new Map<string, Path2D>();
const bolt = "M3 -12L-7 1H-1L-4 11L8 -4H2Z";
const shard = "M0 -4L1.8 0L0 3L-1.8 0Z";

// The same small set of authored silhouettes is reused on every frame.
function shape(c: Ctx, data: string, fill?: Paint, stroke?: string, width = 1.5) {
  let path = paths.get(data);
  if (!path) {
    path = new Path2D(data);
    paths.set(data, path);
  }
  if (fill) { c.fillStyle = fill; c.fill(path); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(path); }
}

function oval(c: Ctx, x: number, y: number, rx: number, ry: number, fill: Paint, rim?: string, width = 1.5) {
  ellipse(c, x, y, rx, ry);
  c.fillStyle = fill; c.fill();
  if (rim) { c.strokeStyle = rim; c.lineWidth = width; c.stroke(); }
}

function ring(c: Ctx, x: number, y: number, radius: number, color: string, width: number) {
  sphere(c, x, y, radius);
  c.strokeStyle = color; c.lineWidth = width; c.stroke();
}

function portal(c: Ctx, y: number, right: boolean) {
  c.save(); c.translate(right ? 1000 : 0, y);
  if (right) c.scale(-1, 1);
  const bright = right ? "#e2acff" : "#9affeb";
  const middle = right ? "#a566ec" : "#27c8b6";
  const recess = right ? "#452858" : "#15494d";
  // The outer lip remains behind the cushion face; the luminous seam marks its opening.
  shape(c, "M-2 -46C8 -42 10 -19 10 0S8 42 -2 46Q-12 42 -12 0T-2 -46Z",
    recess, ink, 2.3);
  shape(c, "M-3 -41C5 -33 6 -18 6 0S5 34 -3 41Q-8 31 -8 0T-3 -41Z",
    linear(c, -8, 0, 7, 0, [[0, middle], [.35, recess], [.72, recess], [1, bright]]));
  shape(c, "M1 -37Q10 -1 1 37M-7 -28Q-11 -4 -7 15", undefined, bright, 1.6);
  shape(c, "M-3 -22Q1 -8 -3 4M-2 10Q1 18 -2 23", undefined, middle, 1.2);
  for (const end of [-1, 1]) {
    c.save(); c.scale(1, end);
    shape(c, "M-8 40L-1 38L4 41L2 47L-5 48L-10 46Z", "#ce9354", ink, 1.4);
    shape(c, "M-7 41L-1 40L2 42", undefined, "#ffdf88", 1.2);
    c.restore();
  }
  c.restore();
}

function atPocket(c: Ctx, index: number, id: "magnet" | "save") {
  const p = POCKETS[index];
  if (!p) return;
  c.save();
  c.beginPath(); c.rect(0, 0, 1000, 500); c.clip();
  if (id === "magnet") {
    const field = c.createRadialGradient(p.x, p.y, 17, p.x, p.y, MAGNET_RADIUS);
    field.addColorStop(0, "rgba(255,183,111,.22)");
    field.addColorStop(1, "rgba(255,183,111,0)");
    sphere(c, p.x, p.y, MAGNET_RADIUS); c.fillStyle = field; c.fill();
    c.setLineDash([4, 6]);
    ring(c, p.x, p.y, MAGNET_RADIUS-.6, "rgba(255,224,160,.67)", 1.1);
    c.setLineDash([]);
  }
  c.restore();

  const upright = c.getTransform();
  const nx = -p.nx, ny = -p.ny;
  if (id === "save") {
    drawGoalie(c, p.x - nx * 3, p.y - ny * 3, 16, 0, Math.abs(upright.b) > Math.abs(upright.a));
    return;
  }
  c.save(); c.translate(p.x - nx * 6, p.y - ny * 6); c.rotate(Math.atan2(ny, nx));
  const horseshoe = "M7 -9H-1C-14 -9 -14 9 -1 9H7";
  shape(c, horseshoe, undefined, ink, 7.2);
  shape(c, horseshoe, undefined, "#d95656", 5);
  shape(c, "M6.5 -9H3.5M6.5 9H3.5", undefined, "#c8edee", 5);
  shape(c, "M-7 -6Q-4 -9 0 -8.5", undefined, "#ffbea5", 1.25);
  c.restore();
}

function sign(c: Ctx, x: number, y: number, angle: number) {
  c.save(); c.translate(x, y); c.rotate(angle);
  // Designed as a long painted blade so both edges agree with the bumper.
  shape(c, "M-52 -2L-50 -4L48 -4L52 -2V3L48 4H-50L-52 2Z",
    linear(c, 0, -4, 0, 4, [[0, "#efc386"], [.38, "#d99e61"], [1, "#97603c"]]), "#533a31", 1.45);
  shape(c, "M-48 -2.5L-18 -2.8M19 -2.6L47 -2.6M-44 1.8Q-36 -1.1 -25 1M25 1.8L41 1", undefined, "#966142", .8);
  for (const end of [-47, 47]) oval(c, end, 0, 1.45, 1.45, "#f4d384", "#694a38", .7);
  const screenDirection = c.getTransform();
  if (screenDirection.a < -.001 || (Math.abs(screenDirection.a) < .001 && screenDirection.b > 0)) c.rotate(Math.PI);
  c.font = "900 7px Arial, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
  c.fillStyle = "#50342a"; c.fillText(typeof document!=='undefined' && document.documentElement?.lang==='en'?"BUKIN":"БУКИН", 0, .6);
  c.restore();
}

function toilet(c: Ctx, x: number, y: number, angle: number, aiming: boolean) {
  c.save(); c.translate(x, y); c.rotate(angle);
  if (aiming) {
    c.setLineDash([3, 4]); c.strokeStyle = "rgba(174,244,248,.65)"; c.lineWidth = 1.25;
    line(c, 11, 0, 37, 0); c.setLineDash([]);
    shape(c, "M32 -2.6L37 0L32 2.6", undefined, "#c1f5ee", 1.25);
  }
  oval(c, -.5, 2.2, 16, 10.7, "rgba(26,41,44,.26)");
  shape(c, "M-9 -6Q-4 -9 3 -8C16 -7 17 6 4 9Q-4 10 -10 6Z", "#aacbd5", ink, 1.8);
  oval(c, 2, -.7, 10.6, 8, "#f6f8e8", ink, 1.45);
  oval(c, 2, -.7, 7.4, 5.1, "#79b8c5", "#577e93", 1);
  shape(c, "M-2 0Q.5 -2.4 4 -1.2T7 -.6", undefined, "#dbfbf2", 1);
  shape(c, "M-16 -8Q-16 -10 -13 -10H-8Q-5 -10 -5 -8V7Q-5 9 -8 9H-14Q-16 9 -16 7Z",
    "#d4e3df", ink, 1.6);
  shape(c, "M-15 -8L-8 -8M-14 -5V4", undefined, "#fffbed", 1.3);
  shape(c, "M-12 6H-9", undefined, "#b27e38", 2);
  c.restore();
}

function snow(c: Ctx, size: number) {
  c.save(); c.scale(size, size);
  for (let i = 0; i < 6; i++) {
    shape(c, "M0 0V-5M0 -2.5L-1.6 -3.6M0 -2.5L1.6 -3.6", undefined, "#cbf9fc", 1.05);
    c.rotate(tau / 6);
  }
  c.restore();
}

function landingRing(c: Ctx, x: number, y: number) {
  c.save(); c.translate(x, y);
  c.setLineDash([7, 5]); ring(c, 0, 0, 13.5, "rgba(237,255,209,.83)", 1.6);
  c.setLineDash([]);
  shape(c, "M-5 0H-2M2 0H5M0 -5V-2M0 2V5", undefined, "#d7edb2", 1.1);
  c.restore();
}

function cueMark(c: Ctx, v: SuperVisual) {
  const { kind, cue } = v;
  if (kind !== "ice" && kind !== "slam" && kind !== "giant" && kind !== "lightning") return;
  const p = v.target ?? cue;
  c.save(); c.translate(p.x, p.y);
  c.globalAlpha *= .83;
  const radius = 17.4;
  c.setLineDash([8, 21]); ring(c, 0, 0, radius, kind === "ice" ? "#c4f4ff" : "#ffe498", 1.25);
  c.setLineDash([]); c.translate(11, -15);
  if (kind === "ice") snow(c, 1.05);
  if (kind === "lightning") {
    c.scale(.51, .51); shape(c, bolt, "#ffe778", "#6c4f37", 1.8);
  }
  if (kind === "giant") {
    shape(c, "M-5 -1L-2 -4L1 -1M0 2L3 -1L6 2", undefined, "#ffe498", 1.5);
  }
  if (kind === "slam") shape(c, "M-5 -1H-1L.5 -5L2 3L3.7 0H6", undefined, "#ffe498", 1.45);
  c.restore();
}

function flushJet(c: Ctx, x: number, y: number, angle: number) {
  c.save(); c.translate(x, y); c.rotate(angle);
  shape(c, "M-13 -2Q-9 -3 -5 -2M-16 1Q-11 0 -8 1M-10 3L-7 2.8", undefined, "#a9e5e6", 1.35);
  shape(c, "M-5.8 2.3Q-8 .2 -4.7 -1Q-5 -3.1 -2.2 -3.3Q-2.5 -5 .5 -4.6Q.2 -2.3 2.8 -2.5Q6 -2 4.9 -.4Q8.2 1.8 5 3.5Q-.7 5 -5.8 2.3Z",
    "#a87346", "#543d36", 1.2);
  shape(c, "M-3.7 1.2Q-1 2 2.5 1.4M-.8 -2Q.4 -1.4 1.2 -1.6", undefined, "#e7aa67", .85);
  c.restore();
}

function pulse(c: Ctx, hit: Pulse) {
  const t = Math.min(1, Math.max(0, hit.age / .7));
  if (t >= 1) return;
  c.save(); c.translate(hit.x, hit.y); c.rotate(hit.angle);
  c.globalAlpha *= (1 - t) * .94;
  const spread = 12 + t * 20;
  switch (hit.kind) {
    case "ice":
      for (let i = 0; i < 5; i++) {
        c.rotate(tau / 5); c.save(); c.translate(spread, 0); snow(c, .8 - .19 * t); c.restore();
      }
      break;
    case "portal":
    case "magnet":
      c.scale(1, hit.kind === "portal" ? .72 : 1);
      c.setLineDash(hit.kind === "portal" ? [16, 8] : [7, 5]);
      ring(c, 0, 0, spread, hit.kind === "portal" ? "#acfff0" : "#ffc887", 1.9);
      if (hit.kind === "portal") ring(c, 0, 0, spread - 5, "#d5aaff", 1);
      break;
    case "jump":
    case "save":
      c.scale(1, .66); c.setLineDash([10, 9]);
      ring(c, 0, 0, spread, hit.kind === "save" ? "#ffd880" : "#d6ecc7", 2);
      break;
    case "slam":
    case "giant":
      for (let i = 0; i < 6; i++) {
        c.rotate(tau / 6); c.save(); c.translate(spread, 0);
        shape(c, "M-4 -3L.4 -1L-1 1L5 3", undefined, hit.kind === "slam" ? "#ffc474" : "#ffdf85", 2);
        c.restore();
      }
      break;
    case "sign":
    case "flush":
      for (let i = 0; i < 5; i++) {
        c.rotate(tau / 5); c.save(); c.translate(spread + i % 2 * 3, 0); c.rotate(i * .8 + t);
        shape(c, shard, hit.kind === "sign" ? "#f4c183" : "#a2e7ed",
          hit.kind === "sign" ? "#805b41" : "#4f9eac", .85);
        c.restore();
      }
      break;
    case "lightning":
      for (let i = 0; i < 3; i++) {
        c.rotate(tau / 3); c.save(); c.translate(spread, 0); c.scale(.65, .65);
        shape(c, bolt, "#ffe882", "#ab843d", 1.4); c.restore();
      }
      c.fillStyle = "#fff1a0"; sparkle(c, -4, -9, 2.8);
      break;
  }
  c.restore();
}

/** Paint the equipped super in table coordinates. Both passes preserve the caller's canvas state. */
export function drawSuperArt(c: Ctx, visual: SuperVisual, layer: "cloth" | "over") {
  if(isBananaTrick(visual.kind)){drawBananaTrick(c,visual,layer);return;}
  c.save(); c.lineJoin = c.lineCap = "round";
  if (layer === "over") {
    for (const jet of visual.jets) flushJet(c, jet.x, jet.y, jet.angle);
    for (const hit of visual.pulses){
      if(hit.kind==="slam"&&hit.age<.55){
        c.save();c.translate(hit.x,hit.y);c.rotate(hit.angle);
        c.globalAlpha*=Math.min(1,(.55-hit.age)*7);const reach=hit.age*680;
        for(const direction of [-1,1]){
          c.save();c.scale(1,direction);c.beginPath();
          for(let i=0;i<=10;i++){
            const y=Math.max(0,reach-i*4),x=4+Math.sin(i*1.7)*Math.min(6,i);
            if(!i)c.moveTo(x,y);else c.lineTo(x,y);
          }
          c.strokeStyle="#e19e49";c.lineWidth=4;c.stroke();c.strokeStyle="#ffef9b";c.lineWidth=1.5;c.stroke();c.restore();
        }
        c.restore();
      }
      pulse(c,hit);
    }
  } else {
    const { kind, setup } = visual;
    if (kind==="jump" && visual.landing && (!visual.used || visual.height>0)) landingRing(c,visual.landing.x,visual.landing.y);
    if (!visual.used || (kind === "flush" && visual.jets.length)) {
      if (kind === "portal" && setup.y !== undefined) {
        portal(c, setup.y, false); portal(c, setup.y, true);
      }
      if ((kind === "magnet" || kind === "save") && setup.pocket !== undefined) atPocket(c, setup.pocket, kind);
      if (setup.x !== undefined && setup.y !== undefined) {
        if (kind === "sign") sign(c, setup.x, setup.y, setup.angle ?? 0);
        if (kind === "flush") toilet(c, setup.x, setup.y, setup.angle ?? 0, !visual.active);
      }

      if (!visual.active) cueMark(c, visual);
    }
  }
  c.restore();
}
