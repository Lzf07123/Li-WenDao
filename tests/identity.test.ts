import { expect, it } from 'vitest'
import { identity } from '../apps/web/src/identity'

function storage() {
  return {
    removeItem(key: string) {
      delete this[key]
    }
  } as Storage
}

it('persists one credential across bind retries and a lost acknowledgement, then retires the guest key', () => {
  const local = storage(),
    tab = storage()
  const first = identity(local, tab)
  const original = first.auth()
  const key = first.beginBinding()
  expect(key).toMatch(/^[a-f0-9]{48}$/)
  expect(first.beginBinding()).toBe(key)
  const refreshed = identity(local, tab)
  expect(refreshed.auth()).toEqual(original)
  refreshed.recover('bound')
  expect(refreshed.auth()).toEqual({ account: key })
  expect(identity(local, storage()).auth()).toEqual({ account: key })
  refreshed.logout()
  expect(refreshed.auth()).not.toEqual(original)
  expect(refreshed.auth().key).toMatch(/^[a-f0-9]{48}$/)
  expect(local.wdPending).toBeUndefined()
})

it('keeps the current guest on a failed login and restores it on logout', () => {
  const local = storage(),
    tab = storage()
  const guest = identity(local, tab)
  const original = guest.auth()
  guest.login('a'.repeat(48))
  guest.recover('account')
  expect(guest.auth()).toEqual(original)
  const key = 'b'.repeat(48)
  guest.login(key)
  expect(guest.auth()).toEqual({ account: key })
  expect(local.wdAccount).toBeUndefined()
  guest.acceptLogin()
  expect(identity(local, tab).account).toBe(key)
  guest.logout()
  expect(identity(local, tab).auth()).toEqual(original)
})

it('isolates a second tab and its binding from the primary account', () => {
  const local = storage(),
    tab = storage()
  const first = identity(local, storage())
  const key = first.beginBinding()
  first.confirmBinding()
  const second = identity(local, tab)
  second.recover('occupied')
  expect(second.temporary).toBe(true)
  const otherKey = second.beginBinding()
  second.confirmBinding()
  expect(otherKey).not.toBe(key)
  expect(identity(local, tab).auth()).toEqual({ account: otherKey })
  expect(identity(local, storage()).auth()).toEqual({ account: key })
})
