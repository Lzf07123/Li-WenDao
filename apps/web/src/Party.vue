<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { DoorOpen, LockKeyhole, Plus, RefreshCw, UsersRound, Zap } from 'lucide-vue-next'
import type { GameMode } from '../../../packages/game-config'
import type { JoinTarget, Listing, RoomPreview, Visibility } from '../../../packages/protocol'
import { busy, listRooms, nickname, online, previewInvite, selection, send, toast } from './session'

const props = defineProps<{ mode: GameMode; seedText: string; invite: string }>()
const emit = defineEmits<{ create: [visibility: Visibility]; match: []; dismiss: [] }>()
const tab = ref<Visibility>('private')
const code = ref('')
const rooms = shallowRef<Listing[]>([])
const invitation = shallowRef<RoomPreview | null>()
const loading = ref(false)
const failed = ref(false)
let request = 0

function describe({ mode, seed }: RoomPreview) {
  if (mode === 'quick') return '快速渡劫 · 5 分钟'
  return '秘境寻仙 · ' + (seed === undefined ? '随机路线' : '种子 ' + seed)
}
async function refresh() {
  const current = ++request
  loading.value = true
  try {
    if (props.invite) {
      const preview = await previewInvite(props.invite)
      if (request === current) invitation.value = preview
    } else {
      const listings = await listRooms(props.mode)
      if (request === current) rooms.value = listings
    }
    if (request === current) failed.value = false
  } catch {
    if (request === current) {
      failed.value = true
      invitation.value = undefined
      rooms.value = []
    }
  } finally {
    if (request === current) loading.value = false
  }
}
watch(
  [online, tab, () => props.invite, () => props.mode],
  (_, __, cleanup) => {
    rooms.value = []
    invitation.value = undefined
    failed.value = false
    if (!online.value || (!props.invite && tab.value === 'private')) return
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden && !loading.value) void refresh()
    }, 5000)
    cleanup(() => {
      request++
      clearInterval(timer)
    })
  },
  { immediate: true }
)
function join(target: JoinTarget) {
  const name = nickname.value.trim()
  if (!name) return toast('请先写下道号')
  if ('code' in target && !/^\d{6}$/.test(target.code)) return toast('请输入六位房间码')
  send('room:join', { ...target, name, ...selection.value })
}
</script>

<template>
  <p v-if="!online" class="hint">正在连接服务器…</p>
  <template v-else-if="invite">
    <div v-if="invitation" class="record">
      <strong>{{ invitation.hostName }} 邀你同行</strong>
      <p>{{ describe(invitation) }} · {{ invitation.size }}/4 人</p>
    </div>
    <p v-else-if="failed" class="hint">邀请读取失败，正在重试…</p>
    <p v-else-if="invitation === null" class="hint">邀请已失效或房间暂不可加入</p>
    <p v-else class="hint">正在查看邀请…</p>
    <template v-if="invitation">
      <label class="seed">道号<input v-model="nickname" maxlength="10" autocomplete="off" /></label>
      <button class="banner gold" :disabled="busy" @click="join({ invite })"><DoorOpen />接受邀请</button>
    </template>
    <button class="text" @click="emit('dismiss')">返回组队</button>
  </template>
  <template v-else>
    <div class="modes" role="group" aria-label="组队方式">
      <button :aria-pressed="tab === 'private'" @click="tab = 'private'">
        <LockKeyhole :size="16" />私人房间
      </button>
      <button :aria-pressed="tab === 'public'" @click="tab = 'public'">
        <UsersRound :size="17" />公共大厅
      </button>
    </div>
    <p class="hint">
      {{ mode === 'realm' ? '秘境寻仙 · ' + (seedText ? '种子 ' + seedText : '随机路线') : '快速渡劫 · 5 分钟' }}
      · 1 至 4 人
    </p>
    <template v-if="tab === 'private'">
      <button class="banner gold" :disabled="busy" @click="emit('create', 'private')">
        <Plus />创建房间
      </button>
      <div class="separator">或输入房间码加入</div>
      <input
        class="code"
        v-model.trim="code"
        placeholder="六位房间码"
        aria-label="房间码"
        maxlength="6"
        inputmode="numeric"
        @keyup.enter="join({ code })"
      />
      <button class="banner" :disabled="busy" @click="join({ code })"><DoorOpen />加入房间</button>
    </template>
    <template v-else>
      <button class="banner gold" :disabled="busy" @click="emit('match')"><Zap />快速匹配</button>
      <p class="hint">优先补齐同模式、同种子的队伍，无人招募时自动创建公开房间。</p>
      <div class="row">
        <button class="text" :disabled="busy" @click="emit('create', 'public')">
          <Plus :size="17" />创建公开房间
        </button>
        <button class="text" :disabled="loading" @click="refresh"><RefreshCw :size="15" />刷新</button>
      </div>
      <p v-if="failed" class="hint">大厅读取失败，请刷新重试</p>
      <p v-else-if="!rooms.length" class="hint">
        {{ loading ? '正在查看大厅…' : '当前模式暂无队伍招募' }}
      </p>
      <button
        v-for="entry in rooms"
        :key="entry.listing"
        class="record row"
        :disabled="busy"
        @click="join({ listing: entry.listing })"
      >
        <span>
          <strong>{{ entry.hostName }}</strong>
          <small>{{ describe(entry) }}</small>
        </span>
        <span class="count">{{ entry.size }}/4 · 加入</span>
      </button>
    </template>
  </template>
</template>

<style scoped>
.row .text {
  margin: 0;
  min-height: 44px;
  padding-inline: 4px;
}
.record.row {
  width: 100%;
  text-align: left;
}
.record.row:hover {
  border-color: var(--gold);
}
.record strong {
  overflow-wrap: anywhere;
}
.record small {
  display: block;
  margin: 0;
}
.count {
  color: var(--gold);
  white-space: nowrap;
}
</style>
