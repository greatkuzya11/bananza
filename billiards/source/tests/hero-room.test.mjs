import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import DatabaseSync from 'better-sqlite3';
import { roomApi } from '../lib/rooms.ts';
import { rack } from '../lib/pool.ts';

const sql = name => readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8');
const initial = sql('0000_pool_rooms.sql');
const heroes = sql('0001_hero_seats.sql');

function client(db, playerKey) {
  const storage = {
    prepare(query) {
      const statement = db.prepare(query);
      return { bind: (...args) => ({
        first: () => statement.get(...args),
        run: () => ({ meta: { changes: statement.run(...args).changes } }),
      }) };
    },
  };
  return async (action, data = {}) => {
    const url = new URL('https://pool.example/api/room');
    const options = { headers: { 'x-player-key': playerKey } };
    if (action === 'read') {
      url.searchParams.set('code', data.code);
    } else {
      options.method = 'POST';
      options.body = JSON.stringify({ id: randomUUID(), action, ...data });
    }
    const response = await roomApi(new Request(url, options), storage);
    return { status: response.status, data: await response.json() };
  };
}

test('a room made before hero selection retains its players, score and positions', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(initial);
  const key = randomUUID(), board = rack(18, 3, [1, 1], 1);
  const hash = createHash('sha256').update(key).digest('hex');
  db.prepare('INSERT INTO pool_rooms(code, host, guest, host_name, guest_name, board, updated) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('ABC234', hash, 'existing-guest', 'Первый', 'Второй', JSON.stringify(board), Date.now());
  db.exec(heroes);
  const reply = await client(db, key)('read', { code: 'ABC234' });
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.data.heroes, ['kuzy', 'dron']);
  assert.deepEqual(reply.data.names, ['Первый', 'Второй']);
  assert.deepEqual(reply.data.board, board);
});

test('both players see hero choices, a shared arena and the same replay', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(initial); db.exec(heroes);
  const host = client(db, randomUUID()), guest = client(db, randomUUID());
  const made = await host('create', { name: 'Первый', hero: 'dron' });
  assert.equal(made.status, 200);
  const code = made.data.code;
  const joined = await guest('join', { code });
  assert.equal(joined.status, 200);
  assert.deepEqual(joined.data.heroes, ['dron', 'max']);
  const table = await host('theme', { code, revision: joined.data.revision, theme: 'garnet' });
  const shot = { angle: 0, power: .75, spinX: 0, spinY: 0, called: null };
  const hit = await host('shoot', { code, revision: table.data.revision, shot });
  assert.equal(hit.status, 200);
  const changed = await guest('hero', { code, revision: hit.data.revision, hero: 'kuzy' });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.data.replay, hit.data.replay);
  assert.deepEqual(changed.data.board, hit.data.board);
  const hostView = await host('read', { code });
  assert.deepEqual(hostView.data.heroes, ['dron', 'kuzy']);
  assert.deepEqual(hostView.data.heroes, changed.data.heroes);
  assert.equal(hostView.data.theme, 'garnet');
  const stale = await host('hero', { code, revision: hit.data.revision, hero: 'max' });
  assert.equal(stale.status, 409);
});

