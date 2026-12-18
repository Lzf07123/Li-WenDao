<script setup lang="ts">
import { computed, ref } from 'vue'
import { Flag } from 'lucide-vue-next'
import { reportReasons } from '../../../packages/game-config'
import type { PlayerReport, Result } from '../../../packages/protocol'
import { online, reportPlayer, self, toast } from './session'

const { result } = defineProps<{ result: Result }>()
const peers = computed(() => result.team.filter((p) => p.id !== self.value))
const target = ref('')
const reason = ref<PlayerReport['reason'] | ''>('')
const sending = ref(false)
const sent = ref<string[]>([])

async function submit() {
  if (!target.value || !reason.value || sending.value || !online.value) return
  const request = { battle: result.id, target: target.value, reason: reason.value }
  sending.value = true
  try {
    const error = await reportPlayer(request)
    if (error) return toast(error)
    sent.value.push(request.target)
    target.value = ''
    reason.value = ''
    toast('举报已提交，等待管理员核查')
  } catch {
    toast('未收到举报回执，请稍后重试')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <details v-if="peers.length" class="report">
    <summary><Flag :size="14" /> 举报同局道友</summary>
    <form @submit.prevent="submit">
      <select v-model="target" aria-label="举报对象" :disabled="sending">
        <option value="" disabled>选择道友</option>
        <option v-for="p in peers" :key="p.id" :value="p.id" :disabled="sent.includes(p.id)">
          {{ p.slot + 1 }} 号 · {{ p.name }}{{ sent.includes(p.id) ? '（已提交）' : '' }}
        </option>
      </select>
      <select v-model="reason" aria-label="举报原因" :disabled="sending">
        <option value="" disabled>选择原因</option>
        <option v-for="(name, key) in reportReasons" :key="key" :value="key">{{ name }}</option>
      </select>
      <small>每局对每位道友可举报一次，提交后由管理员核查。</small>
      <button :disabled="!target || !reason || sending || !online">{{ sending ? '提交中…' : '提交举报' }}</button>
    </form>
  </details>
</template>

<style scoped>
.report {
  margin-top: 12px;
  font: 14px/1.6 var(--sans);
}
summary {
  cursor: pointer;
  color: var(--soft);
  padding: 6px 0;
}
form {
  display: grid;
  gap: 8px;
  margin: 8px 0;
}
select,
button {
  font: inherit;
  background: var(--ink);
  color: var(--ivory);
  border: 1px solid #b4986280;
  border-radius: 4px;
  padding: 9px;
  width: 100%;
  min-width: 0;
}
button {
  color: var(--gold);
  border-color: var(--line);
}
</style>
