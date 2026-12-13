import type { Theme } from "./pool";
import { POCKETS } from "./pocket-fall";

type Ctx = CanvasRenderingContext2D;
type Stop = [number, string];
type Point = [number, number];

const palettes = {
  emerald: {
    cloth: ["#279e72", "#08765d", "#063e3e"],
    cushion: ["#86d364", "#4aa658", "#28734b", "#134d39"],
    gold: ["#fff288", "#f3bd45", "#b46e24", "#67432a"],
    ink: "#e4f7ba", shadow: "#0a4540",
  },
  midnight: {
    cloth: ["#267eae", "#16588a", "#122f5c"],
    cushion: ["#83e5da", "#31a6b6", "#247c93", "#15546e"],
    gold: ["#d2fff0", "#7fd4c5", "#368995", "#254b61"],
    ink: "#d0f7f6", shadow: "#123f60",
  },
  garnet: {
    cloth: ["#a44763", "#772d4f", "#431e40"],
    cushion: ["#d68494", "#ab596d", "#7f3d58", "#542e42"],
    gold: ["#fff2ad", "#e6b55c", "#a26d34", "#62422d"],
    ink: "#ffecba", shadow: "#512c47",
  },
};

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function linear(c: Ctx, x: number, y: number, endX: number, endY: number, stops: Stop[]) {
  const gradient = c.createLinearGradient(x, y, endX, endY);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

export function polygon(c: Ctx, points: Point[]) {
  c.beginPath();
  c.moveTo(...points[0]);
  for (const point of points.slice(1)) c.lineTo(...point);
  c.closePath();
}

export function line(c: Ctx, x: number, y: number, endX: number, endY: number) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(endX, endY);
  c.stroke();
}

export function ellipse(c: Ctx, x: number, y: number, rx: number, ry: number, rotation = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
}

export function sphere(c: Ctx, x: number, y: number, radius: number) {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
}

export function sparkle(c: Ctx, x: number, y: number, radius: number) {
  const thin = radius * .27;
  polygon(c, [[x,y-radius],[x+thin,y-thin],[x+radius*.78,y],[x+thin,y+thin],
    [x,y+radius],[x-thin,y+thin],[x-radius*.78,y],[x-thin,y-thin]]);
  c.fill();
}

function fillPath(c: Ctx, path: string, color: string) {
  c.fillStyle = color;
  c.fill(new Path2D(path));
}

function strokePath(c: Ctx, path: string, color: string, width: number) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(new Path2D(path));
}

function rounded(c: Ctx, x: number, y: number, width: number, height: number, radius: number) {
  c.beginPath();
  c.roundRect(x, y, width, height, radius);
}

let clothTexture: HTMLCanvasElement | undefined;

function weave(c: Ctx) {
  if (!clothTexture) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 96;
    const ctx = tile.getContext("2d")!;
    const pixels = ctx.createImageData(96, 96);
    const rand = random(629);
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        const i = (y * 96 + x) * 4;
        const value = 88 + rand() * 70 + ((x + y) % 3 === 0 ? 28 : 0);
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
        pixels.data[i + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    clothTexture = tile;
  }
  const pattern = c.createPattern(clothTexture, "repeat");
  if (!pattern) return;
  c.save();
  c.globalAlpha = .37;
  c.globalCompositeOperation = "soft-light";
  c.fillStyle = pattern;
  c.fillRect(-22, -22, 1044, 544);
  c.restore();
}

