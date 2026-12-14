import assert from 'node:assert/strict';
import test from 'node:test';
import { aimGuide, R, shotGuide } from '../lib/pool.ts';
import { AIMING_REACH } from '../lib/cue-stroke.ts';
import { AIM_REFERENCE, aimReference } from '../lib/aim-ray.ts';
import { fineAimTurn } from '../lib/fine-aim.ts';
import { screenPoint, tableView } from '../lib/table-view.ts';
import { ClubGame } from '../lib/session.ts';

function tip(balls, cue, angle) {
  const guide = aimGuide(balls, cue, angle);
  if (guide.ballId === null) return guide;
  const ball = balls.find(b => b.id === guide.ballId);
  return { x: ball.x + guide.nx * AIM_REFERENCE, y: ball.y + guide.ny * AIM_REFERENCE };
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const close = (a,b,epsilon=.001) => assert.ok(Math.abs(a - b) < epsilon, a + ' vs ' + b);

test('a one-pixel step moves the projected rail marker or outgoing line by one native screen pixel', () => {
  const cue = { id:0, x:150, y:210 }, ball = { id:1, x:740, y:285 };
  const headOn = Math.atan2(ball.y - cue.y, ball.x - cue.x);
  const thinCut = headOn + Math.asin(.96 * 2 * R / distance(cue, ball));
  for (const [width,height,density] of [[1120,616,1], [393,673,3], [694,390,2.75], [1850.4,990.7,2]]) {
    const view = tableView(width,height);
    for (const [balls,angle] of [[[],.2], [[],.38], [[ball],headOn], [[ball],thinCut]]) {
      for (const direction of [-1,1]) {
        const start = screenPoint(view,tip(balls,cue,angle));
        const step = fineAimTurn(balls,cue,angle,direction,1/(view.scale*density));
        assert.equal(Math.sign(step),direction);
        const end = screenPoint(view,tip(balls,cue,angle+step));
        close(distance(start,end)*density,1);
        const back = fineAimTurn(balls,cue,angle+step,-direction,1/(view.scale*density));
        close(angle+step+back,angle,1e-7);
      }
    }
  }
});

test('aim can cross a grazing contact in both directions and remains fine next to a cushion', () => {
  const cue = {x:200,y:250}, balls = [{id:2,x:570,y:250}];
  const tangent = Math.asin(2*R/370);
  let angle = tangent-.00001;
  assert.equal(aimGuide(balls,cue,angle).ballId,2);
  angle += fineAimTurn(balls,cue,angle,1,1);
  assert.equal(aimGuide(balls,cue,angle).ballId,null);
  for (let i=0;i<3 && aimGuide(balls,cue,angle).ballId===null;i++)
    angle += fineAimTurn(balls,cue,angle,-1,1);
  assert.equal(aimGuide(balls,cue,angle).ballId,2);
  const turn = fineAimTurn([], {x:R+1,y:225}, Math.PI, 1, .5);
  close(2*AIMING_REACH*Math.sin(turn/2),.5);
});

test('a tap moves one native pixel, key repeat moves 1.5 reference pixels and Shift retains subpixel aim', t => {
  for (const [key,value] of Object.entries({devicePixelRatio:3, visualViewport:{scale:1.25}})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(() => previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
  }
  const game = new ClubGame();
  game.resumeTable();
  game.prefs.guide=false;
  function projected() {
    const g=shotGuide(game.board,{angle:game.angle,power:game.power,spinX:game.spin.x,spinY:game.spin.y});
    if (g.ballId===null) return aimReference(g.path,g);
    const ball=game.board.balls[g.ballId];
    return {x:ball.x+g.nx*AIM_REFERENCE,y:ball.y+g.ny*AIM_REFERENCE};
  }
  for (const [w,h] of [[393,673],[694,390]]) {
    game.tableScale=tableView(w,h).scale;
    const pixelsPerUnit=game.tableScale*3*1.25;
    const before=projected();
    game.pressTurn(1,7);
    game.releaseTurn(7);
    const afterButton=projected();
    close(distance(before,afterButton)*pixelsPerUnit,1);
    game.fine(-1);
    close(distance(afterButton,projected())*pixelsPerUnit,1);
    game.fine(1);
    close(distance(afterButton,projected())*pixelsPerUnit,0);
    game.fine(-1,true);
    close(distance(afterButton,projected())*pixelsPerUnit,.25);
    const angle=game.angle;
    game.fine(1,false,true);
    close((angle-game.angle)*AIM_REFERENCE*game.tableScale*1.25,1.5);
    assert.ok(game.model().guide.path.length>=2);
    assert.deepEqual(game.model().guide.objectPath,[]);
  }
});
