// Original arcade geography inspired by San Francisco’s bay, hills and districts.
import { footprintBounds, footprintTouchesCircle } from './map-geometry.mjs';
import { districtPlaces as placeDesigns, encounterZones, expandedBlocks, expandedVehicles, neighborhoodStreets, transit } from './city-places.mjs';

const width = 5540;
const height = 3910;
const mapRevision = 5;
const zones = [
  { id: 'fort', name: '断波要塞', title: 'FORT BREAKWATER', x: 3915, y: 70, w: 1465, h: 1370, color: '#f58b70' },
  { id: 'market', name: '海斯谷与市政中心', title: 'HAYES VALLEY & CIVIC CENTER', x: 95, y: 847, w: 2060, h: 1200, color: '#ffb86e' },
  { id: 'foundry', name: '金融区与市场街南区', title: 'FINANCIAL DISTRICT & SOMA', x: 2155, y: 921, w: 1760, h: 1340, color: '#79c5d9' },
  { id: 'tidefront', name: '南湾货运港', title: 'SOUTH BAY FREIGHT', x: 90, y: 2261, w: 5300, h: 1450, color: '#67e0c2' },
  { id: 'heights', name: '太平洋高地', title: 'PACIFIC HEIGHTS', x: 90, y: 65, w: 2065, h: 782, color: '#b3c899' },
  { id: 'foundry-south', name: '东湾工业港', title: 'EAST BAY WORKS', x: 3915, y: 1440, w: 1475, h: 821, color: '#82b6cc' },
  { id: 'marina', name: '西区与米慎街', title: 'WESTERN ADDITION & MISSION', x: 90, y: 2047, w: 2065, h: 214, color: '#84c3b9' },
  { id: 'exchange', name: '北滩与电报山', title: 'NORTH BEACH & TELEGRAPH HILL', x: 2155, y: 65, w: 1760, h: 856, color: '#c29bd4' },
];
const militaryZone = zones[0];
const fortEntry = { x: militaryZone.x, y: 1070 };

const bridges = [
  { id: 'golden-gate', name: '金门大桥', points: [[650, 565], [610, 58]], width: 52, towers: [0.28, 0.78] },
  { id: 'bay-bridge', name: '港湾桥', points: [[3370, 1440], [4120, 1338]], width: 58, towers: [0.35, 0.72] },
];
const piers = [{ id: 'pier-39', points: [[2300, 542], [2370, 396]], width: 88 }];
const waterfront = [[2035,550],[2300,542],[2480,579],[2660,641],[2865,748],
  [3043,900],[3204,1080],[3380,1220],[3485,1360],[3540,1520],[3590,1720],[3650,1880]];
const westBank = [[0,195],[410,210],[800,163],[1200,123],[1690,142],[2110,172],[2510,218],[2910,263],[3390,292],[3910,390]];
const eastBank = [[0,5406],[420,5383],[860,5404],[1250,5364],[1690,5312],[2140,5240],[2490,5246],[2850,5276],[3230,5264],[3550,5155],[3910,5000]];
const southBank = [[0,3340],[390,3410],[620,3550],[1060,3595],[1430,3496],[1730,3370],[1990,3368],
  [2290,3450],[2590,3574],[2910,3655],[3230,3567],[3560,3510],[3900,3520],[4250,3600],[4560,3635],[4810,3555],[5200,3470],[5540,3440]];
const northBank = [[0,540],[420,488],[690,478],[920,432],[1280,366],[1610,378],[1900,410],[2200,417],[2390,455]];
const inletWest = [[0,1220],[370,1560],[480,2440],[545,2585],[640,2820],[700,2915],[830,3090],[905,3185],
  [979,3453],[1090,3490],[1170,3510],[1270,3620],[1350,3690],[1450,3730],[1580,3760],[1700,3770],
  [1860,3880],[2070,3900],[2220,3970]];
const inletEast = [[0,3890],[500,3870],[900,3820],[1160,3830],[1490,3910],[1760,4000],[2040,4100],[2150,4065],[2220,3970]];
const pierApron = { x: 2247, y: 392, w: 192, h: 88 };

function alongShore(loc, bank) {
  const index = bank.findIndex((point, i) => i > 0 && loc <= point[0]);
  if (index === -1) return bank.at(-1)[1];
  const [a, b] = [bank[index - 1], bank[index]];
  return a[1] + (b[1] - a[1]) * (loc - a[0]) / (b[0] - a[0]);
}

const harborMouth = [
  [0, 0], [456, 0], [469, 78], [500, 144], [544, 194], [612, 210], [677, 198],
  [734, 162], [778, 96], [806, 0], [inletEast[0][1], 0],
  ...inletEast.map(([y,x]) => [x,y]),
  ...inletWest.filter(([y]) => y >= 480).reverse().map(([y,x]) => [x,y]),
  ...northBank.slice().reverse(), [0, 0],
];
const shorelines = [
  [[0, 0], ...westBank.map(([y, x]) => [x, y]), [0, height]],
  [[width, 0], ...eastBank.map(([y, x]) => [x, y]), [width, height]],
  [[0, height], ...southBank, [width, height]],
  harborMouth,
];
function intervalsAtY(polygon, y) {
  const edges = [];
  for (let i = 0; i < polygon.length; i++) {
    const [ax,ay] = polygon[i], [bx,by] = polygon[(i + 1) % polygon.length];
    if ((ay > y) !== (by > y)) edges.push(ax + (y - ay) * (bx - ax) / (by - ay));
  }
  edges.sort((a,b) => a - b);
  const intervals = [];
  for (let i = 0; i < edges.length; i += 2) intervals.push([edges[i],edges[i + 1]]);
  return intervals;
}

function removeInterval(intervals, gap) {
  const [left, right] = gap;
  return intervals.flatMap(([from,to]) => {
    if (right <= from || left >= to) return [[from,to]];
    return [[from,Math.max(from,left)], [Math.min(to,right),to]].filter(([x,x2]) => x2 - x > 0.1);
  });
}

function shoreRoadOpenings(points, y, clearance) {
  const openings = [];
  for (let i = 1; i < points.length; i++) {
    const [ax,ay] = points[i - 1], [bx,by] = points[i];
    if (y < Math.min(ay,by) - clearance || y > Math.max(ay,by) + clearance) continue;
    const length = Math.hypot(bx - ax,by - ay);
    if (length < 0.01) continue;
    const nx = (ay - by) * clearance / length, ny = (bx - ax) * clearance / length;
    const surface = [[ax + nx,ay + ny],[bx + nx,by + ny],[bx - nx,by - ny],[ax - nx,ay - ny]];
    openings.push(...intervalsAtY(surface, y));
    for (const [x,centerY] of [[ax,ay],[bx,by]]) {
      const distance = Math.abs(y - centerY);
      if (distance < clearance) {
        const half = Math.sqrt(clearance * clearance - distance * distance);
        openings.push([x - half,x + half]);
      }
    }
  }
  return openings;
}
const water = [], inletWater = [];
for (let y = 0; y < height; y += 32) {
  const h = Math.min(height - y, 32);
  const west = Math.max(alongShore(y, westBank), alongShore(y + h, westBank));
  const east = Math.min(alongShore(y, eastBank), alongShore(y + h, eastBank));
  water.push({ x: 0, y, w: west, h }, { x: east, y, w: width - east, h });
}
for (let y = 0; y < 2220; y += 12) {
  const h = Math.min(2220 - y, 12), middle = y + h / 2;
  let intervals = intervalsAtY(harborMouth, middle);
  for (const bridge of [...bridges, ...piers]) {
    for (const opening of shoreRoadOpenings(bridge.points, middle, bridge.width / 2 + 7)) intervals = removeInterval(intervals, opening);
  }
  for (const opening of shoreRoadOpenings(waterfront, middle, 39)) intervals = removeInterval(intervals, opening);
  if (middle >= pierApron.y && middle <= pierApron.y + pierApron.h) {
    intervals = removeInterval(intervals, [pierApron.x,pierApron.x + pierApron.w]);
  }
  for (const [x,right] of intervals) inletWater.push({ x, y, w: right - x, h });
}
water.push(...inletWater);
for (let x = 0; x < width; x += 36) {
  const w = Math.min(width - x, 36);
  const y = Math.min(alongShore(x, southBank), alongShore(x + w, southBank));
  water.push({ x, y, w, h: height - y });
}
function waterAt(x, y, radius) {
  return water.some(rect => {
    if (y < rect.y - radius || y > rect.y + rect.h + radius) return false;
    const dx = x - Math.max(rect.x, Math.min(x, rect.x + rect.w));
    const dy = y - Math.max(rect.y, Math.min(y, rect.y + rect.h));
    return dx * dx + dy * dy < radius * radius;
  });
}

