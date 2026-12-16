import { VEHICLES } from './vehicles.mjs';

const TURN = Math.PI * 2;
const FACINGS = 32;
const STAMP = 64;
const CENTER = STAMP / 2;
const INK = '#111d32';
const RUBBER = '#18263a';
const IVORY = '#ffe7ae';
const GLASS = ['#132c47', '#28506c', '#50849a', '#86a9a5'];
const pixels = (context, color, x, y, width = 1, height = 1) => {
  context.fillStyle = color;
  context.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
};

function stamp(paint, width = STAMP, height = STAMP, originX = width / 2, originY = height / 2) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const box = (color, x, y, w, h) => pixels(context, color, originX + x, originY + y, w, h);
  function shape(color, vertices) {
    const first = Math.min(...vertices.map(point => point[1]));
    const last = Math.max(...vertices.map(point => point[1]));
    for (let y = first; y < last; y++) {
      const row = y + .5;
      const crossing = [];
      for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
        const [ax, ay] = vertices[j], [bx, by] = vertices[i];
        if ((ay > row) === (by > row)) continue;
        crossing.push(ax + (bx - ax) * ((row - ay) / (by - ay)));
      }
      crossing.sort((a,b) => a-b);
      for (let i = 0; i < crossing.length; i += 2) {
        const start = Math.ceil(crossing[i] - .5), end = Math.ceil(crossing[i + 1] - .5);
        if (end > start) box(color, start, y, end - start, 1);
      }
    }
  }
  function line(color, x, y, endX, endY, weight = 1) {
    const dx = Math.abs(endX - x), dy = Math.abs(endY - y);
    const sx = Math.sign(endX - x), sy = Math.sign(endY - y);
    let error = dx - dy;
    while (true) {
      box(color, x, y, weight, weight);
      if (x === endX && y === endY) break;
      const next = error * 2;
      if (next > -dy) { error -= dy; x += sx; }
      if (next < dx) { error += dx; y += sy; }
    }
  }
  paint(box, shape, line);
  return { canvas, originX, originY };
}

// Paint the turning silhouettes on an integer raster once per visible heading.
function rotor(original) {
  let source;
  const frames = new Map([[0, original]]);
  return angle => {
    const facing = (Math.round((angle || 0) / TURN * FACINGS) % FACINGS + FACINGS) % FACINGS;
    if (frames.has(facing)) return frames.get(facing);
    source ??= original.canvas.getContext('2d').getImageData(0, 0, STAMP, STAMP).data;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = STAMP;
    const context = canvas.getContext('2d');
    const layer = context.createImageData(STAMP, STAMP);
    const cosine = Math.cos(facing / FACINGS * TURN), sine = Math.sin(facing / FACINGS * TURN);
    for (let y = 0; y < STAMP; y++) {
      const row = y - CENTER + .5;
      for (let x = 0; x < STAMP; x++) {
        const column = x - CENTER + .5;
        const sx = Math.floor(CENTER + column * cosine + row * sine);
        const sy = Math.floor(CENTER - column * sine + row * cosine);
        if (sx < 0 || sx >= STAMP || sy < 0 || sy >= STAMP) continue;
        const old = (sy * STAMP + sx) * 4, index = (y * STAMP + x) * 4;
        if (!source[old + 3]) continue;
        layer.data[index] = source[old];
        layer.data[index + 1] = source[old + 1];
        layer.data[index + 2] = source[old + 2];
        layer.data[index + 3] = source[old + 3];
      }
    }
    context.putImageData(layer, 0, 0);
    const output = { canvas, originX: CENTER, originY: CENTER };
    frames.set(facing, output);
    return output;
  };
}

const cars = {
  sedan: { length: 36, h: 9, colors: ['#203649','#345361','#568081','#79a5a1','#b4cbd1'], roof: [-7,5], hood: 9 },
  sport: { length: 36, h: 10, colors: ['#4c293c','#682f45','#a94960','#e16a79','#f6a48f'], roof: [-8,3], hood: 8 },
  van: { length: 40, h: 11, colors: ['#514448','#7a6655','#a68c65','#dbb77b','#f4d3a7'], roof: [-14,3], hood: 12 },
  cruiser: { length: 38, h: 10, colors: ['#182e49','#2c405d','#415878','#647e9b','#a9b7bf'], roof: [-7,5], hood: 10 },
  suv: { length: 40, h: 12, colors: ['#182f47','#314457','#4e687c','#78919e','#b5beb7'], roof: [-11,5], hood: 12 },
  carrier: { length: 42, h: 13, colors: ['#2a3840','#3c4841','#53664b','#788362','#a8aa7d'], roof: [-12,7], hood: 13 },
  pickup: { length: 42, h: 12, colors: ['#213d4b','#385b61','#528a81','#82b4a1','#bad0b7'], roof: [-12,7], hood: 12, body: 'pickup' },
  boxTruck: { length: 50, h: 13, colors: ['#433b4c','#6b5760','#ac8370','#e1b78e','#f4d7a5'], roof: [-22,9], hood: 18, body: 'cargo' },
  semi: { length: 58, h: 14, colors: ['#3b3445','#705060','#ab716d','#cf9585','#f3b693'], roof: [-26,5], hood: 20, body: 'cargo' },
  cityBus: { length: 52, h: 13, colors: ['#313d51','#5b5062','#995d68','#cb7a77','#f3b092'], roof: [-23,16], hood: 22, body: 'bus' },
  schoolBus: { length: 50, h: 12, colors: ['#443c49','#73584d','#b58b60','#e9b775','#f2da98'], roof: [-22,12], hood: 20, body: 'bus' },
  ambulance: { length: 46, h: 12, colors: ['#3a566a','#5e747f','#98b0a7','#d7dbc2','#fff0c9'], roof: [-19,6], hood: 16, body: 'rescue' },
  fireEngine: { length: 54, h: 14, colors: ['#4c3448','#745265','#ac5764','#dc786e','#fac097'], roof: [-22,9], hood: 20, body: 'ladder' },
  interceptor: { length: 40, h: 10, colors: ['#242f4e','#3d4260','#5a6382','#8293ac','#d0d5d6'], roof: [-7,5], hood: 10 },
  apc: { length: 44, h: 15, colors: ['#29414f','#45544d','#627654','#8b946d','#c2ba80'], roof: [-13,8], hood: 16, body: 'armored' },
};

