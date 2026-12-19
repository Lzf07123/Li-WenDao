<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { ArrowLeft, CheckCircle2, Flag, LogOut, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-vue-next'
import { realmNodes, reportReasons, sects } from '../../../packages/game-config'
import type { Dashboard, Decision, ReportItem } from '../../../packages/protocol'

document.title = '问道 · 天劫 | 运营管理'
const modes = { all: '全部模式', quick: '快速渡劫', realm: '秘境寻仙' }
const decisions = { confirmed: '确认属实', dismissed: '证据不足' }
const tab = ref<keyof typeof modes>('all')
const token = ref('')
const data = shallowRef<Dashboard>()
const metrics = computed(() => data.value?.metrics[tab.value])
const groups = computed(() => {
  const rows = data.value?.realmStats?.groups ?? []
  return ['party', ...Object.keys(sects)].flatMap((key) => rows.filter((s) => s.key === key))
})
const samples = computed(() => groups.value.reduce((sum, s) => sum + s.runs, 0))
const longhu = computed(() => data.value?.realmStats?.longhu)
const busy = ref(false)
const error = ref('')
const reviewing = ref<{ id: string; decision: Decision }>()
const percent = (n: number, total: number) => (total ? ((n / total) * 100).toFixed(1) + '%' : '—')
const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
let request: AbortController | undefined

function logout() {
  request?.abort()
  token.value = ''
  error.value = ''
  reviewing.value = undefined
  data.value = undefined
}
async function refresh(review?: { id: string; decision: Decision }) {
  if (busy.value || !token.value) return
  const current = new AbortController()
  request = current
  const timeout = window.setTimeout(() => current.abort(), 10000)
  busy.value = true
  error.value = ''
  async function call(path: string, decision?: Decision) {
    const response = await fetch('/api/admin/' + path, {
      method: decision ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token.value, 'Content-Type': 'application/json' },
      body: decision ? JSON.stringify({ decision }) : undefined,
      signal: current.signal,
      redirect: 'error',
      cache: 'no-store',
      mode: 'same-origin'
    })
    if (!response.ok) {
      if (response.status === 401) {
        data.value = undefined
        token.value = ''
        reviewing.value = undefined
      }
      const body = await response.json()
      throw Error(body.error || '操作失败，请刷新重试')
    }
    return response
  }
  try {
    if (review) {
      await call('reports/' + review.id, review.decision)
      reviewing.value = undefined
    }
    const response = await call('overview')
    const overview: Dashboard = await response.json()
    if (!current.signal.aborted) data.value = overview
  } catch (e) {
    if (token.value || !current.signal.aborted)
      error.value = e instanceof Error && !current.signal.aborted ? e.message : '请求超时，请刷新确认状态'
  } finally {
    clearTimeout(timeout)
    busy.value = false
  }
}
function decide(item: ReportItem, decision: Decision) {
  reviewing.value = { id: item.id, decision }
}
const timer = window.setInterval(() => {
  if (data.value && !reviewing.value && !document.hidden) void refresh()
}, 30000)
onUnmounted(() => {
  clearInterval(timer)
  request?.abort()
})
</script>

