/** All materials, engravings and sprites are drawn here, in table coordinates. */
import { R, type Ball as PoolBall, type Simulation, type Theme } from "./pool";
import { orientationOf } from "./ball-rotation";
import { ballSurface } from "./ball-surface";
import { POCKETS, samplePocketFall, type PocketFall } from "./pocket-fall";
import { drawArcadeEffects, drawChallengeBallMark, drawCueTrail, drawGoalie, type ArcadeEffect } from './arcade-art';
import { KEEPER_RADIUS, GOLD_BALL, type Challenge, type Trail } from './arcade';
import type { Point } from './pool';
import type { Special } from './arcade';
import { drawSuperArt } from './super-art';
import type { SuperVisual } from './super-shots';
import { beamLight, type AimGuide, type GuidePoint } from './aim-ray';
import type { CuePose } from "./cue-stroke";
import { drawCourse,felt,type CourseView } from './school-art';
import { TABLES } from './school-tables';
import { drawBananaCue,drawBottleCue } from "./banana-cue";
import { tableView, worldPoint } from "./table-view";
import { paintImpacts, paintPocketBurst, paintMotion, type BallMotion, type Impact } from './table-effects';
import { paintArena, line, ellipse, sphere } from "./arena-materials";

export type TableTheme = Theme;
type Ball = Pick<PoolBall, "id" | "x" | "y" | "pocketed" | "orientation">;
export type TableModel = {
  balls: Ball[];
  visuals?: boolean;
  impacts?: Impact[];
  motion?: BallMotion;
  charge?: number;
  shot?: Pick<Simulation, "potted" | "elapsed" | "balls">;
  course?:CourseView; bottle?:boolean; foam?:number;
  cue: CuePose | null;
  theme: TableTheme;
  ballInHand: boolean;
  guide: AimGuide | null;
  calledPocket?: number | null;
  effects?:ArcadeEffect[]; trail?:Point[]; trailStyle?:Trail; special?:Special|null; super?:SuperVisual;
  challenge?:Challenge['kind']; keeper?:Point & {time:number};
};

type Ctx = CanvasRenderingContext2D;
const SPRITE_SCALE = 3.5;
let ballShadow: HTMLCanvasElement | undefined;
function sprite(size: number) {
  const s = document.createElement("canvas");
  s.width = s.height = Math.round(size * SPRITE_SCALE);
  const sc = s.getContext("2d")!;
  sc.setTransform(s.width / size, 0, 0, s.height / size, s.width / 2, s.height / 2);
  return { s, sc };
}

function shadow() {
  if (ballShadow) return ballShadow;
  const { s, sc } = sprite(42);
  sc.scale(1, .84);
  const g = sc.createRadialGradient(.5, .15, 2, .45, .55, 19.5);
  g.addColorStop(0, "rgba(5,14,10,.76)"); g.addColorStop(.47, "rgba(6,16,12,.65)");
  g.addColorStop(.65, "rgba(5,16,10,.31)"); g.addColorStop(.84, "rgba(4,14,9,.12)");
  g.addColorStop(1, "rgba(3,13,9,0)");
  sc.fillStyle = g; sc.fillRect(-21, -23, 42, 46);
  ballShadow = s;
  return s;
}

type Cache = { chapter?:number; bg: HTMLCanvasElement; w: number; h: number; upright: boolean; theme: TableTheme };
const tables = new WeakMap<HTMLCanvasElement, Cache>();

export function tablePoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect();
  return worldPoint(tableView(rect.width, rect.height), clientX - rect.left, clientY - rect.top);
}

