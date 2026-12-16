// Arcade values are tuned for the game's camera, streets and simulation scale.
const equipment = (name, category, description, style, color, mechanics) =>
  Object.freeze({ name, category, description, style, color, ...mechanics });

export const ARMORY = Object.freeze({
  fists: equipment('拳套', '徒手', '近身出拳，击中会使对手踉跄。', 'fists', '#f0cb9b',
    { mode: 'melee', price: 0, clip: 0, delay: .33, range: 43, damage: 24, stock: 0 }),
  sidearm: equipment('晨星手枪', '手枪', '轻快单发，短促回弹和金色火光。', 'pistol', '#ffd077',
    { mode: 'semi', price: 45, clip: 8, starterAmmo: 20, ammoPack: 16, ammoPrice: 13, stock: 240,
      delay: .29, reload: .68, range: 298, damage: 38, recoil: .32, spread: .018, pulse: .16 }),
  revolver: equipment('铜钟左轮', '左轮手枪', '沉重的单发冲击，橙金火舌与明显的回弹。', 'revolver', '#ff9d57',
    { mode: 'semi', price: 78, clip: 6, starterAmmo: 18, ammoPack: 12, ammoPrice: 19, stock: 144,
      delay: .48, reload: .94, range: 360, damage: 55, recoil: .78, spread: .023, pulse: .24 }),
  smg: equipment('夜蜂冲锋枪', '冲锋枪', '按住连续射击，短射程内形成密集的冷白火花。', 'smg', '#bde7ff',
    { mode: 'auto', price: 92, clip: 24, starterAmmo: 64, ammoPack: 48, ammoPrice: 25, stock: 240,
      delay: .082, reload: .88, range: 226, damage: 16, recoil: .24, spread: .105, pulse: .105 }),
  shotgun: equipment('短潮霰弹枪', '霰弹枪', '一次打出扇形弹群，近距离冲击最强。', 'shotgun', '#ffad62',
    { mode: 'semi', price: 108, clip: 5, starterAmmo: 14, ammoPack: 10, ammoPrice: 24, stock: 80,
      delay: .67, reload: 1.02, range: 174, damage: 16, recoil: .91, spread: .33, pellets: 7, pulse: .25 }),
  rifle: equipment('海岬突击步枪', '突击步枪', '每次扣动发出三连点射，镜头回弹有清晰节奏。', 'rifle', '#f6df8e',
    { mode: 'burst', price: 132, clip: 21, starterAmmo: 42, ammoPack: 30, ammoPrice: 25, stock: 210,
      delay: .38, burstDelay: .085, reload: 1.08, range: 365, damage: 22, recoil: .56, spread: .062, pulse: .15 }),
  sniper: equipment('雾线狙击步枪', '狙击步枪', '低频重响、远距离亮线与清晰的上膛间隔。', 'sniper', '#a9e7ef',
    { mode: 'semi', price: 157, clip: 4, starterAmmo: 12, ammoPack: 8, ammoPrice: 26, stock: 64,
      delay: 1.02, reload: 1.25, range: 585, damage: 82, recoil: 1.06, spread: .004, pulse: .34 }),
  grenade: equipment('橙灯手雷', '投掷装备', '弧线投掷，落地闪烁后爆开，越靠近中心威力越强。', 'grenade', '#ffbf5e',
    { mode: 'throw', price: 52, clip: 1, starterAmmo: 3, ammoPack: 3, ammoPrice: 28, stock: 16,
      delay: .66, reload: .43, range: 254, blastSize: 116, damage: 102, recoil: .28, pulse: .21 }),
  launcher: equipment('蓝焰火箭发射器', '重型装备', '蓝白尾焰，命中后产生强烈冲击波，发射间隔较长。', 'launcher', '#ff9854',
    { mode: 'rocket', price: 178, clip: 1, starterAmmo: 3, ammoPack: 2, ammoPrice: 39, stock: 12,
      delay: .97, reload: 1.18, range: 520, blastSize: 144, damage: 135, recoil: 1.2, pulse: .32 }),
  repeater: equipment('霓波连发器', '脉冲装备', '街机脉冲弹，带紫色残影和电子回声。', 'pulse', '#c49dff',
    { mode: 'auto', price: 148, clip: 18, starterAmmo: 36, ammoPack: 24, ammoPrice: 29, stock: 240,
      delay: .15, reload: .97, range: 248, damage: 26, recoil: .47, spread: .045, pulse: .23 }),
});

export const AMMO_WEAPONS = Object.freeze(Object.keys(ARMORY).filter(id => ARMORY[id].clip > 0));
export const STARTING_ARMORY_CREDIT = 360;