const junctions = {
  ridgeWest: [308, 616], ridgePark: [746, 567], ridgeVillage: [1300, 470], ridgeBend: [1715, 421],
  northStation: [2159, 516], freightHill: [2685, 576], northWorks: [3170, 630], courtNorth: [3575, 699],
  ridgeLanes: [1040, 806], stationSouth: [2060, 859], viaduct: [2574, 980], ironNorth: [3325, 1056],
  westArch: [326, 1130], woodWay: [617, 1313], redBridge: [902, 1360], lantern: [1035, 1337],
  artSquare: [1380, 1211], broadcast: [1635, 1149], theatre: [1975, 1210], tramBend: [2275, 1318],
  roundWest: [2675, 1510], roundNorth: [2758, 1459], roundEast: [2854, 1518], roundSouth: [2802, 1600],
  foundryEast: [3280, 1579], fortRoad: [3710, 1510], hangarApproach: [4055, 1553],
  tideInterchange: [4430, 1705], marineHall: [4930, 1770], eastBluff: [5195, 1621],
  marketQuay: [531, 1770], garageRoad: [1175, 1478], shopLane: [1379, 1549], filmSide: [1625, 1638],
  theatreBack: [1940, 1633], tramDepot: [2280, 1816], foundryTrial: [2790, 1940], pressWorks: [3285, 2025],
  checkpoint: [3735, 2022], southWorks: [4200, 2110], coastalLoop: [4800, 2160], lighthouseTour: [5120, 2225],
  westCustoms: [382, 2350], amberPark: [863, 2304], fishMarket: [1380, 2250], ferryRise: [1879, 2215],
  steelBank: [2320, 2315], coldStorage: [2715, 2495], basinTurn: [3160, 2590], dryDock: [3750, 2570],
  dockRail: [4240, 2600], tidePark: [4640, 2650], eastPier: [5115, 2680],
  bayWest: [530, 2875], bayPark: [1120, 2945], kayakShops: [1620, 2885], ferryHall: [2040, 2850],
  cargoGate: [2575, 3040], cargoEast: [3100, 3140], salvage: [3600, 3106], seaWall: [4150, 3205],
  researchYard: [4780, 3265], southLighthouse: [5030, 3060],
  westGate: [3890, 1070], fortWest: [4000, 1070], fortMid: [4270, 1070], fortDepot: [4490, 1090],
  westGateSouth: [4160, 1440], eastGateSouth: [5290, 1440], eastFort: [5290, 1100],
  fortStores: [4190, 674], fortHq: [4215, 315], baseTop: [4460, 350], fixWingSouth: [4900, 1260],
};
const mappedRoads = [];
const roadWidth = { arterial: 74, avenue: 58, street: 46, service: 34, quay: 60, base: 52, rotary: 48 };
const authoredDecks = new Set(bridges.map(bridge => bridge.id));

function route(kind, name, ...waypoints) {
  return addRoute(kind, name, roadWidth[kind], '', waypoints);
}
function addRoute(kind, name, width, source, waypoints) {
  const points = waypoints.map(point => Array.isArray(point) ? point : junctions[point]);
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1], end = points[i];
    const grade = Number(authoredDecks.has(source));
    mappedRoads.push({ start, end, width, kind, name, source: source || name, grade, splits: [0, 1] });
  }
}

function roundedBends(points) {
  const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return [points[0], ...points.slice(1,-1).flatMap((point,i) => {
    const entry = blend(point,points[i],0.27);
    const exit = blend(point,points[i + 2],0.27);
    return [entry, blend(blend(entry,point,0.5),blend(point,exit,0.5),0.5), exit];
  }), points.at(-1)];
}

addRoute('arterial', '市场大道', 74, 'MARKET', ['westArch', [441, 1208], 'woodWay', [754, 1352], 'redBridge',
  [1110, 1360], [1370, 1360], [1620, 1360], [1880, 1360], [2150, 1360], [2350, 1390],
  [2490, 1447], 'roundWest']);
route('rotary', '铸轨环岛', 'roundWest', [2691, 1471], 'roundNorth', [2812, 1467], 'roundEast',
  [2847, 1560], 'roundSouth', [2727, 1592], [2691, 1568], 'roundWest');
route('arterial', '东湾大道', 'roundEast', [3035, 1544], 'foundryEast', [3495, 1535], 'fortRoad',
  [3860, 1519], 'hangarApproach', [4230, 1609], 'tideInterchange', [4620, 1764], 'marineHall',
  [5080, 1701], 'eastBluff');
route('avenue', '白鹭山径', 'ridgeWest', [431, 553], [582, 537], 'ridgePark', [868, 571], [1010, 535],
  [1165, 493], 'ridgeVillage', [1500, 480], [1770, 490], [1980, 516], [2035, 550]);
route('street', '北山支路', 'ridgeWest', [215, 949], [260, 1032], 'westArch', [257, 1322], [250, 1540],
  [362, 1674], 'marketQuay');
route('avenue', '鹭桥路', 'ridgePark', [822, 685], [895, 820], [975, 920], [1110, 1000],
  [1110, 1360], [1110, 1630], [1220, 1730], [1370, 1840], 'fishMarket', [1480, 2570], 'kayakShops');
route('street', '戏院路', 'ridgeVillage', [1370, 670], [1370, 850], [1370, 1070], [1370, 1360],
  [1370, 1630], [1370, 1840], [1660, 1980], 'ferryRise', [1998, 2500], 'ferryHall');
route('avenue', '站前路', [2035, 550], [2150, 700], [2150, 850], [2150, 1070], [2150, 1360],
  [2150, 1630], [2150, 1840], [2200, 2100], 'steelBank');
route('street', '仓铁路', [2660, 641], [2560, 775], [2520, 890], [2520, 1070],
  [2490, 1220], [2490, 1447], [2490, 1630], [2490, 1840], [2400, 2080], 'steelBank', [2435, 2670], 'cargoGate');
route('avenue', '锅炉厂道', [3043, 900], [3100, 1050], [3100, 1250], [3150, 1440], 'foundryEast',
  'pressWorks', [3307, 2380], 'basinTurn', [3110, 2900], 'cargoEast');
route('street', '西哨道路', 'hangarApproach', [3923, 1451], [3862, 1340], [3855, 1190], 'westGate', 'fortWest');
route('street', '西哨外环', 'fortRoad', [3670, 1720], 'checkpoint', 'dryDock', 'salvage');
route('street', '旧市机巷', [900, 1360], [900, 1500], [980, 1540], [1110, 1540], [1210, 1580], [1370, 1630]);
route('street', '渡口旧路', 'woodWay', [648, 1493], [585, 1612], 'marketQuay', [727, 1920], [808, 2072], 'amberPark');
route('street', '琥珀西街', 'marketQuay', [760, 1768], [920, 1790], [1030, 1735], [1110, 1630]);
route('service', '灯市停车场入口', [1030, 1735], [1010, 1840], [1005, 1940], [1005, 2070], [955, 2125]);
route('street', '灯市联络街', [1005, 2070], [1220, 2070], [1490, 2080], [1660, 1980],
  [1880, 1840], [2150, 1840], [2490, 1840], [2740, 1900], 'foundryTrial');
route('street', '报馆横街', [1110, 1630], [1370, 1630], [1620, 1630], [1880, 1630], [2150, 1630], [2490, 1630], 'roundSouth');
route('avenue', '西湾观景路', 'marketQuay', [448, 1910], [337, 2140], 'westCustoms', [409, 2610], 'bayWest');
route('avenue', '潮汐沿江路', 'westCustoms', [642, 2323], 'amberPark', [1080, 2245], 'fishMarket',
  [1580, 2192], 'ferryRise', [2090, 2220], 'steelBank', [2560, 2400], 'coldStorage',
  [2900, 2556], 'basinTurn', [3480, 2580], 'dryDock', [3980, 2580], 'dockRail',
  'tidePark', 'eastPier');
route('quay', '海风栈道公路', 'bayWest', [840, 2931], 'bayPark', [1400, 2907], 'kayakShops',
  [1840, 2857], 'ferryHall', [2290, 2914], 'cargoGate', [2820, 3111], 'cargoEast', 'salvage',
  [3880, 3156], 'seaWall', [4440, 3270], 'researchYard', [4930, 3160], 'southLighthouse');
route('street', '鲸湾泊车区', 'bayPark', [1085, 3200], [1017, 3269], [748, 3288], [680, 3220], [670, 2904]);
route('street', '琥珀堤道', 'amberPark', [904, 2530], [1010, 2730], 'bayPark');
route('quay', '东岸海景线', 'eastBluff', [5215, 1860], [5155, 1990], 'lighthouseTour', [5108, 2420],
  'eastPier', [5105, 2895], 'southLighthouse');