function lightPath(c: Ctx, path: GuidePoint[], distance: number, colour: string, px: number, rollEnd?: number) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (b.move) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < .0001) continue;
    const light = c.createLinearGradient(a.x, a.y, b.x, b.y);
    const stops = Math.ceil(length / (rollEnd !== undefined && distance >= rollEnd - .001 ? 48 : 160));
    for (let j = 0; j <= stops; j++) {
      const t = j / stops;
      light.addColorStop(t, `rgba(${colour},${beamLight(distance + length * t, rollEnd)})`);
    }
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y);
    c.strokeStyle = light;
    c.globalAlpha = .12; c.lineWidth = Math.max(5.5, 4.8 * px); c.stroke();
    c.globalAlpha = .22; c.lineWidth = Math.max(2.9, 2.7 * px); c.stroke();
    c.globalAlpha = .95; c.lineWidth = Math.max(1.3, 1.15 * px); c.stroke();
    distance += length;
  }
  return distance;
}

export function drawAimGuide(c: Ctx, guide: AimGuide, cssScale: number) {
  const px = 1 / cssScale;
  c.save(); c.lineCap = 'butt';
  const atContact = lightPath(c, guide.path, 0, '249,255,242', px, guide.rollEnd);
  if (guide.ballId !== null) {
    lightPath(c, guide.objectPath, atContact, '255,224,125', px, guide.rollEnd);
    c.globalAlpha = .62 * beamLight(atContact);
    c.strokeStyle = '#fff6c1'; c.lineWidth = Math.max(.95, .9 * px);
    sphere(c, guide.x, guide.y, R - .3); c.stroke();
  }
  c.restore();
}

type BallPose = Pick<Ball, "id" | "x" | "y" | "orientation">;

// Draw above the rack so the arrow is visible even on the break.
function drawAimArrow(c:Ctx, guide:AimGuide, cssScale:number) {
  const origin=guide.arrowFrom;
  if(!origin)return;
  const px=1/cssScale, start=R+3, tip=start+1.5*(4*R-start), head=Math.max(8,4*px);
  c.save();
  c.translate(origin.x,origin.y);
  c.rotate(Math.atan2(guide.ny,guide.nx));
  c.lineCap=c.lineJoin='round';
  c.beginPath();
  c.moveTo(start,0);c.lineTo(tip,0);
  c.moveTo(tip-head,-head*.62);c.lineTo(tip,0);c.lineTo(tip-head,head*.62);
  c.strokeStyle='rgba(255,224,125,.65)';c.lineWidth=Math.max(1.3,1.15*px);c.stroke();
  c.restore();
}

function drawBall(c: Ctx, ball: BallPose, pixels: number, scale = 1, challenge?:Challenge['kind']) {
  if(challenge==='lilac'&&ball.id>0){
    drawChallengeBallMark(c,ball.id===GOLD_BALL?'gold':'lilac',ball.x,ball.y,R*scale,orientationOf(ball));
    return;
  }
  c.save();
  c.translate(ball.x, ball.y);
  c.scale(scale, scale);
  const material = ballSurface(ball.id, orientationOf(ball), pixels);
  const radiusWithBleed = R * material.width / pixels;
  // A single circle at the final screen transform cuts both the rotating paint and the lighting.
  sphere(c, 0, 0, R); c.clip();
  c.drawImage(material, -radiusWithBleed, -radiusWithBleed, 2 * radiusWithBleed, 2 * radiusWithBleed);
  c.restore();
}

function drawPocketFall(c: Ctx, fall: PocketFall, elapsed: number, pixels: number, challenge?:Challenge['kind']) {
  const ball = samplePocketFall(fall, elapsed);
  if (!ball) return;
  const p = POCKETS[fall.at];
  c.save();
  if (ball.belowLip) {
    // The inner leather edge occludes any part of the sphere that passes behind it.
    ellipse(c, p.x, p.y, p.rx, p.ry); c.clip();
  } else {
    c.globalAlpha = ball.shadow;
    c.drawImage(shadow(), ball.x - 19, ball.y - 17.7, 42, 42);
    c.globalAlpha = 1;
  }
  drawBall(c, ball, pixels, ball.scale,challenge);
  const r = R * ball.scale;
  const shadowFromLip = c.createLinearGradient(ball.x - r * p.nx, ball.y - r * p.ny, ball.x + r * p.nx, ball.y + r * p.ny);
  shadowFromLip.addColorStop(0, 'rgba(9,10,9,' + ball.shade * .76 + ')');
  shadowFromLip.addColorStop(1, 'rgba(7,9,8,' + Math.min(.98, ball.shade * 1.13) + ')');
  sphere(c, ball.x, ball.y, r); c.fillStyle = shadowFromLip; c.fill();
  c.restore();
}