// The outline, trailing headband and determined eyes recall the walking banana sprite.
// Two flat inks let the badge read as printing in the cloth, under the balls.
function mascotPrint(c: Ctx, theme: Theme, portrait: boolean) {
  const { ink, shadow } = palettes[theme];
  c.save();
  c.translate(500, 250);
  if (portrait) c.rotate(Math.PI / 2);
  c.scale(1.45, 1.45);
  c.globalAlpha = .26;
  c.lineJoin = c.lineCap = "round";
  c.translate(-6, -4);

  const banana = "M-23 18Q-34 6 -26 -18Q-21 -35 -8 -43L-7 -48L1 -49L3 -46L0 -39Q6 -26 2 -10Q-1 5 7 14Q10 17 17 17Q9 25 -2 23Q-14 22 -19 16Z";
  strokePath(c, banana, shadow, 5);
  fillPath(c, banana, "#fff0a5");
  const tails = "M-25 -24Q-34 -33 -43 -27L-38 -20L-47 -15L-43 -7Q-33 -10 -26 -19Z";
  fillPath(c, tails, "#8a3d46");
  fillPath(c, "M-28 -26Q-13 -32 4 -27L5 -18Q-11 -22 -30 -16Z", "#a34748");
  strokePath(c, "M-39 -23Q-34 -22 -29 -21M-38 -14L-32 -18", ink, 1.5);
  fillPath(c, "M-20 -17L-8 -15Q-8 -4 -14 -6Q-20 -8 -20 -17ZM-7 -15L1 -16Q2 -8 -3 -7Q-6 -7 -7 -15Z", shadow);
  strokePath(c, "M-20 -4Q-22 8 -12 14M-4 7Q0 10 4 8", shadow, 2.7);
  strokePath(c, "M-17 -33Q-13 -38 -8 -40", shadow, 2);

  // The mascot cradles a much larger eight than the numbered balls in play.
  sphere(c, 22, 6, 18);
  c.fillStyle = shadow; c.fill();
  c.strokeStyle = ink; c.lineWidth = 2.4; c.stroke();
  sphere(c, 20, 3, 9.2); c.fillStyle = ink; c.fill();
  c.font = "900 13px Arial, sans-serif";
  c.textAlign = "center"; c.textBaseline = "middle";
  c.fillStyle = shadow; c.fillText("8", 20, 3.8);
  strokePath(c, "M28 -6Q33 -3 34 2", ink, 1.8);
  fillPath(c, "M-58 -4L-34 -6L-38 -2ZM-53 4L-34 2L-35 5ZM35 -24L38 -32L40 -25L46 -23L40 -21L38 -14L36 -21L31 -23Z", ink);

  c.fillStyle = ink;
  c.font = "900 12px system-ui, Arial, sans-serif";
  c.textAlign = "center"; c.textBaseline = "middle";
  c.fillText("BANANAS HEROES", 1, 40);
  c.restore();
}

// These silhouettes sit in the weave, well below the contrast of a ball or the aim line.
function cornerPrint(c: Ctx, theme: Theme, x: number, y: number, flip: boolean) {
  const { ink, shadow } = palettes[theme];
  c.save(); c.translate(x, y);
  if (flip) c.rotate(Math.PI);
  c.lineJoin = c.lineCap = "round";
  c.globalAlpha = .115;
  if (theme === "emerald") {
    for (const [dx, dy, angle, scale] of [[0,0,-.60,.9],[13,1,-.05,1.12],[26,3,.60,.92],[36,4,1.01,.72]]) {
      c.save(); c.translate(dx,dy); c.rotate(angle); c.scale(scale,scale);
      const blade = "M0 0Q-14 -19 -10 -35Q-8 -50 0 -60Q10 -46 10 -30Q10 -11 0 0Z";
      fillPath(c, blade, shadow);
      strokePath(c,"M0 1Q-4 -30 0 -55M-1 -17L6 -28M-2 -25L-8 -36M-2 -32L5 -42",ink,1.15);
      c.restore();
    }
    strokePath(c, "M-7 3Q16 -3 49 7M48 7Q57 2 68 4", shadow, 2);
  } else if (theme === "midnight") {
    const buildings = [
      [0,-25,20,25], [21,-37,24,37], [46,-21,15,21], [65,-47,19,47],
    ];
    for (const [left,top,w,h] of buildings) {
      c.fillStyle = shadow; c.fillRect(left,top,w,h);
      c.fillStyle = ink;
      for (let row = top + 4; row < -3; row += 7) {
        for (let col = left + 3; col < left + w - 3; col += 6) c.fillRect(col,row,2.7,3.5);
      }
    }
    // The booth's framed glass door is the landmark beside the park's banana tree.
    fillPath(c,"M96 1V-28Q106 -32 117 -28V1Z",shadow);
    strokePath(c,"M99 -23H114V-2H99ZM105 -22V-3M100 -14H113M95 -29Q105 -34 118 -29",ink,1.3);
    strokePath(c,"M-4 2H124M23 5H77",shadow,1.4);
  } else {
    c.fillStyle = shadow;
    const volumes = [[0,-7,40,7],[4,-15,36,7],[-1,-23,37,8],[7,-29,30,6]];
    for (const [left,top,w,h] of volumes) {
      rounded(c,left,top,w,h,1.2); c.fill();
      c.strokeStyle=ink; c.lineWidth=.9;
      line(c,left+4,top+2,left+w-4,top+2);
    }
    c.save(); c.translate(45,0); c.rotate(-.09);
    fillPath(c,"M0 0V-33Q2 -36 8 -34V0ZM10 0V-43H20V0ZM22 0V-36H31V0ZM35 -1L29 -31L37 -34L45 -3Z",shadow);
    strokePath(c,"M1 -27H7M11 -36H19M23 -29H30M12 -5H18M23 -7H30M32 -28L37 -30",ink,1.3);
    c.restore();
    strokePath(c,"M-4 2H99M5 5H73",shadow,1.5);
  }
  c.restore();
}