route('avenue', '工业货运线', 'tideInterchange', 'southWorks', 'dockRail', [4205, 2850], 'seaWall');
route('street', '东港支路', 'marineHall', [4854, 1920], 'coastalLoop', 'tidePark', [4530, 2900], [4620, 3120], 'researchYard');
route('street', '造船厂货线', 'checkpoint', 'southWorks', 'coastalLoop', 'lighthouseTour');
route('avenue', '铸轨厂赛道', 'roundSouth', [2814, 1755], 'foundryTrial', 'pressWorks', 'checkpoint');
route('avenue', '铸轨厂南段', 'foundryTrial', [2780, 2190], 'coldStorage');
route('base', '断波军用道路', 'fortWest', 'fortMid', 'fortDepot', [4710, 1155], 'fixWingSouth',
  [5140, 1225], 'eastFort', 'eastGateSouth', [5260, 1530], 'eastBluff');
route('base', '机库联络路', 'hangarApproach', 'westGateSouth', [4165, 1270], 'fortMid', [4180, 895],
  'fortStores', 'fortHq', 'baseTop', [4480, 570], [4521, 822], 'fortDepot');
route('service', '军用西侧通道', 'westGate', [3900, 880], [3920, 667], [3975, 428], [4040, 255], 'fortHq');
route('base', '航空北环路', 'baseTop', [4560, 155], [4835, 117], [5162, 134], [5310, 245], [5300, 527],
  [5265, 810], 'eastFort');
route('service', '观测站道', 'seaWall', [4228, 3378], [4450, 3450], [4730, 3485], 'researchYard');
route('street', '沿海坡道', 'ridgeLanes', [747, 862], [528, 939], [391, 1038], 'westArch');
// A compact controlled grid meets the angled Market corridor and curved waterfront.
route('street', '石阶街', [895, 820], [1110, 850], [1370, 850], [1620, 850], [1880, 850], [2150, 850], [2410, 850], [2560, 775]);
route('avenue', '电车街', [1110, 1070], [1370, 1070], [1620, 1070], [1880, 1070], [2150, 1070], [2520, 1070], [2790, 1030], [3043, 900]);
route('street', '山脊街', [1110, 850], [1110, 1000], [1110, 1070]);
route('street', '松巷', [1620, 850], [1620, 1070], [1620, 1360], [1620, 1630], [1660, 1980]);
route('street', '北滩街', [1880, 850], [1880, 1070], [1880, 1360], [1880, 1630], [1880, 1840]);
route('street', '码头坡道', [2300, 542], [2370, 680], [2410, 850]);
route('street', '塔丘路', [2865, 748], [2790, 850], [2790, 1030]);
route('street', '钟楼前街', [3204, 1080], [3100, 1050], [2790, 1030]);
route('street', '广场西街', [3100, 1250], [2820, 1250], [2490, 1220]);
route('street', '广场东街', [3380, 1220], [3370, 1330], [3370, 1440], 'foundryEast');
route('street', '渔市街', [3590, 1720], [3520, 1825], [3340, 1920], 'pressWorks');
addRoute('quay', '环湾滨水道', 60, 'WATERFRONT', waterfront);
addRoute('switchback', '九曲坡', 38, 'SWITCHBACK', roundedBends([
  [1620, 850],[1620, 790],[1670, 758],[1725, 760],[1750, 728],[1720, 695],
  [1660, 702],[1632, 674],[1681, 638],[1744, 641],[1770, 600],[1770, 490],
]));
addRoute('service', '西桥景观道', 38, 'BRIDGE APPROACH', ['ridgePark', bridges[0].points[0]]);
addRoute('service', '东桥入口', 42, 'BRIDGE APPROACH', [bridges[1].points[1], [4160, 1404], 'westGateSouth']);
for (const bridge of bridges) addRoute('arterial', bridge.name, bridge.width, bridge.id, bridge.points);
addRoute('service', '半岛观景回车道', 38, 'MARIN LANDING', [bridges[0].points[1], [558, 58], [546, 100],
  [583, 135], [635, 144], [679, 111], [673, 61], bridges[0].points[1]]);
addRoute('service', '39 号码头步车道', 38, 'PIER 39', piers[0].points);
for (const [kind, name, ...points] of neighborhoodStreets) route(kind, name, ...points);

function cross(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

// A grade-separated deck meets surface travel at its ramps.
function splitCrossings() {
  for (let i = 0; i < mappedRoads.length; i++) {
    const a = mappedRoads[i];
    const ax = a.end[0] - a.start[0], ay = a.end[1] - a.start[1];
    for (let j = i + 1; j < mappedRoads.length; j++) {
      const b = mappedRoads[j];
      const bx = b.end[0] - b.start[0], by = b.end[1] - b.start[1];
      const ox = b.start[0] - a.start[0], oy = b.start[1] - a.start[1];
      const denominator = cross(ax, ay, bx, by);
      if (Math.abs(denominator) < 0.001) continue;
      const t = cross(ox, oy, bx, by) / denominator;
      const u = cross(ox, oy, ax, ay) / denominator;
      if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) continue;
      const interior = position => position > 1e-8 && position < 1 - 1e-8;
      if ((a.grade && interior(t)) || (b.grade && interior(u))) continue;
      if (interior(t)) a.splits.push(t);
      if (interior(u)) b.splits.push(u);
    }
  }
}
splitCrossings();

const nodes = new Map();
const roads = [];
function roadNode(x, y, key, grade = 0) {
  const round = n => Math.round(n * 1000) / 1000;
  x = round(x);
  y = round(y);
  const id = key ?? `road-${x}-${y}`;
  if (nodes.has(id)) return nodes.get(id);
  if (!key) {
    const close = [...nodes.values()].find(node =>
      !node.surveyed && Math.abs(x - node.x) < 3 && Math.abs(y - node.y) < 3);
    if (close) return close;
  }
  const node = { id, x, y, grade, surveyed: Boolean(key), links: [] };
  nodes.set(id, node);
  return node;
}

function registerLink(from, to, segment) {
  if (from === to || from.links.includes(to.id)) return;
  from.links.push(to.id);
  to.links.push(from.id);
  const axis = Math.abs(to.x - from.x) < 0.01 ? 'y' : Math.abs(to.y - from.y) < 0.01 ? 'x' : 'diagonal';
  roads.push({
    from: from.id, to: to.id, x: from.x, y: from.y, x2: to.x, y2: to.y, axis,
    width: segment.width, kind: segment.kind, name: segment.name, source: segment.source,
    grade: segment.grade ?? 0, surveyed: Boolean(segment.surveyed), cnn: segment.cnn ?? null,
    oneway: ['F', 'T'].includes(segment.oneway) ? segment.oneway : 'B',
  });
}

function registerSegment(segment, first, last) {
  const [x, y] = segment.start;
  const dx = segment.end[0] - x, dy = segment.end[1] - y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * (last - first) / 8));
  for (let i = 0; i <= steps; i++) {
    const t = first + (last - first) * i / steps;
    if (waterAt(x + dx * t, y + dy * t, segment.grade ? 9 : 17)) return;
  }
  const from = roadNode(x + dx * first, y + dy * first);
  const to = roadNode(x + dx * last, y + dy * last);
  registerLink(from, to, segment);
}
for (const segment of mappedRoads) {
  const divisions = segment.splits.sort((a, b) => a - b);
  for (let i = 1; i < divisions.length; i++) registerSegment(segment, divisions[i - 1], divisions[i]);
}

const connectedIds = new Set();
const streetStart = [...nodes.values()].reduce((nearest, node) =>
  !nearest || Math.hypot(node.x - junctions.garageRoad[0], node.y - junctions.garageRoad[1]) <
  Math.hypot(nearest.x - junctions.garageRoad[0], nearest.y - junctions.garageRoad[1]) ? node : nearest, null);
const reachable = [streetStart];
while (reachable.length) {
  const node = reachable.pop();
  if (!node || connectedIds.has(node.id)) continue;
  connectedIds.add(node.id);
  for (const id of node.links) reachable.push(nodes.get(id));
}
const roadNodes = [...nodes.values()].filter(node => connectedIds.has(node.id))
  .map(road => ({ ...road, isJunction: road.links.length >= 3 }));
const connectedRoads = roads.filter(road => connectedIds.has(road.from));

