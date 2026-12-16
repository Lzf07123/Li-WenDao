<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { LogOut, Swords, ChevronsUp, ChevronDown, CircleArrowUp, Compass } from 'lucide-vue-next'
import {
  DURATION,
  keys,
  arts,
  evolutions,
  label,
  NODE_SECONDS,
  recipes,
  realmNodes,
  SEAL_SECONDS,
  sects,
  stages,
  tints,
  clock,
  type Art,
  type Evo
} from '../../../packages/game-config'
import { frame, me, self, send, move, toast } from './session'
import { direction, dragStick, stickRadius } from './controls'
import { InputStream } from './commands'
import RouteBallot from './RouteBallot.vue'
const props = defineProps<{ detail: boolean; motion: boolean; covered: boolean }>()
defineEmits<{ exit: [] }>()
const field = ref<HTMLElement>()
const hide = ref(false),
  loading = ref(true)
const time = computed(() => Math.floor(frame.value?.time || 0))
const realm = computed(() => frame.value?.realm)
const voting = computed(() => !!realm.value?.ballot)
const trial = computed(() => realm.value?.trial)
const trialGoal = computed(() => {
  const t = trial.value
  if (!t) return ''
  if (t.held >= SEAL_SECONDS) return '阵眼已点亮 · 抵御余下妖潮'
  const goal = t.required === 1 ? '守任一阵眼' : '分守两处阵眼'
  return goal + ' · ' + t.held.toFixed(1) + ' / ' + SEAL_SECONDS + ' 秒'
})
const boss = computed(() => frame.value?.enemies.find((e) => e.kind === 4))
const friends = computed(() => frame.value?.players.filter((p) => p.id !== self.value && p.online) ?? [])
const available = computed(() => !voting.value && me.value?.hp && frame.value?.options.length)
const cards = computed(() => available.value && !hide.value && !props.covered)
const known = computed(() => keys.filter((k) => me.value?.skills[k]))
function comboNames(art: Art) {
  const learned = (k: Art) => frame.value?.players.some((p) => p.online && p.skills[k])
  return recipes
    .filter((r) =>
      r.source === art ? r.finishers.some(learned) : r.finishers.includes(art) && learned(r.source)
    )
    .map((r) => r.name)
}
const stage = computed(() =>
  realm.value ? '第' + realm.value.floor + '层' : stages[Math.min(4, Math.floor(time.value / 60))]
)
let picked = -1
watch(
  () => frame.value?.ticket,
  (t) => {
    if (t !== picked) hide.value = false
  }
)
function choose(k: Art) {
  if (!cards.value || !frame.value) return
  picked = frame.value.ticket
  send('skill:choose', { art: k, ticket: picked })
  hide.value = true
}
const joy = ref({ x: 0, y: 0 }),
  base = ref<{ x: number; y: number }>()
const down = new Set<string>()
const input = () => direction(down, joy.value)
let pointer = -1,
  inputs = new InputStream(),
  timer: number | undefined,
  dispose: (() => void) | undefined,
  finished = false