// This layer is baked once with the arena, including the falloff at each cushion.
function tableLighting(c: Ctx, theme: Theme) {
  c.save();
  const lamp = {emerald:'#ffed8a',midnight:'#6efff7',garnet:'#ffbd70'}[theme];
  for (const x of [247,753]) {
    const pool = c.createRadialGradient(x,193,10,x,218,285);
    pool.addColorStop(0,lamp+'30');
    pool.addColorStop(.52,lamp+'19');
    pool.addColorStop(1,lamp+'00');
    c.fillStyle=pool;
    c.fillRect(x-285,-20,570,540);
  }
  for (const [x,y,angle,length] of [[0,0,0,1000],[1000,0,Math.PI/2,500],
    [1000,500,Math.PI,1000],[0,500,-Math.PI/2,500]]) {
    c.save();
    c.translate(x,y);
    c.rotate(angle);
    c.fillStyle=linear(c,0,0,0,66,[[0,'#0612279a'],[.14,'#0716294d'],[.5,'#0418261f'],[1,'#02132400']]);
    c.fillRect(0,0,length,66);
    c.restore();
  }
  // Motifs are printed in the felt near the two unmarked corners.
  for (const flip of [false,true]) {
    c.save();
    if (flip) { c.translate(1000,500); c.rotate(Math.PI); }
    c.globalAlpha=.22;
    const {ink,shadow}=palettes[theme];
    if (theme==='emerald') {
      c.rotate(-.16);
      for (let i=0;i<9;i++) {
        c.save(); c.translate(27+i*14,28+i*2); c.rotate(.36+i*.042);
        const length=109-i*8;
        c.fillStyle=shadow;
        c.beginPath(); c.moveTo(0,0); c.quadraticCurveTo(8,length*.33,26,length);
        c.quadraticCurveTo(-4,length*.6,-11,0); c.fill();
        c.restore();
      }
      strokePath(c,'M7 25Q89 15 167 49',ink,1.4);
    } else if (theme==='midnight') {
      strokePath(c,'M16 143V53L53 16H178M23 118V63L63 23H128M32 98V72L72 32H108',ink,1.6);
      for (const [x,y] of [[16,143],[178,16],[23,118],[128,23],[32,98],[108,32]]) {
        c.fillStyle=ink; sphere(c,x,y,3); c.fill();
      }
      fillPath(c,'M44 76L74 43L68 60H85L55 91L61 73Z',ink);
    } else {
      strokePath(c,'M17 164V64Q55 55 64 17H196M23 122V76Q64 66 76 23H156',ink,1.35);
      strokePath(c,'M32 130V82C108 73 74 28 59 63C29 85 61 108 82 32H170',ink,1.6);
      c.fillStyle=ink;
      for(const [x,y,r] of [[79,79,12],[17,164,5],[196,17,5],[91,91,4]]) sparkle(c,x,y,r);
    }
    c.restore();
  }
  c.restore();
}

