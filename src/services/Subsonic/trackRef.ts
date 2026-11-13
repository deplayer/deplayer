import type { MediaRow } from '../../types/media'

/** Subsonic credentials as carried on stream URIs (`u`/`p` plaintext auth). */
export interface SubsonicAuth {
  readonly u: string
  readonly p: string
  readonly c: string
  readonly v: string
}

/** A Subsonic server endpoint: base URL (before `/rest/`) plus credentials. */
export interface SubsonicEndpoint {
  readonly baseUrl: string
  readonly auth: SubsonicAuth
}

/** One track on a Subsonic server. */
export interface SubsonicTrackRef extends SubsonicEndpoint {
  readonly id: string
}

/**
 * Locate a media row's Subsonic server and track id from its stream URI,
 * which SubsonicApiProvider builds as `<base>/rest/stream.view?u&p&c&v&id`.
 * Returns null for media no Subsonic Provider streams.
 */
export function subsonicTrackRef(media: Pick<MediaRow, 'stream'>): SubsonicTrackRef | null {
  const uri = media.stream?.subsonic?.uris?.[0]?.uri
  if (!uri) return null
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return null
  }
  const restAt = url.pathname.indexOf('/rest/')
  const id = url.searchParams.get('id')
  if (restAt < 0 || !id) return null
  const param = (key: string) => url.searchParams.get(key) ?? ''
  return {
    baseUrl: url.origin + url.pathname.slice(0, restAt),
    auth: { u: param('u'), p: param('p'), c: param('c') || 'deplayer', v: param('v') || '1.16.1' },
    id,
  }
}