function paintFleetBody(type, body, length, h, colors, box, shape, line) {
  const half = length / 2;
  const [side, skirt, panel, paint, edge] = colors;
  const rear = -half + 4;
  const head = type === 'semi' ? 11 : body === 'bus' ? half - 10 : 9;
  const bodyEnd = type === 'semi' ? head - 5 : head;
  const breadth = h - 3;
  box(side, rear - 1, -breadth, bodyEnd - rear + 1, breadth * 2);
  box(paint, rear, -breadth + 1, bodyEnd - rear - 1, breadth * 2 - 3);
  line(edge, rear, -breadth + 1, bodyEnd - 2, -breadth + 1);
  line(skirt, rear, breadth - 2, bodyEnd - 1, breadth - 2);
  if (body === 'pickup') {
    box('#263c4e', rear + 1, -breadth + 2, 12, breadth * 2 - 5);
    for (let x = rear + 2; x < rear + 13; x += 3) box('#5a7e80', x, -breadth + 4, 1, breadth * 2 - 9);
    box(panel, rear + 11, -breadth + 3, 4, breadth * 2 - 6);
  } else if (body === 'cargo') {
    for (let x = rear + 4; x < bodyEnd - 2; x += 5) box(panel, x, -breadth + 3, 1, breadth * 2 - 7);
    box(edge, rear + 1, -5, 2, 9);
    if (type === 'semi') {
      box('#17283c', bodyEnd, -breadth, 6, breadth * 2);
      box('#97aab3', bodyEnd + 1, -2, 6, 4);
      box(panel, head + 1, -breadth + 1, 13, breadth * 2 - 2);
    }
  } else if (body === 'bus') {
    for (const y of [-breadth + 2, breadth - 5]) {
      box(side, rear + 1, y, bodyEnd - rear, 4);
      for (let x = rear + 3; x < bodyEnd - 2; x += 6) {
        box(GLASS[2], x, y + 1, 4, 2);
        box(GLASS[3], x, y + 1, 2, 1);
      }
    }
    box(panel, rear + 7, -3, 9, 6);
    box(edge, rear + 8, -3, 7, 1);
    box(skirt, head - 6, 4, 5, 5);
  } else if (body === 'rescue') {
    for (const y of [-breadth + 2, breadth - 4]) box('#ae6470', rear + 1, y, 23, 2);
    line('#447784', rear + 4, 1, rear + 9, 1);
    line('#447784', rear + 9, 1, rear + 12, -4);
    line('#447784', rear + 12, -4, rear + 15, 4);
    line('#447784', rear + 15, 4, rear + 19, 1);
    line('#447784', rear + 19, 1, rear + 23, 1);
  } else if (body === 'ladder') {
    for (const y of [-breadth + 2, breadth - 5]) {
      box('#434b5e', rear + 2, y, bodyEnd - rear - 2, 3);
      for (let x = rear + 3; x < bodyEnd - 2; x += 4) box('#859598', x, y + 1, 2, 2);
    }
    box('#41485b', rear + 2, -5, bodyEnd - rear - 4, 10);
    for (let x = rear + 4; x < bodyEnd - 2; x += 4) box('#c5c4b8', x, -3, 1, 7);
    for (const y of [-4,3]) line('#e2c4ac', rear + 3, y, bodyEnd - 3, y);
  } else {
    box(panel, rear + 3, -5, bodyEnd - rear - 4, 10);
    box(skirt, rear + 1, -2, 6, 4);
    for (const y of [-breadth + 2, breadth - 3]) {
      for (let x = rear + 4; x < bodyEnd - 2; x += 5) box(edge, x, y, 3, 1);
    }
  }
  shape(GLASS[0], [[head,-breadth+2],[half-6,-breadth+4],[half-5,breadth-4],[head,breadth-2]]);
  shape(GLASS[2], [[head+1,-breadth+3],[half-7,-breadth+4],[half-7,breadth-5],[head+1,breadth-3]]);
  line(GLASS[3], head+2,-breadth+3,half-7,-breadth+4);
  if (body === 'rescue' || body === 'ladder') {
    box(INK, head - 4, -breadth + 2, 4, breadth * 2 - 3);
    box('#e17373', head - 3, -breadth + 3, 2, 4);
    box('#d8d7bd', head - 3, breadth - 6, 2, 4);
  }
}

