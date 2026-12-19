import type {
  Achievement,
  Art,
  Branch,
  GameMode,
  Loadout,
  Reaction,
  RealmNode,
  reportReasons,
  Sect
} from '../game-config'
export type Pt = { x: number; y: number }
export type Input = Pt &
  ({ stream: number; seq: number; at?: never } | { stream?: never; seq?: never; at?: number })
export type PollingInput = { token: string; input: Extract<Input, { seq: number }> }
export type InputAck = { tick: number } & ({ seq: number; at?: never } | { at: number; seq?: never })
export type Member = Loadout & { id: string; name: string; slot: number; online: boolean; ready: boolean }
export type Preferences = Loadout & { name: string }
export type Visibility = 'private' | 'public'
export type RoomPreview = { hostName: string; size: number; mode: GameMode; seed?: number }
export type Listing = RoomPreview & { listing: string }
export type RoomSetup = { name: string; mode?: GameMode; seed?: number } & Partial<Loadout>
export type JoinTarget = { code: string } | { listing: string } | { invite: string }
export type Room = {
  code: string
  host: string
  visibility: Visibility
  invite?: string
  phase: 'lobby' | 'play' | 'end'
  members: Member[]
  mode: GameMode
  seed?: number
}
export type RouteVote = { battle: string; round: number; choice: Branch }
export type RouteDecision = { choice: Branch; other: Branch; automatic: boolean }
export type FloorReport = {
  routes: RouteDecision[]
  sealed?: boolean
  guardian?: { seconds: number; cleared: boolean }
}
export type Journey = { seed: number; path: RealmNode[]; floors?: FloorReport[] }
export type RealmFrame = {
  floor: number
  step: number
  remaining: number
  stones: number
  node?: RealmNode
  ballot?: {
    battle: string
    round: number
    seed: number
    forks: Branch[][]
    taken: RealmNode[]
    votes: Record<string, Branch>
  }
  trial?: { required: number; occupied: boolean[]; held: number }
  bonus?: string
}
export type Profile = { bound: boolean; achievements: Achievement[]; preferences?: Preferences }
export type Levels = Record<Art, number>
export type ReactionStat = { kind: Reaction; assist: string | null; count: number; damage: number }
export type Stats = Pick<Member, 'id' | 'name' | 'slot' | 'sect' | 'relic'> & {
  damage: number
  kills: number
  taken: number
  saves: number
  healing: number
  reactions: ReactionStat[]
  left?: boolean
  lv: number
  skills: Levels
}
export type Result = {
  id: string
  won: boolean
  reason: string
  seconds: number
  team: Stats[]
  at: string
  realm?: Journey
}
export type Body = Omit<Stats, 'reactions'> &
  Pt & {
    hp: number
    max: number
    online: boolean
    xp: number
    need: number
    pending: number
    rescue: number
    safe: boolean
  }
export type Unit = Pt & {
  id: number
  kind: number
  hp: number
  max: number
  ice: boolean
  fire: boolean
  seeded?: boolean
  mired?: boolean
}
export type Orb = Pt & { id: number }
export type Shot = Orb & { velocity?: Pt }
export type Zone = Pt & { r: number; until: number; kind: 'bolt' | 'dash'; from?: Pt }
export type Effect = Pt & {
  kind: Art | Reaction | 'kill' | 'hurt' | 'heal' | 'strike'
  r?: number
  from?: Pt
  value?: number
  crit?: boolean
}
export type Frame = {
  time: number
  realm?: RealmFrame
  stream?: number
  input?: InputAck
  players: Body[]
  enemies: Unit[]
  shots: Shot[]
  drops: Orb[]
  zones: Zone[]
  fx: Effect[]
  options: Art[]
  ticket: number
}
export type Reply = (error?: string) => void
export type PlayerReport = { battle: string; target: string; reason: keyof typeof reportReasons }
export type Decision = 'confirmed' | 'dismissed'
export type ReportItem = PlayerReport & {
  id: string
  created: string
  decision: Decision | null
  reviewed: string | null
  name: string
  slot: number
  kills: number
  saves: number
  left: boolean
}
export type Metrics = {
  started: number
  playing: number
  settled: number
  won: number
  abandoned: number
  interrupted: number
  players: number
  disconnected: number
  sects: Record<Sect, number>
  saves: number
  healing: number
  assists: number
  failures: Record<string, number>
}
export type RealmGroup = {
  key: Sect | 'party'
  runs: number
  wins: number
  trials: number
  sealed: number
  automatic: number
  choices: { node: Branch; chosen: number; offered: number }[]
  guardians: { name: string; attempts: number; cleared: number; average: number | null }[]
}
export type RealmComparison = {
  groups: RealmGroup[]
  longhu: {
    seed7: { runs: number; cleared: number; fellBefore: number; fellDuring: number }
    seed42: { runs: number; timeouts: number }
  }
}
export type Dashboard = {
  version: string
  at: string
  online: number
  rooms: number
  occupied: number
  capacity: number
  metrics: Record<GameMode | 'all', Metrics>
  realmStats: RealmComparison
  pending: number
  reports: ReportItem[]
  alerts: string[]
}
export interface Requests {
  'account:bind': (args: { key: string; preferences?: Preferences }, ack: Reply) => void
  'account:sync': (args: Preferences, ack: Reply) => void
  'room:create': (args: RoomSetup & { solo?: boolean; visibility?: Visibility }, ack: Reply) => void
  'room:list': (mode: GameMode, ack: (rooms: Listing[]) => void) => void
  'room:match': (args: RoomSetup, ack: Reply) => void
  'room:visibility': (visibility: Visibility, ack: Reply) => void
  'room:invite': (enabled: boolean, ack: Reply) => void
  'room:preview': (invite: string, ack: (preview: RoomPreview | null) => void) => void
  'room:join': (args: { name: string } & Partial<Loadout> & JoinTarget, ack: Reply) => void
  'room:loadout': (args: Loadout, ack: Reply) => void
  'room:leave': (ack: Reply) => void
  'room:ready': (ready: boolean, ack: Reply) => void
  'game:start': (ack: Reply) => void
  'game:again': (ack: Reply) => void
  'player:input': (move: Input) => void
  'player:report': (args: PlayerReport, ack: Reply) => void
  'skill:choose': (args: { art: Art; ticket: number }, ack: Reply) => void
  'route:vote': (args: RouteVote, ack: Reply) => void
  history: (ack: (rows: Result[]) => void) => void
}
export interface Notices {
  welcome: (id: string, inputToken?: string) => void
  profile: (profile: Profile) => void
  'room:state': (room: Room | null) => void
  'game:snapshot': (frame: Frame) => void
  'game:result': (result: Result) => void
  notice: (message: string) => void
}
