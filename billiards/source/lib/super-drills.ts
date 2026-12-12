import { aimGuide, arcadeBoard, type Match, type Shot, type Simulation } from './pool';
import type { SuperId, SuperSetup } from './super-shots';

type Location = [x: number, y: number];
type DrillLayout = {
  cue: Location;
  balls: [id: number, x: number, y: number][];
  aim: Location;
  power: number;
  setup?: SuperSetup;
  task: string;
};

const layouts: Record<SuperId, DrillLayout> = {
  portal: {
    cue: [163, 48], balls: [[1, 657, 392], [9, 405, 217]],
    aim: [12.5, 155], power: .54, setup: {y: 155},
    task: 'Отправьте биток в окно на левом борту, чтобы ударить по жёлтому шару справа.',
  },
  magnet: {
    cue: [573, 245], balls: [[2, 550, 134]],
    aim: [550, 134], power: .195, setup: {pocket: 1},
    task: 'Направьте синий шар к самому краю подсвеченной лузы, чтобы его подхватил магнит.',
  },
  ice: {
    cue: [485, 185], balls: [[3, 740, 170]],
    aim: [719.1, 183.7], power: .44,
    task: 'Забейте красный шар в угол и оставьте биток на месте первого касания.',
  },
  jump: {
    cue: [500, 360], balls: [[4, 500, 89], [9, 500, 258]],
    aim: [500, 89], power: .52,
    task: 'Перепрыгните полосатый шар и забейте фиолетовый в среднюю лузу.',
  },
  slam: {
    cue: [704, 315], balls: [[1, 704, 107], [3, 776, 17], [9, 635, 18]],
    aim: [704, 107], power: .42,
    task: 'Направьте жёлтый шар в борт между двумя соседними шарами, чтобы волна вытолкнула оба к центру.',
  },
  giant: {
    cue: [235, 163], balls: [[4, 264, 298]],
    aim: [235, 30], power: .54,
    task: 'Сыграйте от борта и зацепите фиолетовый шар краем увеличенного битка.',
  },
  sign: {
    cue: [280, 238], balls: [[5, 505, 372], [10, 410, 318]],
    aim: [526, 238], power: .46, setup: {x: 526, y: 238, angle: Math.PI / 4},
    task: 'Сыграйте от таблички Букина и попадите в оранжевый шар за полосатым.',
  },
  lightning: {
    cue: [130, 295], balls: [[6, 200, 130]],
    aim: [200, 130], power: .31,
    task: 'Отправьте зелёный шар в верхний борт, чтобы молния разогнала его до нижней средней лузы.',
  },
  save: {
    cue: [405, 309], balls: [[7, 525, 175]],
    aim: [500, 175], power: .54, setup: {pocket: 1},
    task: 'Срежьте бордовый шар так, чтобы нАсок спас уходящий в среднюю лузу биток.',
  },
  flush: {
    cue: [620, 355], balls: [[7, 620, 254], [1, 245, 117.3]],
    aim: [620, 254], power: .32, setup: {x: 0, y: 230, angle: Math.atan2(-230, 500)},
    task: 'Коснитесь бордового шара, чтобы пять струй из бачка отправили жёлтый шар в среднюю лузу.',
  },
  sausage: {
    cue: [500, 350], balls: [[1, 500, 222], [2, 385, 312], [9, 423, 309]],
    aim: [500, 222], power: .52, setup: {ids: [1, 2]},
    task: 'Забейте жёлтый в среднюю лузу и связкой вытяните синий из-за полосатого.',
  },
  kick: {
    cue: [95, 205], balls: [[3, 211, 205]],
    aim: [211, 205], power: .25, setup: {x: 335, y: 205, angle: Math.atan2(-209,165)},
    task: 'Прокатите красный через центр следа, чтобы Кузя забил его в среднюю лузу.',
  },
  domino: {
    cue: [175, 278], balls: [[6, 300, 278], [2, 500, 110], [9, 447, 192]],
    aim: [300, 278], power: .50, setup: {points: [{x: 390, y: 278}, {x: 500, y: 241}, {x: 500, y: 150}]},
    task: 'Зелёным свалите первый банан, чтобы третий забил синий в среднюю лузу.',
  },
  herring: {
    cue: [632, 246], balls: [[5, 665, 146]],
    aim: [665, 146], power: .62, setup: {x: 738, y: 0, length: 136},
    task: 'Пустите оранжевый по селёдочному пятну, чтобы он отскочил в дальнюю угловую лузу.',
  },
  prapor: {
    cue: [485, 185], balls: [[3, 740, 170], [6, 805, 382], [9, 865, 278]],
    aim: [719.1, 183.7], power: .44, setup: {ids: [9]},
    task: 'Срежьте красный в угол и проведите биток мимо Прапора, чтобы открыть путь зелёному.',
  },
};

