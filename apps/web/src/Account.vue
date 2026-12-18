<script setup lang="ts">
import { ref, watch } from 'vue'
import { Eye, EyeOff, KeyRound, Copy } from 'lucide-vue-next'
import { relics, sects } from '../../../packages/game-config'
import {
  accountKey,
  bindAccount,
  busy,
  login,
  logout,
  nickname,
  online,
  profile,
  selection,
  send,
  self,
  temporary,
  toast
} from './session'

const show = ref(false),
  input = ref(''),
  leaving = ref(false)
watch(self, () => {
  show.value = leaving.value = false
  input.value = ''
})
async function copyKey() {
  const key = accountKey()
  if (!key) return
  try {
    await navigator.clipboard.writeText(key)
    toast('密钥已复制，请妥善保管')
  } catch {
    show.value = true
    toast('请手动选中密钥复制')
  }
}
</script>

<template>
  <p class="hint" v-if="!online || !profile">正在连接服务器…</p>
  <template v-else>
    <p v-if="temporary" class="hint">此标签页使用临时身份，关闭前请备份账号密钥。</p>
    <template v-if="profile.bound">
      <h3>账号已绑定</h3>
      <p>在同一服务器登录可找回战绩、成就、道号和配装。密钥是唯一登录凭证，请单独备份，切勿分享。</p>
      <div class="record">
        <strong>{{ nickname }} · {{ sects[selection.sect].name }}</strong>
        <span v-if="selection.relic"> · {{ relics[selection.relic].name }}</span>
        <p>入房或在房内更换配装时自动同步。主菜单中的修改可在此保存。</p>
        <button
          class="text"
          :disabled="busy || !nickname.trim()"
          @click="send('account:sync', { name: nickname.trim(), ...selection })"
        >
          同步当前道号和配装
        </button>
      </div>
      <div class="record secret" v-if="show">{{ accountKey() }}</div>
      <div class="row">
        <button class="text" @click="show = !show">
          <EyeOff v-if="show" :size="17" /><Eye v-else :size="17" />{{ show ? '隐藏' : '查看' }}密钥
        </button>
        <button class="text" @click="copyKey"><Copy :size="17" />复制密钥</button>
      </div>
      <button v-if="!leaving" class="text" @click="leaving = true">退出账号</button>
      <template v-else>
        <p>退出将清除此窗口保存的账号密钥，战绩和成就仍保留在服务器。</p>
        <button class="banner" :disabled="busy" @click="logout">已备份，确认退出</button>
        <button class="text" @click="leaving = false">取消</button>
      </template>
    </template>
    <template v-else>
      <h3>当前为游客</h3>
      <p>绑定会保留战绩和成就，同步当前道号和配装，并生成专用密钥。请在可信局域网使用。</p>
      <button class="banner gold" :disabled="busy" @click="bindAccount"><KeyRound />绑定当前游客</button>
      <div class="separator">已有账号</div>
      <p>登录会切换至已有角色，当前游客的记录单独保留，不合并。</p>
      <input
        v-model="input"
        class="code"
        type="password"
        aria-label="账号密钥"
        autocomplete="off"
        maxlength="80"
        placeholder="输入 48 位账号密钥"
        @keyup.enter="login(input)"
      />
      <button class="banner" :disabled="busy || !input.trim()" @click="login(input)">密钥登录</button>
    </template>
  </template>
</template>

<style scoped>
.secret {
  font: 16px/1.7 monospace;
  user-select: all;
  overflow-wrap: anywhere;
  letter-spacing: 0.05em;
}
.code {
  font-size: 15px;
  padding: 0 10px;
  margin-top: 12px;
}
</style>
