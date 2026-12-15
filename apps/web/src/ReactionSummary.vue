<script setup lang="ts">
import { computed } from 'vue'
import { reactions } from '../../../packages/game-config'
import type { ReactionStat, Stats } from '../../../packages/protocol'

const { player, team } = defineProps<{ player: Stats; team: Stats[] }>()
const triggered = computed(() => player.reactions ?? [])
const assisted = computed(() =>
  team.flatMap((p) =>
    (p.reactions ?? []).filter((r) => r.assist === player.id).map((r) => ({ ...r, name: p.name }))
  )
)
const count = (rows: ReactionStat[]) => rows.reduce((n, r) => n + r.count, 0)
const damage = computed(() => triggered.value.reduce((n, r) => n + r.damage, 0))
</script>

<template>
  <details v-if="triggered.length || assisted.length" class="contributions">
    <summary>联动 {{ count(triggered) }} 次 · 伤害 {{ damage }} · 协助 {{ count(assisted) }} 次</summary>
    <div v-for="r in triggered" :key="r.kind + r.assist">
      <span :style="{ color: reactions[r.kind].color }">{{ reactions[r.kind].name }}</span>
      ×{{ r.count }} · {{ r.damage }} 伤害 ·
      {{ r.assist ? team.find((p) => p.id === r.assist)?.name + '协助' : '自行触发' }}
    </div>
    <div v-for="(r, i) in assisted" :key="i">
      协助{{ r.name }}触发{{ reactions[r.kind].name }} ×{{ r.count }}
    </div>
  </details>
</template>

<style scoped>
.contributions {
  color: #c2d5d5;
  font-size: 13px;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  color: #82e5ba;
}
</style>
