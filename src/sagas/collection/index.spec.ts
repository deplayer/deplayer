import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { expectSaga } from 'redux-saga-test-plan'
import { syncMediaLibrary } from './index'
import { syncProvider } from '../../stores/livestore/services/ProviderSync'
import { withLibrarySyncLock } from '../../stores/library/syncLock'

const fakeLibrary = { id: 'test-library' }

vi.mock('../../stores/library/instance', () => ({ getLibrary: vi.fn(() => fakeLibrary) }))

// ProviderSync owns the per-provider streaming policy — tested in
// stores/livestore/services/ProviderSync.spec.ts. This spec verifies the
// saga-level contract: every streaming provider syncs into the library,
// one sync at a time per tab, and only under the cross-tab lock.
vi.mock('../../stores/livestore/services/ProviderSync', () => ({
  syncProvider: vi.fn(async () => ({ status: 'synced', pages: 1 })),
  isStreamingProvider: vi.fn(() => true),
}))

vi.mock('../../stores/library/syncLock', () => ({
  withLibrarySyncLock: vi.fn((run: () => Promise<unknown>) => run()),
}))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const registeredProviders: Record<string, any> = {}

vi.mock('../../services/ProvidersService', () => ({
  default: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.providers = { ...registeredProviders }
  }),
}))

vi.mock('../selectors', () => ({
  getSettingsFromLiveStore: vi.fn().mockImplementation(() =>
    // eslint-disable-next-line require-yield -- immediate-value generator: the delegating saga resumes synchronously with the settings
    (function* settingsMock() { return { providers: { test: { enabled: true } } } })()
  ),
}))

function registerProvider(key: string): void {
  registeredProviders[key] = { providerKey: key, getScanStatus: vi.fn(), streamAlbumsSince: vi.fn() }
}

describe('syncMediaLibrary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const k of Object.keys(registeredProviders)) delete registeredProviders[k]
    vi.mocked(syncProvider).mockResolvedValue({ status: 'synced', pages: 1 })
    vi.mocked(withLibrarySyncLock).mockImplementation((run) => run())
  })

  afterEach(() => {
    for (const k of Object.keys(registeredProviders)) delete registeredProviders[k]
  })

  it('syncs each streaming provider into the library under the lock', async () => {
    registerProvider('test')
    await expectSaga(syncMediaLibrary).silentRun(2000)
    expect(withLibrarySyncLock).toHaveBeenCalledTimes(1)
    expect(syncProvider).toHaveBeenCalledWith(fakeLibrary, 'test', registeredProviders['test'])
  })

  it('second syncLibrary call while the lock is held returns skipped', async () => {
    registerProvider('test')
    vi.mocked(withLibrarySyncLock).mockResolvedValue('skipped')
    await expectSaga(syncMediaLibrary).silentRun(2000)
    expect(syncProvider).not.toHaveBeenCalled()
  })

  it('never runs two syncs at once in one tab (startup sync and periodic poll overlap)', async () => {
    registerProvider('test')
    let release!: () => void
    vi.mocked(syncProvider).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ status: 'synced', pages: 1 }) }))

    const first = expectSaga(syncMediaLibrary).silentRun(2000)
    await vi.waitFor(() => expect(syncProvider).toHaveBeenCalledTimes(1))
    await expectSaga(syncMediaLibrary).silentRun(200)
    expect(syncProvider).toHaveBeenCalledTimes(1)

    release()
    await first
    await expectSaga(syncMediaLibrary).silentRun(2000)
    expect(syncProvider).toHaveBeenCalledTimes(2)
  })
})