const parking = [
  { id: 'market-parking', x: 556, y: 2372, w: 280, h: 260, style: 'asphalt' },
  { x: 1052, y: 2110, w: 236, h: 100, style: 'asphalt' },
  { x: 950, y: 1408, w: 107, h: 73, style: 'pavers' },
  { x: 1404, y: 1665, w: 157, h: 80, style: 'asphalt' },
  { x: 668, y: 1520, w: 94, h: 125, style: 'pavers' },
  { x: 1688, y: 1204, w: 153, h: 110, style: 'asphalt' },
  { x: 2858, y: 1700, w: 246, h: 146, style: 'asphalt' },
  { x: 3390, y: 2080, w: 258, h: 162, style: 'freight' },
  { x: 1132, y: 3079, w: 206, h: 152, style: 'pavers' },
  { x: 2510, y: 3180, w: 332, h: 180, style: 'freight' },
  { x: 3970, y: 880, w: 162, h: 138, style: 'asphalt' },
  { x: 4350, y: 1240, w: 264, h: 161, style: 'asphalt' },
  { x: 5010, y: 918, w: 171, h: 170, style: 'asphalt' },
  { x: 4721, y: 3024, w: 122, h: 145, style: 'freight' },
  { x: 3353, y: 1006, w: 100, h: 105, style: 'pavers', theme: 'ferryMarket' },
];
const parks = [
  { x: 862, y: 986, w: 153, h: 198, style: 'formal' },
  { x: 799, y: 1571, w: 194, h: 143, style: 'formal' },
  { x: 1146, y: 1164, w: 120, h: 98, style: 'pocket' },
  { x: 1655, y: 1414, w: 126, h: 150, style: 'pocket' },
  { x: 2881, y: 1281, w: 188, h: 102, style: 'formal' },
  { x: 1559, y: 2418, w: 238, h: 238, style: 'eco' },
  { x: 4736, y: 2718, w: 296, h: 221, style: 'eco' },
  { x: 341, y: 663, w: 250, h: 222, style: 'eco' },
  { x: 2836, y: 839, w: 71, h: 68, style: 'eco' },
  { x: 3499, y: 1245, w: 78, h: 68, style: 'formal' },
  { x: 829, y: 1829, w: 56, h: 204, style: 'formal' },
  { x: 2594, y: 781, w: 102, h: 118, style: 'eco' },
];
const courtyards = [
  { x: 2115, y: 2515, w: 235, h: 130, style: 'court' },
  { x: 4557, y: 3308, w: 162, h: 100, style: 'ufo' },
  { x: 1149, y: 1450, w: 90, h: 70, style: 'court' },
];
const promenades = [
  { points: [[1887,453],[2140,467],[2360,492],[2520,533],[2810,667],[3060,864],[3280,945],
    [3385,981],[3470,1100],[3500,1200],[3594,1321],[3652,1486]], width: 31 },
  { points: [[322,1975],[270,2130],[293,2410],[349,2670],[486,3000],[600,3090]], width: 32 },
  { points: [[610,3350],[775,3370],[1020,3415],[1320,3360],[1530,3310],[1820,3220],[2050,3230],[2290,3270]], width: 44 },
  { points: [[3435,3365],[3670,3361],[3900,3406],[4180,3460],[4440,3540],[4720,3480]], width: 36 },
  { points: [[5240,1745],[5185,1950],[5173,2195],[5175,2470],[5190,2680],[5210,2950]], width: 26 },
];
const runway = { x: 4785, y: 260, w: 184, h: 881, angle: Math.PI / 2 };
const helipad = { x: 4599, y: 923, radius: 69 };
const gates = [
  { id: 'fort-yard', x: 4114, y: 1436, w: 97, h: 13 },
  { id: 'fort-quay', x: 5241, y: 1436, w: 98, h: 13 },
];

const buildingData = [
  [1224, 880, 151, 122, 51, 'civic', '玻璃纪念馆', 'glass'],
  [1260, 1370, 54, 65, 24, 'market', '大轮车房', 'flat'],
  [1444, 1430, 99, 62, 31, 'market', '华灯照相', 'gable'],
  [1448, 1348, 91, 58, 53, 'tower', '琥珀大厦', 'glass'],
  [813, 1115, 108, 116, 37, 'civic', '灯市公馆', 'courtyard'],
  [663, 1062, 131, 122, 27, 'market', '南门花市', 'flat'],
  [885, 1815, 142, 101, 33, 'market', '常青旅社', 'gable'],
  [936, 1927, 91, 91, 24, 'market', '鹭桥茶社', 'gable'],
  [1503, 1780, 99, 105, 26, 'residential', '行舟公寓', 'gable'],
  [1720, 1406, 118, 131, 31, 'civic', '荣华剧院', 'flat'],
  [1725, 975, 140, 99, 51, 'tower', '北站商厦', 'glass'],
  [1790, 1771, 151, 122, 45, 'civic', '中央邮局', 'courtyard'],
  [2812, 1235, 105, 96, 29, 'industrial', '调车站', 'flat'],
  [3045, 1685, 167, 128, 36, 'industrial', '星炉车间', 'sawtooth'],
  [3350, 1728, 275, 144, 44, 'industrial', '铸轨总厂', 'sawtooth'],
  [3510, 2259, 153, 128, 32, 'industrial', '东湾冷库', 'hangar'],
  [2875, 2755, 164, 137, 34, 'dock', '钢桥吊装', 'hangar'],
  [3987, 581, 138, 91, 29, 'fort', '断波调度站', 'flat'],
  [4300, 585, 119, 198, 41, 'fort', '军需库', 'hangar'],
  [4541, 366, 150, 170, 37, 'fort', '鹰巢机库', 'hangar'],
  [5000, 478, 179, 140, 38, 'fort', '塔台总站', 'flat'],
  [5016, 716, 166, 116, 30, 'fort', '固定翼维护', 'hangar'],
  [4315, 901, 120, 87, 26, 'fort', '西门卫所', 'flat'],
  [4580, 739, 99, 113, 27, 'fort', '飞行勤务', 'hangar'],
  [4800, 2922, 154, 108, 41, 'civic', '海湾天文馆', 'courtyard'],
  [4278, 2991, 211, 90, 27, 'dock', '浪桥冷藏', 'sawtooth'],
  [1762, 3032, 145, 101, 33, 'dock', '白潮水产', 'gable'],
  [1450, 3092, 169, 106, 36, 'dock', '渔灯大楼', 'courtyard'],
  [1928, 3005, 153, 128, 52, 'tower', '远港渡轮楼', 'glass'],
  [721, 2480, 117, 105, 36, 'civic', '滨江展馆', 'flat'],
];
const buildings = [];
const coastalClearance = (x, y, margin) =>
  x > alongShore(y, westBank) + margin && x < alongShore(y, eastBank) - margin &&
  y < alongShore(x, southBank) - margin && !waterAt(x, y, margin);
const overlaps = (a, b, pad = 0) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

function segmentIntersectsBox(road, box, gap) {
  let near = 0, far = 1;
  for (const [start, delta, min, max] of [
    [road.x, road.x2 - road.x, box.x - gap, box.x + box.w + gap],
    [road.y, road.y2 - road.y, box.y - gap, box.y + box.h + gap],
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (start < min || start > max) return false;
      continue;
    }
    const a = (min - start) / delta, b = (max - start) / delta;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return false;
  }
  return true;
}

// Measure lane clearance from each corner and projected endpoint, preserving diagonal frontages.
function roadTouchesLot(road, lot, clearance) {
  if (!segmentIntersectsBox(road, lot, clearance)) return false;
  if (segmentIntersectsBox(road, lot, 0)) return true;
  const right = lot.x + lot.w, bottom = lot.y + lot.h;
  const dx = road.x2 - road.x, dy = road.y2 - road.y;
  const squaredLength = dx * dx + dy * dy;
  const limit = clearance * clearance;
  for (const [x, y] of [[road.x,road.y],[road.x2,road.y2]]) {
    const gx = x - Math.max(lot.x, Math.min(right, x));
    const gy = y - Math.max(lot.y, Math.min(bottom, y));
    if (gx * gx + gy * gy < limit) return true;
  }
  for (const [x, y] of [[lot.x,lot.y],[right,lot.y],[right,bottom],[lot.x,bottom]]) {
    const t = Math.max(0, Math.min(1, ((x - road.x) * dx + (y - road.y) * dy) / squaredLength));
    const gx = x - road.x - dx * t, gy = y - road.y - dy * t;
    if (gx * gx + gy * gy < limit) return true;
  }
  return false;
}

const roadClear = (lot, margin) => connectedRoads.every(
  road => !roadTouchesLot(road, lot, road.width / 2 + margin));
const cornersOf = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const districtPlaces = placeDesigns.filter(place =>
  cornersOf(place).every(([x, y]) => coastalClearance(x, y, 6)) && roadClear(place, 5));