function playingCloth(c: Ctx, theme: Theme, portrait: boolean) {
  const material = palettes[theme];
  c.save();
  rounded(c, -21, -21, 1042, 542, 20); c.clip();
  const glow = c.createRadialGradient(430, 158, 24, 470, 210, 650);
  glow.addColorStop(0, material.cloth[0]);
  glow.addColorStop(.62, material.cloth[1]);
  glow.addColorStop(1, material.cloth[2]);
  c.fillStyle = glow; c.fillRect(-22, -22, 1044, 544);
  tableLighting(c,theme);
  weave(c);
  cornerPrint(c, theme, 29, 469, false);
  cornerPrint(c, theme, 971, 31, true);
  mascotPrint(c, theme, portrait);

  c.fillStyle = material.ink;
  c.globalAlpha = .52;
  for (const x of [250,750]) { sphere(c, x, 250, 1.7); c.fill(); }
  c.restore();
}

// Grass fringe with a cut face of individually painted stones, like the forest platforms.
function gardenRail(c: Ctx, length: number, rand: () => number) {
  c.fillStyle = "#633d32"; c.fillRect(0,0,length,39);
  const rocks = [
    ["#e6ae63","#ba7a47","#8d533b"],
    ["#d89d5c","#ac6945","#7e4438"],
    ["#e2af7b","#c28258","#985a46"],
    ["#d6a966","#af7e54","#855844"],
  ];
  for (let x = -23; x < length;) {
    const width = 20 + rand() * 27, bottom = 24 + rand() * 4;
    const [light, main, dark] = rocks[Math.floor(rand()*rocks.length)];
    const peak = x + width * (.4 + rand()*.25);
    const body: Point[] = [[x+1,10],[peak,6],[x+width-2,9],[x+width,17],[x+width-6,bottom],[x+8,bottom+1],[x+2,21]];
    polygon(c, body); c.fillStyle = linear(c,0,9,2,27,[[0,light],[.48,main],[1,dark]]); c.fill();
    c.strokeStyle = "#654335"; c.lineWidth = 1.25; c.stroke();
    polygon(c,[[x+4,13],[peak,9],[x+width-5,11],[peak+1,13],[x+7,20]]);
    c.fillStyle = "#ffe39a44"; c.fill();
    if (width>32) {
      c.strokeStyle="#764b3c77"; c.lineWidth=1;
      line(c,x+width*.65,bottom,x+width*.57,20);
    }
    x += width;
  }
  const moss = new Path2D();
  moss.moveTo(0, 0); moss.lineTo(0, 9);
  for (let x=0; x<length;) {
    const width = 9 + rand()*17, lip = 9 + rand()*5.4;
    moss.bezierCurveTo(x+width*.28,lip-3,x+width*.36,lip+2.5,x+width*.59,lip+.8);
    moss.quadraticCurveTo(x+width*.78,lip+.2,x+width,7.5+rand()*2);
    x+=width;
  }
  moss.lineTo(length+31,-2); moss.closePath();
  c.fillStyle = linear(c,0,0,0,15,[[0,"#f3e54f"],[.26,"#bee03a"],[.56,"#82b632"],[.78,"#5a9b32"],[1,"#437833"]]);
  c.fill(moss); c.strokeStyle="#476b2c"; c.lineWidth=1.2; c.stroke(moss);
  for (let x=4;x<length;x+=8+rand()*16) {
    const y=2+rand()*3;
    c.fillStyle="#f8ed6999";
    ellipse(c,x,y,2+rand()*3,.78,-.17); c.fill();
    if (rand()<.14) {
      c.fillStyle="#df85c1"; ellipse(c,x+4,y+2,2.3,1.7); c.fill();
      c.fillStyle="#ffe491"; sphere(c,x+4,y+2,.75); c.fill();
    }
  }
}

