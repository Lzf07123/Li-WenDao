<script setup lang="ts">
import { computed } from 'vue'
import { Coins, Crown, Flame, Flower2, Hexagon, Mountain, Sparkles, Timer } from 'lucide-vue-next'
import { NODE_SECONDS, realmFloors, realmNodes, tints, type Branch } from '../../../packages/game-config'
import type { RealmFrame } from '../../../packages/protocol'
import { busy, room, self, send } from './session'

const props = defineProps<{ realm: RealmFrame }>()
const ballot = computed(() => props.realm.ballot!)
const mine = computed(() => ballot.value.votes[self.value])
const icons = {
  normal: Mountain,
  elite: Flame,
  merchant: Coins,
  encounter: Sparkles,
  rest: Flower2,
  trial: Hexagon
}
const hints = computed(() => {
  const price = Math.min(3, props.realm.stones)
  return {
    normal: '击退妖潮，过关得 1 灵石',
    elite: '每 20 秒加一只赤煞，过关得 2 灵石',
    merchant: `花费 ${price} 灵石，全队每人突破 ${price} 次`,
    encounter: '每人突破一次，随机获得护身或治疗',
    rest: '全队复起，气血回满',
    trial: '同时守住阵眼 3 秒，每人突破一次。未完成则落败'
  }
})
function voters(k: Branch) {
  return room.value?.members.filter((m) => m.online && ballot.value.votes[m.id] === k) ?? []
}
function vote(choice: Branch) {
  if (mine.value) return
  const { battle, round } = ballot.value
  send('route:vote', { battle, round, choice })
}
</script>
<template>
  <div class="routeVeil">
    <section class="route" aria-label="秘境选路">
      <div class="heading">
        <span>第 {{ realm.floor }} 层 · {{ realmFloors[realm.floor - 1] }}</span>
        <span><Coins :size="16" />灵石 {{ realm.stones }}</span>
      </div>
      <ol aria-label="本层路线">
        <li v-for="(fork, i) in ballot.forks" :key="i" :class="{ active: i === realm.step - 1 }">
          <template v-if="ballot.taken[i]">{{ realmNodes[ballot.taken[i]] }} ✓</template>
          <template v-else>{{ realmNodes[fork[0]] }} / {{ realmNodes[fork[1]] }}</template>
        </li>
        <li>守关</li>
      </ol>
      <h2>{{ mine ? '已投' + realmNodes[mine] + ' · 等待道友' : '择路而行' }}</h2>
      <p>进入后抵御妖潮 {{ NODE_SECONDS }} 秒 · 仅可投一次</p>
      <div class="fork">
        <button
          v-for="k in ballot.forks[realm.step - 1]"
          :key="k"
          :aria-label="'投票' + realmNodes[k]"
          :aria-pressed="mine === k"
          :disabled="!!mine || busy"
          @click="vote(k)"
        >
          <component :is="icons[k]" :size="28" />
          <strong>{{ realmNodes[k] }}</strong>
          <span>{{ hints[k] }}</span>
          <small v-if="!voters(k).length">暂无人投票</small>
          <div v-else class="voters">
            <small v-for="m in voters(k)" :key="m.id" :style="{ color: tints[m.slot] }">
              <Crown v-if="m.id === room?.host" :size="12" />{{ m.id === self ? '我' : m.name }}
            </small>
          </div>
        </button>
      </div>
      <div class="foot">
        <span><Timer :size="16" />{{ realm.remaining }} 秒</span>
        <span>多数通过 · 平票听房主</span>
        <span>种子 {{ ballot.seed }}</span>
      </div>
    </section>
  </div>
</template>
<style scoped>
.routeVeil {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  padding: calc(var(--safe-top) + 52px) var(--safe-right) var(--safe-bottom) var(--safe-left);
  background: #02141cc2;
  pointer-events: auto;
}
.route {
  width: min(560px, 94vw, 100%);
  max-height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 25px 30px;
  background: radial-gradient(ellipse at top, #15454c, #061d29 80%);
  border: 1px solid var(--line);
  box-shadow:
    0 12px 60px #0007,
    inset 0 0 0 5px #041a24;
  border-radius: 6px;
  text-align: center;
  font-size: 14px;
}
.heading,
.foot,
.heading span,
.foot span,
.voters,
small {
  display: flex;
  gap: 5px;
  align-items: center;
  justify-content: space-between;
}
.heading,
.foot span:first-child {
  color: var(--gold);
}
ol {
  display: flex;
  justify-content: space-between;
  list-style: none;
  padding: 0;
  margin: 16px 0 22px;
  color: var(--soft);
  background: linear-gradient(#997b4b, #997b4b) center / 100% 1px no-repeat;
}
li {
  background: #08232f;
  border: 1px solid #c9ab7066;
  padding: 5px 10px;
  border-radius: 3px;
}
li.active {
  background: #0b4d4f;
  color: #98fbe0;
  border-color: currentColor;
}
h2 {
  margin: 0;
  font: bold 24px var(--serif);
  letter-spacing: 0.1em;
}
p,
.foot,
small {
  color: var(--soft);
  font-size: 0.9em;
}
p {
  margin: 6px 0 16px;
}
.fork {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 18px;
}
.fork button {
  flex-direction: column;
  background: linear-gradient(130deg, #18444d, #091e2d);
  padding: 18px;
  color: var(--gold);
  border: 1px solid #d7b97d8c;
  border-radius: 5px;
}
.fork button:hover:not(:disabled),
.fork button[aria-pressed='true'] {
  border-color: #7cedd5;
  background: #115152;
  color: #95ffe8;
  opacity: 1;
  filter: none;
}
strong {
  font: bold 21px var(--serif);
  letter-spacing: 0.15em;
}
.fork span {
  color: var(--ivory);
  line-height: 1.6;
  flex: 1;
}
.voters {
  justify-content: center;
  flex-wrap: wrap;
}
small {
  overflow-wrap: anywhere;
}
.foot {
  flex-wrap: wrap;
}
@media (max-width: 520px) {
  .route {
    padding: 20px 14px;
    font-size: 13px;
  }
  .fork {
    gap: 7px;
  }
  .fork button {
    padding: 13px 8px;
  }
  li {
    font-size: 12px;
    padding: 5px;
  }
  .foot {
    justify-content: center;
    column-gap: 10px;
  }
}
@media (max-height: 540px) {
  .route {
    padding: 12px 18px;
    font-size: 12px;
  }
  ol,
  p,
  .fork {
    margin: 5px 0;
  }
  h2 {
    font-size: 18px;
  }
  .fork button {
    padding: 8px;
    gap: 3px;
  }
  .fork button > svg {
    display: none;
  }
  strong {
    font-size: 16px;
  }
}
</style>