const playerSpawn = { x: 990, y: 1422 };
const landmarks = [
  { id: 'garage', name: '大轮车房', x: 1033, y: 1470 },
  { id: 'armory', name: '旧金山军械店', x: 1053, y: 1376 },
  { id: 'cache', name: '浪桥补给箱', x: 1930, y: 2875 },
  { id: 'arena', name: '浪桥挑战点', x: 2304, y: 2474 },
  { id: 'checkpoint', name: '路桥检查点', x: 3735, y: 2062 },
  { id: 'fort', name: '断波要塞', x: 4076, y: 1085 },
];
const landmarkSites = [
  { id: 'ferry-building', name: '渡轮钟楼', title: 'FERRY TERMINAL', x: 3297, y: 1006, kind: 'landmark' },
  { id: 'coit-tower', name: '科伊特观景塔', title: 'COIT LOOKOUT', x: 2671, y: 810, kind: 'landmark' },
  { id: 'transamerica-pyramid', name: '泛美金字塔', title: 'TRANSAMERICA PYRAMID', x: 2870, y: 1122, kind: 'landmark' },
  { id: 'pier-39', name: '39 号码头', title: 'PIER 39', x: 2354, y: 429, kind: 'pier' },
  { id: 'painted-ladies', name: '彩绘女士', title: 'PAINTED LADIES', x: 913, y: 1946, kind: 'landmark' },
  { id: 'golden-gate', name: '金门大桥', title: 'GOLDEN GATE BRIDGE', x: 630, y: 317, kind: 'bridge' },
  { id: 'bay-bridge', name: '海湾大桥', title: 'BAY BRIDGE', x: 3900, y: 1330, kind: 'bridge' },
  { id: 'marin-overlook', name: '马林观景台', title: 'MARIN OVERLOOK', x: 660, y: 26, kind: 'landmark' },
  { id: 'starter-equipment', name: '军械店 · 动力装备', title: 'ARMORY & POWER GEAR', x: 1053, y: 1376, kind: 'shop' },
  { id: 'fort-west-staging', name: '西翼装备库', title: 'WEST DEPOT', x: 4051, y: 960, kind: 'exhibit' },
  { id: 'fort-runway', name: '飞行坪与跑道', title: 'FLIGHT LINE', x: 4877, y: 730, kind: 'exhibit' },
  ...transit.stops.map(({ id, name, x, y }) => ({ id, name, x, y, title: 'BREAKWATER EXPRESS', kind: 'transit' })),
];
const sfLandmarkBuildings = [
  { x: 3250, y: 982, w: 94, h: 48, height: 47, style: 'civic', name: '渡轮钟楼', variant: 'flat', landmarkModel: 'ferry' },
  { x: 2648, y: 787, w: 46, h: 46, height: 41, style: 'civic', name: '科伊特观景塔', variant: 'flat', landmarkModel: 'coit' },
  { x: 2838, y: 1095, w: 64, h: 54, height: 124, style: 'tower', name: '泛美金字塔', variant: 'glass', landmarkModel: 'pyramid' },
  ...Array.from({length: 6}, (_, i) => ({
    x: 892, y: 1832 + i * 37, w: 34, h: 32, height: 34 + i % 3 * 3, style: 'residential',
    name: i === 3 ? '彩绘女士' : '', variant: 'gable', landmarkModel: 'paintedLady', landmarkVariant: i,
  })),
];
const vehicleSpawns = [
  { type: 'bike', x: 974, y: 1411, angle: 0.79 },
  { type: 'sedan', x: 1016, y: 1399, angle: 0.68 },
  { type: 'sport', x: 1490, y: 1655, angle: -0.11 },
  { type: 'van', x: 1940, y: 2810, angle: -0.13 },
  { type: 'cruiser', x: 2780, y: 1685, angle: 1.42 },
  { type: 'suv', x: 3804, y: 2058, angle: 0.25 },
  { type: 'carrier', x: 4098, y: 961, angle: 1.51 },
  { type: 'tank', x: 4424, y: 1268, angle: 0.22 },
  { type: 'helicopter', x: helipad.x, y: helipad.y, angle: 0 },
  { type: 'plane', x: runway.x + runway.w / 2, y: runway.y + 92, angle: runway.angle },
  { type: 'ufo', x: 4638, y: 3358, angle: 0 },
  { type: 'bike', x: 1723, y: 1208, angle: -0.16 },
  { type: 'sedan', x: 908, y: 1330, angle: 3.07 },
  { type: 'van', x: 2288, y: 1783, angle: 1.55 },
  { type: 'sport', x: 1290, y: 1632, angle: -0.11 },
  { type: 'sedan', x: 2710, y: 1710, angle: 0.03 },
  { type: 'cruiser', x: 3686, y: 2069, angle: 1.28 },
  { type: 'bike', x: 1041, y: 3050, angle: 1.25 },
  ...expandedVehicles,
];
const npcData = [
  ['civilian',1039,1448,'卖花人'],['civilian',1045,1395,'灯市居民'],['civilian',947,1294,'茶客'],['civilian',1060,1495,'修车客'],
  ['contact',1029,1430,'靳叔'],['contact',2795,1815,'阿彩'],['contact',2007,2902,'摆渡人'],
  ['civilian',1392,1518,'过路人'],['civilian',1461,1312,'报摊主'],['civilian',1440,1624,'夜班工'],['civilian',1739,1572,'演员'],
  ['civilian',2159,568,'旅人'],['civilian',2420,1410,'检票员'],['civilian',2990,1617,'机工'],['civilian',3270,1613,'电车司机'],
  ['civilian',3650,2065,'采购员'],['civilian',1814,1645,'放映师'],['civilian',1368,2280,'鱼贩'],['civilian',1796,2920,'船工'],
  ['civilian',1980,2835,'码头访客'],['civilian',2491,3015,'打包工'],['civilian',3128,3163,'收货人'],['civilian',4230,3270,'轮机员'],
  ['officer',991,1331,'灯市巡警'],['officer',2820,1700,'铸轨警员'],['officer',3349,1990,'交管警员'],['officer',2374,2878,'码头巡警'],
  ['officer',4893,2870,'潮堤警员'],['military',4040,1010,'外岗哨兵'],['military',4220,719,'军警巡兵'],
  ['military',4608,1011,'机坪卫兵'],['military',5174,1101,'要塞守卫'],['military',4280,333,'军车技师'],
  ['military',3804,2136,'外区联络兵','fort-liaison'],
  ['civilian',730,1379,'晚报编辑'],['civilian',1061,1516,'古巷居民'],['civilian',870,1666,'咖啡师'],
  ['civilian',1421,1720,'琴行店员'],['civilian',1250,1240,'公交访客'],['civilian',1855,1221,'上班族'],
  ['civilian',1323,538,'登坡游客'],['civilian',1156,991,'遛弯居民'],['civilian',904,2310,'园林工'],
  ['civilian',510,2770,'钓鱼人'],['civilian',1227,2905,'栈道散步者'],['civilian',4783,2146,'装卸员'],
  ['officer',4220,2135,'海关巡员'],['civilian',4810,2642,'候车乘客'],['civilian',3660,2570,'船塢检修员'],
  ['civilian',639,1019,'西岬居民'],['civilian',1030,706,'杉坡送报员'],['civilian',1752,508,'山径游客'],
  ['civilian',1958,730,'北滩园丁'],['civilian',408,2034,'码头邻居'],['civilian',1119,2497,'社区教练'],
  ['officer',503,2430,'西岬骑警'],['civilian',800,3000,'鲸湾散步者'],['civilian',1190,3300,'临湾钓客'],
  ['civilian',1604,2980,'船宿管家'],['civilian',2086,2713,'渡口修理工'],['civilian',2196,3075,'栈桥访客'],
  ['civilian',3184,2799,'堆场理货员'],['civilian',3757,2913,'船坞值班员'],['civilian',3968,2703,'泊位领班'],
  ['officer',4520,2264,'东湾巡员'],['civilian',4780,2378,'旧铁站乘客'],['civilian',4603,1598,'公交调度员'],
  ['civilian',5058,3200,'灯塔看守'],['military',5011,917,'飞行坪警戒员'],['military',4520,1275,'装甲库车务员'],
  ['contact',1075,1414,'军械店主','armory-shopkeeper','shopkeeper'],
];
const npcSpawns = npcData.map(([role, x, y, name, id, personality]) => ({ role, x, y, name, id, personality }));
const trafficSeeds = [
  { x: 744, y: 1328, type: 'sedan', angle: 0.19 },
  { x: 1185, y: 1272, type: 'van', angle: -0.31 },
  { x: 1688, y: 1179, type: 'sedan', angle: Math.PI + 0.10 },
  { x: 2064, y: 1263, type: 'sport', angle: Math.PI + 0.35 },
  { x: 2451, y: 1444, type: 'bike', angle: 0.60 },
  { x: 3105, y: 1532, type: 'sedan', angle: 0.11 },
  { x: 3545, y: 1543, type: 'van', angle: Math.PI - 0.11 },
  { x: 1424, y: 1897, type: 'sedan', angle: 1.69 },
  { x: 1112, y: 2253, type: 'sport', angle: -0.10 },
  { x: 1880, y: 2237, type: 'van', angle: Math.PI },
  { x: 2614, y: 3029, type: 'sedan', angle: 0.22 },
  { x: 3650, y: 3130, type: 'van', angle: 0.18 },
  { x: 4860, y: 2808, type: 'sport', angle: 1.42 },
  { x: 4190, y: 1665, type: 'sedan', angle: 0.32 },
  { x: 5048, y: 1699, type: 'sedan', angle: Math.PI + 0.45 },
  { x: 2300, y: 1084, type: 'sedan', angle: -0.15 },
  { x: 1480, y: 436, type: 'sedan', angle: -0.27 },
  { x: 450, y: 567, type: 'bike', angle: 0.05 },
];