function boothRail(c: Ctx, length: number) {
  c.fillStyle=linear(c,0,0,0,33,[[0,"#abedc4"],[.10,"#4eafa2"],[.26,"#2f8d8e"],[.87,"#206474"],[1,"#13445e"]]);
  c.fillRect(0,0,length,35);
  for (let x=8; x<length; x+=67) {
    rounded(c,x,6.5,55,15,3); c.fillStyle="#1b576c"; c.fill();
    rounded(c,x+1.5,7.6,52,12,2);
    c.fillStyle=linear(c,x,5,x+47,28,[[0,"#51a8ae"],[.5,"#347d91"],[1,"#418b97"]]); c.fill();
    c.save(); c.clip();
    c.fillStyle="#ace6d13c";
    polygon(c,[[x+5,7],[x+21,7],[x+12,20],[x-4,20]]); c.fill();
    c.fillStyle="#daeab228";
    polygon(c,[[x+25,7],[x+28,7],[x+19,20],[x+16,20]]); c.fill();
    c.strokeStyle="#205e70"; c.lineWidth=2; line(c,x+28,6,x+28,22);
    c.restore();
    rounded(c,x+58,4.5,4.5,18.5,1.6); c.fillStyle="#7cc2ac"; c.fill();
    for (const y of [7.8,19.6]) {
      sphere(c,x+60,y,1.2); c.fillStyle="#2e6468"; c.fill();
    }
  }
  c.fillStyle="#e4dd965f"; c.fillRect(0,2,length,1.2);
  c.fillStyle="#104452"; c.fillRect(0,23.5,length,2.7);
}

// The outer frame alternates individual cloth- and leather-bound spines from the shelves.
function libraryRail(c: Ctx, length: number, rand: () => number) {
  c.fillStyle="#4c3331"; c.fillRect(0,0,length,35);
  const bindings=[
    ["#bf7256","#924936"],["#be8656","#97613c"],["#927d58","#686744"],
    ["#7a797c","#5d5568"],["#976377","#744354"],["#69877c","#466761"],
  ];
  for (let x=-9; x<length;) {
    const width=16+rand()*21, [light, shade]=bindings[Math.floor(rand()*bindings.length)];
    const top=4+rand()*1.5;
    rounded(c,x+1,top,width-1,21,2);
    c.fillStyle=linear(c,x,0,x+width,0,[[0,shade],[.18,light],[.47,light],[1,shade]]); c.fill();
    c.fillStyle="#f4c175";
    c.globalAlpha=.7;
    c.fillRect(x+3,top+2,width-5,.9);
    c.fillRect(x+3,20.8,width-5,1);
    c.globalAlpha=1;
    c.strokeStyle="#352a325e"; c.lineWidth=.8; line(c,x+width-2,top+2,x+width-2,22);
    if (width>27) {
      const mid=x+width/2;
      c.strokeStyle="#f7c87caa"; c.lineWidth=.9;
      polygon(c,[[mid,10],[mid+3,13.5],[mid,17],[mid-3,13.5]]); c.stroke();
    }
    x+=width;
  }
  c.fillStyle="#d1a269"; c.fillRect(0,1,length,2);
  c.fillStyle="#6c4331"; c.fillRect(0,24,length,4);
  c.fillStyle="#dda46a"; c.fillRect(0,25,length,1.2);
}

function outerRail(c: Ctx, theme: Theme, x: number, y: number, angle: number, length: number, seed: number) {
  c.save(); c.translate(x,y); c.rotate(angle);
  polygon(c,[[0,0],[length,0],[length-47,47],[47,47]]); c.clip();
  if (theme==="emerald") gardenRail(c,length,random(seed));
  else if (theme==="midnight") boothRail(c,length);
  else libraryRail(c,length,random(seed));
  c.restore();
}

