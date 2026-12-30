import { netOffset } from './goal.mjs';
import { models } from './models.js';

const palettes = {
  jungle: ['#146534', '#389951', '#074037', '#fffef3', '#8a4218', '#ffca54'],
  beach: ['#ce803e', '#ffcc7c', '#813827', '#fffef3', '#994921', '#ffde93'],
  galaxy: ['#221850', '#452e83', '#0c1138', '#7cffff', '#34275c', '#b792ff'],
};
const teams = ['#ff5432', '#36aaff'];
const netRows = 8,
  netColumns = 24;
const offsets = [[0], [-1.2, 1.2], [-2.1, 0, 2.1]];
const pi = Math.PI;
function circle(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * pi);
  c.fill();
}
function gradient(c, x, y, a, b, ...colors) {
  const g = c.createLinearGradient(x, y, a, b);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}

// The shafts stay in place as the players slide and turn. Paint them with the
// table so the reflections fade into the inner wall at both ends.
function rods(c, wall) {
  for (const d of [-1, 1]) {
    c.save();
    c.scale(1, d);
    c.fillStyle = gradient(c, 0, 3.55, 0, 3.91, '#07091200', '#07091225', '#07091294');
    c.fillRect(-6.14, 3.55, 12.28, 0.36);
    c.fillStyle = gradient(c, 0, 3.91, 0, 4.05, '#100f18', wall);
    c.fillRect(-6.14, 3.91, 12.28, 0.14);
    c.restore();
  }
  for (let x = -5; x <= 5; x += 2) {
    c.save();
    c.translate(x, 0);
    c.fillStyle = '#00162233';
    c.fillRect(0.075, -3.91, 0.148, 7.82);
    for (const d of [-1, 1]) {
      c.fillStyle = '#090912';
      c.beginPath();
      c.ellipse(0, d * 3.975, 0.108, 0.062, 0, 0, pi * 2);
      c.fill();
    }
    c.beginPath();
    c.roundRect(-0.077, -4.01, 0.154, 8.02, 0.04);
    c.fillStyle = gradient(c, -0.077, 0, 0.077, 0, '#1c344b', '#b5deeb', '#fff', '#547080', '#1c2a43');
    c.fill();
    c.clip();
    for (const d of [-1, 1]) {
      c.fillStyle = gradient(c, 0, d * 3.63, 0, d * 4.01, '#09091200', '#09091240', '#090912f5');
      c.fillRect(-0.08, d * 3.63, 0.16, d * 0.38);
    }
    c.restore();
  }
}

// The original keeper rod has two bevelled stops, two units from the keeper.
// At full travel the outer edge sits against the inside of the rail.
function keeperStops(c, x, slide, team) {
  const dark = team ? '#123368' : '#771e22';
  const paint = gradient(c, -0.134, 0, 0.134, 0, dark, teams[team], '#fff9de', teams[team], dark);
  for (const y of [slide - 2, slide + 2]) {
    c.save();
    c.translate(x, y);
    c.fillStyle = '#03101c55';
    c.beginPath();
    c.roundRect(-0.08, -0.1, 0.27, 0.3, 0.05);
    c.fill();
    c.beginPath();
    c.roundRect(-0.134, -0.15, 0.268, 0.3, 0.045);
    c.fillStyle = paint;
    c.fill();
    c.clip();
    c.fillStyle = '#ffffff55';
    c.fillRect(-0.134, -0.15, 0.268, 0.041);
    c.fillStyle = '#0b102966';
    c.fillRect(-0.134, 0.109, 0.268, 0.041);
    c.restore();
  }
}