function placeTraffic(seed) {
  let nearest = null;
  for (const road of connectedRoads) {
    const dx = road.x2 - road.x, dy = road.y2 - road.y;
    const length = Math.hypot(dx, dy);
    if (length < 62 || road.grade || road.width < 40) continue;
    const ux = dx / length, uy = dy / length;
    const t = Math.max(25, Math.min(length - 25, (seed.x - road.x) * ux + (seed.y - road.y) * uy));
    const forward = Math.cos(seed.angle) * ux + Math.sin(seed.angle) * uy >= 0 ? 1 : -1;
    const offset = road.width * 0.21 * forward;
    const x = road.x + ux * t - uy * offset, y = road.y + uy * t + ux * offset;
    const distance = Math.hypot(seed.x - x, seed.y - y);
    if ((nearest && distance >= nearest.distance) || waterAt(x, y, 12)) continue;
    if (x > militaryZone.x && x < militaryZone.x + militaryZone.w &&
        y > militaryZone.y && y < militaryZone.y + militaryZone.h) continue;
    nearest = { x, y, angle: Math.atan2(uy * forward, ux * forward), distance };
  }
  return { type: seed.type, x: nearest.x, y: nearest.y, angle: nearest.angle };
}
const trafficSpawns = trafficSeeds.map(placeTraffic);
const responseSpawns = [
  [982,1348], [1434,1774], [1054,1640], [1698,2040], [1975,1210], [2280,1816], [3285,2025], [3710,1510], [4930,1770],
  [1380,2250], [530,2875], [3100,3140], [4780,3265], [2159,516], [746,567],
].map(([x, y]) => ({ x, y, kind: 'ground' }));
responseSpawns.push({ x: 4599, y: 930, kind: 'air' });
const trialGates = ['roundSouth','foundryTrial','pressWorks','checkpoint','dryDock'].map(key => {
  const [x, y] = junctions[key];
  return { x, y };
});
const destructibleProfiles = {
  hut: { w: 42, h: 30, height: 22, hp: 145, blocks: true },
  kiosk: { w: 26, h: 19, height: 17, hp: 92, blocks: true },
  barrier: { w: 24, h: 8, height: 8, hp: 55, blocks: true },
  fence: { w: 23, h: 6, height: 14, hp: 48, blocks: true },
  crate: { w: 14, h: 14, height: 11, hp: 44, blocks: true },
  container: { w: 27, h: 14, height: 19, hp: 112, blocks: true },
  tree: { w: 9, h: 9, height: 24, hp: 70, blocks: true },
  light: { w: 7, h: 7, height: 19, hp: 37, blocks: false },
  bench: { w: 16, h: 8, height: 8, hp: 36, blocks: true },
  planter: { w: 17, h: 9, height: 8, hp: 59, blocks: true },
  barrel: { w: 12, h: 12, height: 12, hp: 44, blocks: true },
  hydrant: { w: 8, h: 8, height: 8, hp: 37, blocks: false },
  sign: { w: 7, h: 7, height: 16, hp: 34, blocks: false },
};
function breakableFootprint({ x, y, w, h }) {
  return { x: x - w / 2, y: y - h / 2, w, h };
}
const destructibleSites = [
  { id: 'market-shutter-stall', x: 969, y: 1456, kind: 'hut', variant: 'market' },
  { id: 'market-load-crate', x: 934, y: 1458, kind: 'crate' },
  { id: 'hayes-news-kiosk', x: 853, y: 1456, kind: 'kiosk', variant: 'market' },
  { id: 'hayes-garage-supply-shed', x: 1021, y: 1505, kind: 'hut', variant: 'market' },
  { id: 'hayes-east-planter', x: 1009, y: 1431, kind: 'planter' },
  { id: 'hayes-market-sign', x: 939, y: 1404, kind: 'sign' },
  { id: 'hayes-backcourt-hydrant', x: 862, y: 1520, kind: 'hydrant' },
  { id: 'hayes-lane-fence', x: 1148, y: 1564, kind: 'fence' },
  { id: 'hayes-courtyard-barrel', x: 1221, y: 1513, kind: 'barrel' },
  { id: 'hayes-backcourt-kiosk', x: 1053, y: 1579, kind: 'kiosk', variant: 'market' },
  { id: 'hayes-anomaly-warning', x: 1152, y: 1236, kind: 'sign', variant: 'warning' },
  { id: 'hayes-anomaly-divider', x: 1260, y: 1216, kind: 'barrier' },
  { id: 'west-court-ramp', x: 807, y: 2530, kind: 'barrier' },
  { id: 'ridge-ranger-shed', x: 1498, y: 761, kind: 'hut', variant: 'garden' },
  { id: 'ridge-garden-supplies', x: 1511, y: 729, kind: 'crate' },
  { id: 'port-shift-hut', x: 2160, y: 3051, kind: 'hut', variant: 'dock' },
  { id: 'coldwater-scrap-bin', x: 2768, y: 2759, kind: 'container', variant: 'rust' },
  { id: 'coldwater-road-divider', x: 2881, y: 2741, kind: 'barrier' },
  { id: 'coldwater-repair-shed', x: 2789, y: 2645, kind: 'hut', variant: 'dock' },
  { id: 'coldwater-spares', x: 2867, y: 2651, kind: 'crate' },
  { id: 'iron-bay-portacabin', x: 3920, y: 2801, kind: 'hut', variant: 'dock' },
  { id: 'iron-bay-crate-a', x: 3966, y: 2797, kind: 'crate' },
  { id: 'iron-bay-crate-b', x: 3987, y: 2810, kind: 'crate' },
  { id: 'lighthouse-service-shed', x: 5103, y: 3280, kind: 'hut', variant: 'garden' },
  { id: 'annex-lab-shack', x: 4268, y: 395, kind: 'hut', variant: 'fort' },
  { id: 'annex-freight-fence', x: 4367, y: 504, kind: 'barrier' },
  { id: 'annex-spares', x: 4381, y: 429, kind: 'crate' },
  { id: 'fort-gear-barricade', x: 4638, y: 1379, kind: 'barrier' },
  { id: 'fort-apron-crate', x: 5103, y: 1035, kind: 'crate' },
  { id: 'west-depot-guard-kiosk', x: 3974, y: 949, kind: 'kiosk', variant: 'fort' },
  { id: 'west-depot-north-fence', x: 4046, y: 889, kind: 'fence' },
  { id: 'west-depot-warning-sign', x: 3962, y: 1025, kind: 'sign', variant: 'warning' },
].map(item => ({ ...destructibleProfiles[item.kind], ...item }));
const fixedPoints = [playerSpawn, ...landmarks, ...vehicleSpawns, ...npcSpawns, ...trafficSpawns,
  ...responseSpawns, ...trialGates, fortEntry, ...transit.stops, ...transit.stops.map(stop => stop.arrival)];
const reservedDestructibles = destructibleSites.filter(item => {
  const lot = breakableFootprint(item);
  return cornersOf(lot).every(([x, y]) => coastalClearance(x, y, 7)) && roadClear(lot, 4) &&
    fixedPoints.every(point => Math.hypot(point.x - item.x, point.y - item.y) > 25);
});
const reserved = [
  ...parks, ...parking, ...courtyards, ...districtPlaces, runway,
  { x: helipad.x - helipad.radius, y: helipad.y - helipad.radius, w: helipad.radius * 2, h: helipad.radius * 2 },
  { x: 2726, y: 1495, w: 75, h: 63 },
  ...encounterZones.map(({ x, y }) => ({ x: x - 52, y: y - 52, w: 104, h: 104 })),
  ...expandedVehicles.map(({ x, y }) => ({ x: x - 48, y: y - 48, w: 96, h: 96 })),
  ...reservedDestructibles.map(breakableFootprint),
  ...fixedPoints.map(({ x, y }) => ({ x: x - 31, y: y - 31, w: 62, h: 62 })),
];

