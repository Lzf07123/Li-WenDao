<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, LockKeyhole } from 'lucide-vue-next'
import {
  achievements,
  arts,
  BLOOM_RANGE,
  evolutions,
  mobs,
  sects,
  stages,
  type Art
} from '../../../packages/game-config'
import { profile } from './session'

const tabs = { merits: '成就', study: '藏经阁', hunt: '妖兽图鉴' }
const tab = ref<keyof typeof tabs>('merits')
const earned = computed(() => profile.value?.achievements ?? [])
const builds = [
  {
    sect: 'shushan',
    arts: ['sword', 'guard', 'ice', 'yin'],
    tip: '先取疾风步。用玄冰诀减速，再让剑阵与太极阵覆盖追兵。'
  },
  {
    sect: 'longhu',
    arts: ['thunder', 'fire', 'ice', 'sword'],
    tip: '先取洞明诀。引怪聚拢后以离火符清群，御剑追击落单目标。'
  },
  {
    sect: 'baihua',
    arts: ['bloom', 'fire', 'guard', 'thunder'],
    tip: `先取破军心法。与道友保持在 ${BLOOM_RANGE} 步内，近身以剑阵护持，远处用雷火补伤。`
  }
] as const
const tactics = [
  '贴身追击。绕小圈引到一起，回头拾取灵气。',
  '速度较快。横向绕开，从狼群外侧脱身。',
  '停在远处发射法球。横移避开法球，再靠近反击。',
  '耐打，贴身伤害高。保持移动，击败后可得五份灵气。',
  '依次落雷、发射扇形法球、冲撞、召狼。离开红色预警区，半血后留意更快的出招节奏。'
]
const names = (list: readonly Art[]) => list.map((k) => arts[k][0]).join(' · ')
</script>

<template>
  <div class="library" role="group" aria-label="修行录分类">
    <button v-for="(title, key) in tabs" :key="key" :class="{ selected: key === tab }" @click="tab = key">
      <LockKeyhole v-if="key !== 'merits' && !earned.includes(key)" :size="13" />{{ title }}
    </button>
  </div>
  <template v-if="tab === 'merits'">
    <p class="hint">已达成 {{ earned.length }} / {{ Object.keys(achievements).length }} · 完成对局后解锁</p>
    <div v-for="(item, key) in achievements" :key="key" class="record">
      <div class="row">
        <strong>{{ item.name }}</strong>
        <small v-if="earned.includes(key)" class="green"><Check :size="14" /> 已达成</small>
        <small v-else>未达成</small>
      </div>
      {{ item.goal }}<br /><small>解锁 {{ item.reward }}</small>
    </div>
  </template>
  <div v-else-if="!earned.includes(tab)" class="blank">
    <LockKeyhole :size="34" />{{ achievements[tab].goal }}
    <small>达成「{{ achievements[tab].name }}」后开启{{ tabs[tab] }}</small>
  </div>
  <template v-else-if="tab === 'study'">
    <h3>门派配招 · 四种主动功法</h3>
    <div v-for="build in builds" :key="build.sect" class="record">
      <strong>{{ sects[build.sect].name }}</strong>
      <div>{{ names(build.arts) }}</div>
      <small>{{ build.tip }}</small>
    </div>
    <h3>功法进化</h3>
    <p v-for="(evo, key) in evolutions" :key="key">
      {{ arts[key][0] }}五重 ＋ {{ arts[evo[1]][0] }}三重 → {{ evo[0] }}
    </p>
  </template>
  <template v-else>
    <p class="hint">显示基础数值，实际生命随人数和境界变化。</p>
    <div class="record" v-for="(mob, i) in mobs" :key="mob.name">
      <div class="row">
        <strong>{{ mob.name }}</strong
        ><small>{{ stages[i] }} · 第 {{ i + 1 }} 分钟</small>
      </div>
      生命 {{ mob.hp }} · 移速 {{ mob.speed }} · 接触伤害 {{ mob.hit }}
      <div>
        <small>{{ tactics[i] }}</small>
      </div>
    </div>
  </template>
</template>
