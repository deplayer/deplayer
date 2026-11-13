import axios from 'axios'
import type { MediaRow } from '../../types/media'
import { subsonicTrackRef, type SubsonicEndpoint } from './trackRef'

type Params = Record<string, string | number | boolean>

/** A hung server must fail, so radio can fall back to the library. */
const SUBSONIC_TIMEOUT_MS = 5000

export interface SubsonicResponse {
  readonly status: 'ok' | 'failed'
  readonly error?: { readonly code: number; readonly message: string }
  readonly [key: string]: unknown
}

/** GET `<base>/rest/<method>.view` as JSON; throws on a `failed` envelope. */
export async function subsonicGet(endpoint: SubsonicEndpoint, method: string, params: Params = {}): Promise<SubsonicResponse> {
  const url = new URL(`${endpoint.baseUrl}/rest/${method}.view`)
  for (const [key, value] of Object.entries({ ...endpoint.auth, f: 'json', ...params })) {
    url.searchParams.set(key, String(value))
  }
  const { data } = await axios.get(url.toString(), { timeout: SUBSONIC_TIMEOUT_MS })
  const body = data?.['subsonic-response'] as SubsonicResponse | undefined
  if (!body) throw new Error(`Subsonic ${method}: empty response`)
  if (body.status !== 'ok') throw new Error(body.error?.message ?? `Subsonic ${method} failed`)
  return body
}

/**
 * Mirror a heart to the track's Subsonic server: a favorite for a library
 * track, an acquisition request for an Outside track (Octo). No-op for
 * media no Subsonic server streams.
 */
export async function starTrack(media: Pick<MediaRow, 'stream'>, starred: boolean): Promise<void> {
  const ref = subsonicTrackRef(media)
  if (!ref) return
  await subsonicGet(ref, starred ? 'star' : 'unstar', { id: ref.id })
}

/** Report a play: `submission=false` is now-playing, `true` counts the play. */
export async function scrobbleTrack(media: Pick<MediaRow, 'stream'>, submission: boolean): Promise<void> {
  const ref = subsonicTrackRef(media)
  if (!ref) return
  await subsonicGet(ref, 'scrobble', { id: ref.id, submission, time: Date.now() })
}

const octoRadioCache = new Map<string, boolean>()

/** Test seam: forget detected servers. */
export function clearOctoRadioCache(): void {
  octoRadioCache.clear()
}

/**
 * Whether the server offers Octo's radio (`octoRadioSources` OpenSubsonic
 * extension). Answers are cached per server; failures are not, so a server
 * that was briefly down is asked again next time.
 */
export async function hasOctoRadio(endpoint: SubsonicEndpoint): Promise<boolean> {
  const cached = octoRadioCache.get(endpoint.baseUrl)
  if (cached !== undefined) return cached
  try {
    const body = await subsonicGet(endpoint, 'getOpenSubsonicExtensions')
    const extensions = (body.openSubsonicExtensions ?? []) as Array<{ name?: string }>
    const offered = extensions.some((ext) => ext?.name === 'octoRadioSources')
    octoRadioCache.set(endpoint.baseUrl, offered)
    return offered
  } catch {
    return false
  }
}
