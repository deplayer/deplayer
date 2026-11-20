import { describe, it, expect } from 'vitest'
import { Schema } from '@livestore/utils/effect'
import { mediaEvents } from './mediaEventsV9'

/**
 * Persisted events keep the schema hash they were written with. Changing a
 * v1 event's shape makes every stored event of that name mismatch on each
 * eventlog rematerialization ("Schema hash mismatch ... Trying to
 * materialize event anyway", once per event). Shape changes need a new event.
 */
describe('v1 media event shapes are frozen', () => {
  const hashOf = (e: { schema: unknown }) => Schema.hash(e.schema as Schema.Schema<unknown>)

  it.each([
    ['mediaAdded', -434942663],
    ['mediaUpdated', -647422513],
    ['mediaBulkAdded', -921769404],
    ['mediaBulkUpdated', -921769404],
    ['mediaBulkRemoved', -585195980],
  ] as const)('%s keeps its original schema hash', (name, hash) => {
    expect(hashOf(mediaEvents[name])).toBe(hash)
  })
})
