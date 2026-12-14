import test from 'node:test';
import assert from 'node:assert/strict';
import { rack, arcadeBoard, onBlack, playShot, shotProblem } from '../lib/pool.ts';
import { canCatch } from '../lib/arcade.ts';
import { chooseShot } from '../lib/opponent.ts';

function runOut(board, hero) {
  const seat=board.turn;
  while(board.winner===null){
    assert.ok(board.shots<10);
    const before=JSON.stringify(board);
    const shot=chooseShot(board,'banana',()=>assert.fail('unexpected aim jitter'),hero);
    assert.equal(JSON.stringify(board),before);
    assert.equal(shotProblem(board,shot),null);
    const {state,sim}=playShot(board,shot);
    assert.equal(state.inHand,false);
    assert.equal(state.turn,seat);
    if(board.opening)assert.ok(sim.potted.filter(p=>p.id!==0 && p.id!==8).length>=3);
    if(onBlack(board))assert.equal(shot.called,sim.potted.find(p=>p.id===8).at);
    if(canCatch(board))assert.ok(state.arcade.last.caught);
    board=JSON.parse(JSON.stringify(state));
  }
  assert.equal(board.winner,seat);
}

test('Banana runs out the classic rack from the break, including after a rematch',()=>{
  // The last two layouts require different cuts to pot three and still run out.
  for(const seed of [0,42,314159,0xffffffff,2027808452,689417203]){
    runOut(rack(seed,2,[1,0],1),'dron');
  }
});

test('Banana chooses two, three or four own balls in one stroke and leaves a legal eight',()=>{
  const positions=[[55.056,84.686],[128.079,180.834],[271.112,187.556],
    [383.296,334.739],[320.504,400.195]];
  for(const count of [2,3,4]){
    const board=rack(81);
    board.opening=false;
    board.groups=['solid','stripe'];
    for(const ball of board.balls)ball.pocketed=ball.id>count && ball.id!==8;
    positions.slice(0,count+1).forEach(([x,y],id)=>Object.assign(board.balls[id],{x,y}));
    Object.assign(board.balls[8],{x:170,y:140});
    const shot=chooseShot(board,'banana');
    assert.equal(shotProblem(board,shot),null);
    const {state,sim}=playShot(board,shot);
    assert.deepEqual(sim.potted.map(p=>p.id).sort(),Array.from({length:count},(_,i)=>i+1));
    assert.equal(state.turn,board.turn);
    assert.equal(state.inHand,false);
    assert.ok(onBlack(state));
    runOut(state,'dron');
  }
});

test('Banana also runs out in arcade and calls bonus pockets for each hero',()=>{
  for(const [seed,hero] of ['kuzy','dron','max'].entries())runOut(arcadeBoard(seed),hero);
});

test('Banana uses ball in hand to open a cluster left after a weak player break',()=>{
  const {state}=playShot(rack(1337),{angle:-.07508263704366983,power:.8057780966046266,spinX:0,spinY:0});
  assert.equal(state.inHand,true);
  assert.equal(state.turn,1);
  runOut(state,'max');
});

test('Banana can kick off a cushion to pot a hidden eight in its called pocket',()=>{
  const board=rack(83);
  board.opening=false;
  board.groups=['solid','stripe'];
  for(const ball of board.balls)ball.pocketed=![0,8,9].includes(ball.id);
  Object.assign(board.balls[0],{x:175,y:250});
  Object.assign(board.balls[8],{x:710,y:250});
  Object.assign(board.balls[9],{x:400,y:250});
  runOut(board,'kuzy');
});
