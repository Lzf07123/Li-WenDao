<script setup lang="ts">
import { ref } from 'vue'
import { Check, LockKeyhole } from 'lucide-vue-next'
import { achievements, arts, relics, sects, type Loadout } from '../../../packages/game-config'
import { busy, equip, host, online, profile, room, selection } from './session'

const emit = defineEmits<{ close: [] }>()
const choice = ref<Loadout>({ ...selection.value })
function confirm() {
  equip({ ...choice.value })
  emit('close')
}
</script>

<template>
  <div class="sects" role="group" aria-label="门派">
    <button
      v-for="(s, key) in sects"
      :key="key"
      :aria-pressed="choice.sect === key"
      @click="choice.sect = key"
    >
      <b :style="{ color: arts[s.start][3] }">{{ arts[s.start][2] }}</b>
      <strong>{{ s.name }}</strong>
      <small>{{ arts[s.start][0] }}</small>
    </button>
  </div>
  <p class="intro">{{ arts[sects[choice.sect].start][1] }}</p>
  <div class="row">
    <h3>随身法宝 · 限一件</h3>
    <button class="none" :aria-pressed="!choice.relic" @click="choice.relic = null">
      <Check v-if="!choice.relic" :size="15" />不携带
    </button>
  </div>
  <p>携带时，首次突破必定出现对应功法，仍须三选一。</p>
  <div class="relics" role="group" aria-label="随身法宝">
    <button
      v-for="(r, key) in relics"
      :key="key"
      :disabled="!profile?.achievements.includes(r.requires)"
      :aria-pressed="choice.relic === key"
      @click="choice.relic = key"
    >
      <strong
        ><span :style="{ color: arts[r.art][3] }">{{ r.name }}</span> · {{ arts[r.art][0] }}</strong
      >
      <small v-if="!profile?.achievements.includes(r.requires)">
        <LockKeyhole :size="12" />{{ achievements[r.requires].goal }}
      </small>
      <small v-else>{{ choice.relic === key ? '已携带' : '可携带' }}</small>
    </button>
  </div>
  <p v-if="room && !host">更换后需要重新准备。</p>
  <button class="banner gold" :disabled="busy || !online" @click="confirm">确认选择</button>
</template>

<style scoped>
.sects,
.relics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.relics {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
button:not(.banner) {
  color: var(--ivory);
  border: 1px solid #a18d5a70;
  background: #031a23a1;
  border-radius: 4px;
  padding: 10px 3px;
  flex-direction: column;
  gap: 4px;
}
button.none {
  flex-direction: row;
  padding: 5px 9px;
  font-size: 13px;
}
button[aria-pressed='true']:not(.banner) {
  border-color: var(--gold);
  background: #8a743338;
  color: var(--gold);
}
.sects b {
  font: 700 25px/1.4 var(--serif);
  border: 1px solid;
  border-radius: 50%;
  width: 1.55em;
}
small {
  display: flex;
  align-items: center;
  gap: 3px;
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
}
.intro {
  min-height: 3.7em;
  margin: 12px 2px 0;
}
.relics strong {
  font-size: 14px;
}
.row h3 {
  margin: 0;
}
@media (max-width: 420px) {
  .relics strong,
  .relics small {
    font-size: 12px;
  }
}
</style>
