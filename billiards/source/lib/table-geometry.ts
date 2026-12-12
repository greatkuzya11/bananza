export const W = 1000, H = 500, R = 12.5;
export const pocketCaptureRadius = (index: number) => index === 1 || index === 4 ? 25.5 : 29.5;

type Cushion = { ax: number; ay: number; dx: number; dy: number; len2: number; nx: number; ny: number };
export const cushions: Cushion[] = [];
function rail(ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
  cushions.push({ ax, ay, dx, dy, len2: dx * dx + dy * dy, nx: -dy / length, ny: dx / length });
}
for (const y of [0, H]) {
  const outside = y === 0 ? -1 : 1;
  for (const [a, b] of [[34, 473], [527, 966]]) {
    rail(a, y, b, y); rail(a, y, a - 13, y + outside * 17); rail(b, y, b + 13, y + outside * 17);
  }
}
for (const x of [0, W]) {
  const outside = x === 0 ? -1 : 1;
  rail(x, 34, x, 466); rail(x, 34, x + outside * 17, 21); rail(x, 466, x + outside * 17, 479);
}

// Travel along a unit direction to first contact with a disc centred at (x, y)
// relative to the moving centre. A tangent has no incoming normal velocity.
export function discEntry(x:number,y:number,dx:number,dy:number,radius:number) {
  const along=x*dx+y*dy, across=x*dy-y*dx;
  const chord=radius*radius-across*across;
  if(along<=0 || chord<=1e-10)return Infinity;
  return Math.max(0,along-Math.sqrt(chord));
}

export function firstCushion(x:number,y:number,dx:number,dy:number,radius:number,limit:number) {
  let distance=limit, hit:{distance:number;nx:number;ny:number}|null=null;
  for(const s of cushions){
    const dot=dx*s.nx+dy*s.ny;
    if(Math.abs(dot)>1e-10){
      const sign=dot<0?1:-1,nx=s.nx*sign,ny=s.ny*sign;
      const gap=(x-s.ax)*nx+(y-s.ay)*ny-radius,step=gap/Math.abs(dot);
      if(step>=-1e-7 && step<=distance){
        const along=(x+dx*step-s.ax)*s.dx+(y+dy*step-s.ay)*s.dy;
        if(along>=0 && along<=s.len2){
          distance=Math.max(0,step); hit={distance,nx,ny};
        }
      }
    }
    for(let end=0;end<2;end++){
      const cx=s.ax+end*s.dx,cy=s.ay+end*s.dy;
      const step=discEntry(cx-x,cy-y,dx,dy,radius);
      if(step>distance)continue;
      const px=x+step*dx-cx,py=y+step*dy-cy,len=Math.hypot(px,py);
      if(len<1e-7 || px*dx+py*dy>=-1e-10)continue;
      distance=step;hit={distance,nx:px/len,ny:py/len};
    }
  }
  return hit;
}

export function cushionVelocity(vx: number, vy: number, nx: number, ny: number, spin: number) {
  const normal = vx * nx + vy * ny;
  const side = spin * Math.min(140, Math.abs(normal) * .31);
  return { vx: (vx - 1.83 * normal * nx) * .985 - side * ny, vy: (vy - 1.83 * normal * ny) * .985 + side * nx };
}