let motionPreference: MediaQueryList | undefined;

function drawCalledPocket(c: Ctx, i: number) {
  const pocket = POCKETS[i];
  if (!pocket) return;
  c.save(); c.translate(pocket.x, pocket.y); c.lineCap = "round";
  c.strokeStyle = "rgba(38,28,12,.62)"; c.lineWidth = 4;
  sphere(c, 0, 0, 23.3); c.stroke();
  c.strokeStyle = "#ffdf59"; c.lineWidth = 2.25; c.setLineDash([23.4, 6]);
  sphere(c, 0, 0, 23.3); c.stroke(); c.restore();
}

export function drawTable(canvas: HTMLCanvasElement, model: TableModel, density = window.devicePixelRatio || 1) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  // Supersample low-density screens and keep a bounded backing store on large displays.
  const ratio = Math.min(Math.max(2, density), 4, Math.sqrt(8_000_000 / (rect.width * rect.height)));
  const w = Math.max(1, Math.round(rect.width * ratio)), h = Math.max(1, Math.round(rect.height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const c = canvas.getContext("2d");
  if (!c) return;
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
  const view = tableView(w, h, rect.height > rect.width);
  const chapter=model.course?Math.floor(model.course.index/6):undefined;
  let cache = tables.get(canvas);
  if (!cache || cache.chapter!==chapter || cache.w !== w || cache.h !== h || cache.upright !== view.upright || cache.theme !== model.theme) {
    const bg = document.createElement("canvas"); bg.width = w; bg.height = h;
    const bc = bg.getContext("2d")!;
    bc.setTransform(view.a, view.b, view.c, view.d, view.e, view.f);
    paintArena(bc,model.theme,view.upright,chapter?felt[chapter]+(chapter===5?'dc':'99'):undefined);
    cache = { chapter,bg, w, h, upright: view.upright, theme: model.theme };
    tables.set(canvas, cache);
  }
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h); c.drawImage(cache.bg, 0, 0);
  c.setTransform(view.a, view.b, view.c, view.d, view.e, view.f);
  const drawCue=model.bottle?drawBottleCue:drawBananaCue;
  if(model.course){
    const {index,hint}=model.course;
    drawCourse(c,model.course,false,view.upright);
    c.save();
    for(const b of model.balls){
      if(b.pocketed)continue;
      if(TABLES[index].danger?.includes(b.id)||hint?.setup?.ids?.includes(b.id)){
        c.lineWidth=4;c.strokeStyle=TABLES[index].danger?.includes(b.id)?'#ff453d':'#fff885';
        sphere(c,b.x,b.y,17);c.stroke();
      }
    }
    if(hint){
      const b=model.balls[0];
      c.setLineDash([6,7]);c.lineWidth=3;c.strokeStyle='#ffffaa';c.beginPath();c.moveTo(b.x,b.y);
      const dx=Math.cos(hint.angle),dy=Math.sin(hint.angle);
      const d=Math.min(480,((dx>0?987.5:12.5)-b.x)/dx||Infinity,((dy>0?487.5:12.5)-b.y)/dy||Infinity);
      c.lineTo(b.x+d*dx,b.y+d*dy);c.stroke();
    }
    c.restore();
  }
  motionPreference ??= window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const animate = model.visuals !== false && !motionPreference?.matches;
  if (animate && model.shot) {
    if (model.motion) {
      paintMotion(c,model.shot.balls,model.motion,!!model.trail?.length || !!model.super,model.challenge==='lilac');
    }
    if (model.impacts) paintImpacts(c,model.impacts,model.shot.elapsed,model.theme);
  }
  if (model.calledPocket !== undefined && model.calledPocket !== null) drawCalledPocket(c, model.calledPocket);
  if (model.trail?.length && model.trailStyle && model.shot) {
    const cue = model.shot.balls[0];
    if (!cue.pocketed) {
      c.save();
      c.globalAlpha = Math.min(1,Math.hypot(cue.vx,cue.vy)/480);
      drawCueTrail(c,model.trail,model.trailStyle);
      c.restore();
    }
  }
  if(model.effects?.length)drawArcadeEffects(c,model.effects,model.shot?.elapsed);
  if(model.super)drawSuperArt(c,model.super,'cloth');
  const cueBall = model.balls.find(b => b.id === 0 && !b.pocketed);
  if (model.guide && cueBall) drawAimGuide(c, model.guide, view.scale / ratio);
  if(model.guide && !model.guide.arrowFrom && model.cue && model.guide.ballId!==null && (model.special==='kuzy'||model.special==='max')){
    const g=model.guide, ball=model.balls.find(b=>b.id===g.ballId)!;
    const arc=model.special==='kuzy', angle=model.cue.angle,half=Math.acos(.48),len=165;
    c.save();c.translate(ball.x,ball.y);if(arc)c.rotate(angle);c.lineWidth=1.4;c.setLineDash([4,5]);c.strokeStyle=arc?'#f6d451bd':'#faac63df';
    if(arc){c.beginPath();c.moveTo(0,0);c.arc(0,0,len,-half,half);c.closePath();c.fillStyle='#ffcf341a';c.fill();c.stroke();}
    else for(const ray of g.seedRays??[])line(c,0,0,ray.x,ray.y);
    c.restore();
  }
  if (model.ballInHand && cueBall) {
    c.save(); c.strokeStyle = "rgba(253,231,166,.9)"; c.lineWidth = 1.45; c.setLineDash([4.3, 4.3]);
    sphere(c, cueBall.x, cueBall.y, 20); c.stroke(); c.restore();
  }
  const deviceDiameter = 2 * R * view.scale;
  const surfacePixels = Math.max(48, Math.min(128, 16 * Math.ceil(deviceDiameter * 1.3 / 16)));
  for (const b of model.balls) {
    if(b.pocketed)continue;
    const scale=b.id===0&&model.super?model.super.radius/R:1;
    const height=b.id===0?model.super?.height??0:0;
    c.save();c.globalAlpha=1-height/78;
    c.drawImage(shadow(),b.x-19*scale,b.y-17.7*scale,42*scale,42*scale);c.restore();
  }
  if (model.shot) {
    for (const fall of model.shot.potted) {
      drawPocketFall(c, fall, model.shot.elapsed, surfacePixels,model.challenge);
      if (animate) paintPocketBurst(c,fall,model.shot.elapsed,model.theme);
    }
    if (model.cue) drawCue(c,model.cue,undefined,model.foam);
  }
  for (const b of model.balls) {
    if (!b.pocketed && (b.id!==0||!model.super)) drawBall(c, b, surfacePixels,1,model.challenge);
  }
  if(model.super){
    const v=model.super;
    if(cueBall){
      const lift=v.height*.65;
      drawBall(c,{...cueBall,x:cueBall.x+(view.upright?lift:0),y:cueBall.y-(view.upright?0:lift)},surfacePixels,v.radius/R+v.height*.002,model.challenge);
    }
    drawSuperArt(c,v,'over');
  }
  if(model.keeper)drawGoalie(c,model.keeper.x,model.keeper.y,KEEPER_RADIUS,model.keeper.time,view.upright);
  if(model.guide && cueBall)drawAimArrow(c,model.guide,view.scale/ratio);
  if (!model.shot && model.cue) drawCue(c,model.cue,animate ? model.charge : undefined);
}
