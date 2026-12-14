export const RULESET_VERSION = '0.6.0-dev'
export const SIZE = 1920,
  EDGE = 128,
  MID = SIZE / 2
export const RATE = 30,
  DURATION = 300,
  GRACE = 30,
  BLOOM_RANGE = 245
export const stages = ['炼气', '筑基', '金丹', '元婴', '渡劫']
export const tints = ['#74f9db', '#ffd277', '#b1b2ff', '#ffa5b4']
export const arts = {
  sword: ['御剑诀', '飞剑自动追击附近妖兽，提升剑伤与剑数。', '剑', '#83edea'],
  thunder: ['五雷正法', '召雷轰击多个目标，提升雷伤与目标数。', '雷', '#cab1ff'],
  fire: ['离火符', '引燃目标周围的妖兽，持续灼烧两秒。', '火', '#ff9f60'],
  ice: ['玄冰诀', '释放寒冰环，对范围内妖兽造成伤害与减速。', '冰', '#8bdcff'],
  guard: ['护体剑阵', '飞剑环身，对周围妖兽造成持续剑伤。', '阵', '#ffe283'],
  yin: ['太极阵', '脚下展开阴阳阵，持续伤害阵内妖兽。', '道', '#a8f7d4'],
  bloom: ['回春诀', '飞花伤敌，每三秒为附近生命比例最低的道友或自己疗伤。', '花', '#ffbcd7'],
  power: ['破军心法', '每级增加 15% 全功法伤害。', '力', '#ffa488'],
  haste: ['疾风步', '每级增加 12% 施法速度。', '风', '#89e9c4'],
  speed: ['踏云诀', '每级增加 8% 移动速度。', '云', '#98cff8'],
  life: ['长生诀', '每级增加 25 点生命上限，立即恢复 40 点。', '生', '#b5f498'],
  magnet: ['引灵术', '每级扩大 40 步灵气拾取范围。', '灵', '#e5c3ff'],
  crit: ['洞明诀', '每级增加 8% 双倍伤害暴击率。', '明', '#ffda88']
} as const
export type Art = keyof typeof arts
export const keys = Object.keys(arts) as Art[]
export const active: Art[] = ['sword', 'thunder', 'fire', 'ice', 'guard', 'yin', 'bloom']
export const passive = keys.filter((k) => !active.includes(k))
export const sects = {
  shushan: { name: '蜀山剑宗', start: 'sword', style: '飞剑追敌' },
  longhu: { name: '龙虎山', start: 'thunder', style: '群雷破阵' },
  baihua: { name: '百花谷', start: 'bloom', style: '飞花济世' }
} as const
export type Sect = keyof typeof sects
export const defaultSect: Sect = 'shushan'
export type PersonalBest = { lv: number; kills: number; saves: number; healing: number; won: boolean }
export const achievements = {
  study: { name: '初窥门径', goal: '单局达到五重', reward: '藏经阁 · 寒玉佩', earned: (p) => p.lv >= 5 },
  hunt: {
    name: '百妖斩',
    goal: '单局击杀百只妖兽',
    reward: '妖兽图鉴 · 赤焰灯',
    earned: (p) => p.kills >= 100
  },
  aid: {
    name: '妙手回春',
    goal: '单局救援一次或回春治疗 60 点',
    reward: '护心镜',
    earned: (p) => p.saves >= 1 || p.healing >= 60
  },
  victory: { name: '初渡天劫', goal: '斩灭青鳞蛟王', reward: '两仪盘', earned: (p) => p.won }
} satisfies Record<
  string,
  { name: string; goal: string; reward: string; earned: (p: PersonalBest) => boolean }
>
export type Achievement = keyof typeof achievements
const achievementKeys = Object.keys(achievements) as Achievement[]
export function earnedAchievements(best: PersonalBest) {
  return achievementKeys.filter((k) => achievements[k].earned(best))
}
export const relics = {
  jade: { name: '寒玉佩', art: 'ice', requires: 'study' },
  lantern: { name: '赤焰灯', art: 'fire', requires: 'hunt' },
  mirror: { name: '护心镜', art: 'guard', requires: 'aid' },
  compass: { name: '两仪盘', art: 'yin', requires: 'victory' }
} as const satisfies Record<string, { name: string; art: Art; requires: Achievement }>
export type Relic = keyof typeof relics
export type Loadout = { sect: Sect; relic: Relic | null }
export const defaultLoadout: Loadout = { sect: defaultSect, relic: null }
export function isSect(v: unknown): v is Sect {
  return typeof v === 'string' && Object.hasOwn(sects, v)
}
export function isRelic(v: unknown): v is Relic {
  return typeof v === 'string' && Object.hasOwn(relics, v)
}
export const evolutions = {
  sword: ['万剑归宗', 'haste', '万剑齐发，额外召出三柄飞剑。'],
  thunder: ['九霄神雷', 'crit', '雷击威力翻倍，额外劈中三个目标。'],
  fire: ['焚天真火', 'power', '大幅扩大火海，灼烧伤害翻倍。']
} as const
export type Evo = keyof typeof evolutions
export const evolved = Object.keys(evolutions) as Evo[]
export function label(k: Art, level = 1) {
  return level === 6 ? evolutions[k as Evo][0] : arts[k][0]
}
export function pace(lv: number) {
  return 180 * (1 + 0.08 * lv)
}
export function clock(n: number) {
  return [Math.floor(n / 60), Math.floor(n % 60)].map((i) => String(i).padStart(2, '0')).join(':')
}
export const mobs = [
  { name: '魇灵', hp: 16, speed: 69, hit: 9, r: 15 },
  { name: '妖狼', hp: 29, speed: 115, hit: 12, r: 19 },
  { name: '幽魂', hp: 48, speed: 61, hit: 11, r: 19 },
  { name: '赤煞', hp: 185, speed: 53, hit: 21, r: 34 },
  { name: '青鳞蛟王', hp: 10400, speed: 49, hit: 24, r: 58 }
]