function drawCar(type, variant) {
  const { length, h, colors, roof:[back, front], hood, body } = cars[type];
  const half = length / 2;
  const [side, skirt, panels, paint, edge] = colors;
  const respray = type === 'sedan' && variant ? ['#7e5e55', '#b78b6c', '#e2b392'] : [panels, paint, edge];
  return stamp((box, shape, line) => {
    const chassis = [[-half,-h+4],[-half+4,-h], [half-7,-h], [half,-h+4], [half,h-4],
      [half-6,h],[-half+3,h],[-half,h-3]];
    const shell = [[-half+1,-h+4],[-half+4,-h+1],[half-7,-h+1],[half-1,-h+4],
      [half-1,h-5],[half-6,h-1],[-half+3,h-1],[-half+1,h-4]];
    const axles = type === 'semi' ? [-22,-16,11,20] : type === 'apc' || type === 'carrier' ? [-11,0,11] : [-half+7,half-8];
    for (const axle of axles) {
      for (const sign of [-1,1]) {
        const y = sign < 0 ? -h-2 : h-1;
        box(INK, axle-3, y, 7, 3);
        box(RUBBER, axle-2, y+1, 4, 1);
      }
    }
    shape(INK, chassis);
    shape(side, shell);
    shape(respray[0], shell.map(([x,y]) => [x, y - Math.sign(y)]));
    line(skirt, -half+4,h-2,half-7,h-2);
    line(respray[2], -half+5,-h+1,half-8,-h+1);
    shape(respray[1], [[hood,-h+3],[half-6,-h+2],[half-2,-h+5],[half-2,h-5],[hood,h-4]]);
    line(respray[2], hood+1,-h+3,half-5,-h+3);
    box(skirt, half-3,-h+5,2,h*2-10);
    box('#9cb1ab', half-2,-2,1,4);
    for (const sign of [-1,1]) {
      const y = sign < 0 ? -h+3 : h-5;
      box('#bb815d', half-6,y,3,2);
      box(IVORY, half-5,y,2,1);
      box('#8b344d', -half+2,y,3,2);
      box('#e06467', -half+2,y,2,1);
    }
    if (body) {
      paintFleetBody(type, body, length, h, colors, box, shape, line);
    } else if (type === 'van') {
      shape(side, [[back-2,-h+2],[front,-h+2],[front+6,-h+4],[front+6,h-4],[front,h-2],[back-2,h-2]]);
      box(respray[0], back, -h+3, front-back+1, h*2-6);
      box(respray[1], back+1,-h+4,front-back,h*2-9);
      box(respray[2], back+1,-h+4,front-back,1);
      box(skirt, back+1,h-5,front-back,1);
      for (const y of [-4,0,4]) box(respray[2], back+2,y,front-back-3,1);
      shape(GLASS[1], [[front+1,-h+3],[hood-1,-h+5],[hood-1,h-5],[front+1,h-3]]);
      line(GLASS[3], front+2,-h+4,hood-2,-h+5);
    } else if (type === 'carrier') {
      shape(INK, [[back,-h+4],[front-2,-h+3],[hood,-h+5],[hood,h-5],[front-2,h-3],[back,h-4]]);
      shape(paint, [[back+1,-h+5],[front-2,-h+4],[hood-2,-h+6],[hood-2,h-6],[front-2,h-4],[back+1,h-5]]);
      box(side, back+3,-4,7,8);
      box('#859478', back+4,-3,5,5);
      shape('#a2a183', [[front-4,-6],[hood-1,-4],[hood-1,4],[front-4,6]]);
      box(GLASS[0], front+1,-3,hood-front-2,6);
      box(GLASS[2], front+1,-3,hood-front-2,1);
      for (const y of [-h+3,h-3]) for (const x of [-10,-5,0,5,10]) box(skirt, x,y,2,1);
    } else {
      shape(INK, [[back-6,-h+4],[front+3,-h+3],[hood,-h+5],[hood,h-5],[front+3,h-3],[back-6,h-4]]);
      shape(GLASS[1], [[back-5,-h+5],[front+3,-h+4],[hood-1,-h+6],
        [hood-1,h-6],[front+3,h-4],[back-5,h-5]]);
      line(GLASS[2], back-4,-h+5,front+3,-h+4);
      line(GLASS[3], front+3,-h+4,hood-1,-h+6);
      box(GLASS[0], front+1, h-6, hood-front-1,1);
      shape(respray[1], [[back,-h+5],[front,-h+5],[front+1,h-5],[back,h-5]]);
      box(respray[2], back+1,-h+5,front-back-1,1);
      line(respray[0], back,h-5,front,h-5);
      if (type === 'sport' || type === 'interceptor') {
        line('#edc1aa', -half+1,-1,half-2,-1);
        line('#8f4258', -half+1,1,half-2,1);
        box(INK,-half+2,-h+1,3,h*2-2);
        box('#ec8182',-half+1,-h+2,1,h*2-4);
      } else if (type === 'suv') {
        for (const y of [-h+6,h-7]) box(skirt, back+1,y,front-back-2,1);
        for (const x of [back+3,front-4]) box(skirt, x,-h+5,1,h*2-10);
      } else {
        box(respray[0], back+2,h-6,front-back-4,1);
      }
    }
    if (type === 'cruiser' || type === 'suv' || type === 'interceptor') {
      for (const y of [-h+2,h-4]) {
        box('#d0d0b4', back-4,y,front-back+10,2);
        box('#829d9b', front+1,y,2,2);
      }
      box('#111d32', -1,-h+4,4,h*2-8);
      box('#70a6cb', 0,-h+5,2,3);
      box('#ae5565', 0,h-8,2,3);
    }
  });
}

function drawBike(patrol = false) {
  return stamp((box, shape) => {
    for (const x of [-12, 5]) {
      shape(INK, [[x,-2],[x+1,-3],[x+7,-3],[x+9,-1],[x+9,2],[x+7,3],[x+1,3],[x,2]]);
      box(RUBBER,x+2,-1,5,2);
      box('#637687',x+4,0,1,1);
    }
    shape(INK, [[-9,-4],[-6,-5],[3,-6],[8,-4],[9,-1],[9,3],[4,6],[-4,6],[-9,3]]);
    shape(patrol ? '#476782' : '#946753', [[-8,-3],[-4,-4],[2,-5],[7,-3],[8,0],[7,3],[3,5],[-4,5],[-8,2]]);
    shape(patrol ? '#c9dbd1' : '#e5ac69', [[-7,-2],[-3,-3],[2,-4],[7,-2],[7,2],[2,4],[-3,4],[-7,2]]);
    box(patrol ? '#8bd0f5' : '#ffcc85',-2,-3,5,1);
    box('#264252',-7,-2,5,4);
    box('#92a1a1',5,-5,2,10);
    box(IVORY,8,-1,2,3);
    box('#d75e5b',-11,0,3,1);
    if (patrol) {
      box(INK,-9,-5,6,3);
      box(INK,-9,3,6,3);
      box('#72a0db',4,-5,3,2);
      box('#e57c79',4,3,3,2);
    }
  });
}
function drawTank() {
  return stamp((box, shape, line) => {
    for (const y of [-15, 8]) {
      shape(INK, [[-22,y+2],[-19,y],[20,y],[22,y+2],[22,y+5],[20,y+7],[-20,y+7],[-22,y+5]]);
      box('#334653',-18,y+1,37,5);
      for (let x=-18; x<19; x+=4) box('#718478',x,y+1,1,5);
      line('#546971', -18,y+1,18,y+1);
    }
    shape(INK,[[-20,-11],[16,-11],[22,-7],[22,7],[16,11],[-21,10],[-22,7],[-22,-7]]);
    shape('#5e6e62',[[-19,-10],[16,-10],[21,-6],[21,6],[16,10],[-20,9],[-21,7],[-21,-7]]);
    shape('#798d72',[[-18,-8],[15,-8],[19,-5],[19,4],[13,8],[-18,7]]);
    box('#364b51',-17,-4,8,8);
    for (let x=-16; x<-9; x+=2) box('#728675',x,-3,1,6);
    box('#a5ab83',14,-5,4,10);
    line('#a5b48b',-18,-8,15,-8);
    line('#455d5e',-17,7,12,8);
    box('#a66463',-21,-6,2,2);
    box('#a66463',-21,4,2,2);
  });
}
function drawTurret() {
  return stamp((box, shape, line) => {
    box(INK,5,-3,23,6);
    box('#b3aa7d',6,-2,20,3);
    box('#e0c69c',7,-2,18,1);
    box('#a1806d',24,-3,4,5);
    box('#302e41',27,-2,2,3);
    shape(INK,[[-11,-5],[-8,-8],[4,-8],[9,-4],[9,4],[4,8],[-8,8],[-11,5]]);
    shape('#717f65',[[-10,-5],[-7,-7],[3,-7],[8,-4],[8,3],[3,7],[-7,7],[-10,4]]);
    box('#a5ab82',-6,-5,7,6);
    box('#d0bc86',-5,-4,5,1);
    line('#a8ac83',-8,-6,3,-7);
    box('#384b4b',0,4,4,2);
    box('#bda578',7,-1,4,2);
  });
}
function drawHelicopter(gunship = false) {
  return stamp((box, shape, line) => {
    box(INK,-16,-12,26,3);
    box(INK,-16,9,26,3);
    box('#698b96',-14,-11,23,1);
    box('#385464',-14,10,23,1);
    box('#89acad',-12,-9,2,5);
    box('#506779',-12,5,2,5);
    box('#89acad',5,-9,2,5);
    box('#506779',5,5,2,5);
    shape(INK,[[-25,-4],[-20,-3],[-8,-3],[-8,3],[-20,4],[-25,5]]);
    shape('#8d6f67',[[-24,-3],[-19,-2],[-7,-2],[-7,2],[-20,3],[-24,4]]);
    box('#769bad',-24,-6,2,12);
    shape(INK,[[-12,-7],[-8,-9],[7,-9],[14,-5],[18,-2],[18,2],[14,6],[8,9],[-9,9],[-12,6]]);
    shape(gunship ? '#7b987c' : '#6fa0a5',[[-11,-7],[-8,-8],[7,-8],[13,-5],[17,-2],[17,2],[13,5],[8,8],[-8,8],[-11,5]]);
    shape(gunship ? '#516b66' : '#487989',[[0,-7],[7,-8],[13,-5],[17,-2],[17,2],[13,5],[8,8],[2,7],[4,4],[4,-4]]);
    shape(GLASS[0],[[5,-5],[11,-5],[16,-1],[15,2],[11,5],[5,5]]);
    shape(GLASS[2],[[6,-5],[10,-5],[15,-1],[14,1],[11,1],[6,-1]]);
    box('#adceb4',-8,-6,9,1);
    box('#ecba81',-4,4,4,1);
    line('#255465',-8,6,4,6);
    box('#f8c381',15,-1,1,2);
    if (gunship) {
      for (const wing of [-15,9]) {
        box(INK,-7,wing,13,7);
        box('#61736a',-6,wing+1,12,5);
        box('#bd9d75',3,wing+2,4,3);
      }
      box('#e8b58a',-19,-2,3,4);
    }
  });
}

