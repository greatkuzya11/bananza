import { line, sparkle, sphere } from './arena-materials';
import { POCKETS, type PocketFall } from './pocket-fall';
import { GOLD_BALL } from './arcade';
import { enamelColour } from './ball-surface';
import { R, type Ball, type Point, type Theme } from './pool';

type Context = CanvasRenderingContext2D;
export type Impact = Point & {
  kind: 'rail' | 'collide' | 'cue';
  strength: number;
  angle: number;
  time: number;
};

const colours = {
  emerald: ['#ffda45','#a3ff81'],
  garnet: ['#ffb554','#ff9fb8'],
  midnight: ['#70fff2','#a5baff'],
};

// A break can have several contacts per physics tick. Keep the strongest
// contact in a small area and bound the work even for a crowded rack.
export function recordImpact(impacts: Impact[], hit: Impact) {
  if (hit.strength < .15 && hit.kind !== 'cue') return;
  while (impacts.length && hit.time - impacts[0].time > .34) impacts.shift();
  const nearby = impacts.findIndex(p => hit.time - p.time < .05 &&
    (hit.x - p.x) ** 2 + (hit.y - p.y) ** 2 < 34 ** 2);
  if (nearby >= 0) {
    if (impacts[nearby].strength >= hit.strength) return;
    impacts.splice(nearby, 1);
  }
  if (impacts.length >= 12) impacts.shift();
  impacts.push(hit);
}

function light(c: Context, radius: number, colour: string) {
  const gradient = c.createRadialGradient(0,0,0,0,0,radius);
  gradient.addColorStop(0, '#fffde4');
  gradient.addColorStop(.24, colour + '99');
  gradient.addColorStop(1, colour + '00');
  c.fillStyle = gradient;
  c.fillRect(-radius,-radius,2*radius,2*radius);
}

export function paintImpacts(c: Context, hits: Impact[], elapsed: number, theme: Theme) {
  for (const hit of hits) {
    const rail = hit.kind === 'rail', cue = hit.kind === 'cue';
    const age = (elapsed - hit.time) / (cue ? .32 : .24);
    if (age < 0 || age >= 1) continue;
    const spread = 1 - (1-age) ** 2;
    const energy = .3 + .7 * hit.strength;
    const colour = cue ? '#ffda52' : colours[theme][rail ? 1 : 0];
    c.save();
    c.translate(hit.x, hit.y);
    c.rotate(hit.angle);
    c.lineCap = 'round';
    c.globalAlpha = energy * (1-age);
    c.save();
    if (rail) c.scale(.44,1.65);
    light(c, (23 + 15*spread)*energy, colour);
    c.strokeStyle = colour;
    c.lineWidth = 2.5 * (1-age);
    if (rail) line(c,0,-38*spread,0,38*spread);
    else {
      sphere(c,0,0,5 + spread * energy * (cue ? 49 : 29));
      c.stroke();
    }
    c.restore();
    const count = cue ? 13 : 7;
    for (let i=0; i<count; i++) {
      const angle = rail ? (i-3)*.46 : i*Math.PI*2/count + .24;
      const range = (i%3)*8 + (cue ? 42 : 27);
      const distance = 4 + range * spread * energy;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const length = (1-age) * (i%2 ? 10 : 5);
      c.strokeStyle = i%2 ? '#fffddd' : colour;
      c.lineWidth = i%2 ? 1.6 : 2.5;
      line(c,dx*distance,dy*distance,dx*(distance+length),dy*(distance+length));
    }
    c.restore();
  }
}

// Two 144 Hz physics samples give a short exposure independent of frame rate.
// Keep only positions, so no orientation or simulation state is duplicated.
export class BallMotion {
  readonly previous: Point[] = [];
  readonly older: Point[] = [];

