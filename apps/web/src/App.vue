<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  Swords,
  Map as MapIcon,
  UsersRound,
  ScrollText,
  BookOpen,
  Dices,
  Volume2,
  VolumeX,
  LogOut,
  Settings,
  Maximize,
  Minimize,
  CircleHelp,
  X,
  Check,
  Copy,
  UserRound,
  Link2,
  LockKeyhole,
  ChevronRight,
  Feather,
  Crown,
  Signal,
  ArrowLeft,
  Award,
  TriangleAlert
} from 'lucide-vue-next'
import {
  active,
  achievements,
  arts,
  clock,
  evolutions,
  isSeed,
  keys,
  label,
  markSeconds,
  MIRE_SECONDS,
  MIRE_SPEED,
  passive,
  REACTION_CAP,
  REACTION_COOLDOWN,
  recipes,
  realmFloors,
  realmNodes,
  relics,
  RULESET_VERSION,
  sects,
  tints,
  traits,
  type Art,
  type Evo,
  type GameMode
} from '../../../packages/game-config'
import type { Journey, Visibility } from '../../../packages/protocol'
import { realmPlans } from '../../../packages/game-core/realm'
import {
  room,
  nickname as name,
  self,
  online,
  host,
  member,
  send,
  result,
  message,
  history,
  toast,
  loadHistory,
  profile,
  selection,
  temporary,
  unlocked,
  busy
} from './session'
import Arena from './Arena.vue'
import Loadout from './Loadout.vue'
import Archive from './Archive.vue'
import ReactionSummary from './ReactionSummary.vue'
import RealmHistory from './RealmHistory.vue'
import ReportPlayer from './ReportPlayer.vue'
import Account from './Account.vue'
import Party from './Party.vue'
import { audio, sound } from './sound'

type Page = keyof typeof pages | ''
const page = ref<Page>('')
const invite = ref('')
const inviteLink = computed(() => {
  if (!room.value?.invite) return ''
  return location.origin + location.pathname + '#invite=' + room.value.invite
})
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
function readInvite() {
  if (!location.hash.startsWith('#invite=')) return
  const token = location.hash.slice('#invite='.length)
  window.history.replaceState(null, '', location.pathname + location.search)
  if (room.value) return toast('请先离开当前房间再打开邀请')
  if (!/^[a-f0-9-]{36}$/.test(token)) return toast('邀请链接格式无效')
  invite.value = token
  page.value = 'party'
}
const mode = ref<GameMode>('quick')
const seedText = ref('')
const previewSeed = ref(0)
const preview = computed(() => realmPlans(previewSeed.value))
function parseSeed() {
  if (!seedText.value) return
  const seed = Number(seedText.value)
  return /^\d{1,10}$/.test(seedText.value) && isSeed(seed) ? seed : null
}
function openMap(seed = parseSeed()) {
  if (seed === null) return toast('秘境种子须为 0～4294967295 的整数')
  previewSeed.value = seed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  page.value = 'map'
}
function useMap() {
  seedText.value = String(previewSeed.value)
  mode.value = 'realm'
  page.value = ''
}
function journeyText(journey: Journey) {
  const seed = '种子 ' + journey.seed
  if (!journey.floors?.length) {
    const path = journey.path.map((k) => realmNodes[k]).join(' › ')
    return path ? seed + ' · ' + path : seed
  }
  const lines = journey.floors.map(({ routes, sealed, guardian }, i) => {
    const path = routes.map(({ choice, automatic }) => {
      const name = choice === 'trial' ? (sealed ? '阵眼已亮' : '阵眼未亮') : realmNodes[choice]
      return name + (automatic ? '（默认）' : '')
    })
    if (guardian) path.push(`守关${guardian.cleared ? '成功' : '失败'} ${guardian.seconds.toFixed(1)} 秒`)
    return realmFloors[i] + ' · ' + path.join(' › ')
  })
  return [seed, ...lines].join('\n')
}
const volume = ref(Number(localStorage.wdVol ?? 40)),
  muted = ref(localStorage.wdMute === 'yes')