function cushion(c: Ctx, theme: Theme, x: number, y: number, angle: number, length: number, left: number, right: number, shaded: boolean) {
  const shade=palettes[theme].cushion;
  c.save(); c.translate(x,y); c.rotate(angle);
  polygon(c,[[0,0],[length,0],[length-4,6.5],[3,6.5]]);
  c.fillStyle=linear(c,0,0,0,6.5,[[0,"#0d252955"],[1,"#0b202400"]]); c.fill();
  const shape: Point[]=[[0,.3],[length,.3],[length+right,-15.5],[length+right+1.4,-21],[-left-1.4,-21],[-left,-15.5]];
  polygon(c,shape);
  c.fillStyle=linear(c,0,-21,0,1,[[0,shade[3]],[.08,shade[0]],[.18,shade[1]],[.56,shade[1]],[.7,shade[2]],[1,shade[3]]]);
  c.fill(); c.strokeStyle=shade[3]; c.lineWidth=1.25; c.stroke(); c.clip();
  if(shaded){c.fillStyle="#10283419"; c.fillRect(-28,-21,length+56,22);}
  c.fillStyle="#f8f58a1a";
  polygon(c,[[-left,-17],[length+right,-17],[length+right-4,-13],[-left+4,-13]]); c.fill();
  c.strokeStyle="#e8f5db6b"; c.lineWidth=.86;
  line(c,-left+.7,-15.1,.1,-.6); line(c,length+right-.7,-15.1,length-.1,-.6);
  c.strokeStyle="#e3f1d35c"; c.lineWidth=.7; line(c,1.4,-1,length-1.4,-1);
  c.restore();
}

function sight(c: Ctx, x: number, y: number, side: boolean, theme: Theme) {
  const metal=palettes[theme].gold;
  c.save(); c.translate(x,y); if(side)c.rotate(Math.PI/2);
  polygon(c,[[0,-6],[5,0],[0,6],[-5,0]]);
  c.fillStyle=metal[3]; c.fill();
  polygon(c,[[0,-4.3],[3.2,0],[0,4.3],[-3.2,0]]);
  c.fillStyle=metal[0]; c.fill();
  polygon(c,[[3.2,0],[0,4.3],[0,0]]); c.fillStyle=metal[2]; c.fill();
  c.restore();
}

function pocketHousing(c: Ctx, theme: Theme, index: number) {
  const p=POCKETS[index], middle=index===1||index===4;
  const [shine,face,shade,edge]=palettes[theme].gold;
  c.save(); c.translate(p.x,index<3?0:500); c.scale(p.x===1000?-1:1,index<3?1:-1);
  const shell=new Path2D(middle
    ? "M-33 -42Q0 -48 33 -42L35 -23L25 -14L-25 -14L-35 -23Z"
    : "M-45 32V-11Q-45 -45 -11 -45H34L41 -39L40 -24L29 -17Q4 -19 -17 29L-24 40H-39Z");
  c.fillStyle=linear(c,-24,-44,9,18,[[0,shine],[.15,face],[.45,face],[.8,shade],[1,edge]]);
  c.fill(shell); c.strokeStyle=edge; c.lineWidth=2.2; c.stroke(shell);
  if(middle) {
    strokePath(c,"M-29 -39Q0 -44 29 -39",shine,2);
  } else {
    strokePath(c,"M-40 28V-10Q-40 -40 -9 -40H29",shine,2);
    c.save(); c.translate(-29,-29);
    if(theme==="emerald"){
      fillPath(c,"M-7 2Q-7 -5 2 -7Q6 -8 7 -8Q7 3 0 5Q-4 6 -7 2Z",edge);
      strokePath(c,"M-8 7L4 -4",face,1.45);
    }else if(theme==="midnight"){
      fillPath(c,"M-2 -7H5L1 -1H6L-4 8L-1 2H-6Z",edge);
    }else{
      strokePath(c,"M-7 -5Q-3 -6 0 -3Q4 -6 7 -5V4Q3 3 0 6Q-3 3 -7 4ZM0 -3V5",edge,1.7);
    }
    c.restore();
  }
  const bolts:Point[]=middle?[[-25,-34],[25,-34]]:[[29,-33],[-33,29]];
  for(const [x,y] of bolts){
    sphere(c,x,y,1.8); c.fillStyle=edge; c.fill();
    sphere(c,x-.35,y-.65,.9); c.fillStyle=shine; c.fill();
  }
  c.restore();
}