function drawJet() {
  return stamp((box, shape, line) => {
    shape(INK, [[-26,-6],[-24,-17],[-19,-16],[-12,-8],[0,-21],[7,-20],[6,-7],[19,-5],[26,-1],[26,1],
      [19,5],[6,7],[7,20],[0,21],[-12,8],[-19,16],[-24,17],[-26,6]]);
    shape('#71839b', [[-25,-5],[-23,-15],[-20,-15],[-11,-7],[0,-20],[6,-19],[5,-5],[18,-4],[24,0],
      [18,4],[5,5],[6,19],[0,20],[-11,7],[-20,15],[-23,15],[-25,5]]);
    shape('#a9bac7', [[-19,-4],[-11,-5],[0,-18],[6,-18],[4,-4],[19,-3],[25,0],[19,3],[-22,4]]);
    box('#273d58',-26,-5,5,4);
    box('#273d58',-26,1,5,4);
    box('#bb8b8d',-25,-4,2,2);
    box('#bb8b8d',-25,2,2,2);
    shape(GLASS[0], [[4,-3],[13,-3],[17,0],[13,3],[4,3],[2,0]]);
    line(GLASS[3],5,-2,12,-2);
    line('#eabf94',0,-18,5,-17);
    line('#e5aa99',1,18,5,17);
  });
}

function drawTiltrotor() {
  return stamp((box, shape, line) => {
    shape(INK,[[-24,-6],[-22,-8],[-13,-6],[-3,-24],[8,-25],[11,-19],[7,-8],[18,-5],[23,0],
      [18,5],[7,8],[11,19],[8,25],[-3,24],[-13,6],[-22,8],[-24,6]]);
    shape('#808b84',[[-23,-5],[-21,-7],[-12,-5],[-2,-23],[7,-24],[10,-19],[6,-7],[18,-4],[22,0],
      [18,4],[6,7],[10,19],[7,24],[-2,23],[-12,5],[-21,7],[-23,5]]);
    shape('#c2ac8f',[[-22,-4],[-12,-4],[-2,-21],[7,-22],[5,-6],[17,-4],[21,-1],[13,4],[-22,4]]);
    for (const localY of [-20,20]) {
      box('#404c65',-4,localY-4,15,9);
      box('#d5b08b',-3,localY-3,12,6);
      box('#63859a',6,localY-1,4,2);
    }
    shape(GLASS[0],[[9,-4],[15,-4],[21,-1],[17,3],[9,4],[7,0]]);
    line(GLASS[3],11,-3,15,-3);
    box('#e8bc8d', -15,-3,6,2);
  });
}

function drawHover() {
  return stamp((box, shape, line) => {
    shape(INK, [[-21,-12],[-14,-14],[-1,-11],[7,-13],[18,-9],[23,-2],[23,2],[18,9],
      [7,13],[-1,11],[-14,14],[-21,12],[-23,6],[-23,-6]]);
    shape('#39687a', [[-21,-11],[-14,-13],[-1,-10],[7,-12],[17,-8],[22,-2],[22,2],[17,8],
      [7,12],[-1,10],[-14,13],[-21,11],[-22,6],[-22,-6]]);
    shape('#73a7a3', [[-19,-10],[-12,-11],[0,-9],[7,-11],[17,-7],[20,-2],[20,2],[17,7],
      [7,11],[-1,8],[-12,11],[-19,10],[-20,5],[-20,-5]]);
    line('#a9d6c1',-18,-10,-12,-11);
    line('#a9d6c1',-12,-11,-2,-8);
    shape(GLASS[0], [[-2,-6],[9,-7],[15,-4],[17,0],[14,4],[9,7],[-2,6],[-7,1],[-7,-2]]);
    shape(GLASS[2], [[-1,-5],[8,-6],[14,-3],[16,-1],[10,1],[-2,0],[-5,-2]]);
    for (const y of [-9,7]) {
      box('#2f526c',-20,y,7,4);
      box('#8be4d3',-19,y+1,5,2);
    }
    box('#ffde9e',19,-2,3,2);
  });
}