function fitsBuilding(rect, landmark = false) {
  if (cornersOf(rect).some(([x,y]) => !coastalClearance(x, y, 26))) return false;
  if (reserved.some(r => overlaps(rect, r, landmark ? 1 : 7))) return false;
  if (buildings.some(b => overlaps(rect, b, landmark ? 7 : 9))) return false;
  return roadClear(rect, landmark ? 14 : 12);
}
buildings.push(...sfLandmarkBuildings);
for (const [x, y, w, h, height, style, name, variant] of buildingData) {
  const rect = { x, y, w, h, height, style, name, variant };
  if (fitsBuilding(rect, true)) buildings.push(rect);
}

// Each fictional district controls lot sizes and roof styles along its street frontages.
const blocks = [
  ['residential', 50, [[338,180],[1450,153],[1720,376],[955,540],[446,439]]],
  ['residential', 27, [[536,647],[1322,548],[1498,689],[1570,927],[1220,998],[1101,816],[663,888]]],
  ['residential', 37, [[1789,241],[2870,342],[3390,430],[3720,638],[3350,765],[2665,686],[2020,653]]],
  ['market', 46, [[470,870],[864,866],[1042,1080],[997,1275],[641,1245],[436,1155]]],
  ['market', 74, [[788,1404],[1120,1310],[1490,1311],[1851,1424],[1858,1816],[1478,1884],[1127,1820],[820,1750]]],
  ['market', 31, [[582,1879],[1038,1855],[1353,1890],[1327,2150],[971,2190],[654,2120]]],
  ['civic', 30, [[1200,858],[1680,777],[1970,918],[2116,1090],[1844,1147],[1574,1107],[1320,1180]]],
  ['tower', 34, [[1850,1240],[2320,1340],[2540,1490],[2540,1810],[2250,1830],[2030,1660],[1875,1511]]],
  ['industrial', 42, [[2370,780],[2990,678],[3450,829],[3820,993],[3740,1285],[3520,1475],[3210,1450],[2750,1410],[2520,1260]]],
  ['industrial', 40, [[2510,1685],[3070,1638],[3640,1640],[3910,1810],[3850,2180],[3480,2320],[3100,2245],[2650,2270]]],
  ['industrial', 28, [[3980,1558],[4480,1695],[4850,1730],[5140,1810],[4990,2150],[4600,2210],[4130,2140],[3900,2010]]],
  ['residential', 46, [[438,2300],[1290,2230],[1575,2300],[1560,2685],[1260,2820],[925,2800],[622,2640]]],
  ['dock', 42, [[642,2935],[1470,2885],[1760,2770],[2174,2840],[2290,3020],[2160,3270],[1500,3370],[980,3470],[700,3340]]],
  ['dock', 46, [[1830,2220],[2365,2290],[2880,2480],[3120,2740],[3040,3075],[2710,3080],[2240,2930],[1980,2765]]],
  ['dock', 36, [[3260,2510],[3850,2570],[4265,2635],[4600,2750],[4485,3130],[4140,3275],[3700,3220],[3300,3160]]],
  ['civic', 28, [[4640,2230],[5040,2210],[5130,2435],[5080,2840],[4870,3010],[4540,2930],[4480,2660]]],
  ['fort', 24, [[3990,168],[4730,211],[4730,790],[4670,1090],[4740,1370],[4200,1360],[3980,1210],[3960,530]]],
  ['fort', 12, [[4970,280],[5260,260],[5310,1050],[5130,1190],[4970,1110]]],
  ['market', 44, [[602,1040],[1020,1000],[1160,1060],[1090,1330],[816,1377],[584,1290]], [24,55,28,65,18,29]],
  ['market', 52, [[600,1380],[1050,1330],[1430,1270],[1640,1260],[1810,1700],[1470,1870],[1010,1870],[790,1805]], [25,58,31,68,19,31]],
  ['market', 37, [[733,1780],[1040,1770],[1380,1742],[1560,1900],[1500,2250],[818,2150]], [29,63,31,68,19,34]],
  ['residential', 36, [[685,2311],[1395,2230],[1700,2480],[1400,2795],[1010,2810],[722,2645]], [28,74,34,72,18,30]],
  ['dock', 32, [[1493,2891],[1890,2867],[2305,2910],[2279,3164],[1838,3315],[1520,3340]], [35,90,42,87,19,33]],
  ['dock', 35, [[3560,2570],[4035,2615],[4550,2635],[4690,2930],[4500,3210],[3950,3200],[3530,3070]], [55,102,42,91,18,34]],
  ['residential', 44, [[1770,618],[2500,514],[2750,690],[2680,911],[2458,986],[1882,999]], [22,42,28,56,26,45]],
  ['market', 45, [[1890,1001],[2542,881],[2854,1040],[2801,1235],[2600,1371],[2022,1396]], [23,42,28,59,29,55]],
  ['tower', 53, [[2518,875],[3122,868],[3294,1022],[3214,1193],[2968,1351],[2525,1412]], [26,43,32,60,48,83]],
  ['market', 35, [[2035,1371],[2450,1270],[2966,1390],[2862,1670],[2410,1743],[2065,1661]], [23,47,29,55,26,44]],
  ['dock', 29, [[2967,892],[3292,970],[3360,1044],[3440,1177],[3281,1289],[3182,1137]], [24,48,28,68,17,42]],
  ['residential', 22, [[1000,875],[1535,866],[1642,960],[1551,1263],[1338,1352],[1063,1323]], [56,106,48,89,24,42]],
  ...expandedBlocks.map(([style, count, polygon, dimensions]) =>
    [style, Math.ceil(count * .67), polygon, dimensions, [20, 64, 109, 157, 210]]),
];
const neighborhood = {
  market: { dimensions: [56, 133, 47, 114, 19, 43], variants: ['flat','gable','courtyard'], titles: ['茶馆','报社','百货','唱片','旅社','咖啡','花行','事务所'] },
  residential: { dimensions: [54, 126, 51, 107, 19, 35], variants: ['gable','gable','flat','courtyard'], titles: ['宅院','公寓','里弄','街坊'] },
  civic: { dimensions: [91, 183, 68, 142, 26, 58], variants: ['flat','courtyard','glass'], titles: ['文化馆','学舍','图书室','展厅'] },
  tower: { dimensions: [82, 145, 66, 137, 40, 77], variants: ['glass','flat','courtyard'], titles: ['广场','大厦','商务中心','公馆'] },
  industrial: { dimensions: [97, 256, 65, 154, 24, 47], variants: ['hangar','flat','sawtooth'], titles: ['仓库','车间','厂房','货站'] },
  dock: { dimensions: [72, 223, 63, 143, 22, 44], variants: ['hangar','gable','sawtooth'], titles: ['水产','冷库','船具','海运','货仓'] },
  fort: { dimensions: [83, 177, 65, 134, 22, 48], variants: ['hangar','flat','sawtooth'], titles: ['保障站','号库','营房','勤务处'] },
};
const prefixes = ['清湾','若松','海灯','永和','长汀','银河','听潮','星谷','广和','华雨','连珠','明澜','信和','青岚'];
function inBlock(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
let randomState = 291134;
function fittedRange(low, high) {
  randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
  return Math.floor(low + (high - low + 1) * (randomState / 4294967296));
}
const frontageRoads = connectedRoads.filter(road => !road.surveyed && !road.grade && road.source !== 'GAME TRANSITION');
function buildBlock([style, count, polygon, dimensions, setbacks = [26]]) {
  const rules = neighborhood[style];
  const [minW,maxW,minH,maxH,minHeight,maxHeight] = dimensions ?? rules.dimensions;
  let placed = 0;
  for (const offset of setbacks) {
    for (const edge of frontageRoads) {
      const dx = edge.x2 - edge.x, dy = edge.y2 - edge.y;
      const length = Math.hypot(dx, dy);
      if (length < 34) continue;
      const ux = dx / length, uy = dy / length;
      const w = Math.min(length * .76, fittedRange(minW, maxW));
      const h = fittedRange(minH, maxH);
      const positions = Math.max(1, Math.floor(length / (w + 12)));
      for (let i = 0; i < positions; i++) {
        const distance = length * (i + .5) / positions;
        const setback = edge.width / 2 + offset + h / 2;
        for (const side of [-1, 1]) {
          const x = edge.x + ux * distance - uy * side * setback;
          const y = edge.y + uy * distance + ux * side * setback;
          if (!inBlock(x, y, polygon)) continue;
          const ring = [[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]]
            .map(([along, across]) => [x + ux * along - uy * across, y + uy * along + ux * across]);
          if (!ring.every(([px, py]) => inBlock(px, py, polygon))) continue;
          const lot = { ...footprintBounds([ring]), height: fittedRange(minHeight,maxHeight), style,
            variant: rules.variants[fittedRange(0, rules.variants.length-1)] };
          if (!fitsBuilding(lot)) continue;
          lot.name = prefixes[fittedRange(0, prefixes.length-1)] + rules.titles[fittedRange(0, rules.titles.length-1)];
          buildings.push(lot);
          if (++placed >= count) return;
        }
      }
    }
  }
}
for (const block of blocks) buildBlock(block);

const fixtures = [
  { x: 878, y: 1591, kind: 'fountain' },
  { x: 2758, y: 1527, kind: 'fountain', variant: 'rotary' },
  { x: 1159, y: 1474, kind: 'planter' }, { x: 1180, y: 1510, kind: 'bench' },
  { x: 1175, y: 1413, kind: 'planter' }, { x: 1328, y: 1448, kind: 'light' },
  { x: 817, y: 1503, kind: 'bench' }, { x: 929, y: 1575, kind: 'bench' },
  { x: 2698, y: 3250, kind: 'gantry' }, { x: 2801, y: 3295, kind: 'gantry' },
  { x: 4314, y: 3037, kind: 'gantry' }, { x: 4380, y: 3053, kind: 'container', variant: 'rust' },
  { x: 4400, y: 3053, kind: 'container', variant: 'blue' }, { x: 4400, y: 3080, kind: 'container', variant: 'cream' },
  { x: 341, y: 2335, kind: 'bollard' }, { x: 320, y: 2485, kind: 'bollard' },
  { x: 4487, y: 1290, kind: 'container', variant: 'olive' },
  { x: 640, y: 23, kind: 'bench' }, { x: 669, y: 21, kind: 'bollard' },
  { x: 661, y: 161, kind: 'light' }, { x: 713, y: 94, kind: 'tree' },
];
for (const road of mappedRoads) {
  const dx = road.end[0] - road.start[0], dy = road.end[1] - road.start[1];
  const length = Math.hypot(dx, dy);
  const spacing = road.kind === 'street' ? 138 : 107;
  for (let d = 50; d < length - 38; d += spacing) {
    for (const side of [-1, 1]) {
      const margin = side * (road.width / 2 + 15);
      const x = road.start[0] + (dx * d - dy * margin) / length;
      const y = road.start[1] + (dy * d + dx * margin) / length;
      if (!coastalClearance(x, y, 13) || roads.some(r => segmentIntersectsBox(r, {x,y,w:0,h:0}, r.width / 2))) continue;
      if (buildings.some(b => overlaps({x,y,w:1,h:1}, b, 8))) continue;
      const foliage = Math.abs(Math.round(d + length * 2 + x * .31 + y * .71)) % 7 < 3;
      const kind = road.kind !== 'base' && foliage ? 'tree' : 'light';
      fixtures.push({ x, y, kind });
    }
  }
}
for (const lot of parking.filter(p => p.style === 'freight')) {
  for (let x = lot.x + 25; x < lot.x + lot.w - 20; x += 46) {
    fixtures.push({ x, y: lot.y + 18, kind: 'container', variant: ['rust','blue','cream','olive'][fittedRange(0, 3)] });
  }
}
const breakables = [];
function useBreakable(item) {
  const lot = breakableFootprint(item);
  if (!roadClear(lot, 4) || waterAt(item.x, item.y, 9) ||
      buildings.some(building => overlaps(lot, building, 4)) ||
      breakables.some(other => overlaps(lot, breakableFootprint(other), 4)) ||
      fixedPoints.some(point => footprintTouchesCircle(lot, point.x, point.y, 18)) ||
      encounterZones.some(zone => footprintTouchesCircle(lot, zone.x, zone.y, 45))) return false;
  breakables.push(item);
  return true;
}
for (const item of reservedDestructibles) useBreakable(item);
const props = fixtures.filter(item => {
  const profile = destructibleProfiles[item.kind];
  if (!profile) return true;
  const id = `${item.kind}-${Math.round(item.x * 4)}-${Math.round(item.y * 4)}`;
  return !useBreakable({ ...profile, ...item, id });
});

const venueFurniture = {
  garden: ['planter', 'tree', 'bench', 'sign'],
  market: ['kiosk', 'crate', 'planter', 'hydrant', 'bench'],
  sports: ['fence', 'bench', 'hydrant', 'sign'],
  plaza: ['planter', 'hydrant', 'sign', 'bench'],
  boardwalk: ['bench', 'crate', 'planter', 'barrel'],
  cargo: ['fence', 'crate', 'barrel', 'container'],
  transport: ['barrier', 'hydrant', 'sign', 'bench'],
};
for (const place of districtPlaces) {
  const kinds = venueFurniture[place.style];
  for (const [side, y] of [[0, place.y + 12], [1, place.y + place.h - 13]]) {
    for (let slot = 0, x = place.x + 20; x < place.x + place.w - 8; slot++, x += 29) {
      const kind = kinds[(slot + side * 2) % kinds.length];
      useBreakable({ ...destructibleProfiles[kind], id: `${place.id}-fixture-${side}-${slot}`, x, y, kind,
        variant: place.theme === 'armory' || place.theme === 'airbase' ? 'fort' : place.style });
    }
  }
}

for (const park of parks) {
  const { x, y, w, h } = park;
  for (let slot = 0, px = x + 17; px < x + w - 11; px += 29) {
    for (let py = y + 19; py < y + h - 10; py += 27) {
      slot++;
      if (Math.abs(px - x - w / 2) < 16 || Math.abs(py - y - h / 2) < 15) continue;
      const kind = ['tree', 'tree', 'planter', 'tree', 'bench'][slot % 5];
      useBreakable({ ...destructibleProfiles[kind], id: `park-${x}-${y}-${slot}`, x: px, y: py, kind });
    }
  }
}

const paintLabels = [
  { x: 902, y: 1682, name: '海斯谷', english: 'HAYES VALLEY', color: '#ffcb8d' },
  { x: 2886, y: 1921, name: '市场街南区', english: 'SOUTH OF MARKET', color: '#96cad7' },
  { x: 1670, y: 3105, name: '南湾货运港', english: 'SOUTH BAY FREIGHT', color: '#a4d9cf' },
  { x: 4033, y: 1195, name: '断波要塞', english: 'FORT BREAKWATER', color: '#df9872' },
  { x: 437, y: 709, name: '太平洋高地', english: 'PACIFIC HEIGHTS', color: '#bed7a4' },
  { x: 2299, y: 676, name: '北滩', english: 'NORTH BEACH', color: '#86bdb9' },
  { x: 2830, y: 1038, name: '金融区', english: 'FINANCIAL DISTRICT', color: '#d6ba8c' },
  { x: 1283, y: 2339, name: '米慎社区', english: 'MISSION', color: '#edb195' },
  { x: 4759, y: 2229, name: '东湾总站', english: 'EAST BAY TERMINAL', color: '#80cfb6' },
];

const legacyColumns = [[0,0],[710,1067],[1185,1660],[1670,2320],[2190,3100],[2690,3790],[3140,4490],[3820,width]];
const legacyRows = [[0,0],[610,818],[1070,1417],[1510,2090],[1970,2850],[2390,3400],[2740,height]];

export function mapLegacyPosition(x, y, revision) {
  if (revision === 3 && Math.hypot(x - 1135, y - 1422) < 65) {
    return { x: playerSpawn.x + x - 1135, y: playerSpawn.y + y - 1422 };
  }
  if (revision >= 2 && Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 3820 || y < 0 || y > 2740) return null;
  if (Math.hypot(x - 775, y - 1075) < 84) return { x: playerSpawn.x + x - 775, y: playerSpawn.y + y - 1075 };
  return { x: alongShore(x, legacyColumns), y: alongShore(y, legacyRows) };
}

export const CITY = {
  width, height, mapRevision, zones, militaryZone, fortEntry, buildings, playerSpawn,
  vehicleSpawns, npcSpawns, trafficSpawns, responseSpawns, landmarks, trialGates,
  runway, helipad, water, shorelines, gates, parks, courtyards, parking, promenades, props,
  roadNodes, roads: connectedRoads, paintLabels, bridges, piers, landmarkSites,
  districtPlaces, encounterZones, breakables, transit,
  surveyArea: [0, 0, 0, 0], streetSurfaces: [], waterFootprints: [], landUseSurfaces: [],
  pedestrianWays: [
    ['clock-square', '钟楼步道', [[3178, 1205], [3224, 1185], [3255, 1140]]],
    ['hill-steps', '山丘台阶', [[1730, 815], [1760, 798], [1810, 795], [1855, 815]]],
    ['civic-arcade', '市政连廊', [[1450, 1170], [1510, 1188], [1546, 1210]]],
    ['quay-steps', '滨水阶梯', [[2300, 542], [2270, 529], [2250, 501]]],
  ],
};
