<script setup lang="ts">
import { computed } from 'vue'
import { realmNodes, sects } from '../../../packages/game-config'
import { realmStats } from '../../../packages/game-core/realm-stats'
import type { Result } from '../../../packages/protocol'

const { results } = defineProps<{ results: Result[] }>()
const groups = computed(() => realmStats(results))
</script>

<template>
  <details v-if="groups.length" class="record">
    <summary>秘境统计 · 选路、阵眼与守关</summary>
    <small>仅统计最近二十场历练中有分层记录的秘境。多人按整队计算。</small>
    <section v-for="s in groups" :key="s.key">
      <div class="row">
        <strong>{{ s.key === 'party' ? '多人组队' : sects[s.key].name + ' · 单人' }}</strong>
        <span>通关 {{ s.wins }}/{{ s.runs }}</span>
      </div>
      <div v-if="s.trials">
        点亮阵眼 {{ s.sealed }}/{{ s.trials }} 次（{{ Math.round((100 * s.sealed) / s.trials) }}%）
      </div>
      <div v-else>未进入试炼</div>
      <small>
        选中次数 / 候选次数<span v-if="s.automatic"> · 已排除 {{ s.automatic }} 次默认选路</span>
      </small>
      <div class="choices">
        <span v-for="c in s.choices" :key="c.node">
          {{ realmNodes[c.node] }} {{ c.offered ? c.chosen + '/' + c.offered : '—' }}
        </span>
      </div>
      <small>守关成功 / 挑战次数 · 成功时平均用时</small>
      <div class="row" v-for="g in s.guardians" :key="g.name">
        <span>{{ g.name }}</span>
        <span v-if="g.attempts">{{ g.cleared }}/{{ g.attempts }}</span>
        <span v-else>未挑战</span>
        <span class="time">{{ g.average === null ? '—' : g.average.toFixed(1) + ' 秒' }}</span>
      </div>
    </section>
  </details>
</template>

<style scoped>
summary {
  cursor: pointer;
  color: #82e5ba;
}
section {
  border-top: 1px solid var(--line);
  margin-top: 10px;
  padding-top: 10px;
  font-variant-numeric: tabular-nums;
}
small {
  display: block;
}
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(max(90px, 32%), 1fr));
}
.time {
  min-width: 5em;
  text-align: right;
}
</style>
