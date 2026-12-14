const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => x.toString(16).padStart(2, '0')).join('')

// Keep additional tabs isolated from the primary guest/account, including during recovery.
export function identity(local: Storage, tab: Storage) {
  let vault = tab.wdTemporary ? tab : local
  let guest: string = tab.wdTemporary || local.wdKey || (local.wdKey = randomKey())
  let account: string | undefined = vault.wdAccount
  let attempt: string | undefined
  return {
    auth() {
      return attempt || account ? { account: attempt || account } : { key: guest }
    },
    beginBinding(): string {
      // Persist before sending so a lost success acknowledgement can be recovered on refresh.
      return vault.wdPending || (vault.wdPending = randomKey())
    },
    confirmBinding() {
      if (!vault.wdPending || account) return
      account = vault.wdAccount = vault.wdPending
      vault.removeItem('wdPending')
      guest = randomKey()
      if (vault === local) local.wdKey = guest
      else tab.wdTemporary = guest
    },
    login(key: string) {
      attempt = key
    },
    acceptLogin() {
      if (!attempt) return
      account = vault.wdAccount = attempt
      attempt = undefined
    },
    logout() {
      vault.removeItem('wdAccount')
      account = undefined
    },
    recover(reason: string) {
      if (attempt) {
        attempt = undefined
        return reason === 'occupied' ? '账号已在其他窗口登录' : '账号密钥无效，请核对后重试'
      }
      if (reason === 'bound' && vault.wdPending) {
        this.confirmBinding()
        return '已恢复上次绑定的账号'
      }
      // Never erase the saved login just because another tab is already playing.
      vault = tab
      guest = tab.wdTemporary = randomKey()
      tab.removeItem('wdAccount')
      tab.removeItem('wdPending')
      account = undefined
      return reason === 'occupied' ? '此窗口使用临时游客身份' : '原身份不可用，已切换为临时游客'
    },
    get account() {
      return account
    },
    get temporary() {
      return vault === tab
    }
  }
}