function drawMech() {
  return stamp((box, shape, line) => {
    for (const y of [-18,10]) {
      box(INK,-12,y+2,15,7);
      box('#536879',-8,y+2,11,4);
      shape(INK,[[-7,y+1],[-4,y-1],[9,y-1],[15,y+1],[20,y+3],[21,y+6],[17,y+9],[4,y+8],[-4,y+10],[-7,y+7]]);
      shape('#a16b60',[[-6,y+2],[-3,y],[8,y],[14,y+2],[19,y+4],[20,y+6],[16,y+8],[4,y+7],[-4,y+9],[-6,y+6]]);
      box('#e1aa78',-1,y+1,9,3);
      box('#2c465c',8,y+2,4,5);
      box('#d0e3bd',16,y+4,3,2);
    }
    shape(INK,[[-18,-6],[-13,-10],[3,-12],[12,-9],[17,-5],[17,5],[12,9],[3,12],[-13,10],[-18,6]]);
    shape('#a97363',[[-17,-5],[-12,-9],[3,-11],[11,-8],[16,-4],[16,4],[11,8],[3,11],[-12,9],[-17,5]]);
    shape('#dda575',[[-12,-8],[3,-10],[10,-7],[14,-4],[14,2],[5,4],[-11,2],[-14,-3]]);
    shape(GLASS[0], [[-1,-6],[8,-6],[13,-3],[14,0],[11,3],[6,6],[-1,5],[-4,0]]);
    shape('#5c95a3', [[0,-4],[7,-5],[11,-2],[12,0],[8,2],[3,2],[-2,-1]]);
    line('#b6e0c3',0,-4,7,-5);
    box('#b6f1cb',-12,-2,5,4);
    box('#f0d298',14,-2,3,4);
  });
}

function drawMechFeet(phase) {
  return stamp((box, shape) => {
    for (const side of [-1,1]) {
      const stride = side * phase;
      const y = side < 0 ? -16 : 8;
      shape(INK,[[-26+stride,y+2],[-23+stride,y],[-4+stride,y],[-1+stride,y+2],
        [-1+stride,y+6],[-4+stride,y+9],[-23+stride,y+9],[-26+stride,y+6]]);
      box('#546372',-24+stride,y+2,21,6);
      box('#8c9895',-22+stride,y+2,17,2);
      box('#d9a07b',-24+stride,y+4,3,3);
    }
  });
}
function drawPlane() {
  return stamp((box, shape, line) => {
    shape(INK, [[-11,-4],[-4,-19],[0,-21],[4,-19],[7,-4],[19,-3],[21,0],[19,3],
      [7,4],[4,19],[0,21],[-4,19],[-11,4],[-18,8],[-22,7],[-21,-7],[-18,-8]]);
    shape('#b99f90', [[-9,-3],[-4,-18],[0,-20],[3,-18],[6,-3],[6,3],[3,18],[0,20],
      [-4,18],[-9,3],[-18,7],[-21,6],[-20,-6],[-18,-7]]);
    line('#f3dcb2',-4,-18,0,-20);
    line('#f3dcb2',0,-20,3,-18);
    line('#6f7283',-3,18,2,18);
    box('#af5c64', -2,-17,6,2);
    box('#af5c64', -2,15,6,2);
    shape('#4e6376', [[-19,-2],[-6,-4],[12,-4],[19,-2],[20,0],[18,2],[12,4],[-7,4],[-20,2]]);
    shape('#e4c8a4', [[-18,-1],[-6,-3],[12,-3],[17,-2],[19,0],[17,1],[12,3],[-6,3],[-18,1]]);
    line('#fff0c0',-13,-2,12,-2);
    shape('#325777', [[8,-3],[11,-3],[15,-1],[15,1],[8,2],[6,0]]);
    box('#83afa5',9,-2,3,1);
    box('#e06979',0,-20,3,1);
    box('#a4d7a6',0,19,3,1);
  });
}
function drawSaucer() {
  return stamp((box, shape, line) => {
    const oval = [[-20,-11],[-12,-17],[12,-17],[20,-11],[23,-4],[23,4],[20,11],[12,17],[-12,17],[-20,11],[-23,4],[-23,-4]];
    shape(INK,oval);
    shape('#365972',oval.map(([x,y]) => [x-Math.sign(x),y-Math.sign(y)]));
    shape('#5c9197',[[-20,-9],[-12,-15],[12,-15],[19,-9],[21,-4],[20,3],[16,9],[9,13],[-10,13],[-17,9],[-21,3],[-21,-3]]);
    line('#9bc5ad',-18,-8,-12,-13);
    line('#a6c6ad',-12,-13,10,-14);
    line('#8dc6b1',10,-14,16,-10);
    shape('#384e63',[[-11,-4],[-7,-11],[6,-11],[12,-6],[13,-1],[9,6],[-9,6],[-13,1]]);
    shape('#416f8c',[[-9,-5],[-6,-9],[6,-9],[10,-5],[10,-1],[6,3],[-7,3],[-11,0]]);
    line('#b6d4c8',-7,-6,-2,-8);
    box('#76b8ab',-3,-8,6,1);
    box('#213e5c',-8,2,16,2);
    for (const [x,y] of [[-19,-1],[-15,7],[-7,11],[5,11],[13,8],[18,2],[-15,-8],[14,-8]]) {
      box('#253b51',x-1,y-1,4,3);
      box('#85d7bf',x,y,2,1);
    }
  });
}

const SPECIAL = {
  bike: { length: 27, create: drawBike, breadth: .52 },
  motorPatrol: { length: 28, create: () => drawBike(true), breadth: .55 },
  tank: { length: 44, create: drawTank, breadth: .72 },
  helicopter: { length: 43, create: drawHelicopter, breadth: .57 },
  gunship: { length: 43, create: () => drawHelicopter(true), breadth: .7 },
  tiltrotor: { length: 47, create: drawTiltrotor, breadth: 1.08 },
  plane: { length: 43, create: drawPlane, breadth: .94 },
  jet: { length: 52, create: drawJet, breadth: .83 },
  ufo: { length: 46, create: drawSaucer, breadth: .8 },
  hover: { length: 46, create: drawHover, breadth: .64 },
  mech: { length: 44, create: drawMech, breadth: .91 },
};

