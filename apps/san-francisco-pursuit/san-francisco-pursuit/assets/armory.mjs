const viewWidth = 440;
const viewHeight = 178;
const yuan = amount => `¥ ${Math.round(amount || 0)}`;

const previewColors = {
  fists: '#9ba5ff',
  sidearm: '#77cdd5',
  revolver: '#e7a36d',
  smg: '#e97388',
  shotgun: '#edb979',
  rifle: '#77d1ad',
  sniper: '#aa91eb',
  grenade: '#b6cb7d',
  launcher: '#f28c5e',
  repeater: '#93b3ff',
};

const shootingModes = {
  melee:'近身格斗', semi:'逐次点射', auto:'持续连射', burst:'短点射',
  throw:'延时投掷', rocket:'爆裂弹道',
};

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

function actionButton(label, className, onClick) {
  const button = element('button', className, label);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

function profileAccent(id, profile) {
  return previewColors[id] ?? profile.color ?? '#79ccd0';
}

function metal(ctx, top, bottom) {
  const fill = ctx.createLinearGradient(0, 52, 0, 134);
  fill.addColorStop(0, top);
  fill.addColorStop(0.47, '#33485b');
  fill.addColorStop(1, bottom);
  return fill;
}

function shape(ctx, points, fill, outline = '#070e17') {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function rectangle(ctx, x, y, w, h, fill, radius = 2, outline = '#0a101a') {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function line(ctx, x, y, endX, endY, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.lineWidth = 1.4;
}

function disk(ctx, x, y, radius, fill, outline = '#0a121d') {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.stroke();
}

function ribs(ctx, x, y, count, length, color) {
  for (let i = 0; i < count; i++) line(ctx, x + i * 6, y, x + i * 6 - 2, y + length, color, 1.2);
}

function sketchSidearm(ctx, id, color) {
  const long = id === 'repeater';
  const muzzle = long ? 343 : 314;
  const body = metal(ctx, long ? '#ae9fc8' : '#a0c6cd', '#142331');
  shape(ctx, [[117,72],[muzzle-11,72],[muzzle,79],[muzzle-5,96],[264,98],[249,107],[203,105],[179,145],[140,145],[154,98],[125,96]], body);
  shape(ctx, [[152,99],[188,101],[174,137],[141,137]], '#21313e');
  ribs(ctx, 156, 110, 5, 11, '#8497a1');
  rectangle(ctx, 199, 99, 54, 18, '#142333', 6);
  rectangle(ctx, 205, 102, 38, 10, '#0b141f', 4);
  rectangle(ctx, 137, 77, muzzle - 167, 8, '#627689');
  line(ctx, 139, 73, muzzle - 13, 73, '#e1e6ea', 1.6);
  rectangle(ctx, long ? 267 : 229, 83, long ? 46 : 31, 5, color, 2, null);
  ribs(ctx, 159, 82, 5, 9, '#101c28');
  if (long) ribs(ctx, 289, 78, 6, 6, '#1e2834');
  rectangle(ctx, 144, 66, 20, 7, '#344451');
  rectangle(ctx, muzzle - 25, 67, 10, 6, '#4d666c');
  rectangle(ctx, muzzle - 4, 81, 8, 9, '#18232d', 1);
  disk(ctx, 186, 99, 2.5, color);
}

function sketchRevolver(ctx, color) {
  const body = metal(ctx, '#cda98c', '#1e2531');
  shape(ctx, [[134,75],[184,68],[270,73],[281,86],[262,111],[206,111],[174,145],[133,136],[149,100]], body);
  shape(ctx, [[153,101],[183,103],[169,134],[144,129]], '#6a4139');
  line(ctx, 150, 125, 172, 128, color, 2);
  rectangle(ctx, 239, 75, 103, 22, body, 2);
  rectangle(ctx, 331, 76, 15, 20, '#27303d', 2);
  line(ctx, 260, 76, 340, 76, '#f0ca9e', 1.5);
  rectangle(ctx, 190, 72, 55, 34, '#677381', 13);
  rectangle(ctx, 193, 78, 48, 13, color, 4);
  ribs(ctx, 201, 85, 6, 14, '#27303a');
  line(ctx, 181, 70, 258, 73, '#f0c1a2', 1.4);
  rectangle(ctx, 203, 106, 38, 15, '#162736', 6);
  line(ctx, 211, 110, 224, 115, '#a78a79');
  shape(ctx, [[148,76],[151,63],[166,64],[177,74]], '#536174');
  rectangle(ctx, 318, 67, 12, 8, '#606b7b');
}

function sketchLongarm(ctx, id, color) {
  const sniper = id === 'sniper';
  const shotgun = id === 'shotgun';
  const compact = id === 'smg';
  const body = metal(ctx, shotgun ? '#c6a47f' : '#96aabe', '#152431');
  const stock = shotgun ? '#86533f' : '#2d3b4c';
  const muzzle = compact ? 329 : sniper ? 390 : 365;
  const forend = shotgun ? 303 : compact ? 275 : 312;
  shape(ctx, [[63,94],[102,89],[148,70],[267,70],[forend,80],[forend,94],[245,98],[233,108],[179,108],[167,119],[141,119],[151,100],[119,102],[77,121],[62,117]], body);
  shape(ctx, [[63,98],[106,91],[136,77],[146,89],[111,102],[78,117],[63,115]], stock);
  shape(ctx, [[169,99],[195,101],[183,134],[164,134]], '#263645');
  rectangle(ctx, 197, 99, 38, 17, '#14232f', 4);
  rectangle(ctx, 203, 101, 25, 9, '#0b131f', 4);
  if (id === 'smg' || id === 'rifle') {
    shape(ctx, [[231,96],[256,95],[259,119],[245,140],[226,137],[234,118]], '#293b4d');
    ribs(ctx, 235, 112, 3, 16, '#677a8c');
  } else if (sniper) {
    rectangle(ctx, 235, 96, 28, 16, '#233244', 2);
  }
  rectangle(ctx, forend-4, 81, muzzle-forend+4, shotgun ? 14 : 10, body, 1);
  rectangle(ctx, muzzle-6, 78, 14, shotgun ? 18 : 15, '#314251', 2);
  rectangle(ctx, 253, 79, forend-249, 17, shotgun ? '#9f6848' : '#536676', 3);
  ribs(ctx, 263, 80, shotgun ? 7 : compact ? 3 : 7, 12, '#263b49');
  line(ctx, 142, 72, 263, 72, '#d4e2e4', 1.6);
  rectangle(ctx, 185, 77, 53, 5, color, 1, null);
  disk(ctx, 170, 88, 2.7, color);
  if (sniper) {
    rectangle(ctx, 179, 64, 59, 9, '#242c39');
    rectangle(ctx, 181, 52, 105, 15, '#354358', 4);
    rectangle(ctx, 260, 48, 31, 22, '#52627b', 5);
    rectangle(ctx, 285, 52, 9, 14, color);
    rectangle(ctx, 218, 45, 16, 11, '#566279');
    line(ctx, 191, 54, 274, 54, '#c9d4e6', 1.2);
    line(ctx, 279, 104, 275, 130, '#516375', 2);
    line(ctx, 279, 104, 290, 128, '#516375', 2);
  } else if (id === 'rifle' || compact) {
    rectangle(ctx, 185, 61, compact ? 16 : 27, 12, '#3b4c65');
    rectangle(ctx, 188, 63, compact ? 8 : 18, 4, color, 2, null);
    rectangle(ctx, muzzle-22, 73, 8, 8, '#3c5364');
  } else {
    line(ctx, 267, 77, muzzle, 78, '#e0c4a7');
  }
  ribs(ctx, 146, 85, 6, 7, '#223240');
}

function sketchLauncher(ctx, color) {
  const body = metal(ctx, '#c7ad9a', '#2c3442');
  shape(ctx, [[59,80],[85,65],[348,65],[371,80],[368,97],[346,109],[88,109],[59,99]], body);
  rectangle(ctx, 84, 71, 266, 8, '#87959f');
  rectangle(ctx, 79, 91, 278, 8, '#46576a');
  for (const x of [94, 119, 285, 308]) rectangle(ctx, x, 67, 8, 38, '#253544');
  line(ctx, 126, 67, 278, 67, '#f2d2b7', 2);
  shape(ctx, [[148,108],[176,108],[178,139],[151,138]], '#304354');
  shape(ctx, [[234,105],[255,107],[246,137],[228,135]], '#283848');
  rectangle(ctx, 184, 96, 41, 19, '#263344');
  rectangle(ctx, 191, 98, 23, 8, color, 2, null);
  shape(ctx, [[166,63],[179,47],[223,47],[233,61]], '#465667');
  rectangle(ctx, 182, 50, 34, 7, '#95bfc0');
  for (let i = 0; i < 3; i++) line(ctx, 130 + 8 * i, 82, 126 + 8 * i, 90, color, 2);
  rectangle(ctx, 350, 73, 21, 28, color, 4);
  rectangle(ctx, 60, 72, 23, 31, '#303d4d', 5);
}

function sketchGrenade(ctx, color) {
  const fill = metal(ctx, '#b8c58b', '#24393a');
  shape(ctx, [[197,66],[243,66],[260,83],[261,120],[247,137],[197,137],[180,120],[180,86]], fill);
  shape(ctx, [[189,84],[251,84],[257,100],[252,117],[186,117],[183,101]], '#4e5f55');
  for (let x = 195; x < 253; x += 13) line(ctx, x, 85, x - 3, 117, '#7f9c7a', 1.25);
  rectangle(ctx, 190, 103, 60, 8, color, 2, null);
  rectangle(ctx, 198, 57, 47, 18, '#405553', 3);
  shape(ctx, [[201,57],[204,45],[229,45],[249,62],[244,70],[232,62],[210,57]], '#73888b');
  disk(ctx, 239, 46, 8, '#172631', '#dae2bd');
  line(ctx, 202, 68, 237, 68, '#e7eac5', 1);
  line(ctx, 202, 132, 241, 132, color);
}

function sketchFists(ctx, color) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(viewWidth/2 + 61*side, 6);
    ctx.rotate(0.12 * side);
    const fill = metal(ctx, '#aab5cb', '#192b42');
    shape(ctx, [[-37,87],[-30,68],[-18,58],[8,58],[29,68],[39,86],[36,109],[22,124],[-24,123],[-36,110]], fill);
    rectangle(ctx, -27, 113, 54, 20, '#28374d', 5);
    rectangle(ctx, -22, 119, 32, 6, color, 3, null);
    for (let shift = -18; shift < 21; shift += 13) {
      rectangle(ctx, shift, 68, 10, 21, '#576f92', 4);
      line(ctx, shift + 2, 70, shift + 7, 70, '#a5b4d8');
    }
    ctx.restore();
  }
}

function drawPreview(canvas, id, color) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(canvas.width/viewWidth, 0, 0, canvas.height/viewHeight, 0, 0);
  ctx.clearRect(0, 0, viewWidth, viewHeight);
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  const pool = ctx.createRadialGradient(220, 141, 3, 220, 141, 151);
  pool.addColorStop(0, '#050b12ce');
  pool.addColorStop(1, '#050b1200');
  ctx.save();
  ctx.translate(0, 116);
  ctx.scale(1, 0.24);
  ctx.fillStyle = pool;
  ctx.fillRect(48, -22, 344, 308);
  ctx.restore();
  ctx.save();
  ctx.translate(viewWidth/2, viewHeight/2);
  ctx.rotate(id === 'grenade' ? -0.13 : -0.095);
  ctx.translate(-viewWidth/2, -viewHeight/2 - 7);
  if (id === 'sidearm' || id === 'repeater') sketchSidearm(ctx, id, color);
  else if (id === 'revolver') sketchRevolver(ctx, color);
  else if (id === 'grenade') sketchGrenade(ctx, color);
  else if (id === 'launcher') sketchLauncher(ctx, color);
  else if (id === 'fists') sketchFists(ctx, color);
  else sketchLongarm(ctx, id, color);
  ctx.restore();
}