export function superDrill(id: SuperId): {board: Match; shot: Shot; task: string} {
  const layout = layouts[id];
  const board = arcadeBoard(6767);
  board.opening = false;
  board.groups = ['solid', 'stripe'];
  board.note = layout.task;
  for (const ball of board.balls) ball.pocketed = true;
  const [x, y] = layout.cue;
  Object.assign(board.balls[0], {x, y, pocketed: false});
  for (const [number, bx, by] of layout.balls) {
    Object.assign(board.balls[number], {x: bx, y: by, pocketed: false});
  }
  const shot: Shot = {
    angle: Math.atan2(layout.aim[1] - y, layout.aim[0] - x),
    power: layout.power, spinX: 0, spinY: 0, special: id,
    ...(layout.setup && {setup: structuredClone(layout.setup)}),
  };
  board.arcade!.intent = {special: id, pocket: null, ...(shot.setup && {setup: structuredClone(shot.setup)})};
  if (id === 'flush') board.arcade!.books = [4, 0];
  return {board, shot, task: layout.task};
}

export const drillFeedback:Record<SuperId,string>={
  portal:'Биток вышел точно напротив окна и добрался до жёлтого с другой стороны.',
  magnet:'Магнит подхватил синий шар у края и втянул его в среднюю лузу.',
  ice:'Красный ушёл в угол. Биток замер в точке касания.',
  jump:'Полосатый остался на месте, фиолетовый ушёл в среднюю лузу.',
  slam:'Волна прошла в обе стороны и отодвинула оба шара от борта.',
  giant:'После отскока выросший биток достал фиолетовый самым краем.',
  sign:'Табличка выдержала отскок. Биток добрался до оранжевого.',
  lightning:'Разряд ускорил зелёный шар на отскоке. Он докатился до средней лузы.',
  save:'нАсок отбил биток, и тот вернулся на сукно.',
  flush:'Пять струй вышли из бачка. Жёлтый шар ушёл в среднюю лузу.',
  sausage:'Жёлтый в лузе. Сосиска натянулась и вытащила синий из-за полосатого.',
  kick:'Красный пересёк след. Пендель отправил его в среднюю лузу.',
  domino:'Три банана упали по цепочке. Последний забил синий шар в среднюю лузу.',
  herring:'Оранжевый проскользил вдоль борта и с края селёдочного пятна попал в дальний угол.',
  prapor:'Красный в лузе. Пока биток подкатывал, Прапор отступил и открыл путь зелёному.',
};
export function drillPassed(id:SuperId,sim:Simulation){
  const f=sim.super;
  if(!f?.used||f.kind!==id)return false;
  const pot=(ball:number,at:number)=>sim.potted.some(p=>p.id===ball&&p.at===at);
  switch(id){
    case 'portal':return sim.first===1;
    case 'magnet':return f.magnetId===2&&pot(2,1);
    case 'ice':return sim.first===3&&pot(3,2)&&!!f.contact&&Math.hypot(sim.balls[0].x-f.contact.x,sim.balls[0].y-f.contact.y)<2;
    case 'jump':return f.cleared.has(9)&&sim.first===4&&pot(4,1);
    case 'slam':return f.hits.has(3)&&f.hits.has(9);
    case 'giant':return sim.first===4;
    case 'sign':return sim.first===5;
    case 'lightning':return f.targetId===6&&pot(6,4);
    case 'save':return sim.first===7&&!sim.balls[0].pocketed;
    case 'flush':return f.launched===5&&f.hits.has(1)&&pot(1,1);
    case 'sausage':{
      const cue=sim.balls[0],blue=sim.balls[2];
      const line=aimGuide(sim.balls,cue,Math.atan2(blue.y-cue.y,blue.x-cue.x));
      return sim.first===1&&f.hits.has(2)&&pot(1,1)&&line.ballId===2;
    }
    case 'kick':return f.hits.has(3)&&pot(3,1);
    case 'domino':return sim.first===6&&f.hits.has(2)&&pot(2,1);
    case 'herring':return f.hits.has(5)&&pot(5,5);
    case 'prapor':{
      const green=sim.balls[6],line=aimGuide(sim.balls,green,Math.atan2(-green.y,1000-green.x));
      return f.hits.has(9)&&pot(3,2)&&!green.pocketed&&line.ballId===null;
    }
  }
}