function pocketWell(c: Ctx, p: typeof POCKETS[number], theme: Theme) {
  const metal=palettes[theme].gold;
  c.save(); c.translate(p.x,p.y);
  ellipse(c,0,0,p.rx+2.6,p.ry+2.6);
  c.fillStyle=linear(c,-5,-p.ry,7,p.ry,[[0,metal[3]],[.48,metal[2]],[.88,metal[1]],[1,metal[0]]]); c.fill();
  c.lineWidth=1.1;
  c.strokeStyle=metal[0];
  c.beginPath(); c.ellipse(0,0,p.rx+1.5,p.ry+1.5,0,3.54,4.35); c.stroke();
  c.strokeStyle=metal[3];
  c.beginPath(); c.ellipse(0,0,p.rx+1.4,p.ry+1.4,0,.37,1.26); c.stroke();
  ellipse(c,0,0,p.rx,p.ry); c.clip();
  const deep=c.createRadialGradient(p.nx*4,p.ny*4,.5,0,0,p.rx+1);
  deep.addColorStop(0,"#060e17"); deep.addColorStop(.52,"#0a1420");
  deep.addColorStop(.82,"#1c2830"); deep.addColorStop(1,metal[3]);
  c.fillStyle=deep; c.fillRect(-26,-26,52,52);
  c.rotate(Math.atan2(p.ny,p.nx)+Math.PI/2);
  for (const [y,alpha] of [[2,.18],[7,.1]]) {
    c.beginPath(); c.ellipse(0,y,16,13,0,.18,Math.PI-.18);
    c.strokeStyle=metal[1]; c.globalAlpha=alpha; c.lineWidth=1; c.stroke();
  }
  c.restore();
}

export function paintArena(c: Ctx, theme: Theme, portrait: boolean, tint?:string) {
  const metal=palettes[theme].gold;
  c.save();
  c.lineCap=c.lineJoin="round";
  for(let i=6;i>0;i--){
    rounded(c,-48-i,-44+.5*i,1096+2*i,594+i,36+i);
    c.fillStyle="#11212416"; c.fill();
  }
  rounded(c,-48,-45.5,1096,595.5,37);
  c.fillStyle=linear(c,0,-45,0,550,[[0,metal[3]],[.92,metal[3]],[.98,metal[2]],[1,"#272b32"]]);
  c.fill(); c.strokeStyle="#243435"; c.lineWidth=2.4; c.stroke();
  rounded(c,-46.5,-46.5,1093,593,35);
  c.fillStyle=metal[3]; c.fill(); c.save(); c.clip();
  outerRail(c,theme,-46.5,-46.5,0,1093,5111);
  outerRail(c,theme,1046.5,-46.5,Math.PI/2,593,2311);
  outerRail(c,theme,1046.5,546.5,Math.PI,1093,5321);
  outerRail(c,theme,-46.5,546.5,-Math.PI/2,593,7155);
  c.restore();
  playingCloth(c,theme,portrait);
  if(tint){c.fillStyle=tint;c.fillRect(0,0,1000,500);}

  for(const x of [125,250,375,625,750,875]){
    sight(c,x,-31.3,false,theme); sight(c,x,531.3,false,theme);
  }
  for(const y of [125,250,375]){sight(c,-31.3,y,true,theme); sight(c,1031.3,y,true,theme);}
  POCKETS.forEach((_,index)=>pocketHousing(c,theme,index));
  cushion(c,theme,34.5,0,0,437.5,17,9,false);
  cushion(c,theme,528,0,0,437.5,9,17,false);
  cushion(c,theme,965.5,500,Math.PI,437.5,17,9,true);
  cushion(c,theme,472,500,Math.PI,437.5,9,17,true);
  cushion(c,theme,1000,34.5,Math.PI/2,431,17,17,true);
  cushion(c,theme,0,465.5,-Math.PI/2,431,17,17,false);
  POCKETS.forEach(p=>pocketWell(c,p,theme));
  for (const [x,y] of [[31,-40],[492,-32],[1035,13],[973,539],[-38,475]]) {
    const glint=c.createRadialGradient(x,y,0,x,y,17);
    glint.addColorStop(0,metal[0]+'bd'); glint.addColorStop(1,metal[0]+'00');
    c.fillStyle=glint; c.fillRect(x-17,y-17,34,34);
    c.fillStyle='#fffee2'; sparkle(c,x,y,5);
  }
  c.restore();
}