  capture(balls: readonly Ball[]) {
    for (const ball of balls) {
      if (ball.pocketed) continue;
      const last = this.previous[ball.id] ??= {x:ball.x,y:ball.y};
      const past = this.older[ball.id] ??= {x:ball.x,y:ball.y};
      past.x = last.x;
      past.y = last.y;
      last.x = ball.x;
      last.y = ball.y;
    }
  }
}

const blurs = new Map<string, HTMLCanvasElement>();
function softEnamel(id: number, lilac: boolean) {
  const colour = lilac && id ? (id===GOLD_BALL ? '239,177,60' : '153,98,189') : enamelColour(id).join(',');
  const cached = blurs.get(colour);
  if (cached) return cached;
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext('2d')!;
  const tint = ctx.createRadialGradient(32,32,0,32,32,32);
  tint.addColorStop(0,'rgba('+colour+',1)');
  tint.addColorStop(.58,'rgba('+colour+',.84)');
  tint.addColorStop(.85,'rgba('+colour+',.33)');
  tint.addColorStop(1,'rgba('+colour+',0)');
  ctx.fillStyle = tint;
  ctx.fillRect(0,0,64,64);
  blurs.set(colour,sprite);
  return sprite;
}

export function paintMotion(c: Context, balls: readonly Ball[], motion: BallMotion, customCue: boolean, lilac: boolean) {
  c.save();
  c.beginPath();
  c.rect(0,0,1000,500); c.clip();
  for (const ball of balls) {
    if (ball.pocketed || (!ball.id && customCue)) continue;
    const previous = motion.previous[ball.id], older = motion.older[ball.id];
    if (!previous || !older) continue;
    const speed = Math.hypot(ball.vx,ball.vy);
    if (speed <= 280) continue;
    const opacity = Math.min(1,(speed-280)/1150) * .063;
    const sprite = softEnamel(ball.id,lilac);
    let from: Point = ball;
    for (const to of [previous,older]) {
      const dx = to.x-from.x, dy = to.y-from.y;
      // A portal or an instant relocation must not smear across the table.
      if (dx*dx+dy*dy > R*R*2.25) break;
      for (let i=1;i<=4;i++) {
        const age = (from===ball ? i : i+4)/8;
        c.globalAlpha = opacity * (1-age*.92);
        c.drawImage(sprite,from.x+dx*i/4-R,from.y+dy*i/4-R,2*R,2*R);
      }
      from = to;
    }
  }
  c.restore();
}

export function paintPocketBurst(c: Context, fall: PocketFall, elapsed: number, theme: Theme) {
  // Start as the ball passes the lip, before the final sound at the bottom.
  const age = (elapsed - fall.start - fall.entryTime) / (fall.end - fall.start - fall.entryTime);
  if (age <= 0 || age >= 1) return;
  const pocket = POCKETS[fall.at];
  const scratch = fall.id === 0;
  const colour = scratch ? '#ff785b' : fall.id === 8 ? '#ffdc52' : colours[theme][0];
  const spread = 1 - (1-age) ** 3;
  c.save();
  c.translate(pocket.x,pocket.y);
  c.rotate(Math.atan2(-pocket.ny,-pocket.nx));
  c.globalAlpha = Math.sin(Math.PI * age) ** .7;
  c.strokeStyle = colour;
  c.lineWidth = 3.2;
  sphere(c,0,0,21.5); c.stroke();
  c.lineWidth = 1.5;
  c.beginPath(); c.arc(0,0,22+spread*22,-1.2,1.2); c.stroke();
  if (!scratch) {
    for (let i=-4; i<=4; i++) {
      const a=i*.34, distance=21 + spread*(28 + (i*i+fall.id*7)%21);
      const x=Math.cos(a)*distance, y=Math.sin(a)*distance;
      c.fillStyle = i%2 ? colour : '#fffad0';
      if (i%2) {
        sphere(c,x,y,2.4*(1-age)); c.fill();
      } else sparkle(c,x,y,(i===0?9:6)*(1-.55*age));
    }
  }
  c.restore();
}