<template>
  <main class="admin">
    <template v-if="!data || !metrics">
      <div class="scene"></div>
      <div class="shade"></div>
      <form class="panel login" @submit.prevent="refresh()">
        <ShieldCheck :size="36" />
        <h2>运营管理</h2>
        <label>管理凭据
          <input type="password" v-model="token" required maxlength="128" autocomplete="off" :disabled="busy" />
        </label>
        <p role="alert" v-if="error">{{ error }}</p>
        <button class="banner gold" :disabled="busy || !token">{{ busy ? '正在核验…' : '进入后台' }}</button>
        <a href="/"><ArrowLeft :size="15" />返回游戏</a>
      </form>
    </template>
    <div v-else class="desk">
      <header>
        <div>
          <h1>问道 · 运营管理</h1>
          <small>v{{ data.version }}　{{ time(data.at) }} 更新 · 每 30 秒刷新</small>
        </div>
        <div class="actions-row">
          <button :disabled="busy" @click="refresh()"><RefreshCw :size="16" />刷新</button>
          <button @click="logout"><LogOut :size="16" />退出</button>
        </div>
      </header>
      <p v-if="error" role="alert" class="warning">{{ error }}，当前显示上次数据。</p>
      <section aria-label="运营告警" aria-live="polite">
        <div class="warning" v-for="alert in data.alerts" :key="alert"><TriangleAlert :size="17" />{{ alert }}</div>
        <div v-if="!data.alerts.length && !error" class="ok"><CheckCircle2 :size="17" />当前无告警</div>
      </section>
      <section class="numbers" aria-label="实时状态">
        <div>在线玩家<b>{{ data.online }}</b></div>
        <div>已占席位<b>{{ data.occupied }} / {{ data.capacity }}</b></div>
        <div>房间<b>{{ data.rooms }}</b></div>
        <div>待处理举报<b>{{ data.pending }}</b></div>
      </section>

      <header>
        <h2>近 24 小时开局</h2>
        <div class="actions-row" role="group" aria-label="统计模式">
          <button v-for="(label, key) in modes" :key="key" :aria-pressed="tab === key" @click="tab = key">
            {{ label }}
          </button>
        </div>
      </header>
      <section class="numbers">
        <div>开局数<b>{{ metrics.started }}</b>进行中 {{ metrics.playing }}</div>
        <div>完局率<b>{{ percent(metrics.settled, metrics.started - metrics.playing) }}</b>
          结算 {{ metrics.settled }} · 胜 {{ metrics.won }}
        </div>
        <div>未完局<b>{{ metrics.abandoned + metrics.interrupted }}</b>
          离队 {{ metrics.abandoned }} · 中断 {{ metrics.interrupted }}
        </div>
        <div>掉线率<b>{{ percent(metrics.disconnected, metrics.players) }}</b>
          {{ metrics.disconnected }} / {{ metrics.players }} 人次
        </div>
      </section>
      <small>完局率按已结束对局计算，胜负均计入结算。每人每局多次掉线只记一次。</small>
      <div class="breakdown">
        <section>
          <h3>门派选择</h3>
          <div class="line" v-for="(sect, key) in sects" :key="key">
            {{ sect.name }} <span>{{ metrics.sects[key] }} 人次 · {{ percent(metrics.sects[key], metrics.players) }}</span>
          </div>
        </section>
        <section>
          <h3>多人结算贡献</h3>
          <div class="line">救援<span>{{ metrics.saves }} 次</span></div>
          <div class="line">治疗（含自身）<span>{{ metrics.healing }} 点</span></div>
          <div class="line">跨玩家联动<span>{{ metrics.assists }} 次</span></div>
        </section>
        <section>
          <h3>战败原因</h3>
          <div v-if="!Object.keys(metrics.failures).length" class="line">暂无败局</div>
          <div class="line" v-for="(count, reason) in metrics.failures" :key="reason">
            {{ reason }} <span>{{ count }} 局</span>
          </div>
        </section>
      </div>

      <section v-if="tab === 'realm' && longhu" class="realms" aria-label="秘境对照">
        <h2>秘境对照</h2>
        <small>
          近 24 小时开局，已结算 {{ metrics.settled }} 局，其中 {{ samples }} 局有分层记录。多人按整队计一次。
        </small>
        <p v-if="!samples">暂无可对照的秘境战绩</p>
        <template v-else>
          <div class="comparison" role="region" aria-label="组队与各门派单人表现" tabindex="0">
            <table>
              <thead>
                <tr>
                  <th scope="col">统计项目</th>
                  <th v-for="s in groups" :key="s.key" scope="col">
                    {{ s.key === 'party' ? '多人组队' : sects[s.key].name + ' · 单人' }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">通关 / 结算</th>
                  <td v-for="s in groups" :key="s.key">{{ s.wins }} / {{ s.runs }}</td>
                </tr>
                <tr>
                  <th scope="row">阵眼点亮率</th>
                  <td v-for="s in groups" :key="s.key">
                    {{ percent(s.sealed, s.trials) }}
                    <small v-if="s.trials">{{ s.sealed }} / {{ s.trials }}</small>
                  </td>
                </tr>
              </tbody>
              <tbody>
                <tr v-for="(c, i) in groups[0].choices" :key="c.node">
                  <th scope="row">{{ realmNodes[c.node] }}选中 / 候选</th>
                  <td v-for="s in groups" :key="s.key">
                    {{ s.choices[i].offered ? s.choices[i].chosen + ' / ' + s.choices[i].offered : '—' }}
                  </td>
                </tr>
                <tr>
                  <th scope="row">已排除默认选路</th>
                  <td v-for="s in groups" :key="s.key">{{ s.automatic }} 次</td>
                </tr>
              </tbody>
              <tbody>
                <tr v-for="(g, i) in groups[0].guardians" :key="g.name">
                  <th scope="row">{{ g.name }}<small>守关成功 / 挑战</small></th>
                  <td v-for="s in groups" :key="s.key">
                    <template v-if="s.guardians[i].attempts">
                      {{ s.guardians[i].cleared }} / {{ s.guardians[i].attempts }}
                      <small v-if="s.guardians[i].average !== null">
                        平均 {{ s.guardians[i].average.toFixed(1) }} 秒
                      </small>
                    </template>
                    <template v-else>—</template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <small>守关均时只计成功挑战。横线表示没有对应样本。</small>
          <h3>龙虎山单人</h3>
          <p>
            <strong>种子 7</strong>
            <template v-if="longhu.seed7.runs">
              首层通过 {{ longhu.seed7.cleared }} / {{ longhu.seed7.runs }} 局，
              守关前倒下 {{ longhu.seed7.fellBefore }} 局，守关中倒下 {{ longhu.seed7.fellDuring }} 局
            </template>
            <template v-else>暂无样本</template>
          </p>
          <p>
            <strong>种子 42</strong>
            <template v-if="longhu.seed42.runs">
              守关超时 {{ longhu.seed42.timeouts }} / {{ longhu.seed42.runs }} 局
            </template>
            <template v-else>暂无样本</template>
          </p>
        </template>
      </section>

      <h2><Flag :size="20" />举报核查</h2>
      <small>显示最早 30 条待处理与最近 10 条处理记录。核查结论仅留档，不自动处罚。</small>
      <p v-if="!data.reports.length">暂无举报</p>
      <article v-for="item in data.reports" :key="item.id">
        <div>
          <strong>{{ reportReasons[item.reason] }} · {{ item.slot + 1 }} 号 {{ item.name }}</strong>
          <p>击杀 {{ item.kills }} · 救援 {{ item.saves }} · {{ item.left ? '已离队' : '未离队' }}</p>
          <small>{{ time(item.created) }} 提交 · 玩家 {{ item.target }}<br />对局 {{ item.battle }}</small>
        </div>
        <div v-if="item.decision">
          {{ decisions[item.decision] }}<br /><small v-if="item.reviewed">{{ time(item.reviewed) }}</small>
        </div>
        <div v-else-if="reviewing?.id === item.id" class="actions-row">
          <button :disabled="busy" @click="refresh(reviewing)">提交「{{ decisions[reviewing.decision] }}」</button>
          <button :disabled="busy" @click="reviewing = undefined">取消</button>
        </div>
        <div v-else class="actions-row">
          <button v-for="(label, key) in decisions" :key="key" :disabled="busy" @click="decide(item, key)">
            {{ label }}
          </button>
        </div>
      </article>
    </div>
  </main>
</template>

<style scoped>
.admin {
  background: radial-gradient(ellipse at top left, #12434b, #061c28 70%);
  overflow-y: auto;
  user-select: text;
  font: 15px/1.6 var(--sans);
  font-variant-numeric: tabular-nums;
}
.login > svg {
  display: block;
  margin: 0 auto 12px;
  color: var(--gold);
}
.login input {
  display: block;
  width: 100%;
  padding: 12px;
  background: var(--ink);
  border: 1px solid var(--line);
  border-radius: 4px;
  margin-top: 6px;
}
.login input:focus {
  outline: 2px solid var(--gold);
}
.login a {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--soft);
  margin-top: 20px;
}
.login p {
  color: #ffbfa8;
}
.desk {
  align-self: start;
  width: min(1060px, 92vw);
  padding: 32px 0 56px;
}
header, .actions-row, .line, article, .warning, .ok, .desk h2 {
  display: flex;
  align-items: center;
  gap: 10px;
}
header, article, .line {
  justify-content: space-between;
}
header, article, .actions-row {
  flex-wrap: wrap;
}
header {
  margin-bottom: 16px;
}
h1, .desk h2, h3 {
  color: var(--gold);
  font-family: var(--serif);
  margin: 0;
}
h1 {
  font-size: clamp(24px, 4vw, 32px);
}
h3 {
  margin-bottom: 8px;
}
small, .numbers {
  color: var(--soft);
}
.desk button {
  border: 1px solid #c3ae796b;
  padding: 8px 12px;
  min-height: 40px;
  border-radius: 4px;
  font-size: 14px;
}
.desk button:hover, button[aria-pressed='true'] {
  color: var(--gold);
  background: #285355;
  border-color: var(--gold);
}
.warning, .ok {
  padding: 9px 14px;
  margin-bottom: 6px;
  border-left: 3px solid currentColor;
}
.warning {
  background: #582e24;
  color: #ffcea8;
}
.ok {
  background: #0e4142;
  color: #8be7c5;
}
.numbers, .breakdown {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin: 16px 0 24px;
  font-size: 14px;
}
.numbers + small {
  display: block;
  margin-top: -14px;
}
.breakdown {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.numbers > div, .breakdown > section, article {
  background: #041e29b0;
  border: 1px solid #c1a97052;
  padding: 16px;
  border-radius: 5px;
}
b {
  display: block;
  color: var(--ivory);
  font-size: 26px;
}
.line {
  padding: 5px 0;
}
.line span, strong {
  color: var(--gold);
}
.realms {
  margin-bottom: 28px;
}
.realms h3 {
  margin-top: 16px;
}
.realms p {
  margin: 6px 0;
}
.realms strong {
  display: inline-block;
  min-width: 5em;
}
.comparison {
  overflow-x: auto;
  margin: 12px 0 6px;
  border: 1px solid #c1a97052;
  border-radius: 5px;
  background: #041e29b0;
}
table {
  width: 100%;
  border-spacing: 0;
  white-space: nowrap;
  font-size: 14px;
}
th, td {
  padding: 7px 12px;
  text-align: right;
}
thead th {
  color: var(--gold);
  background: var(--teal);
}
tbody th {
  font-weight: normal;
  background: var(--ink);
}
th:first-child {
  position: sticky;
  left: 0;
  text-align: left;
}
tbody + tbody tr:first-child > * {
  border-top: 1px solid #c1a97052;
}
table small {
  display: block;
}
article {
  margin-top: 12px;
  overflow-wrap: anywhere;
}
article p {
  margin: 4px 0;
}
@media (max-width: 780px) {
  .numbers {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .breakdown {
    grid-template-columns: 1fr;
  }
  .numbers > div {
    padding: 12px;
  }
  .actions-row {
    gap: 6px;
  }
  .desk button {
    padding-inline: 8px;
  }
}
</style>