function update(dragging = false) {
  clearTimeout(timer)
  if (!frame.value || voting.value) return
  const { packet, reliable, delay } = inputs.poll(input(), performance.now(), dragging)
  if (packet) move(packet, !!reliable)
  if (delay !== undefined && !finished) timer = window.setTimeout(() => update(dragging), delay)
}
watch(
  frame,
  (next, prev) => {
    if (!next || !prev || next.stream !== prev.stream) {
      inputs = new InputStream(next?.stream)
      update()
    }
    inputs.acknowledge(next?.input)
  },
  { immediate: true, flush: 'sync' }
)
function key(e: KeyboardEvent) {
  if (e.repeat || props.covered || voting.value) return
  if (/^Digit[123]$/.test(e.code) && e.type === 'keydown') {
    const k = frame.value?.options[Number(e.key) - 1]
    if (k) choose(k)
  }
  if (!/^(Key[WASD]|Arrow(Left|Right|Up|Down))$/.test(e.code)) return
  e.preventDefault()
  if (e.type === 'keydown') down.add(e.code)
  else down.delete(e.code)
  update()
}
function start(e: PointerEvent) {
  if (pointer !== -1) return
  pointer = e.pointerId
  ;(e.currentTarget as HTMLElement).setPointerCapture(pointer)
  base.value = { x: e.clientX, y: e.clientY }
}
function drag(e: PointerEvent) {
  if (e.pointerId !== pointer || !base.value) return
  const next = dragStick(base.value, e.clientX, e.clientY)
  base.value = next.base
  joy.value = next.joy
  update(true)
}
function end(e?: PointerEvent) {
  if (e && e.pointerId !== pointer) return
  base.value = undefined
  pointer = -1
  joy.value = { x: 0, y: 0 }
  update()
}
function clear() {
  down.clear()
  end()
}
watch([() => props.covered, voting], clear, { flush: 'sync' })
onMounted(async () => {
  window.addEventListener('blur', clear)
  window.addEventListener('keydown', key)
  window.addEventListener('keyup', key)
  try {
    const { mount } = await import('./field')
    if (finished) return
    dispose = mount(field.value!, {
      frame: () => frame.value,
      me: () => me.value,
      dir: () => inputs.read(input()),
      details: () => props.detail,
      motion: () => props.motion
    })
    loading.value = false
  } catch {
    toast('战场资源加载失败，请刷新重连')
  }
})
onBeforeUnmount(() => {
  finished = true
  window.removeEventListener('blur', clear)
  window.removeEventListener('keydown', key)
  window.removeEventListener('keyup', key)
  clear()
  dispose?.()
})
</script>
<template>
  <section class="arena">
    <div ref="field" class="field"></div>
    <div
      v-show="!voting"
      class="pad"
      @pointerdown="start"
      @pointermove="drag"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
      @contextmenu.prevent
    >
      <div
        class="stick"
        :class="{ dragging: base }"
        :style="base ? { left: base.x + 'px', top: base.y + 'px' } : {}"
      >
        <i :style="{ transform: `translate(${joy.x * stickRadius}px, ${joy.y * stickRadius}px)` }" />
      </div>
    </div>
    <div v-if="loading" class="load">正在进入青云竹海…</div>
    <button class="disc exit" aria-label="退出秘境" @click="$emit('exit')"><LogOut /></button>
    <RouteBallot v-if="realm?.ballot" :realm="realm" />
    <template v-else-if="me && frame">
      <div class="hud">
        <div class="vitals">
          <div class="avatar" :class="'a' + me.slot"></div>
          <div class="bars">
            <div class="who">
              <b :title="sects[me.sect].name"
                ><i :style="{ color: arts[sects[me.sect].start][3] }">{{ arts[sects[me.sect].start][2] }}</i
                >{{ me.name }}</b
              ><span>{{ stage }} · {{ me.lv }} 重</span>
            </div>
            <div class="meter health">
              <i :style="{ width: (me.hp / me.max) * 100 + '%' }" /><span>{{ me.hp }} / {{ me.max }}</span>
            </div>
            <div class="meter xp"><i :style="{ width: (me.xp / me.need) * 100 + '%' }" /></div>
          </div>
        </div>
        <div class="team" v-for="p in friends" :key="p.id">
          <b :style="{ color: tints[p.slot] }" :title="sects[p.sect].name"
            >{{ arts[sects[p.sect].start][2] }} · {{ p.name }}</b
          >
          <div class="meter health"><i :style="{ width: (p.hp / p.max) * 100 + '%' }" /></div>
          <span v-if="!p.hp">救援 {{ Math.ceil(3 - p.rescue) }}s</span>
        </div>
      </div>
      <div class="timer">
        <span>{{ realm?.node ? realmNodes[realm.node] : '青云竹海' }}</span>
        <strong>{{ clock(realm?.remaining ?? DURATION - time) }}</strong
        ><span><Swords :size="15" />{{ me.kills }}</span>
      </div>
      <div class="boss" v-if="boss">
        青鳞蛟王 · {{ Math.ceil((boss.hp / boss.max) * 100) }}%
        <div class="meter health"><i :style="{ width: (boss.hp / boss.max) * 100 + '%' }" /></div>
      </div>
      <div v-else-if="realm?.node" class="objective">
        <template v-if="realm.bonus && realm.remaining > NODE_SECONDS - 6">{{ realm.bonus }}</template>
        <template v-else
          >{{ realm.step }}/4 · {{ realmNodes[realm.node] }} · {{ trialGoal || '抵御妖潮' }}</template
        >
      </div>
      <div class="notice" v-if="!me.hp">
        倒地 · 等待道友救援 {{ me.rescue > 0 ? Math.ceil(3 - me.rescue) + ' 秒' : '' }}
      </div>
      <div class="notice" v-else-if="!realm && time >= 240 && time < 244">天劫降临 · 斩灭青鳞蛟王</div>
      <div class="notice" v-else-if="!realm && time < 7 && !cards">
        <Compass /> <span class="kb">WASD / 方向键移动</span><span class="touch">拖动屏幕移动</span> ·
        {{ sects[me.sect].style }} · 拾取灵气
      </div>
      <div class="known" v-show="!cards">
        <div v-for="k in known" :key="k" :title="label(k, me.skills[k])" :style="{ color: arts[k][3] }">
          {{ arts[k][2] }}<small>{{ me.skills[k] === 6 ? '★' : me.skills[k] }}</small>
        </div>
      </div>
      <button v-if="available && hide" class="upgrade" @click="hide = false">
        <ChevronsUp />功法突破 ×{{ me.pending }}
      </button>
      <div v-if="cards" class="cards">
        <div class="pickHead">
          <CircleArrowUp :size="17" />境界突破 · 选择功法
          <button @click="hide = true">稍后 <ChevronDown :size="14" /></button>
        </div>
        <div class="pickRow">
          <button v-for="(k, n) in frame.options" :key="k" @click="choose(k)">
            <kbd>{{ n + 1 }}</kbd
            ><b :style="{ color: arts[k][3] }">{{ arts[k][2] }}</b>
            <strong
              >{{ label(k, me.skills[k] + 1) }}
              <em>{{
                me.skills[k] === 5 ? '进化' : me.skills[k] ? '＋' + (me.skills[k] + 1) : '新'
              }}</em></strong
            >
            <span>
              {{ me.skills[k] === 5 ? evolutions[k as Evo][2] : arts[k][1] }}
              <span class="combos">
                <em v-for="name in comboNames(k)" :key="name">{{ name }}</em>
              </span>
            </span>
          </button>
        </div>
      </div>
    </template>
  </section>
