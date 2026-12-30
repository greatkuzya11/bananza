import { models } from './models.js';

const palettes = {
  jungle: ['#146534', '#389951', '#074037', '#e4ffb2', '#8a4218', '#ffca54'],
  beach: ['#ce803e', '#ffcc7c', '#813827', '#fff7cd', '#994921', '#ffde93'],
  galaxy: ['#221850', '#452e83', '#0c1138', '#7cffff', '#34275c', '#b792ff'],
};
const teams = ['#ff5432', '#36aaff'];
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

function pitch(c, arena, seat) {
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
  c.strokeStyle = line;
  c.globalAlpha = 0.76;
  c.lineWidth = 0.043;
  if (neon) {
    c.shadowColor = line;
    c.shadowBlur = 10;
  }
  c.beginPath();
  c.moveTo(0, -3.77);
  c.lineTo(0, 3.77);
  c.stroke();
  c.strokeRect(-5.94, -3.77, 11.88, 7.54);
  c.beginPath();
  c.arc(0, 0, 1.25, 0, pi * 2);
  c.stroke();
  // Banana crest in the centre circle.
  c.fillStyle = line;
  c.globalAlpha = 0.36;
  c.beginPath();
  c.moveTo(-0.77, 0.27);
  c.quadraticCurveTo(0.48, 0.6, 0.51, -0.71);
  c.lineTo(0.65, -0.69);
  c.bezierCurveTo(1, 0.34, -0.03, 1.17, -0.77, 0.27);
  c.fill();
  c.globalAlpha = 0.76;
  for (const d of [-1, 1]) {
    c.save();
    c.scale(d, 1);
    c.strokeRect(4.3, -2.14, 1.64, 4.28);
    c.strokeRect(5.36, -1.47, 0.58, 2.94);
    c.beginPath();
    c.arc(4.64, 0, 1, pi * 0.61, pi * 1.39);
    c.stroke();
    circle(c, 4.7, 0, 0.068, line);
    for (const y of [-3.77, 3.77]) {
      c.beginPath();
      c.arc(5.94, y, 0.4, 0, pi * 2);
      c.stroke();
    }
    c.restore();
  }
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
    c.fillStyle = shade;
    c.fillRect(6.08, -1.32, 0.82, 2.64);
    c.strokeStyle = '#fffb';
    c.lineWidth = 0.012;
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      c.moveTo(6.1 + i * 0.15, -1.3);
      c.lineTo(6.1 + i * 0.15, 1.3);
    }
    for (let i = -1.3; i < 1.32; i += 0.145) {
      c.moveTo(6.1, i);
      c.lineTo(6.86, i);
    }
    c.stroke();
    c.strokeStyle = neon ? line : rim;
    c.lineWidth = 0.09;
    if (arena === 'beach') c.setLineDash([0.085, 0.022]);
    if (neon) {
      c.shadowColor = line;
      c.shadowBlur = 14;
    }
    c.beginPath();
    c.moveTo(6.08, -1.32);
    c.lineTo(6.85, -1.32);
    c.lineTo(6.85, 1.32);
    c.lineTo(6.08, 1.32);
    c.stroke();
    for (const y of [-1, 1]) {
      circle(c, 6.1, y * 1.32, 0.115, '#fffada');
      for (const x of [6.43, 6.72]) circle(c, x, y * 3.97, 0.055, rim);
      c.fillStyle = teams[+(d === 1)];
      c.fillRect(6.08, y * 1.44, 0.09, y * 2.35);
    }
    c.restore();
  }
  for (let i = 0; i < 6; i++) {
    const x = -5 + i * 2;
    for (const y of [-4.16, 4.16]) {
      c.fillStyle = '#152630';
      c.fillRect(x - 0.205, y - 0.18, 0.41, 0.36);
      c.fillStyle = teams[i % 2];
      c.fillRect(x - 0.145, y - 0.16, 0.29, 0.32);
      if (i % 2 === seat) circle(c, x, y, 0.087, 'white');
    }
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
export function createRenderer(host, arena, seat) {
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
    for (const el of [base, overlay, view, fx]) {
      el.width = width;
      el.height = Math.round((width * 8.8) / 14.4);
      if (el !== view)
        el.getContext('2d').setTransform(width / 14.4, 0, 0, el.height / 8.8, width / 2, el.height / 2);
    }
    pitch(base.getContext('2d'), arena, seat);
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
  function draw(prev, next, k, holds) {
    if (particles.length) {
      effects.clearRect(-8, -5, 16, 10);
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
    if (!dirty && last === next && k === 1) return;
    last = k === 1 ? next : null;
    dirty = false;
    const values = next?.rods || Array(12).fill(0);
    const players = [];
    c.clearRect(-8, -5, 16, 10);
    const b = next?.ball?.map((v, i) => (!prev || i >= 3 ? v : prev.ball[i] * (1 - k) + v * k));
    if (b) circle(c, b[0] + b[2] * 0.08, b[1] + b[2] * 0.08, 0.285, '#00121a55');
    for (let i = 0; i < 6; i++) {
      const team = i % 2,
        x = -5 + 2 * i;
      let y = values[i * 2],
        a = values[i * 2 + 1];
      if (prev) {
        y += (prev.rods[i * 2] - y) * (1 - k);
        const delta = prev.rods[i * 2 + 1] - a;
        a += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - k);
      }
      const active = Array.from(holds.values()).some((p) => p.i === i);
      c.fillStyle = '#00162233';
      c.fillRect(x + 0.075, -3.99, 0.148, 7.98);
      if (active) {
        c.fillStyle = '#fffb8b55';
        c.fillRect(x - 0.21, -4, 0.42, 8);
      }
      c.fillStyle = gradient(c, x - 0.077, 0, x + 0.077, 0, '#1c344b', '#b5deeb', '#fff', '#547080', '#1c2a43');
      c.fillRect(x - 0.077, -4.12, 0.154, 8.24);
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
