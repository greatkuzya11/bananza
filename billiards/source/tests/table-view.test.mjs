import assert from 'node:assert/strict';
import test from 'node:test';
import { POCKETS, R, rack } from '../lib/pool.ts';
import { tableView, screenPoint, worldPoint, pocketName, pocketTarget } from '../lib/table-view.ts';
import { tablePoint } from '../lib/table-art.ts';
import { ClubGame } from '../lib/session.ts';

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+' vs '+b);
const sizes = [[358,693],[391,728],[534,352],[697,390],[635,890],[730,730],[1214,754]];

test('the camera fits the complete table using the larger orientation, without stretching balls', () => {
  for(const [w,h] of sizes) {
    const v = tableView(w,h);
    const wide = Math.min(w/1120,h/616), tall = Math.min(w/616,h/1120);
    near(v.scale,Math.max(wide,tall));
    near(Math.hypot(v.a,v.b),v.scale);
    near(Math.hypot(v.c,v.d),v.scale);
    near(v.a*v.c+v.b*v.d,0);
    assert.ok(v.a*v.d-v.b*v.c>0);
    for(const x of [-48,1048]) for(const y of [-47,550]) {
      const p = screenPoint(v,{x,y});
      assert.ok(p.x>=0 && p.x<=w && p.y>=0 && p.y<=h);
    }
  }
});

test('touch aim, ball placement and pocket buttons share one projection, including fractional screen sizes', () => {
  const points = [...POCKETS,{x:0,y:0},{x:503+R,y:247},{x:123.675,y:419.25}];
  for (const [w,h] of sizes) {
    const rect = {width:w-.34,height:h+.27,left:17.2,top:48.75};
    const canvas={getBoundingClientRect:()=>rect};
    const v=tableView(rect.width,rect.height);
    for(const p of points) {
      const pixel = screenPoint(v,p);
      const touch=tablePoint(canvas,rect.left+pixel.x,rect.top+pixel.y);
      near(touch.x,p.x);near(touch.y,p.y);
    }
    const centre=worldPoint(v,rect.width/2,rect.height/2);
    near(centre.x,500);near(centre.y,250);
  }
});

test('pocket touch targets fit the stage and their markers stay centred through rotation', () => {
  for (const [width, height] of [...sizes, [360,269], [269,360], [320,432], [509,280]]) {
    const view = tableView(width, height);
    for (const pocket of POCKETS) {
      const { left, top, size, markerX, markerY } = pocketTarget(view, pocket);
      assert.equal(size, 46);
      assert.ok(left >= 0 && top >= 0 && left + size <= width && top + size <= height);
      assert.ok(markerX >= 0 && markerX <= size && markerY >= 0 && markerY <= size);
      const centre = screenPoint(view, pocket);
      near(left + markerX, centre.x);
      near(top + markerY, centre.y);
    }
  }
});

test('the break is played towards the top in portrait and pocket names follow their displayed locations', () => {
  for (const [w,h] of [[360,700],[740,350]]) {
    const v=tableView(w,h), head=screenPoint(v,{x:245,y:250}), foot=screenPoint(v,{x:702,y:250});
    if(v.upright) assert.ok(foot.y<head.y); else assert.ok(foot.x>head.x);
    for(const [i,p] of POCKETS.entries()) {
      const {x,y}=screenPoint(v,p);
      const name=pocketName(i,v.upright).toLowerCase();
      if(name.includes('верхняя'))assert.ok(y<h/2);
      if(name.includes('нижняя'))assert.ok(y>h/2);
      if(name.includes('левая'))assert.ok(x<w/2);
      if(name.includes('правая'))assert.ok(x>w/2);
      if(name.includes('средняя'))near(v.upright?y:x,v.upright?h/2:w/2);
    }
  }
});

test('after a pocket is called the same area can be used to aim, or explicitly choose another pocket', () => {
  const g=new ClubGame();
  g.resumeTable();
  g.board=rack(14);g.board.opening=false;g.board.groups=['solid','stripe'];
  for(let id=1;id<8;id++)g.board.balls[id].pocketed=true;
  assert.ok(g.needsPocket);
  g.point(POCKETS[2]);assert.equal(g.called,2);
  g.point(POCKETS[4]);assert.equal(g.called,2);
  const cue=g.board.balls[0];
  near(g.angle,Math.atan2(POCKETS[4].y-cue.y,POCKETS[4].x-cue.x));
  g.callPocket(null);g.point(POCKETS[5]);assert.equal(g.called,5);
});

test('picking, changing and cancelling pockets keep the same shot and camera scale',()=>{
  for(const mode of ['eight','bonus','save','magnet']){
    const g=new ClubGame();
    if(mode==='eight'){g.profile.lessons=[0,1];g.startLesson(2);g.setDialog('');}
    else {
      g.startDrill(mode==='bonus'?'ice':mode);
      if(mode==='bonus'){g.drill=null;g.selectBonus();}
      else g.selectMove(mode);
    }
    const pose=()=>[g.angle,g.power,g.spin.x,g.spin.y,g.tableScale];
    const initial=pose();
    for(const i of [0,5,2]){
      g.callPocket(i);
      if(mode==='eight'){assert.equal(g.called,i);g.callPocket(null);}
      else if(mode==='bonus'){assert.equal(g.intent.pocket,i);g.selectBonus();}
      else assert.equal(g.draft.setup.pocket,i);
      assert.deepEqual(pose(),initial);
    }
    if(g.draft)g.confirmMark();else g.callPocket(null);
    assert.deepEqual(pose(),initial);
  }
});