// On a foosball table the rails form the touchlines and goal lines.
function drawMarkings(c, color, neon) {
  const radius = 1.1,
    penaltyArea = 3.82,
    spot = 4.35;
  c.strokeStyle = c.fillStyle = color;
  // Keep the banana crest beneath the halfway line and centre spot.
  c.globalAlpha = 0.36;
  c.beginPath();
  c.moveTo(-0.77, 0.27);
  c.quadraticCurveTo(0.48, 0.6, 0.51, -0.71);
  c.lineTo(0.65, -0.69);
  c.bezierCurveTo(1, 0.34, -0.03, 1.17, -0.77, 0.27);
  c.fill();

  c.globalAlpha = neon ? 0.78 : 0.9;
  c.lineWidth = neon ? 0.056 : 0.072;
  if (neon) {
    c.shadowColor = color;
    c.shadowBlur = 8;
  }
  c.beginPath();
  c.moveTo(0, -4);
  c.lineTo(0, 4);
  c.moveTo(radius, 0);
  c.arc(0, 0, radius, 0, pi * 2);
  c.stroke();
  circle(c, 0, 0, 0.105, color);

  // Only the part of the arc outside the penalty area is painted.
  const angle = Math.acos((spot - penaltyArea) / radius);
  for (const d of [-1, 1]) {
    c.save();
    c.scale(d, 1);
    c.beginPath();
    for (const [front, halfWidth] of [
      [penaltyArea, 2.32],
      [4.73, 1.62],
    ]) {
      c.moveTo(6.14, -halfWidth);
      c.lineTo(front, -halfWidth);
      c.lineTo(front, halfWidth);
      c.lineTo(6.14, halfWidth);
    }
    c.moveTo(penaltyArea, radius * Math.sin(angle));
    c.arc(spot, 0, radius, pi - angle, pi + angle);
    c.stroke();
    circle(c, spot, 0, 0.095, color);
    c.restore();
  }
}

function pitch(c, arena) {
  const [base, bright, shade, line, wood, rim] = palettes[arena],
    neon = arena === 'galaxy';
  c.save();
  c.beginPath();
  c.roundRect(-7, -4.33, 14, 8.66, 0.35);
  c.clip();
  c.fillStyle = gradient(c, 0, -4.33, 0, 4.33, rim, wood, shade, wood, rim);
  c.fillRect(-7, -4.33, 14, 8.66);
  for (let i = -6.5; i < 7; i += 1) {
    c.fillStyle = '#160c1855';
    c.fillRect(i, -4.33, 0.034, 8.66);
    c.fillStyle = '#ffffff42';
    c.fillRect(i + 0.04, -4.33, 0.02, 8.66);
  }
  // Outer rails: bamboo segments, beach planks or illuminated metal.
  for (const d of [-1, 1]) {
    c.save();
    c.scale(1, d);
    c.fillStyle = gradient(c, 0, 4, 0, 4.33, shade, wood, rim, wood);
    c.fillRect(-6.98, 4, 13.96, 0.33);
    if (arena === 'jungle') {
      for (let x = -6.55; x < 7; x += 1.3) {
        c.fillStyle = gradient(c, x, 0, x + 0.14, 0, shade, wood, rim, wood, shade);
        c.fillRect(x, 4, 0.14, 0.33);
      }
    } else if (arena === 'beach') {
      for (let j = 0; j < 8; j++) {
        c.fillStyle = j % 2 ? '#fff5b733' : '#63381438';
        c.fillRect(-6.86, 4 + j * 0.043, 13.72, 0.02);
      }
    } else {
      c.fillStyle = line;
      c.fillRect(-6.85, 4.04, 13.7, 0.025);
    }
    c.restore();
  }
  c.fillStyle = gradient(c, 0, -4, 0, 4, base, bright, base);
  c.fillRect(-6.14, -4, 12.28, 8);
  c.save();
  c.beginPath();
  c.rect(-6.14, -4, 12.28, 8);
  c.clip();
  c.fillStyle = '#0000000c';
  for (let x = -6; x < 6; x += 2) c.fillRect(x, -4, 1, 8);
  for (let i = 0; i < 20000; i++) {
    const x = Math.random() * 12.28 - 6.14,
      y = Math.random() * 8 - 4;
    c.fillStyle = i % 2 ? '#ffffff24' : '#100d2021';
    if (neon) {
      if (i % 95 === 0) circle(c, x, y, 0.018, '#77caff95');
    } else c.fillRect(x, y, 0.014, arena === 'beach' ? 0.014 : 0.036);
  }
  drawMarkings(c, line, neon);
  c.restore();
  const light = c.createRadialGradient(-1, -1, 0.3, 0, 0, 7);
  light.addColorStop(0, neon ? '#8541fa24' : arena === 'beach' ? '#ffeb8a40' : '#fff8951d');
  light.addColorStop(1, '#040f2545');
  c.fillStyle = light;
  c.fillRect(-6.14, -4, 12.28, 8);
  c.strokeStyle = shade;
  c.lineWidth = 0.09;
  c.shadowColor = '#0009';
  c.shadowBlur = 15;
  c.strokeRect(-6.14, -4, 12.28, 8);
  c.shadowBlur = 0;
  for (const d of [-1, 1]) {
    c.save();
    c.scale(d, 1);
    goalFloor(c, shade);
    for (const y of [-1, 1]) {
      for (const x of [6.43, 6.72]) circle(c, x, y * 3.97, 0.055, rim);
    }
    c.restore();
  }
  rods(c, wood);
  c.restore();
}