</template>
<style>
.arena,
.field,
.pad {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none;
}
.arena {
  font-family: var(--sans);
  pointer-events: none;
  background: #09222c;
}
.field canvas {
  display: block;
}
.pad,
.arena button {
  pointer-events: auto;
}
.playing .tools,
.exit {
  top: 16px;
  right: 20px;
  gap: 8px;
}
.exit {
  position: absolute;
  right: 120px;
  z-index: 1;
}
.playing .disc {
  width: 42px;
  height: 42px;
}
.load,
.notice {
  white-space: nowrap;
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  color: #ffedbe;
}
.hud {
  position: absolute;
  left: 20px;
  top: 16px;
  width: 255px;
  font-size: 14px;
}
.vitals,
.team,
.timer,
.notice,
.boss,
.upgrade {
  display: flex;
  align-items: center;
  gap: 10px;
  background: #021924db;
  padding: 10px 14px;
  border: 1px solid #ceb37ba6;
  border-radius: 5px;
  box-shadow: 0 4px 12px #0003;
}
.vitals {
  padding: 9px 13px 10px 6px;
}
.vitals .avatar {
  height: 54px;
  width: 54px;
}
.bars {
  flex: 1;
  min-width: 0;
}
.meter {
  background: #101b20;
  height: 8px;
  position: relative;
  border: 1px solid #ddc09070;
  border-radius: 2px;
  overflow: hidden;
}
.meter span {
  position: absolute;
  font: bold 11px/1 sans-serif;
  inset: 0;
  text-align: center;
  text-shadow: 0 1px 3px black;
}
.meter i {
  display: block;
  height: 100%;
  transition: width 0.12s;
  background: linear-gradient(#ff8365, #b43326);
}
.who {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
  margin-bottom: 5px;
  color: var(--gold);
  white-space: nowrap;
}
.who b,
.team b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 110px;
  color: var(--ivory);
}
.who i {
  font: bold 1em var(--serif);
  margin-right: 0.4em;
}
.health {
  height: 15px;
}
.xp {
  margin-top: 5px;
}
.xp i {
  background: linear-gradient(#6dffeb, #1cba9c);
}
.team {
  font-size: 12px;
  margin-top: 4px;
  width: 84%;
  padding: 6px 10px;
}
.team .health {
  flex: 1;
  height: 6px;
}
.timer {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  border-radius: 2px;
  padding: 6px 23px;
  gap: 20px;
}
.timer span {
  display: flex;
  align-items: center;
  gap: 7px;
  font: 600 14px var(--serif);
  letter-spacing: 0.08em;
  color: var(--gold);
}
.timer strong {
  font: 600 24px/1.4 var(--sans);
  font-variant-numeric: tabular-nums;
}
.boss {
  position: absolute;
  top: 74px;
  left: 50%;
  transform: translateX(-50%);
  width: min(33%, 420px);
  font-size: 14px;
  flex-flow: column;
  gap: 5px;
}
.boss .health {
  height: 9px;
  width: 100%;
}
.objective {
  position: absolute;
  top: 72px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 12px;
  background: #021924db;
  border: 1px solid #ceb37b99;
  border-radius: 4px;
  font-size: 13px;
  color: var(--gold);
  white-space: nowrap;
}
.notice {
  top: auto;
  bottom: 15%;
  font: 16px var(--serif);
  padding: 8px 18px;
}
.touch,
.stick {
  display: none;
}
.stick {
  position: absolute;
  width: 118px;
  height: 118px;
  border-radius: 50%;
  background: #05212b61;
  border: 2px solid #ffebc884;
  left: 90px;
  top: calc(100% - 100px);
  place-items: center;
  transform: translate(-50%, -50%);
}
.stick.dragging {
  display: grid;
}
.stick i {
  width: 46px;
  height: 46px;
  border-radius: 50%;
  border: 2px solid #ffdc94b0;
  background: #d3be8e60;
}
.known {
  position: absolute;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 7px;
  justify-content: center;
}
.known div,
.pickRow b {
  height: 45px;
  width: 45px;
  position: relative;
  background: #041822ea;
  display: grid;
  place-items: center;
  font: bold 24px var(--serif);
  border: 1px solid #f4d692b4;
  border-radius: 6px;
}
.known small {
  position: absolute;
  font: bold 12px var(--sans);
  bottom: -4px;
  right: -3px;
  color: var(--gold);
  background: #081922;
  padding: 0 4px;
  border-radius: 4px;
}
.cards,
.upgrade {
  position: absolute;
  bottom: 22px;
  left: 50%;
  transform: translateX(-50%);
}
.pickHead {
  margin: 0 auto 8px;
  background: #051b28eb;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--gold);
  width: fit-content;
  padding: 4px 12px;
  border: 1px solid #ddc7868c;
  border-radius: 5px;
  font-size: 15px;
}
.pickHead button {
  font-size: 13px;
  padding: 7px 0 7px 12px;
  border-left: 1px solid #f3d48966;
}
.pickRow {
  display: flex;
  gap: 12px;
}
.pickRow button {
  position: relative;
  display: grid;
  grid-template-columns: 46px 1fr;
  grid-template-rows: auto 1fr;
  width: min(25vw, 240px);
  text-align: left;
  gap: 4px 12px;
  background: linear-gradient(120deg, #15424afa, #081d29f7);
  padding: 17px 14px;
  box-shadow:
    inset 0 0 0 4px #081d24,
    0 4px 12px #0005;
  border: 1px solid var(--gold);
  border-radius: 5px;
}
.pickRow button:hover {
  background: #21505a;
  transform: translateY(-3px);
}
.pickRow b {
  grid-row: span 2;
  border-radius: 50%;
  align-self: center;
}
.pickRow strong {
  font: 700 17px var(--serif);
  color: var(--gold);
}
.pickRow em {
  font: 12px var(--sans);
  color: #82e5ba;
}
.pickRow span {
  font-size: 12px;
  line-height: 1.45;
  color: #c2d5d5;
}
.combos {
  display: flex;
  flex-wrap: wrap;
  column-gap: 0.6em;
}
.pickRow .combos em {
  font-size: inherit;
  white-space: nowrap;
}
.pickRow kbd {
  position: absolute;
  top: 1px;
  right: 4px;
  color: #f0d08d99;
}
button.upgrade {
  bottom: 85px;
  color: var(--gold);
  white-space: nowrap;
  transform: translateX(-50%) !important;
}
@media (pointer: coarse), (max-width: 760px) {
  .stick {
    display: grid;
  }
  .kb,
  .pickRow kbd {
    display: none;
  }
  .touch {
    display: block;
  }
  .known {
    left: auto;
    right: 15px;
    transform: none;
    gap: 4px;
    width: 190px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .known div {
    height: 33px;
    width: 33px;
    font-size: 16px;
  }
  .known small {
    font-size: 10px;
  }
  .cards {
    bottom: auto;
    top: 20%;
    left: auto;
    right: 10px;
    transform: none;
  }
  .pickRow {
    flex-direction: column;
    gap: 5px;
    align-items: end;
  }
  .pickRow button {
    width: 210px;
    padding: 10px;
    gap: 3px 7px;
    grid-template-columns: 32px 1fr;
  }
  .pickRow b {
    width: 32px;
    height: 32px;
    font-size: 17px;
  }
  .pickRow strong {
    font-size: 14px;
  }
  .pickRow span {
    font-size: 11px;
  }
  .pickHead {
    margin-right: 0;
    font-size: 13px;
  }
  .notice {
    bottom: auto;
    top: 27%;
    font-size: 13px;
    gap: 5px;
    padding: 6px 10px;
  }
}
@media (max-width: 800px), (max-height: 540px) {
  .objective {
    top: 48px;
    font-size: 11px;
    padding: 4px 7px;
  }
  .playing .tools,
  .exit {
    top: 10px;
    right: 9px;
    gap: 5px;
  }
  .playing .disc {
    width: 33px;
    height: 33px;
  }
  .playing .disc svg {
    width: 16px;
    height: 16px;
  }
  .playing .exit {
    right: 85px;
  }
  .timer {
    gap: 8px;
    padding: 2px 8px;
    top: 10px;
  }
  .timer strong {
    font-size: 18px;
  }
  .timer span {
    font-size: 11px;
  }
  .hud {
    top: 9px;
    left: 9px;
    font-size: 11px;
    width: 162px;
  }
  .vitals {
    padding: 6px;
    gap: 4px;
  }
  .vitals .avatar {
    display: none;
  }
  .meter span {
    font-size: 9px;
  }
  .health {
    height: 12px;
  }
  .xp {
    height: 6px;
  }
  .team {
    font-size: 10px;
    gap: 4px;
    padding: 3px 6px;
    margin-top: 2px;
  }
  .team b {
    max-width: 76px;
  }
  .boss {
    top: 48px;
    font-size: 11px;
    padding: 4px;
    gap: 2px;
  }
}
@media (max-width: 620px) and (orientation: portrait) {
  .objective {
    top: 138px;
    font-size: 12px;
  }
  .timer {
    left: unset;
    right: 9px;
    top: 51px;
    transform: none;
  }
  .timer span:first-child {
    display: none;
  }
  .boss {
    top: 90px;
    right: 9px;
    left: auto;
    transform: none;
  }
  .cards {
    bottom: max(12px, env(safe-area-inset-bottom));
    top: auto;
    right: 8px;
    left: 8px;
  }
  .pickRow {
    flex-direction: row;
    align-items: stretch;
    justify-content: center;
  }
  .pickRow button {
    display: flex;
    flex-flow: column;
    justify-content: flex-start;
    text-align: center;
    width: 32%;
    padding: 8px 5px;
  }
  .pickHead {
    margin: auto auto 5px;
  }
  .pickRow span {
    font-size: 10px;
  }
  .combos {
    justify-content: center;
  }
  .stick {
    top: calc(100% - 125px);
    left: 76px;
  }
  .arena:has(.cards) .stick:not(.dragging) {
    top: calc(100% - 260px);
  }
}
@media (max-height: 480px) and (orientation: landscape) {
  .cards {
    top: 48px;
  }
  .pickRow button {
    padding: 5px 8px;
  }
  .pickHead {
    padding: 0 8px;
  }
  .pickRow b {
    height: 26px;
    width: 26px;
  }
}
</style>