const clothes = {
  civilian: [['#9f675d','#d18d75','#f0aa85'],['#5c7772','#82a694','#aec2a4'],
    ['#82748f','#a592b1','#c7a8c2'],['#6e7694','#97a2b7','#b4bfd1'],['#916953','#c79564','#e3b77d'],
    ['#82616b','#b77d88','#d7a0a0']],
  officer: [['#243d5d','#3c6393','#7097b8']],
  military: [['#424c4e','#75876b','#a5a578']],
  contact: [['#753b57','#ac5a73','#d98d8e'],['#6e5d51','#ab7d60','#d8a470']],
  player: [['#854b53','#ce7657','#ffa573']],
};
const skins = [['#936153','#c68c6f','#f2b386'],['#74475b','#a57163','#d89c7f'],
  ['#8d6258','#d1a07f','#f4c8a2'],['#603f49','#98605a','#c58f75']];
function idValue(id) {
  const label = String(id);
  let value = 31;
  for(let i=0;i<label.length;i++) value = (Math.imul(value,31) + label.charCodeAt(i)) >>> 0;
  return value;
}

function peopleStamp(role, variant, facing, pose) {
  const colors = clothes[role];
  const [shade, mid, highlight] = colors[variant % colors.length];
  const [skinShade, skin, skinLight] = skins[variant % skins.length];
  const back = facing >= 5, lateral = facing === 0 || facing === 4;
  const side = facing === 7 || facing === 0 || facing === 1 ? 1 : facing >= 3 && facing <= 5 ? -1 : 0;
  const authority = role === 'officer' || role === 'military';
  const run = pose.startsWith('run');
  const stepping = run || pose.startsWith('walk');
  const phase = stepping ? Number(pose.at(-1)) : 0;
  const stride = stepping ? [0,1,0,-1][phase] * (run ? 3 : 2) : 0;
  const tilt = pose === 'hurt' ? -side || -1 : run ? side : 0;
  const bob = stepping && phase % 2 === 0 ? -1 : 0;
  const eyes = pose === 'hurt' ? '#fadbba' : INK;
  return stamp((box, shape) => {
    if (pose === 'down') {
      shape(INK,[[-10,0],[-8,-2],[-3,-2],[-2,-4],[5,-4],[8,-1],[10,-1],[11,1],[9,4],[-5,4],[-9,2]]);
      box('#3e5065',-8,0,7,3);
      box(shade,-3,-3,8,6);
      box(mid,-2,-2,7,2);
      box(skinShade,6,-1,3,4);
      box(skin,7,-1,2,2);
      return;
    }
    const legY = side ? 0 : stride;
    const bootLeft = -3 - stride * (side || 1);
    const bootRight = 1 + stride * (side || 1);
    for (const [x, y] of [[bootLeft,-legY],[bootRight,legY]]) {
      box(INK, x-1,-6+y,5,7);
      box('#354b60', x,-5+y,3,5);
      box('#6b7580', x,-1+y,3,1);
      box('#26344b', x,1+y,4,1);
    }
    const top = -13 + bob, lean = pose === 'hurt' ? tilt * 3 : tilt;
    const left = -5 + lean, right = 6 + lean;
    shape(INK, [[left-2,top+1],[left+1,top-1],[right-1,top-1],[right+2,top+1],
      [right+2,top+5],[right,top+9],[right-1,top+9],[left+1,top+9],[left-2,top+5]]);
    box(shade,left,top+1,right-left,8);
    box(mid,left+1,top+1,right-left-2,6);
    box(highlight,left+2,top+1,right-left-3,1);
    box(INK,left+1,top+7,right-left-2,1);
    box(back ? shade : '#cbac7d', lean,top+7,2,1);
    const hands = pose === 'hurt' ? [top+4,top+5] : [top+6+stride,top+6-stride];
    for (const [i,x] of [left-1,right-1].entries()) {
      box(shade,x,top+2,3,Math.max(2,hands[i]-top-1));
      box(mid,x,top+2,2,2);
      box(skinShade,x,hands[i]-1,2,2);
      box(skin,x,hands[i]-1,1,1);
    }
    if (authority) {
      box(role === 'officer' ? '#2e4769' : '#52655e',left+1,top+3,8,3);
      box(role === 'officer' ? '#e6b36f' : '#abab82',right-4,top+3,2,1);
    } else if (role === 'contact') {
      box('#f4c089',left+1,top+2,8,1);
      box('#d7a16b',left+1,top+3,3,1);
    } else if (role === 'player') {
      box('#edcda1',left+1,top+2,3,1);
      box('#edcda1',right-4,top+2,3,1);
      box(shade,lean,top+3,1,4);
    }
    const hx = Math.round(side * (lateral ? 2 : 1)) + lean, hy = top-6;
    shape(INK,[[hx-4,hy+2],[hx-3,hy],[hx+3,hy],[hx+5,hy+2],[hx+5,hy+5],
      [hx+3,hy+7],[hx-2,hy+7],[hx-4,hy+5]]);
    box(skinShade,hx-3,hy+2,7,4);
    box(back ? '#69585d' : skin,hx-2,hy+3,6,3);
    if (!back) {
      box(skinLight,hx-2,hy+3,4,1);
      box(eyes,hx+side,hy+4,1,1);
      if (!lateral && !side) box(eyes,hx-2,hy+4,1,1);
      if (lateral) box(skin,hx+side*4,hy+4,1,1);
    }
    const headwear = role === 'officer' ? '#274764' : role === 'military' ? '#65785f' :
      ['#443c4b','#64444b','#2d3e52','#7d6559'][variant%4];
    box(headwear,hx-3,hy+1,7,2);
    box(authority ? highlight : '#856965',hx-2,hy+1,4,1);
    if (authority) {
      box(headwear,hx-4,hy+2,9,2);
      box(highlight,hx-2,hy+2,5,1);
      if (!back) box(INK,hx+side*2-2,hy+3,5,1);
    }
    if (pose === 'hurt') box('#ffd097',lean-1,top+1,2,2);
  }, 32, 30, 16, 23);
}

function sprite(context, entry, x, y, scale, opacity = 1) {
  const prior = context.globalAlpha;
  context.globalAlpha *= opacity;
  context.imageSmoothingEnabled = false;
  context.drawImage(entry.canvas, Math.round(x*2)/2 - entry.originX*scale, Math.round(y*2)/2 - entry.originY*scale,
    entry.canvas.width*scale, entry.canvas.height*scale);
  context.globalAlpha = prior;
}
function worldDot(context, color, x, y, size) {
  context.fillStyle = color;
  context.fillRect(Math.round(x-size/2), Math.round(y-size/2), Math.max(1, Math.ceil(size)), Math.max(1, Math.ceil(size)));
}

