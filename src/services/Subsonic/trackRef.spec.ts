import { describe, it, expect } from 'vitest'
import { subsonicTrackRef } from './trackRef'

const streamOf = (uri: string) => ({ subsonic: { service: 'subsonic', uris: [{ uri }] } })

describe('subsonicTrackRef', () => {
  it('derives server, credentials and track id from the stream URI', () => {
    const ref = subsonicTrackRef({
      stream: streamOf('https://octo.example/music/rest/stream.view?u=ana&p=s%3Dcret&c=deplayer&v=1.11.0&id=X1'),
    })
    expect(ref).toEqual({
      baseUrl: 'https://octo.example/music',
      auth: { u: 'ana', p: 's=cret', c: 'deplayer', v: '1.11.0' },
      id: 'X1',
    })
  })

  it('returns null for media without a Subsonic stream', () => {
    expect(subsonicTrackRef({ stream: { local: { service: 'local', uris: [{ uri: 'file:///a.mp3' }] } } })).toBeNull()
  })

  it('returns null for a stream URI without an id', () => {
    expect(subsonicTrackRef({ stream: streamOf('https://octo.example/rest/stream.view?u=a&p=b') })).toBeNull()
  })
})
