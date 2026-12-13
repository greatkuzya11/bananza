import { ellipse, linear } from "./arena-materials";
import { CUE_LENGTH, type CuePose } from "./cue-stroke";

type Ctx = CanvasRenderingContext2D;
const artLength = 272, left = -2, top = -12, width = artLength + 4, height = 46;
const thicknessScale = .9;
let sprite: ReturnType<typeof paintBanana> | undefined;

function paintBanana() {
  const skin = document.createElement("canvas");
  const density = 4;
  skin.width = width * density;
  skin.height = height * density;
  const c = skin.getContext("2d")!;
  c.setTransform(density, 0, 0, density, -left * density, -top * density);
  c.lineJoin = c.lineCap = "round";

  // The two sides mirror each other about the shot axis until the short stem.
  // The closed blossom end at (0, 0) is the point that meets the cue ball.
  const outline = new Path2D(`
    M0 0 C0 2.4 3.2 4.2 7.8 5.55 C15.8 8 26.5 9.1 42 9.1
    H225 C237.1 9.1 244.8 10.4 250 14.7
    C254.9 18.8 256.4 25.1 258.3 28.7 Q259.3 30.6 261.7 30.1
    L267.1 28.5 Q269.5 27.9 268.9 25.5
    C266.7 17.3 263.2 10.2 257 3.8 C248 -5.5 239 -9.1 225 -9.1
    H42 C26.5 -9.1 15.8 -8 7.8 -5.55 C3.2 -4.2 0 -2.4 0 0 Z`);
  c.fillStyle = linear(c, 0, -9.1, 0, 9.1, [
    [0,"#ad5d16"], [.19,"#ed9519"], [.48,"#ffca21"], [.75,"#ffdf45"], [.86,"#fff085"], [1,"#f0ab25"],
  ]);
  // Extend the colour past the silhouette so filtering cannot sample transparent edges.
  c.fillRect(left, top, width, height);

  // A single lengthwise ridge catches the light on the peel.
  const ridge = new Path2D(`
    M4 2.1 C15 4.1 26 4.8 43 4.8 H222 C236.1 4.8 245.9 6.3 252.8 12.8
    Q256.7 16.6 259.4 22.6 Q255.8 17.1 252 14.3
    C245.1 8.3 235.5 6.4 222 6.4 H42 C25.6 6.4 13.5 4.6 4 2.1 Z`);
  c.fillStyle = "#ffe675"; c.fill(ridge);
  c.fillStyle = "#bd802e";
  for (const [x, y, rx, ry] of [[26,-2,.7,.4], [72,-4.3,1,.6], [75,-3.5,.55,.4],
    [134,1,.85,.5], [192,-4.5,1.15,.65], [196,-3.3,.6,.4], [237,1.4,.8,.5]]) {
    ellipse(c, x, y, rx, ry, -.24); c.fill();
  }

  c.fillStyle = linear(c, 250, 12, 264, 29, [
    [0,"#ced34b00"], [.35,"#d2d44966"], [.76,"#aec14acc"], [1,"#93a645"],
  ]);
  c.fillRect(246, -9.1, 26, 41);
  c.fillStyle = "#886130";
  c.fill(new Path2D("M256.6 28.3 Q262.1 28.4 269.1 24.3 L271 31 L258 33 Z"));
  c.strokeStyle = "#785222"; c.lineWidth = 2; c.stroke(outline);
  return { skin, outline };
}

// At the break the outside rail can be right at the edge of the screen. Fit the
// short curved stalk where possible, using one fixed length throughout the stroke.
function displayedLength(c: Ctx, pose: CuePose) {
  const m = c.getTransform(), origin = pose.rest ?? pose;
  const ux = -Math.cos(pose.angle), uy = -Math.sin(pose.angle);
  const dx = m.a * ux + m.c * uy, dy = m.b * ux + m.d * uy;
  const x = m.a * origin.x + m.c * origin.y + m.e, y = m.b * origin.x + m.d * origin.y + m.f;
  const pad = 2 * Math.hypot(dx, dy), tail = 30.2 * thicknessScale;
  const spanX = (dx < 0 ? x : c.canvas.width - x) - pad - tail * Math.abs(dy);
  const spanY = (dy < 0 ? y : c.canvas.height - y) - pad - tail * Math.abs(dx);
  const roomX = Math.abs(dx) < 1e-7 ? Infinity : spanX / Math.abs(dx);
  const roomY = Math.abs(dy) < 1e-7 ? Infinity : spanY / Math.abs(dy);
  return Math.max(.86 * CUE_LENGTH, Math.min(CUE_LENGTH, roomX, roomY));
}