const detail = ref(localStorage.wdDetail !== 'off'),
  motion = ref(localStorage.wdMotion !== 'off'),
  powerSaving = ref(localStorage.wdPowerSaving === 'on'),
  rightStick = ref(localStorage.wdRightStick === 'on')
const playing = computed(() => room.value?.phase === 'play')
const lobby = computed(() => room.value?.phase === 'lobby')
const fs = ref(false),
  selected = ref<Art>('sword')
const evolution = computed(() => evolutions[selected.value as Evo])
const combos = computed(() =>
  recipes.filter((r) => r.source === selected.value || r.finishers.includes(selected.value))
)
const allReady = computed(() => room.value?.members.every((m) => m.ready && m.online))
const seats = computed(() => [0, 1, 2, 3].map((i) => room.value?.members.find((m) => m.slot === i)))
const personalHistory = computed(() =>
  history.value.map((r) => ({ ...r, player: r.team.find((p) => p.id === self.value) }))
)
const pages = {
  map: '秘境分支图',
  party: '多人组队',
  loadout: '门派与法宝',
  archive: '修行录',
  account: '修行账号',
  manual: '功法图鉴',
  help: '玩法指南',
  history: '历练记录',
  quit: '退出秘境',
  settings: '游戏设置'
}
const motes = Array.from({ length: 44 }, (_, i) => ({
  left: ((i * 71) % 101) + '%',
  top: ((i * 43) % 97) + '%',
  animationDelay: -i * 0.81 + 's',
  animationDuration: 5 + (i % 8) + 's'
}))

function unlock() {
  audio(muted.value ? 0 : volume.value)
}
function fullscreen() {
  const a = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen?.()
  if (!a) toast('当前浏览器不支持全屏')
  else a.catch(() => toast('浏览器未开启全屏权限'))
}
function roll() {
  const pool = [
    '听雨客',
    '竹间月',
    '青衣剑仙',
    '风陵渡',
    '闲云鹤',
    '谢无尘',
    '江上雪',
    '小飞鸿',
    '叶知秋',
    '归山客',
    '月下仙',
    '洛长风',
    '云中客'
  ].filter((n) => n !== name.value)
  name.value = pool[Math.floor(Math.random() * pool.length)]
}
function submit(action: 'solo' | 'host' | 'party' | 'match', visibility: Visibility = 'private') {
  const id = name.value.trim()
  if (!id) return toast('请先写下道号')
  if (action === 'party') {
    page.value = 'party'
    return
  }
  const seed = mode.value === 'realm' ? parseSeed() : undefined
  if (seed === null) return toast('秘境种子须为 0～4294967295 的整数')
  const setup = { name: id, mode: mode.value, seed, ...selection.value }
  if (action === 'match') send('room:match', setup)
  else send('room:create', { ...setup, visibility, solo: action === 'solo' })
}
async function copyRoom(text: string, label: string) {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text)
    else {
      const el = document.createElement('textarea')
      el.value = text
      document.body.append(el)
      el.select()
      const ok = document.execCommand('copy')
      el.remove()
      if (!ok) throw Error()
    }
    toast(label + '已复制')
  } catch {
    toast('请手动复制' + label)
  }
}
function showHistory() {
  loadHistory()
  page.value = 'history'
}
function escape() {
  if (page.value) {
    page.value = ''
    return
  }
  if (playing.value) page.value = 'quit'
}
watch([muted, volume, detail, motion, powerSaving, rightStick], () => {
  localStorage.wdMute = muted.value ? 'yes' : 'no'
  localStorage.wdVol = volume.value
  localStorage.wdDetail = detail.value ? 'on' : 'off'
  localStorage.wdMotion = motion.value ? 'on' : 'off'
  localStorage.wdPowerSaving = powerSaving.value ? 'on' : 'off'
  localStorage.wdRightStick = rightStick.value ? 'on' : 'off'
  unlock()
})
watch(
  () => room.value?.phase,
  () => {
    page.value = ''
    invite.value = ''
  }
)
onMounted(() => {
  readInvite()
  window.addEventListener('hashchange', readInvite)
  window.setTimeout(() => {
    import('./field').catch(() => {})
  }, 1300)
  document.addEventListener('pointerdown', unlock, { once: true })
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button')) sound('tap')
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') escape()
  })
  document.addEventListener('fullscreenchange', () => (fs.value = !!document.fullscreenElement))
})
onUnmounted(() => window.removeEventListener('hashchange', readInvite))
</script>

