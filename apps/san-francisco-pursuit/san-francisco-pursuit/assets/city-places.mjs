// Authored neighborhoods and activity sites for the game's compact fictional Bay Area.
// Coordinates stay in the existing map space so prior saves and vehicles can migrate.
export const neighborhoodStreets = [
  ['street', '杉坡支街', [895,820], [972,759], [1110,734], [1245,755], [1370,670]],
  ['street', '海风住宅街', [260,1032], [360,1000], [490,1024], [650,1015], [747,862]],
  ['street', '米慎南街', [904,2530], [1115,2555], [1325,2620], [1480,2570]],
  ['street', '渡口联络街', 'ferryRise', [1820,2370], [1850,2630], [2050,2690], [2220,2700], [2435,2670]],
  ['service', '冷潮引道', 'coldStorage', [2590,2630], [2555,2780], 'cargoGate'],
  ['street', '船坞后街', 'basinTurn', [3340,2720], [3525,2770], [3620,2920], 'salvage'],
  ['street', '铁湾货栈街', 'dockRail', [4330,2444], [4480,2350], [4680,2350], 'coastalLoop'],
  ['street', '东堤商社街', 'tideInterchange', [4500,1540], [4680,1522], [4860,1570], 'marineHall'],
  ['service', '航展联络道', [4560,155], [4595,244], [4690,244], [4725,274]],
];

export const encounterZones = [
  { id: 'hayes-anomaly', name: '海斯谷后巷异动', x: 1206, y: 1213, radius: 83, kind: 'infected', intro: true },
  { id: 'ridge-reserve', name: '雾杉禁林', x: 1560, y: 710, radius: 120, kind: 'stalker' },
  { id: 'coldwater-yard', name: '冷潮废料场', x: 2825, y: 2710, radius: 135, kind: 'infected' },
  { id: 'breakwater-annex', name: '断波试验场', x: 4320, y: 455, radius: 108, kind: 'sentinel', boss: true },
];

export const transit = {
  id: 'breakwater-express',
  name: '断波快线',
  stops: [
    { id: 'hayes-stop', name: '海斯谷快线站', x: 1073, y: 1468, arrival: { x: 1066, y: 1452 } },
    { id: 'breakwater-stop', name: '断波西门快线站', x: 3902, y: 1142, arrival: { x: 3896, y: 1114 } },
  ],
};

export const expandedVehicles = [
  { type: 'pickup', x: 1203, y: 1694, angle: -.14 },
  { type: 'boxTruck', x: 3604, y: 2188, angle: .04 },
  { type: 'semi', x: 2664, y: 3285, angle: .03 },
  { type: 'cityBus', x: 4570, y: 1630, angle: .02 },
  { type: 'schoolBus', x: 789, y: 2570, angle: Math.PI },
  { type: 'ambulance', x: 1184, y: 1495, angle: Math.PI * .5 },
  { type: 'fireEngine', x: 3470, y: 2141, angle: Math.PI * .5 },
  { type: 'motorPatrol', x: 2745, y: 1693, angle: 1.5 },
  { type: 'interceptor', x: 3755, y: 2113, angle: .2 },
  { type: 'apc', x: 4544, y: 1335, angle: -.05 },
  { type: 'gunship', x: 5066, y: 976, angle: 0 },
  { type: 'jet', x: 4935, y: 616, angle: Math.PI * .5 },
  { type: 'tiltrotor', x: 4665, y: 832, angle: Math.PI * .5 },
  { type: 'hover', x: 4528, y: 3297, angle: .35 },
  { type: 'mech', x: 4459, y: 1349, angle: Math.PI * .5 },
  // West depot copies preserve the existing interior vehicle placements.
  { id: 'west-depot-apc', type: 'apc', x: 4004, y: 990, angle: Math.PI * .5 },
  { id: 'west-depot-tank', type: 'tank', x: 4050, y: 992, angle: Math.PI * .5 },
  { id: 'west-depot-mech', type: 'mech', x: 4014, y: 926, angle: Math.PI * .5 },
  { id: 'west-depot-gunship', type: 'gunship', x: 4063, y: 921, angle: Math.PI * .5 },
  { id: 'west-depot-tiltrotor', type: 'tiltrotor', x: 4126, y: 1018, angle: 0 },
  { id: 'west-depot-ufo', type: 'ufo', x: 4148, y: 936, angle: 0 },
  { id: 'west-depot-interceptor', type: 'interceptor', x: 3982, y: 1029, angle: Math.PI * .5 },
];