export function drawBananaCue(c: Ctx, pose: CuePose, charge?: number) {
  const { skin, outline } = sprite ??= paintBanana();
  const lengthScale = displayedLength(c, pose) / artLength;
  c.save();
  c.globalAlpha *= pose.opacity;
  c.save();
  c.globalAlpha *= .32 - pose.lift * .015;
  c.translate(pose.x + 1.15 + pose.lift * .4, pose.y + 3.3 + pose.lift);
  c.rotate(pose.angle + Math.PI);
  c.scale(lengthScale, thicknessScale);
  c.fillStyle = "#10201d"; c.fill(outline);
  c.restore();
  c.translate(pose.x, pose.y);
  c.rotate(pose.angle + Math.PI);
  c.scale(lengthScale, thicknessScale);
  c.clip(outline);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";
  c.drawImage(skin, left, top, width, height);
  if (charge !== undefined) {
    const x = artLength * (1-charge);
    c.fillStyle = linear(c,x-26,0,x+40,0,[[0,'#fffada00'],[.4,'#ffffe8da'],[1,'#ffe05a00']]);
    c.fillRect(x-26,top,66,height);
  }
  c.restore();
}

const glass = 'M1 -5 H14 Q17 -4 23 -4 L109 -6 Q125 -6 136 -13 Q143 -17 155 -17 H263 Q272 -17 272 -9 V9 Q272 17 263 17 H155 Q143 17 136 13 Q125 6 109 6 L23 4 Q17 4 14 5 H1Z';
export function bottleArt(c:Ctx,charge?:number,foam?:number){
  const outline=new Path2D(glass);
  c.save();
  c.fillStyle=linear(c,0,-17,0,17,[[0,'#ffb932'],[.08,'#81340a'],[.21,'#d37a13'],[.32,'#ffd568'],[.45,'#ad5207'],[.6,'#6c2a04'],[.85,'#411704'],[1,'#df7d0f']]);
  c.fill(outline);c.lineWidth=1.2;c.strokeStyle='#421900';c.stroke(outline);
  c.clip(outline);
  c.fillStyle='#ffde7899';c.fillRect(17,-4,102,1.8);
  c.fillStyle='#fff9bcad';c.fillRect(145,-13,118,2);
  for(let i=0;i<38;i++){
    const x=138+(i*29)%131,y=(i*17)%29-14;
    c.beginPath();c.arc(x,y,.45+i%4*.32,0,Math.PI*2);c.fill();
  }
  if(foam!==undefined&&foam>=0&&foam<360){
    c.fillStyle='#fff2c9';
    for(let i=0;i<35;i++){
      c.beginPath();c.arc(145+Math.sin(i*18)*5-foam*.16,(i*13)%31-15,2+i%4,0,7);c.fill();
    }
  }
  c.save();c.translate(206,0);c.rotate(Math.PI);
  c.fillStyle=linear(c,0,-17,0,17,[[0,'#08251b'],[.64,'#117646'],[1,'#043425']]);
  c.fillRect(-39,-17,78,34);
  c.lineWidth=1.6;c.strokeStyle='#ffe18a';c.strokeRect(-37,-14,74,28);
  c.textAlign='center';c.font='italic 900 15px Georgia';c.fillStyle='#fff0a5';c.fillText('BananZa',0,5);
  c.restore();
  if(charge!==undefined){
    const x=272*(1-charge);
    c.fillStyle=linear(c,x-25,0,x+25,0,[[0,'#ffcd6500'],[.5,'#fff9aabc'],[1,'#ffcd6500']]);
    c.fillRect(x-25,-18,50,36);
  }
  c.restore();
  c.fillStyle=linear(c,0,-7,0,7,[[0,'#af5e07'],[.35,'#fff7a4'],[.6,'#e69b11'],[1,'#7f3905']]);
  c.fillRect(0,-7,9,14);c.fillRect(24,-5,3,10);
  for(let y=-6;y<=6;y+=3)c.fillRect(6,y,5,1.7);
}
export function drawBottleCue(c:Ctx,pose:CuePose,charge?:number,foam?:number){
  const scale=displayedLength(c,pose)/artLength;
  c.save();c.globalAlpha*=pose.opacity;
  c.translate(pose.x,pose.y);c.rotate(pose.angle+Math.PI);c.scale(scale,thicknessScale);
  c.save();c.translate(1,4+pose.lift);c.fillStyle='#07161877';c.fill(new Path2D(glass));c.restore();
  bottleArt(c,charge,foam);c.restore();
}