<template>
  <main :class="{ playing, still: !motion }">
    <template v-if="!playing">
      <div class="scene"></div>
      <div class="lights" v-if="motion"><i v-for="(style, n) in motes" :key="n" :style="style" /></div>
      <div v-if="room" class="shade"></div>
    </template>
    <Arena
      v-else
      :detail="detail"
      :motion="motion"
      :covered="!!page"
      :right-stick="rightStick"
      :power-saving="powerSaving"
    />

    <nav class="tools" aria-label="游戏控制">
      <button class="disc" v-if="!playing" aria-label="玩法指南" title="玩法指南" @click="page = 'help'">
        <CircleHelp />
      </button>
      <button class="disc" v-else aria-label="退出秘境" title="退出秘境" @click="page = 'quit'">
        <LogOut />
      </button>
      <button
        class="disc"
        :aria-label="muted ? '开启声音' : '静音'"
        :title="muted ? '开启声音' : '静音'"
        @click="muted = !muted"
      >
        <VolumeX v-if="muted" /><Volume2 v-else />
      </button>
      <button class="disc" aria-label="游戏设置" title="游戏设置" @click="page = 'settings'">
        <Settings />
      </button>
    </nav>
    <footer v-if="!playing">
      <div class="status">
        <Signal :class="online ? 'green' : 'red'" :size="16" />{{ online ? '已连接' : '连接中…' }}
        <b class="version" /><span class="version">v{{ RULESET_VERSION }}</span>
        <template v-if="!room">
          <b />
          <button aria-label="修行账号" @click="page = 'account'">
            <UserRound :size="15" />{{ profile?.bound ? '已绑定' : temporary ? '临时游客' : '游客 · 绑定' }}
          </button>
        </template>
      </div>
      <button class="disc" title="全屏切换" aria-label="全屏切换" @click="fullscreen">
        <Minimize v-if="fs" /><Maximize v-else />
      </button>
    </footer>

    <section class="menu" v-if="!room" aria-label="主菜单">
      <div class="logo">
        <h1 aria-label="问道 天劫">
          <span>问</span><span>道</span><em>天<br />劫</em>
        </h1>
        <div class="ornament" aria-hidden="true">
          <svg viewBox="0 0 340 26" fill="none" stroke="currentColor">
            <g id="flourish">
              <path
                d="M2 13L115 12 124 6 143 6 150 13 142 20 130 20 126 17 132 13 147 13M103 13L113 18H121M114 12L122 12 126 9 129 12H140"
              />
              <path d="M87 13l6-3 6 3-6 3zM153 13l5-3 5 3-5 3z" fill="currentColor" />
            </g>
            <use href="#flourish" transform="translate(340) scale(-1 1)" />
            <path d="M160 13L170 3 180 13 170 23Z" />
            <path d="M165 13L170 7 175 13 170 19Z" fill="currentColor" />
          </svg>
        </div>
      </div>
      <div class="actions">
        <div class="identity">
          <label for="nickname"><Feather />道号</label>
          <input
            id="nickname"
            aria-label="道号"
            placeholder="输入道号"
            maxlength="10"
            v-model="name"
            autocomplete="off"
            @focus="($event.target as HTMLInputElement).select()"
            @keyup.enter="submit('solo')"
          />
          <button title="随机道号" aria-label="随机道号" @click="roll"><Dices /></button>
        </div>
        <button class="school" aria-label="选择门派和法宝" title="选择门派和法宝" @click="page = 'loadout'">
          <strong :style="{ color: arts[sects[selection.sect].start][3] }">
            {{ sects[selection.sect].name }}
          </strong>
          <span
            >{{ label(sects[selection.sect].start) }} ·
            {{ selection.relic ? relics[selection.relic].name : '选法宝' }}</span
          >
          <ChevronRight />
        </button>
        <div class="modes" role="group" aria-label="修炼模式">
          <button :aria-pressed="mode === 'quick'" @click="mode = 'quick'">
            快速渡劫 <small>5 分</small>
          </button>
          <button :aria-pressed="mode === 'realm'" @click="mode = 'realm'">
            秘境寻仙 <small>三层</small>
          </button>
        </div>
        <div v-if="mode === 'realm'" class="seed">
          <button @click="openMap()"><MapIcon :size="16" />分支图</button>
          <input
            v-model.trim="seedText"
            inputmode="numeric"
            maxlength="10"
            aria-label="秘境种子"
            placeholder="15～21 分钟 · 随机种子"
            @keyup.enter="submit('solo')"
          />
        </div>
        <button class="banner gold" :disabled="busy" @click="submit('solo')"><Swords />单人修炼</button>
        <button class="banner" :disabled="busy" @click="submit('party')"><UsersRound />多人组队</button>
        <div class="links">
          <button @click="page = 'manual'"><BookOpen />功法图鉴</button><i />
          <button @click="page = 'archive'"><Award />修行录</button><i />
          <button @click="showHistory"><ScrollText />历练记录</button>
        </div>
      </div>
    </section>

    <section class="panel lobby" v-else-if="lobby">
      <button class="back" aria-label="离开房间" @click="send('room:leave')"><ArrowLeft /></button>
      <h2>{{ room.mode === 'realm' ? '秘境寻仙' : '青云竹海' }}</h2>
      <div class="roomBody">
        <p v-if="room.mode === 'realm'" class="hint">
          三层同行 · 投票选路 · {{ room.seed === undefined ? '随机路线' : '种子 ' + room.seed }}
          <button v-if="room.seed !== undefined" class="text" @click="openMap(room.seed)">
            <MapIcon :size="16" />查看分支图
          </button>
        </p>
        <button class="copy" @click="copyRoom(room.code, '房间码')">
          房间码 <strong>{{ room.code }}</strong
          ><Copy :size="18" />
        </button>
        <div class="recruit">
          <span v-if="room.visibility === 'public'"><UsersRound :size="16" />公开房间</span>
          <span v-else><LockKeyhole :size="16" />私人房间</span>
          <button
            v-if="host"
            :disabled="busy"
            @click="send('room:visibility', room.visibility === 'public' ? 'private' : 'public')"
          >
            {{ room.visibility === 'public' ? '转为私人' : '公开招募' }}
          </button>
          <button
            v-if="host && !inviteLink"
            :disabled="busy || room.members.length === 4"
            @click="send('room:invite', true)"
          >
            <Link2 :size="15" />邀请好友
          </button>
        </div>
        <div v-if="host && inviteLink" class="record invitation">
          <div class="row">
            <button @click="copyRoom(inviteLink, '邀请链接')"><Copy :size="15" />复制邀请链接</button>
            <button :disabled="busy" @click="send('room:invite', false)">撤销邀请</button>
          </div>
          <small>{{ inviteLink }}</small>
          <p v-if="loopback">当前地址仅限本机。跨设备请改用局域网地址，或分享房间码。</p>
          <p v-else>请只发给好友。开局、房主离线或撤销后链接失效。</p>
        </div>
        <div class="seats">
          <div v-for="(s, i) in seats" :key="i" class="seat" :class="{ empty: !s }">
            <template v-if="s">
              <div class="avatar" :class="'a' + i"></div>
              <div class="seat-name">
                <span :style="{ color: tints[i] }">{{ s.name }}{{ s.id === self ? ' (我)' : '' }}</span>
                <small>{{ sects[s.sect].name }}{{ s.relic ? ' · ' + relics[s.relic].name : '' }}</small>
              </div>
              <Crown v-if="room.host === s.id" :size="18" />
              <small :class="{ green: s.ready }">{{
                !s.online ? '重连中' : s.ready ? '已准备' : '未准备'
              }}</small>
            </template>
            <template v-else><UserRound :size="20" />等待道友加入</template>
          </div>
        </div>
        <button class="text" @click="page = 'loadout'">更换门派和法宝 <ChevronRight :size="16" /></button>
        <p class="hint">
          {{ room.visibility === 'public' ? '公开招募中，满员或重连时暂时隐藏' : '仅凭房间码或好友邀请加入' }}
        </p>
      </div>
      <button v-if="host" class="banner gold" @click="send('game:start')" :disabled="!allReady">
        <Swords />{{ allReady ? '进入秘境' : '等待准备' }}
      </button>
      <button v-else class="banner gold" @click="send('room:ready', !member?.ready)">
        <Check />{{ member?.ready ? '取消准备' : '准备就绪' }}
      </button>
      <button class="text" @click="send('room:leave')">离开房间</button>
    </section>

    <section class="panel results" v-else-if="result">
      <h2>{{ result.won ? '渡劫成功' : '渡劫失败' }}</h2>
      <p class="hint">
        {{ result.reason }} · {{ result.realm ? '秘境寻仙' : '青云竹海' }} · {{ clock(result.seconds) }}
      </p>
      <p v-if="result.realm" class="journey">{{ journeyText(result.realm) }}</p>
      <div class="record" v-if="unlocked.length">
        <strong>新成就</strong>
        <div v-for="k in unlocked" :key="k">
          {{ achievements[k].name }} · 解锁{{ achievements[k].reward }}
        </div>
      </div>
      <div v-for="p in result.team" :key="p.id" class="record">
        <div class="row">
          <strong :style="{ color: tints[p.slot] }">{{ p.name }} {{ p.id === self ? '(我)' : '' }}</strong
          >境界 {{ p.lv }} 重
        </div>
        <small
          >{{ sects[p.sect].name }}{{ p.relic ? ' · ' + relics[p.relic].name : ''
          }}{{ p.left ? ' · 已离队' : '' }}</small
        >
        <div class="spaced">
          <span>伤害 {{ p.damage }}</span
          ><span>击杀 {{ p.kills }}</span
          ><span>承伤 {{ p.taken }}</span
          ><span>治疗 {{ p.healing }}</span
          ><span>救援 {{ p.saves }}</span>
        </div>
        <ReactionSummary :player="p" :team="result.team" />
        <small>{{
          keys
            .filter((k) => p.skills[k])
            .map((k) => label(k, p.skills[k]) + ' ' + p.skills[k])
            .join(' · ')
        }}</small>
      </div>
      <ReportPlayer :result="result" />
      <button class="banner gold" v-if="host" @click="send('game:again')">
        {{ room.members.length === 1 ? '再来一局' : '返回房间' }}
      </button>
      <p v-else class="hint">等待房主召集下一场试炼</p>
      <button class="text" @click="send('room:leave')">返回主菜单</button>
    </section>

    <div v-if="page" class="overlay" @click.self="page = ''">
      <section
        :key="page"
        role="dialog"
        aria-modal="true"
        :aria-label="pages[page]"
        class="panel"
        :class="page"
      >
        <button class="close" aria-label="关闭" @click="page = ''"><X /></button>
        <h2>{{ pages[page] }}</h2>
        <template v-if="page === 'map'">
          <p class="hint">种子 {{ previewSeed }} · 约 15～21 分钟<br />每列二选一，每层最后挑战蛟王。</p>
          <div v-for="(floor, i) in preview" :key="i" class="record">
            <strong>{{ realmFloors[i] }}</strong>
            <div class="forks">
              <span v-for="(fork, j) in floor.forks" :key="j">
                <span v-for="k in fork" :key="k">{{ realmNodes[k] }}</span>
              </span>
              <span>守关</span>
            </div>
          </div>
          <p class="hint">试炼需点亮阵眼。休整可复起全队，商人会用灵石换取突破。</p>
          <button v-if="!room" class="banner gold" @click="useMap">选用此种子</button>
          <button v-else class="text" @click="page = ''">返回房间</button>
        </template>
        <Loadout v-if="page === 'loadout'" @close="page = ''" />
        <Archive v-if="page === 'archive'" />
        <Account v-if="page === 'account'" />
        <Party
          v-if="page === 'party'"
          :mode="mode"
          :seed-text="seedText"
          :invite="invite"
          @create="submit('host', $event)"
          @match="submit('match')"
          @dismiss="invite = ''"
        />
        <template v-if="page === 'help'">
          <h3>一 · 入道</h3>
          <p>
            点道号下方的门派选择出战功法，各门派均从一重起步。用方向键或 WASD
            移动，触屏推左下角的固定摇杆，也可在空白处拖动。轻推慢走，松手停步。设置里可切换右手摇杆。
            靠近妖兽自动出招。
          </p>
          <h3>二 · 突破</h3>
          <p>
            靠近青色灵气自动拾取。突破时点击功法或按 1、2、3
            选取，最多兼修四种主动功法。战斗不会暂停，可以收起稍后再选。
            手机上，候选功法会排在摇杆对侧。按住摇杆，用另一只手直接点选。点「详情」查看效果和联动，
            点「稍后」收起，再点「功法突破」继续选择。
          </p>
          <h3>三 · 同行</h3>
          <p>
            私人房间可分享六位房间码或邀请链接。公共大厅可选队伍，也能快速匹配。全员准备后房主开局。
            灵气与功法各自独立。回春诀能为活着的道友疗伤，靠近倒地道友三秒可救援。
          </p>
          <h3>四 · 五行相生</h3>
          <p>
            玄冰诀命中后，以雷传导、以剑碎冰，或接太极阵困敌。回春诀的飞花遇离火符可引发燎原，剑招命中燃烧的妖兽可熔金。冰火并存时，剑招优先碎冰。
            突破时，能与自己或队友搭配的功法会显示联动名称。
          </p>
          <h3>五 · 渡劫</h3>
          <p>快速渡劫中，第四分钟青鳞蛟王现身，在五分钟时限内斩灭妖王。全队倒下或超时则挑战失败。</p>
          <h3>六 · 秘境寻仙</h3>
          <p>
            在主菜单切换模式，留空种子随机出发，也可输入历练记录中的种子重走旧路。
            每层投票选路三次，各守住百秒，再于 75 秒内击败蛟王。功法、气血和灵石带到下一层。
            试炼需分别站入两处阵眼，同时守满三秒。只剩一人在线存活时守任一处即可。
          </p>
          <h3>七 · 修行录</h3>
          <p>完成对局可达成成就，解锁藏经阁、妖兽图鉴与法宝。法宝限一件，只影响首次突破的候选功法。</p>
          <button class="text" @click="page = 'manual'">查阅功法图鉴 <ChevronRight :size="16" /></button>
        </template>
        <template v-if="page === 'manual'">
          <h3>主动功法 · 最多四种</h3>
          <div class="library">
            <button v-for="k in active" :key="k" :class="{ selected: k === selected }" @click="selected = k">
              <b :style="{ color: arts[k][3] }">{{ arts[k][2] }}</b
              >{{ arts[k][0] }}
            </button>
          </div>
          <h3>被动功法 · 最多六种</h3>
          <div class="library">
            <button v-for="k in passive" :key="k" :class="{ selected: k === selected }" @click="selected = k">
              <b :style="{ color: arts[k][3] }">{{ arts[k][2] }}</b
              >{{ arts[k][0] }}
            </button>
          </div>
          <div class="record">
            <div class="row">
              <strong>{{ arts[selected][0] }}</strong>
              <small>五行属{{ traits[selected].element }} · {{ traits[selected].tag }}</small>
            </div>
            <p>{{ arts[selected][1] }}</p>
            <div v-for="r in combos" :key="r.name" class="recipe">
              <strong :style="{ color: r.color }">{{ r.name }}</strong>
              {{ label(r.source) }} → {{ r.finishers.map((k) => label(k)).join('或') }}
              <div>
                <small>
                  {{ markSeconds[r.source] }} 秒内接招，追加 {{ r.scale * 100 }}% 伤害。
                  <template v-if="r.spread">
                    波及 {{ r.radius }} 步内最近的 {{ r.spread }} 只，伤害减半。
                  </template>
                  <template v-if="r.kind === 'mire'">
                    移速降至 {{ MIRE_SPEED * 100 }}%，持续 {{ MIRE_SECONDS }} 秒。
                  </template>
                </small>
              </div>
            </div>
            <small v-if="evolution"
              >进化为「{{ evolution[0] }}」· 本功法五重 + {{ arts[evolution[1]][0] }}三重<br />{{
                evolution[2]
              }}</small
            >
            <small v-else>最高五重</small>
          </div>
          <p v-if="combos.length" class="hint">
            可与队友接招 · 同一目标每 {{ REACTION_COOLDOWN }} 秒至多一次，最高 {{ REACTION_CAP }} 点
          </p>
        </template>
        <template v-if="page === 'settings'">
          <label class="row"
            >游戏声音<input type="checkbox" v-model="muted" :true-value="false" :false-value="true"
          /></label>
          <label class="row"
            >音量 <input type="range" min="0" max="100" v-model.number="volume" /> {{ volume }}%</label
          >
          <label class="row">显示伤害和治疗数字<input type="checkbox" v-model="detail" /></label>
          <label class="row">环境动效<input type="checkbox" v-model="motion" /></label>
          <label class="row">
            省电模式 · 战场限 30 帧{{ playing ? '（下局生效）' : '' }}
            <input type="checkbox" v-model="powerSaving" />
          </label>
          <label class="row touch-setting">
            右手摇杆 · 左手选招<input type="checkbox" v-model="rightStick" />
          </label>
          <button class="row" @click="fullscreen">全屏显示 <Maximize :size="18" /></button>
          <p v-if="playing" class="hint">对局仍在进行中</p>
          <button class="banner gold" @click="page = ''">完成</button>
        </template>
        <template v-if="page === 'history'">
          <p class="hint">当前{{ profile?.bound ? '账号' : '游客' }}最近二十场历练</p>
          <RealmHistory :results="history" />
          <div class="blank" v-if="!history.length">
            <ScrollText :size="48" />暂无历练记录<small>完成一次渡劫后，战绩将在此留存。</small>
          </div>
          <div v-for="r in personalHistory" :key="r.id" class="record">
            <div class="row">
              <strong :class="r.won ? 'green' : ''">{{ r.won ? '渡劫成功' : '渡劫失败' }}</strong
              ><small>{{ new Date(r.at).toLocaleString('zh-CN') }}</small>
            </div>
            {{ r.realm ? '秘境寻仙' : '青云竹海' }} · {{ r.team.length }}人 · {{ clock(r.seconds) }}
            <p v-if="r.realm" class="journey">{{ journeyText(r.realm) }}</p>
            <button v-if="r.realm" class="text" @click="openMap(r.realm.seed)">
              <MapIcon :size="16" />重走此境
            </button>
            <div v-if="r.player">
              {{ sects[r.player.sect].name }}{{ r.player.relic ? ' · ' + relics[r.player.relic].name : '' }} ·
              击杀 {{ r.player.kills }} · 治疗 {{ r.player.healing }}{{ r.player.left ? ' · 已离队' : '' }}
              <ReactionSummary :player="r.player" :team="r.team" />
            </div>
            <ReportPlayer :result="r" />
          </div>
        </template>
        <template v-if="page === 'quit'">
          <p class="hint">离开本局后将无法重新加入，战斗仍在继续。</p>
          <button class="banner gold" @click="page = ''">继续战斗</button>
          <button class="text" @click="send('room:leave')">确认退出</button>
        </template>
      </section>
    </div>
    <div class="toast" v-if="message || (!online && room)">
      <TriangleAlert :size="17" />{{ message || '连接中断，正在尝试重连…' }}
    </div>
  </main>
</template>