// The loose back and the sides share a hem. Rows bunch up where the net
// curves down, while each end of the crossbar stays anchored to its post.
function netPoint(i, j, net) {
  const depth = i / netRows;
  const u = (2 * j) / netColumns - 1;
  const y = 1.32 * u * (1 - 0.095 * depth);
  const reach = 0.78 - 0.1 * u ** 6;
  const x = 6.09 + reach * depth * (1.48 - 0.48 * depth);
  const stretch = netOffset(net, depth, y);
  return [x + stretch, y + (net ? (net.y - y) * stretch * 0.34 : 0)];
}

function goalFloor(c, shade) {
  c.beginPath();
  c.moveTo(6.08, -1.32);
  for (let j = 0; j <= netColumns; j += 2) c.lineTo(...netPoint(netRows, j));
  c.lineTo(6.08, 1.32);
  c.fillStyle = gradient(c, 6.08, 0, 6.85, 0, shade, '#101f2a', '#060d17');
  c.shadowBlur = Math.abs(c.getTransform().a) * 0.08;
  c.fill();
  c.shadowBlur = 0;
  c.fillStyle = gradient(c, 0, -1.32, 0, 1.32, '#020712bb', '#02071200', '#02071200', '#020712bb');
  c.fill();
}

// Draw above both the WebGL and Canvas ball. Each crossing joins four
// strands so the pocket flexes as one surface around the impact.
function drawNet(c, arena, d, net) {
  c.save();
  c.scale(d, 1);
  const rows = [];
  for (let i = 0; i <= netRows; i++) {
    const row = [];
    for (let j = i % 2; j <= netColumns; j += 2) row[j] = netPoint(i, j, net);
    rows.push(row);
  }
  c.lineCap = c.lineJoin = 'round';
  c.beginPath();
  // Weave a continuous zigzag between each pair of staggered rows.
  for (let i = 1; i <= netRows; i++) {
    const even = rows[i - (i % 2)];
    const odd = rows[i - 1 + (i % 2)];
    c.moveTo(...even[0]);
    for (let j = 1; j < netColumns; j += 2) {
      c.lineTo(...odd[j]);
      c.lineTo(...even[j + 1]);
    }
  }
  const scale = Math.abs(c.getTransform().a);
  c.lineWidth = 0.018;
  c.strokeStyle = gradient(c, 6.09, 0, 6.91, 0, '#fffdf1f5', '#f3f5eede', '#c4d6e0aa');
  c.shadowColor = '#03081199';
  c.shadowOffsetX = -d * scale * 0.022;
  c.shadowOffsetY = scale * 0.015;
  c.stroke();
  c.shadowOffsetX = c.shadowOffsetY = 0;
  // Tie the crossings in a single fill, including the loops around the bar.
  c.beginPath();
  for (const row of rows) {
    row.forEach(([x, y]) => {
      c.moveTo(x + 0.019, y);
      c.arc(x, y, 0.019, 0, 2 * pi);
    });
  }
  c.fillStyle = c.strokeStyle;
  c.fill();
  c.beginPath();
  c.moveTo(...rows[0][0]);
  for (let i = 2; i <= netRows; i += 2) c.lineTo(...rows[i][0]);
  for (let j = 2; j <= netColumns; j += 2) c.lineTo(...rows[netRows][j]);
  for (let i = netRows - 2; i >= 0; i -= 2) c.lineTo(...rows[i][netColumns]);
  c.strokeStyle = '#d6e0decb';
  c.lineWidth = 0.029;
  c.stroke();

  // Enamelled crossbar and rounded post caps.
  c.beginPath();
  c.moveTo(6.09, -1.32);
  c.lineTo(6.09, 1.32);
  c.lineWidth = 0.09;
  c.strokeStyle = gradient(
    c,
    6.045,
    0,
    6.135,
    0,
    '#71818f',
    '#fff',
    arena === 'galaxy' ? '#7cffff' : '#f8f6df',
    '#8e9ba7'
  );
  c.stroke();
  for (const y of [-1.32, 1.32]) {
    const cap = c.createRadialGradient(6.065, y - 0.03, 0.02, 6.09, y, 0.106);
    cap.addColorStop(0, '#fff');
    cap.addColorStop(0.65, '#e1e6e3');
    cap.addColorStop(1, '#586673');
    circle(c, 6.09, y, 0.106, cap);
  }
  c.restore();
}