export function buildArmory(roster, readInventory, submit, { shop = false, currentId = 'fists' } = {}) {
  const root = element('section', 'armory');
  const overview = element('div', 'armory-overview');
  const directions = element('p', 'armory-directions',
    shop ? '购买武器即解锁无限备弹。战斗中按 R 装填。' : '选择已持有的武器。开局车房附近的军械店出售新装备。');
  const funds = element('div', 'armory-funds');
  const credit = element('strong');
  const cash = element('strong');
  const creditBox = element('div', 'armory-funds-item');
  const cashBox = element('div', 'armory-funds-item');
  creditBox.append(element('span', null, '军械补助'), credit);
  cashBox.append(element('span', null, '现金'), cash);
  funds.append(creditBox, cashBox);
  overview.append(directions, funds);

  const layout = element('div', 'armory-layout');
  const list = element('div', 'armory-list');
  list.setAttribute('aria-label', shop ? '军械店商品' : '已持有的装备');
  const initial = readInventory();
  const visible = Object.entries(roster).filter(([id]) => shop || id === 'fists' || initial.owned.includes(id));
  const firstMarketItem = visible.find(([id, profile]) => id !== 'fists' && Number.isFinite(profile.price) && !initial.owned.includes(id));
  let selected = shop && currentId === 'fists' && firstMarketItem ? firstMarketItem[0] : currentId;
  if (!visible.some(([id]) => id === selected)) selected = visible[0]?.[0] ?? 'fists';

  const stage = element('div', 'armory-inspect');
  const preview = element('div', 'armory-preview');
  const illustration = element('canvas');
  illustration.setAttribute('aria-hidden','true');
  illustration.width = 880;
  illustration.height = 356;
  const category = element('span', 'armory-category');
  const equipPill = element('span', 'armory-equipped');
  preview.append(illustration, category, equipPill);
  const detail = element('div', 'armory-details');
  const title = element('h3', 'armory-name');
  const description = element('p', 'armory-description');
  const loading = element('strong');
  const reserve = element('strong');
  const mode = element('strong');
  const stats = element('dl', 'armory-stats');
  for (const [label, value] of [['弹药容量', loading], ['当前备弹', reserve], ['方式', mode]]) {
    const cell = element('div');
    const valueCell = element('dd');
    valueCell.append(value);
    cell.append(element('dt', null, label), valueCell);
    stats.append(cell);
  }
  const feedback = element('span', 'armory-feedback');
  feedback.setAttribute('role', 'status');
  const actions = element('div', 'armory-actions');
  const buy = actionButton('购买', 'primary', () => act('buy'));
  const equip = actionButton('装备', '', () => act('equip'));
  actions.append(buy, equip);
  detail.append(title, description, stats, actions, feedback);
  stage.append(preview, detail);
  layout.append(list, stage);
  root.append(overview, layout);

  const rows = visible.map(([id, profile]) => {
    const row = actionButton('', 'armory-row', () => {
      selected = id;
      render();
    });
    row.style.setProperty('--weapon-accent', profileAccent(id, profile));
    const name = element('strong', null, profile.name);
    const type = element('small', null, profile.category);
    const badge = element('span', 'armory-row-status');
    const copy = element('span', 'armory-row-copy');
    copy.append(name, type);
    row.append(copy, badge);
    list.append(row);
    return { id, profile, row, badge };
  });

  function render(message = '') {
    const state = readInventory();
    const profile = roster[selected];
    if (!profile) return;
    const color = profileAccent(selected, profile);
    const owned = selected === 'fists' || state.owned.includes(selected);
    const canBuy = Number.isFinite(profile.price) && profile.price >= 0 && selected !== 'fists';
    const current = state.id === selected;
    const available = Math.max(0, state.cash) + Math.max(0, state.credit);
    const equippedAmmo = state.ammo[selected] ?? 0;
    const isMelee = !profile.clip;
    const allowsTrading = shop && state.shopAvailable;
    root.style.setProperty('--weapon-accent', color);
    credit.textContent = yuan(state.credit);
    cash.textContent = yuan(state.cash);
    for (const { id, profile: entry, row, badge } of rows) {
      row.setAttribute('aria-pressed', String(id === selected));
      const held = id === 'fists' || state.owned.includes(id);
      badge.textContent = id === state.id ? '已装备' : held ? '已持有' :
        Number.isFinite(entry.price) && entry.price >= 0 ? yuan(entry.price) : '任务解锁';
      badge.dataset.active = String(id === state.id);
    }
    category.textContent = profile.category;
    equipPill.textContent = current ? '已装备' : owned ? '已持有' : '';
    equipPill.hidden = !equipPill.textContent;
    title.textContent = profile.name;
    description.textContent = profile.description ?? '';
    loading.textContent = isMelee ? '近身' : owned ? `${equippedAmmo} / ${profile.clip}` : `${profile.clip}`;
    reserve.textContent = isMelee || !owned ? '—' : '∞';
    mode.textContent = shootingModes[profile.mode] ?? profile.category;

    buy.hidden = !shop || !canBuy || owned;
    buy.disabled = !allowsTrading || available < profile.price;
    buy.textContent = `购买 · ${yuan(profile.price)}`;
    equip.hidden = !owned;
    equip.disabled = current;
    equip.classList.toggle('primary', !shop);
    equip.textContent = current ? '已装备' : '装备';
    feedback.textContent = message || (
      shop && !allowsTrading ? '步行靠近军械店可交易。' :
      !owned && !canBuy ? '完成对应行动后解锁。' :
      !buy.hidden && buy.disabled ? '军械补助与现金不足。' : ''
    );
    drawPreview(illustration, selected, color);
  }

  function act(action) {
    const profile = roster[selected];
    if (!profile) return;
    const wasFocused = [buy, equip].includes(document.activeElement);
    if (!submit(action, selected)) {
      render('操作未完成，请检查当前状态。');
      return;
    }
    render({ buy: `已购买 ${profile.name}`, equip: `已装备 ${profile.name}` }[action]);
    if (wasFocused) {
      // A successful action may disable or hide the button that had keyboard focus.
      const target = action === 'buy' && !equip.disabled ? equip : rows.find(row => row.id === selected)?.row;
      target?.focus();
    }
  }

  render();
  return root;
}