test('arcade rooms announce a move to both seats before the stroke and replay the same validated outcome',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(initial);db.exec(heroes);
  const host=client(db,randomUUID()),guest=client(db,randomUUID());
  const {data:made}=await host('create',{hero:'max',rules:'arcade'}),code=made.code;
  const {data:joined}=await guest('join',{code,hero:'dron'});
  assert.ok(joined.board.arcade);
  const payload={code,revision:joined.revision,special:'max',pocket:3};
  assert.equal((await host('announce',payload)).status,400);
  const op={angle:0,power:.9,spinX:0,spinY:0};
  const broken=await host('shoot',{code,revision:joined.revision,shot:op});assert.equal(broken.status,200);
  db.prepare('UPDATE pool_rooms SET ready=0 WHERE code=?').run(code);
  const next=broken.data.board.turn,player=next?guest:host,peer=next?host:guest,hero=next?'dron':'max';
  const turn={code,revision:broken.data.revision};
  assert.equal((await peer('announce',{...turn,special:hero,pocket:1})).status,409);
  assert.equal((await player('announce',{...turn,special:next?'max':'dron',pocket:null})).status,400);
  assert.equal((await player('shoot',{...turn,shot:{...op,special:hero}})).status,409);
  const declared=await player('announce',{...turn,special:hero,pocket:4});assert.equal(declared.status,200);
  assert.deepEqual((await peer('read',{code})).data.board.arcade.intent,{special:hero,pocket:4});
  const id=randomUUID(),post={code,revision:declared.data.revision,id,shot:{...op,special:hero,bonusPocket:4,spinX:.6}};
  const fired=await player('shoot',post);assert.equal(fired.status,200);
  const retry=await player('shoot',post);assert.deepEqual(retry.data.board,fired.data.board);
  const seen=await peer('read',{code});assert.deepEqual(seen.data.board,fired.data.board);
  assert.deepEqual(seen.data.replay,fired.data.replay);assert.equal(seen.data.board.arcade.spent[next],true);
  assert.deepEqual(seen.data.board.arcade.intent,{special:null,pocket:null});
  assert.ok(seen.data.replay.start>declared.data.now+450);
});

test('both seats see all declared setups, replay the same physics, and spend one charge per accepted request',async t=>{
  const {SUPER_ORDER}=await import('../lib/super-shots.ts');
  const {superDrill}=await import('../lib/super-drills.ts');
  const {playShot}=await import('../lib/pool.ts');
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(initial);db.exec(heroes);
  const host=client(db,randomUUID()),guest=client(db,randomUUID());
  const made=await host('create',{rules:'arcade',hero:'dron'}),code=made.data.code;
  const joined=await guest('join',{code});assert.equal(joined.status,200);
  let revision=joined.data.revision;
  for(const [i,id] of SUPER_ORDER.entries()){
    const {board,shot}=superDrill(id),seat=i%2;
    board.turn=seat;if(seat){board.groups.reverse();board.arcade.books.reverse();}
    board.arcade.intent={special:null,pocket:null};
    db.prepare('UPDATE pool_rooms SET board=?,ready=0,replay=NULL WHERE code=?').run(JSON.stringify(board),code);
    const player=seat?guest:host,peer=seat?host:guest;
    const announced=await player('announce',{code,revision,special:id,pocket:null,setup:shot.setup});
    assert.equal(announced.status,200,id);revision=announced.data.revision;
    assert.deepEqual((await peer('read',{code})).data.board.arcade.intent,announced.data.board.arcade.intent);
    const altered={
      magnet:{pocket:4},sausage:{ids:[2,1]},kick:{...shot.setup,angle:0},
      domino:id==='domino'?{points:shot.setup.points.map((p,i)=>i===1?{x:p.x+1,y:p.y}:p)}:null,
      prapor:{ids:[3]},herring:{...shot.setup,length:122},
    }[id];
    if(altered){
      const mismatched=await player('shoot',{code,revision,shot:{...shot,setup:altered}});
      assert.equal(mismatched.status,409,id);
      assert.equal((await peer('read',{code})).data.revision,revision);
    }
    const packet={code,revision,id:randomUUID(),shot};
    const accepted=await player('shoot',packet);assert.equal(accepted.status,200,id);revision=accepted.data.revision;
    const retry=await player('shoot',packet);assert.equal(retry.status,200);assert.equal(retry.data.revision,revision);
    const view=(await peer('read',{code})).data;
    assert.equal(view.replay.shot.special,id);assert.deepEqual(view.replay.shot.setup,shot.setup);
    assert.deepEqual(playShot(view.replay.before,view.replay.shot).state,view.board);
    assert.deepEqual(view.board,accepted.data.board);
  }
});