function fallback(c, players, ball) {
  for (const { x, y, a, team } of players) {
    const s = Math.sin(a),
      h = Math.cos(a),
      r = 0.27;
    const px = x - 0.42 * s,
      py = y - 0.31 - 0.14 * h;
    c.lineCap = 'round';
    c.lineWidth = 0.39;
    c.strokeStyle = '#15212f';
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(x + 0.94 * s, y - 0.31 + 0.25 * h);
    c.stroke();
    c.strokeStyle = teams[team];
    c.lineWidth = 0.28;
    c.stroke();
    circle(c, px, py, r + 0.035, '#24190a');
    circle(c, px, py, r, team ? '#a1ee32' : '#ffce17');
    for (const j of [-1, 1]) circle(c, px + j * 0.088, py, 0.037, '#1b1427');
    c.fillStyle = teams[team];
    c.fillRect(px - 0.25, py - 0.17, 0.5, 0.08);
  }
  if (ball) {
    const [x, y, z] = ball;
    circle(c, x, y - z * 0.26, 0.29, '#14223a');
    circle(c, x, y - z * 0.26, 0.26, 'white');
    circle(c, x, y - z * 0.26, 0.105, '#111a25');
  }
}
export function createRenderer(host, arena) {
  function layer() {
    const view = document.createElement('canvas');
    host.append(view);
    return view;
  }
  const base = layer(),
    overlay = layer(),
    view = layer(),
    fx = layer();
  const c = overlay.getContext('2d'),
    effects = fx.getContext('2d');
  let renderer = null;
  try {
    renderer = models(view);
  } catch (e) {
    console.warn(e);
  }
  view.onwebglcontextlost = () => {
    renderer = null;
    view.hidden = true;
  };
  let particles = [],
    dirty = true,
    last = null;
  function resize(w) {
    const width = Math.min(1920, Math.max(720, Math.round(w * devicePixelRatio)));
    if (base.width === width) return;
    for (const el of [base, overlay, view, fx]) {
      el.width = width;
      el.height = Math.round((width * 8.8) / 14.4);
      if (el !== view)
        el.getContext('2d').setTransform(width / 14.4, 0, 0, el.height / 8.8, width / 2, el.height / 2);
    }
    pitch(base.getContext('2d'), arena);
    dirty = true;
  }
  function celebrate() {
    const colors =
      arena === 'beach'
        ? ['#5cf5ff', '#fff']
        : arena === 'galaxy'
          ? ['#ff4fff', '#66ffff']
          : ['#bafa53', '#ffdf37'];
    particles = Array.from({ length: 75 }, (_, i) => ({
      x: 0,
      y: 0,
      dx: Math.random() * 18 - 9,
      dy: Math.random() * 15 - 10,
      color: colors[i % 2],
      time: performance.now(),
    }));
  }
  let netMoving = false,
    hadGuide = false;
  function draw(next, guide) {
    const net = next?.net?.age < 2.1 ? next.net : null;
    const redraw = dirty || particles.length || net || netMoving;
    if (redraw) {
      effects.clearRect(-8, -5, 16, 10);
      netMoving = !!net;
      for (const d of [-1, 1]) drawNet(effects, arena, d, net?.d === d ? net : null);
    }
    // Keep the stops above the ball in both renderers. A sliding keeper
    // only invalidates its own narrow strip of the effects layer.
    for (const i of [0, 5]) {
      const slide = next?.rods?.[2 * i] ?? 0;
      if (!redraw && slide === (last?.rods?.[2 * i] ?? 0)) continue;
      const x = -5 + 2 * i;
      if (!redraw) effects.clearRect(x - 0.25, -4, 0.5, 8);
      keeperStops(effects, x, slide, i % 2);
    }
    if (particles.length) {
      const age = (performance.now() - particles[0].time) * 0.001;
      if (age > 1.3) particles = [];
      for (const p of particles) {
        effects.save();
        effects.translate(p.dx * age, p.dy * age + 6 * age * age);
        effects.rotate(p.dx * age);
        effects.fillStyle = p.color;
        effects.beginPath();
        effects.ellipse(0, 0, 0.1, arena === 'beach' ? 0.1 : 0.043, 0, 0, pi * 2);
        effects.fill();
        effects.restore();
      }
    }
    if (!dirty && last === next && !guide && !hadGuide) return;
    hadGuide = !!guide;
    last = next;
    dirty = false;
    const values = next?.rods || Array(12).fill(0);
    const players = [];
    c.clearRect(-8, -5, 16, 10);
    const b = next?.ball;
    if (b) circle(c, b[0] + b[2] * 0.08, b[1] + b[2] * 0.08, 0.285, '#00121a55');
    if (b && guide) {
      for (let i = 0; i < 9; i++) {
        const distance = 0.39 + 0.15 * i;
        const x = b[0] + guide.x * distance;
        const y = b[1] - b[2] * 0.26 + guide.y * distance;
        if (Math.abs(y) > 3.8 || Math.abs(x) > 6.05) break;
        const radius = 0.047 - i * 0.0025;
        circle(c, x, y, radius + 0.013, '#10231999');
        circle(c, x, y, radius, '#fff7bc');
      }
    }
    for (let i = 0; i < 6; i++) {
      const team = i % 2,
        x = -5 + 2 * i;
      const y = values[i * 2],
        a = values[i * 2 + 1];
      for (const diff of offsets[Math.min(i, 5 - i)]) {
        const p = y + diff;
        players.push({ x, y: p, a, team });
        c.fillStyle = '#00132261';
        c.beginPath();
        c.ellipse(
          x + 0.27 * Math.sin(a) + 0.11,
          p + 0.105,
          0.32 + 0.43 * Math.abs(Math.sin(a)),
          0.274,
          0,
          0,
          pi * 2
        );
        c.fill();
        for (const d of [-1, 1]) {
          c.fillStyle = '#142031';
          c.fillRect(x - 0.139, p - 0.32 + d * 0.31 - 0.067, 0.278, 0.134);
          c.fillStyle = teams[team];
          c.fillRect(x - 0.116, p - 0.32 + d * 0.31 - 0.04, 0.232, 0.08);
        }
      }
    }
    if (renderer) renderer.draw(players, b);
    else fallback(c, players, b);
  }
  return {
    draw,
    resize,
    celebrate,
    destroy() {
      renderer?.destroy();
    },
  };
}