export const districtPlaces = [
  { id: 'anemone-garden', name: '西岬海风园', style: 'garden', x: 381, y: 677, w: 180, h: 131 },
  { id: 'ridge-terraces', name: '杉坡花阶', style: 'garden', x: 1121, y: 607, w: 149, h: 86 },
  { id: 'hayes-night-market', name: '海斯谷夜市', style: 'market', x: 950, y: 1408, w: 107, h: 73 },
  { id: 'mission-court', name: '米慎社区球场', style: 'sports', x: 1065, y: 2380, w: 220, h: 134 },
  { id: 'mission-market', name: '米慎市集', style: 'market', x: 1089, y: 2125, w: 145, h: 70 },
  { id: 'north-beach-garden', name: '北滩花园', style: 'garden', x: 1866, y: 661, w: 152, h: 114 },
  { id: 'pier-terrace', name: '北滩露台', style: 'boardwalk', x: 2430, y: 679, w: 110, h: 72 },
  { id: 'exchange-plaza', name: '交易广场', style: 'plaza', x: 2718, y: 1105, w: 87, h: 96 },
  { id: 'whale-bay-boardwalk', name: '鲸湾栈桥公园', style: 'boardwalk', x: 761, y: 3340, w: 276, h: 104 },
  { id: 'lighthouse-gardens', name: '灯塔海堤', style: 'garden', x: 5020, y: 3200, w: 122, h: 179 },
  { id: 'iron-bay-yard', name: '铁湾泊位', style: 'cargo', x: 3862, y: 2700, w: 200, h: 173 },
  { id: 'dock-promenade', name: '浪桥船务街', style: 'boardwalk', x: 1685, y: 3115, w: 164, h: 91 },
  { id: 'transit-hub', name: '东湾总站', style: 'transport', theme: 'station', x: 4558, y: 1583, w: 160, h: 117 },
  { id: 'fort-west-depot', name: '断波西翼装备库', style: 'transport', theme: 'armory', x: 3970, y: 880, w: 162, h: 138 },
  { id: 'fort-exhibit', name: '断波装备场', style: 'transport', theme: 'armory', x: 4348, y: 1231, w: 272, h: 180 },
  { id: 'flight-exhibit', name: '断波飞行坪', style: 'transport', theme: 'airbase', x: 4995, y: 910, w: 164, h: 175 },
];

// More frontage lots across the outside districts. The central reserve still leaves room for park and mission play.
export const expandedBlocks = [
  ['residential', 92, [[282,575],[755,498],[1230,531],[1390,670],[1290,1025],[758,1010],[475,1050],[238,942]], [35,69,42,72,22,35]],
  ['residential', 60, [[1380,452],[1820,438],[2070,610],[2140,866],[1810,904],[1600,837],[1370,851]], [36,65,38,75,22,39]],
  ['market', 65, [[277,1138],[659,1180],[985,1410],[944,1790],[779,1944],[506,1830],[262,1505]], [30,70,34,82,17,32]],
  ['civic', 55, [[386,1888],[1020,1900],[1300,2080],[1420,2262],[917,2371],[407,2345]], [39,94,40,84,19,42]],
  ['market', 70, [[904,2000],[1400,1900],[1810,1920],[2030,2188],[1852,2260],[1400,2322],[1006,2230]], [36,68,38,76,18,34]],
  ['residential', 78, [[422,2420],[929,2235],[1588,2255],[1670,2720],[1310,2850],[712,2910],[486,2700]], [34,70,42,79,22,38]],
  ['dock', 87, [[511,2850],[1120,2790],[1600,2800],[2040,2760],[2141,3140],[1700,3320],[1080,3405],[622,3301]], [43,92,44,92,18,39]],
  ['industrial', 78, [[1950,2065],[2590,2110],[2890,2280],[2820,2585],[2660,2795],[2210,2885],[1820,2610],[1835,2311]], [56,143,58,104,21,43]],
  ['dock', 71, [[2450,2660],[2905,2580],[3210,2740],[3420,3090],[3020,3350],[2500,3420],[2370,3085]], [47,108,45,102,18,38]],
  ['industrial', 74, [[3090,2190],[3740,2060],[4000,2280],[3880,2550],[4240,2720],[4210,3150],[3735,3230],[3270,3140]], [59,128,57,97,27,47]],
  ['industrial', 73, [[3960,1530],[4680,1480],[5180,1550],[5310,1960],[4950,2210],[4500,2180],[4010,1995]], [48,126,52,99,22,47]],
  ['market', 65, [[4160,2190],[4670,2095],[5090,2110],[5210,2510],[5090,2860],[4750,2780],[4235,2660]], [35,68,42,85,21,38]],
  ['dock', 76, [[4280,2840],[4700,2700],[5180,2770],[5190,3220],[4930,3450],[4620,3480],[4280,3340]], [38,95,44,87,18,37]],
  ['fort', 55, [[3960,216],[4410,157],[4690,164],[4730,590],[4700,1190],[4520,1380],[3990,1380],[3970,691]], [48,108,48,88,21,38]],
  ['fort', 52, [[4985,173],[5207,190],[5338,454],[5327,1140],[5130,1305],[4985,1280]], [60,127,47,94,21,41]],
];