export function makePixelActors() {
  const hulls = new Map();
  const walkers = new Map();
  const downed = new Map();
  const effects = new Map();
  const cacheEffect = (key, paint) => {
    if (!effects.has(key)) effects.set(key, rotor(stamp(paint)));
    return effects.get(key);
  };
  const lift = vehicle => Math.min(vehicle.z || 0, 420) * .40;

  function groundShadow(context, v, time, reduced) {
    const model = VEHICLES[v.type];
    if (!model) return;
    const shadeKey = 'shade:' + v.type;
    const shape = cacheEffect(shadeKey, (box, polygon) => {
      const color = '#17243c7d';
      if (model.kind === 'plane') {
        polygon(color, [[-22,-8],[-15,-6],[-10,-4],[-4,-18],[1,-20],[7,-4],[19,-2],[22,0],
          [19,2],[7,4],[1,20],[-4,18],[-10,4],[-15,6],[-22,8],[-20,0]]);
        return;
      }
      if (model.kind === 'helicopter' && v.type !== 'tiltrotor') {
        polygon(color, [[-24,-4],[-10,-4],[-8,-9],[9,-9],[18,-3],[18,3],[10,9],
          [-9,8],[-11,4],[-24,4]]);
        box('#18273c4f',-20,-11,38,22);
        return;
      }
      const length = cars[v.type]?.length ?? SPECIAL[v.type].length;
      const breadth = cars[v.type] ? cars[v.type].h : Math.round(length*(SPECIAL[v.type].breadth??.58)/2);
      const a = Math.round(length/2);
      polygon(color,[[-a,-breadth+3],[-a+4,-breadth],[a-4,-breadth],[a,-breadth+3],
        [a,breadth-3],[a-4,breadth],[-a+4,breadth],[-a,breadth-3]]);
      polygon('#101b294f',[[-a+2,-breadth+4],[-a+6,-breadth+1],[a-6,-breadth+1],[a-2,-breadth+4],
        [a-2,breadth-4],[a-6,breadth-1],[-a+6,breadth-1],[-a+2,breadth-4]]);
    });
    const length = cars[v.type]?.length ?? SPECIAL[v.type].length;
    const scale = model.length / length;
    const height = v.z || 0;
    sprite(context, shape(v.angle), v.x+Math.max(1,scale*2)+height*.09, v.y+Math.max(1,scale*2)+height*.045,
      scale*(1+height*.0012), 1-Math.min(.60,height*.0028));
  }

  function vehicle(context, v, time, reduced) {
    const model = VEHICLES[v.type];
    if (!model) return;
    const special = SPECIAL[v.type];
    const length = special?.length ?? cars[v.type].length;
    const scale = model.length / length;
    const angle = v.angle || 0;
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    const variant = v.type === 'sedan' ? idValue(v.id)&1 : 0;
    const key = v.type + variant;
    if (!hulls.has(key)) hulls.set(key, rotor(special ? special.create() : drawCar(v.type,variant)));
    const altitude = v.z || 0;
    const x = v.x, y = v.y - lift(v);
    const online = Boolean(v.driver) && !v.wrecked;
    const opacity = v.wrecked ? .66 : 1;
    const dot = (color, px, py, width) => worldDot(context,color,x+(px*cosine-py*sine)*scale,
      y+(px*sine+py*cosine)*scale,width*scale);
    if (online && altitude < 6 && !reduced && model.kind !== 'tank' && model.kind !== 'mech') {
      const breadth = cars[v.type]?.h ?? 5;
      const half = Math.round(length*.5);
      const beam = cacheEffect('lamp:' + v.type, (box, polygon) => {
        for (const sign of [-1,1]) {
          const tip = Math.round(breadth*.52)*sign;
          polygon('#ffdfa229',[[half-3,tip-1],[half+11,tip-4],[half+12,tip+4],[half-3,tip+1]]);
          polygon('#fff0ae2e',[[half-3,tip-1],[half+5,tip-2],[half+7,tip+2],[half-3,tip+1]]);
        }
      });
      sprite(context, beam(angle),x,y,scale);
    }
    if (model.kind === 'mech') {
      const walk = Math.abs(v.speed) > 14 && !reduced;
      const phase = walk ? [0, 3, 5, 2, 0, -3, -5, -2][Math.floor(time * 15) % 8] : 0;
      const stepKey = 'mechFeet:' + phase;
      if (!effects.has(stepKey)) effects.set(stepKey, rotor(drawMechFeet(phase)));
      sprite(context, effects.get(stepKey)(angle), x, y, scale, opacity);
      if (walk && Math.abs(phase) === 5) dot('#c9ad864b', -16 + phase, phase > 0 ? -12 : 12, 4);
    }
    sprite(context,hulls.get(key)(angle),x,y,scale,opacity);

    if (model.kind === 'helicopter') {
      const rotors = cacheEffect('rotor', (box, polygon, line) => {
        polygon('#a2c4c33a',[[-23,-1],[-18,-4],[18,-4],[24,-1],[19,2],[-18,2]]);
        polygon('#a2c4c33a',[[-2,-23],[1,-18],[1,18],[-2,23],[-4,18],[-4,-18]]);
        line('#a5bfbbd4',-25,0,25,0);
        line('#aec2bd99',-1,-23,-1,23);
        box('#e7c992',-2,-2,4,4);
      });
      const spin = online && !reduced ? Math.floor(time*38)/3 : angle+.3;
      if (v.type === 'tiltrotor') {
        for (const side of [-1, 1]) {
          const off = side * 20 * scale;
          sprite(context, rotors(side * spin), x + 4 * cosine * scale - off * sine,
            y + 4 * sine * scale + off * cosine, scale * .50, opacity);
        }
      } else {
        sprite(context,rotors(spin),x-cosine*2,y-sine*2-1,scale,opacity);
      }
      if (online && !reduced && Math.floor(time*4) % 2 === 0) dot('#ffb296',-21,-2,2.5);
    } else if (model.kind === 'plane' && online) {
      if (reduced || Math.floor(time*3)%2===0) {
        dot('#ffa185',0,-20,2);
        dot('#b5f4d4',0,20,2);
      }
      if (v.type === 'jet' && Math.abs(v.speed) > 121 && !reduced) {
        for (const py of [-3,3]) {
          dot('#ffe5a6',-25,py,2.25);
          dot('#f89a8aa1',-28 - Math.floor(time*16) % 2,py,2.25);
          dot('#c888d554',-31,py,2.25);
        }
      }
    } else if (model.kind === 'bike' && online) {
      const rider = cacheEffect('rider',(box,polygon) => {
        polygon(INK,[[-6,-3],[1,-3],[3,-1],[3,2],[1,4],[-6,4],[-7,2]]);
        box('#78495b',-6,-2,6,5);
        box('#c98a7b',-5,-2,4,1);
        box('#f1be8d',0,-2,4,4);
        box('#ffe1af',1,-2,2,1);
        box('#493c52',2,0,2,1);
      });
      sprite(context,rider(angle),x,y,scale);
    } else if (model.kind === 'ufo') {
      const spots = v.type === 'hover' ? [[-19,-7],[-15,-7],[-19,8],[-15,8],[19,-1]] :
        [[-19,-1],[-15,7],[-7,11],[5,11],[13,8],[18,2],[14,-8],[-15,-8]];
      for (let i=0; i<spots.length; i++) {
        const bright = reduced || (Math.floor(time*13) + i) % 4 === 0;
        const [px,py] = spots[i];
        dot(bright?'#b9ffcd':'#69b5bb',px,py,bright?2.5:1.5);
      }
    }
    if (model.ability === 'turret') {
      if (!effects.has('turret')) effects.set('turret', rotor(drawTurret()));
      const offset = v.type === 'gunship' ? 11 * scale : 0;
      const caliber = v.type === 'tank' ? 1 : v.type === 'apc' ? .76 : .43;
      sprite(context, effects.get('turret')(v.turretAngle ?? angle),
        x + cosine * offset, y + sine * offset, scale * caliber, opacity);
    }
    if (model.ability === 'shockwave') {
      const glow = online && !reduced && Math.floor(time * 8) % 2 === 0;
      dot(glow ? '#d5ffd0' : '#80b4a3', -10, 0, glow ? 4 : 2.5);
    }
    if (model.ability === 'siren') {
      const siren = online && v.sirenUntil > time;
      const phase = Math.floor(time * (siren ? 12 : 5)) % 2;
      const emergency = model.family === 'emergency';
      const colorA = online && !reduced && phase === 0 ? (emergency ? '#fff2c6' : '#d3f0ff') : (emergency ? '#c18b7a' : '#679ec9');
      const colorB = online && !reduced && phase === 1 ? '#ffb298' : '#ad5367';
      const breadth = (cars[v.type]?.h ?? 10)-5;
      const bar = emergency ? 6 : model.kind === 'bike' ? 4 : 1;
      dot(colorA,bar,-breadth, online && phase===0&&!reduced ? 4 : 2.5);
      dot(colorB,bar,breadth, online && phase===1&&!reduced ? 4 : 2.5);
      if (online && !reduced) {
        const halo = phase ? '#f375795e' : emergency ? '#fdb98262' : '#59b8ff62';
        dot(halo,bar,phase?breadth+7:-breadth-7,siren ? 10 : 5);
      }
    }
    if (v.handbrake || v.skid > .33) {
      const radius = (cars[v.type]?.h ?? 4) - 3;
      dot('#ff977d',-length/2+3,radius,2);
      dot('#ff977d',-length/2+3,-radius,2);
    }
    if (v.wrecked) {
      const wreck = cacheEffect('wreck:' + v.type, (box, polygon, line) => {
        const a = Math.round(length*.36), b = cars[v.type]?.h-2 || 5;
        line('#152035',-a,-b,a,b,2);
        line('#293445',-a,b,a,-b,2);
        box('#66666c',-5,-3,10,6);
        box('#ab736a',5,-3,2,2);
      });
      sprite(context,wreck(angle),x,y,scale,.73);
      if (!reduced) dot('#8d99a779', 0, -5 - Math.floor(time*4)%6, 3);
    }
  }

  function person(context, n, time, isPlayer, highlighted, reduced = false) {
    const role = isPlayer ? 'player' : Object.hasOwn(clothes,n.role) ? n.role : 'civilian';
    const variant = isPlayer ? 2 : idValue(n.id) % (role === 'civilian' ? 12 : 4);
    const yaw = n.angle || 0;
    const facing = (Math.round(yaw/TURN*8) + 8) % 8;
    const down = n.hp <= 0 || n.state === 'incapacitated';
    const running = n.running || n.state === 'panic' || n.state === 'pursuit';
    const moving = running || n.walking || (n.goal && n.state !== 'paused' && n.state !== 'calmed');
    const step = reduced ? 0 : Math.floor(time*(running?13:8) + variant%3)%4;
    const pose = down ? 'down' : n.state === 'staggered' ? 'hurt' : moving ? (running?'run':'walk')+step : 'still';
    let current;
    if (down) {
      // Downed bodies retain the hit angle and stay on the surface; the actor's
      // standing frames do not rotate around the feet.
      const code = [role,variant].join(':');
      if (!downed.has(code)) {
        const prone = peopleStamp(role,variant,0,'down');
        const rotated = stamp(() => {});
        const layer = rotated.canvas.getContext('2d');
        layer.drawImage(prone.canvas, CENTER-prone.originX, CENTER-prone.originY);
        downed.set(code,rotor(rotated));
      }
      current = downed.get(code)(n.hitAngle??yaw);
    } else {
      const code = [role,variant,facing,pose].join(':');
      if (!walkers.has(code)) walkers.set(code,peopleStamp(role,variant,facing,pose));
      current = walkers.get(code);
    }
    const x = n.x, y = n.y;
    const scale = isPlayer ? 1 : .94;
    const marker = highlighted ? '#ffe0a489' : isPlayer && !down ? '#dcaf7e79' : '#14273580';
    const ground = cacheEffect('pedestrian:' + marker, (box,shape) => {
      if (marker === '#14273580') {
        shape(marker,[[-7,-1],[-4,-3],[4,-3],[8,0],[7,2],[3,4],[-5,3]]);
      } else {
        shape(marker,[[-8,-3],[-5,-6],[6,-6],[9,-2],[9,2],[5,6],[-6,6],[-9,2]]);
        shape('#142335b9',[[-7,-2],[-4,-5],[5,-5],[8,-2],[8,1],[4,5],[-5,5],[-8,1]]);
      }
    });
    if (!down) sprite(context,ground(0),x,y,scale);
    sprite(context,current,x,y,scale,down ? .89 : 1);
    if (!reduced && !down && (n.state === 'panic' || n.state === 'reporting')) {
      const offset = Math.floor(time*5 + variant)%2;
      worldDot(context,'#f5b777',x,y-25-offset,2);
      worldDot(context,'#eb9b78',x,y-21-offset,1);
    }
  }

  return {vehicle,groundShadow,person};
}
