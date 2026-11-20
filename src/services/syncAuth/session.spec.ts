import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearSyncSession, getSyncSession, setSyncSession, type SyncSession } from './session'

const b64url = (json: Record<string, unknown>): string =>
  btoa(JSON.stringify(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const tokenWithPayload = (payload: Record<string, unknown>): string => `header.${b64url(payload)}.signature`

const futureExp = (): number => Math.floor(Date.now() / 1000) + 3600
const pastExp = (): number => Math.floor(Date.now() / 1000) - 3600

const session = (token: string): SyncSession => ({ token, userId: 'user-7', name: 'Genar' })

describe('sync session persistence (syncAuth/session)', () => {
  beforeEach(() => {
    clearSyncSession()
  })

  afterEach(() => {
    clearSyncSession()
  })

  it('returns the stored session, as written, when its JWT is still valid', () => {
    const token = tokenWithPayload({ exp: futureExp(), sub: 'user-7' })
    setSyncSession(session(token))
    expect(getSyncSession()).toEqual({ token, userId: 'user-7', name: 'Genar' })
  })

  it('returns null and drops the stored value when the JWT has expired', () => {
    setSyncSession(session(tokenWithPayload({ exp: pastExp() })))
    expect(getSyncSession()).toBeNull()
    expect(localStorage.getItem('deplayer-sync-session')).toBeNull()
  })

  it('returns null for garbage: malformed JSON, non-objects, incomplete records, non-JWT tokens, missing exp', () => {
    localStorage.setItem('deplayer-sync-session', 'not json')
    expect(getSyncSession()).toBeNull()
    localStorage.setItem('deplayer-sync-session', '42')
    expect(getSyncSession()).toBeNull()
    setSyncSession({ token: tokenWithPayload({ exp: futureExp() }), userId: 7, name: 'Genar' } as unknown as SyncSession)
    expect(getSyncSession()).toBeNull()
    setSyncSession(session('not-a-jwt'))
    expect(getSyncSession()).toBeNull()
    setSyncSession(session(tokenWithPayload({ sub: 'user-7' })))
    expect(getSyncSession()).toBeNull()
  })

  it('clearSyncSession removes the stored session', () => {
    setSyncSession(session(tokenWithPayload({ exp: futureExp() })))
    clearSyncSession()
    expect(getSyncSession()).toBeNull()
  })
})
