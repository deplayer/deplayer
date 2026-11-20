# Library Cache Out of LiveStore — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store the Provider media library (`media`, `artists`, `albums`, `media_genres`, `sync_state`) in a plain SQLite/OPFS database that can be rebuilt at any time, and keep only user data in LiveStore. This stops the eventlog from growing with every sync, reclaims the 6.6 GB already used, and makes a sync page one write transaction.

**Architecture:** A dedicated worker runs `@livestore/wa-sqlite` with the `OPFSCoopSyncVFS` example VFS on `deplayer-library.sqlite`. The main thread talks to it through `LibraryClient`, which offers async SQL plus per-table change notifications. Changes reach other tabs through `BroadcastChannel`. React reads through `useLibraryQuery`. LiveStore moves to a new store generation whose slim schema has no media tables or events. A one-time migrator copies user data and the existing media rows out of the legacy store, then deletes the legacy store's OPFS data.

**Tech Stack:** React 19, Redux-Saga, LiveStore 0.4 (user data only), `@livestore/wa-sqlite` 0.4.0 (already a dependency), Vitest with the node wa-sqlite build (`@livestore/wa-sqlite/dist/wa-sqlite.node.mjs`).

**Spec:** this plan; evidence in the 2026-11-20 session (Firefox repro: leader 3–15 s per push, user store at e330430 / 6.6 GB, session stuck at e197). Glossary: `CONTEXT.md`.

## Decisions (why, so executors don't relitigate)

- **The library is a cache.** It can be rebuilt from the Provider, so it gets no eventlog, no rollback changesets and no cross-device replication. Each device syncs its own Providers. Settings, which hold the Provider config, stay in LiveStore and still replicate.
- **`sync_state` moves with the library.** A resume cursor that outlives its rows would mark a wiped cache as complete, and it would never refill.
- **`media.playCount` is dropped.** No code ever increments it (`v1.MediaPlayed` writes only `playback_history`). Play counts come from `playback_history` in LiveStore (`usePlayCounts`), which also makes "most played" and recommendations work for the first time.
- **Durability pragmas:** `journal_mode=MEMORY` and `synchronous=OFF`. If the file is damaged (open fails, or `PRAGMA quick_check` is not `ok`), the client deletes it and recreates it. The sync then rebuilds it, because `sync_state` was deleted with it.
- **Cross-database joins become id lists.** Favorites, history and queue ids are read from LiveStore and passed to library SQL as positional binds. This is the same pattern `buildCollectionClauses` already uses for favorites.
- **The store generation is bumped instead of migrating in place.** LiveStore cannot drop events from an eventlog, so only a new store reclaims the space. New store id is `${base}-g2`, where `base` is today's anonymous UUID or `user-<id>`.
- **Signed-in migration rule:** before importing, the migrator boots the g2 store with blocking initial sync. If g2 already has events (another device migrated first), it imports nothing from this device, and copies media into the library only.

## Global Constraints

- Raw SQL binds are positional arrays, in both LiveStore and the library (CONTEXT.md).
- Outside tracks never appear in the Collection window, its counts, filters, Play All, artist/album/genre listings, search, most-played or recommendations. The one exception is a hearted outside track under the favorites filter (CONTEXT.md).
- The library worker is the only writer of the library file. Provider sync runs in one tab at a time, under the Web Lock `deplayer-library-sync`.
- A sync page is one library transaction: rows plus `sync_state` cursor, so the cursor can never run ahead of its rows.
- No media table, media event or `playCount` reference remains in the slim LiveStore schema or in app code outside `src/stores/livestore/legacy/` and the migrator.

## Review Focus

1. **Two tabs open during sync.** Exactly one tab syncs. The other sees the rows appear through `BroadcastChannel` and never runs a second walk. Test: Task 5, "second syncLibrary call while the lock is held returns skipped".
2. **Reload or crash mid-migration.** The next boot restarts the migration from scratch and produces the same result, with no duplicated playlists and no half-imported store. Test: Task 7, "rerun after an interrupted import yields one copy".
3. **Library file deleted or corrupt.** The app opens with an empty library, the next sync refills it from offset 0, and user data is untouched. Test: Task 1, "corrupt file is recreated empty", and Task 5, "empty library resumes from null".
4. **Queue, favorites or history ids not yet in the library** (fresh device, sync in progress). Rows render as skeletons and fill in without a reload. Playback of a missing id reports an error instead of throwing. Test: Task 4, "useMediaMapForIds fills in after a later write".
5. **Firefox throughput.** A full 74,878-song first sync finishes in one visit, and a reload at any moment loses at most the page in flight. Verified in Task 8 with Playwright Firefox.

---

### Task 1: Library database worker and client

**Files:**
- Create: `src/stores/library/schema.ts`, `src/stores/library/library.worker.ts`, `src/stores/library/protocol.ts`, `src/stores/library/client.ts`, `src/test-utils/library.ts`
- Test: `src/stores/library/client.spec.ts`

**Interfaces — Produces:**
- `LIBRARY_SCHEMA_VERSION = 1`. `LIBRARY_DDL: readonly string[]` creates:
  - `media`, with today's columns minus `playCount`, plus the same indexes minus `idx_media_playCount`, plus `(outside, title, id)`;
  - `artists`, `albums`, `media_genres`, `sync_state`, with the same columns as today;
  - `meta(key TEXT PRIMARY KEY, value TEXT)`.
- `type LibraryTable = 'media' | 'artists' | 'albums' | 'media_genres' | 'sync_state'`
- `interface LibraryStatement { sql: string; binds?: readonly (string | number | null)[] }`
- `interface LibraryClient { query<T = Record<string, unknown>>(sql: string, binds?: readonly (string | number | null)[]): Promise<T[]>; write(statements: readonly LibraryStatement[], tables: readonly LibraryTable[]): Promise<void>; subscribe(tables: readonly LibraryTable[], onChange: () => void): () => void; reset(): Promise<void> }`
- `createLibraryClient(): LibraryClient` (browser worker). `makeTestLibrary(): Promise<LibraryClient>` (node build, in-memory VFS; `subscribe` fires synchronously after `write`).

- [ ] Failing tests in `client.spec.ts`, all against `makeTestLibrary()`:
  - "write runs all statements in one transaction": a failing second statement leaves the first unapplied, and `query` sees zero rows.
  - "subscribe fires for written tables only": a write to `media` fires a `['media']` subscriber and does not fire a `['sync_state']` subscriber.
  - "corrupt file is recreated empty": a `quick_check` result other than `ok` triggers `reset()`, and the schema is present afterwards.
  - "reset drops rows and sync_state".
- [ ] Implement the worker:
  - opens `deplayer-library.sqlite` with `OPFSCoopSyncVFS`;
  - runs the pragmas from Decisions, then `quick_check`, then the DDL when `meta.schema_version` differs (drop and recreate; it is a cache);
  - wraps `write` in `BEGIN IMMEDIATE`/`COMMIT`;
  - posts `{ type: 'changed', tables }` to its client and to `BroadcastChannel('deplayer-library')`.
- [ ] `npm test -- src/stores/library` → PASS. Commit `feat(library): plain SQLite/OPFS library database`.

### Task 2: Library writer (sync pages, removal, outside tracks)

**Files:**
- Create: `src/stores/library/writer.ts`
- Modify: `src/stores/livestore/services/mediaDiff.ts` (move to `src/stores/library/mediaDiff.ts`, unchanged rules)
- Test: `src/stores/library/writer.spec.ts`. Port the cases from `mediaDiff.spec.ts` and `outsideMaterializers.spec.ts`.

**Interfaces:**
- Consumes: `LibraryClient` (Task 1).
- Produces:
  - `applySyncPage(lib: LibraryClient, items: readonly NormalizedMedia[], cursor: SyncCursor): Promise<{ added: number; updated: number }>`. `SyncCursor` is `{ providerKey, scanStatus, cursor, complete, pageSize }`, the current `SaveInput` plus `providerKey`, written in the same transaction.
  - `removeMedia(lib, ids: readonly string[]): Promise<void>`
  - `clearLibrary(lib): Promise<void>`, which also clears `sync_state`.
  - `supersedeOutside(lib, outsideId: string): Promise<void>`
  - `toLibraryRow(item: NormalizedMedia)`. This replaces both copies of `toEventPayload`.

- [ ] Failing tests:
  - "page and cursor commit together": a failing media insert leaves `sync_state` unchanged.
  - "library item over an outside row clears the flag and replaces stream".
  - "outside item never overwrites a library row".
  - "outside rows derive no artists, albums or genres".
  - "changed genres replace media_genres rows".
  - "unchanged items write nothing", asserted by subscriber count 0.
- [ ] Implement:
  - read existing rows with one `IN (...)` query per 500 ids;
  - run `partitionSyncBatch`;
  - write a single `write()` call containing artists/albums `INSERT OR IGNORE`, media insert/update, genre delete+insert, and the `sync_state` upsert.
- [ ] `npm test -- src/stores/library` → PASS. Commit.

### Task 3: React access

**Files:**
- Create: `src/stores/library/react.tsx`
- Modify: `src/App.tsx` (wrap in `LibraryProvider` inside `AppStoreProvider`)
- Test: `src/stores/library/react.spec.tsx`

**Interfaces — Produces:**
- `LibraryProvider({ client?, children })`
- `useLibrary(): LibraryClient`
- `useLibraryQuery<T>(sql: string | null, binds: readonly (string | number | null)[], tables: readonly LibraryTable[]): { rows: T[]; loading: boolean }`. `null` sql means idle and returns `[]`. While refetching, the previous rows are kept.

- [ ] Failing tests:
  - "re-runs when a subscribed table changes";
  - "keeps previous rows while refetching";
  - "ignores a stale response after binds change". This is the same race as today's `useCollectionData` stale-window test.
- [ ] Implement:
  - key the hook by `sql + JSON.stringify(binds)`;
  - guard each fetch with a cancellation flag;
  - when a change arrives, coalesce to one refetch per animation frame.
- [ ] Test → PASS. Commit.

### Task 4: Port reactive reads and play counts

**Files:**
- Modify: `src/stores/livestore/hooks/useMedia.ts`, `useAlbums.ts`, `useArtists.ts`, `useGenres.ts`, `useMetadata.ts`, `useRecommendations.ts`, `useCollectionData.ts`, `src/stores/livestore/collection/filter.ts` (move to `src/stores/library/collection.ts`), `src/components/MusicTable/MusicTable.tsx`, plus display components that read `playCount` (`ArtistView`, `SongView`, `AlbumCover`, `MediaSlider`, `Dashboard/TopThisWeekCard`)
- Create: `src/stores/livestore/hooks/usePlayCounts.ts`
- Delete: `useSongsByAlbum` and `useSongsByArtist` (deprecated, full-table loads)
- Test: each touched hook's spec moves to `makeTestLibrary()`. Add `usePlayCounts.spec.ts`.

**Interfaces:**
- Consumes: `useLibraryQuery`, `LibraryTable` (Task 3).
- Produces:
  - `usePlayCounts(): ReadonlyMap<string, number>`, a LiveStore `SELECT mediaId, COUNT(*) FROM playback_history GROUP BY mediaId`;
  - `readPlayCounts(store: LiveStore): Map<string, number>`.
- Hook names and return shapes stay the same. Return values that were synchronous may now be `[]` during the first load, as `useCollectionData` already is.

- [ ] Failing tests:
  - "useMediaMapForIds fills in after a later write";
  - "useMostPlayed orders by playback_history counts";
  - "favorites filter passes favorite ids as binds and includes a hearted outside track";
  - "collection count updates after applySyncPage while the id snapshot stays put".
- [ ] Implement each hook as `useLibraryQuery` with the same SQL. Joins to user data take ids from LiveStore hooks (`useFavoriteIds`, `usePlayCounts`, `useRecentlyPlayed` history ids).
- [ ] `npm test` → PASS. `npx tsc --noEmit` → clean. Commit.

### Task 5: Port one-shot readers and the sync pipeline

**Files:**
- Modify: `src/sagas/selectors.ts`, `src/services/PlaybackController.ts`, `src/services/Radio/RadioController.ts`, `RadioService.ts`, `outsideTracks.ts`, `src/services/Subsonic/hearts.ts`, `src/stores/livestore/actions/media.ts`, `src/stores/livestore/services/ProviderSync.ts`, `SyncResumeState.ts` (move to `src/stores/library/`), `src/sagas/collection/index.ts`, `workers.ts`
- Delete: `BatchedMediaCommitter.ts` and its spec; `MAX_UNPERSISTED_EVENTS`, `LEADER_POLL_MS`, `leaderCaughtUp`
- Test: `ProviderSync.spec.ts`, `SyncResumeState.spec.ts`, and the Radio specs, all moved to `makeTestLibrary()`.

**Interfaces:**
- Consumes: `applySyncPage`, `removeMedia`, `clearLibrary`, `supersedeOutside` (Task 2). `readPlayCounts` (Task 4).
- Produces: `syncLibrary(lib: LibraryClient, settings): Promise<'synced' | 'skipped' | 'failed'>`, which runs under `navigator.locks.request('deplayer-library-sync', { ifAvailable: true })`.

- [ ] Failing tests:
  - "second syncLibrary call while the lock is held returns skipped";
  - "empty library resumes from null";
  - "a page write failure stops the walk without advancing the cursor";
  - "RadioController artist seed orders by readPlayCounts".
- [ ] Implement:
  - `syncProvider` calls `applySyncPage` per page, and keeps the pacing and refresh logic;
  - `resumeFor` and `save` read and write the library `sync_state`;
  - `DELETE_COLLECTION` calls `clearLibrary`;
  - the Radio and outside paths use the library for media and LiveStore for queue and favorites.
- [ ] `npm test` → PASS. Commit.

### Task 6: Slim LiveStore schema and store generation

**Files:**
- Create: `src/stores/livestore/legacy/schemaV9.ts`, which is today's `schema.ts` and `events/media.ts` frozen and used only by the migrator; `src/stores/livestore/legacy/legacy.worker.ts`
- Modify: `src/stores/livestore/schema.ts`, `events/media.ts`, `src/stores/livestore/store.ts`, `src/test-utils/liveStore.ts` (`storeMedia` writes to a test library instead)
- Test: `schema.spec.ts`

**Interfaces — Produces:**
- The slim schema has no `media`, `artists`, `albums` or `media_genres` tables, and no media events except `v1.MediaPlayed`, which writes `playback_history`.
- Schema header v1.0 lists the removal.
- `STORE_GENERATION = 2`. `resolveStoreId()` returns `${base}-g2`.
- New event `v1.OutsideTrackSupersededUser({ outsideId, libraryId })` performs only the queue and favorites rewrites from today's `v1.OutsideTrackSuperseded`. The library side is `supersedeOutside`.
- New event `v1.UserDataImported(snapshot)` inserts rows for playlists, playlist_items, favorites, smart_playlists, media_lyrics, playback_history, queue, queue_items and settings.

- [ ] Failing tests:
  - "slim schema has no media tables";
  - "UserDataImported restores every user table";
  - "OutsideTrackSupersededUser moves queue places and the heart".
- [ ] Implement. `grep -rn "tables\.media\b\|playCount" src --include=*.ts --include=*.tsx | grep -v legacy/ | grep -v migration/` must print nothing.
- [ ] `npm test && npx tsc --noEmit && npm run lint` → clean. Commit.

### Task 7: One-time migrator

**Files:**
- Create: `src/stores/migration/migrateLegacyStore.ts`, `src/components/MigrationGate.tsx` (progress screen, shown before `AppStoreProvider` mounts)
- Test: `src/stores/migration/migrateLegacyStore.spec.ts`, using the node adapter: a legacy store with the v9 schema, a g2 store, and a test library

**Interfaces — Produces:**
- `migrateLegacyStore({ legacyStoreId, library, openLegacy, openG2 }): Promise<'migrated' | 'nothing-to-migrate' | 'skipped-remote-present'>`.
- The migration is done when `localStorage['deplayer-store-generation'] === '2'`. The migrator sets that only after every step succeeds.

- [ ] Step 1: in the browser, list `navigator.storage.getDirectory()` entries and record the directory name pattern LiveStore 0.4 uses for a store id. Pin it in a constant with a comment citing the observed name.
- [ ] Failing tests:
  - "copies user tables and media rows";
  - "rerun after an interrupted import yields one copy". Before importing, the g2 store is wiped when the marker is absent;
  - "signed-in with remote g2 events imports media only";
  - "no legacy store returns nothing-to-migrate".
- [ ] Implement the steps in order:
  1. open the legacy store with `legacy.worker.ts`;
  2. read the user tables and media tables;
  3. `clearLibrary` plus a bulk insert of the media rows, with `sync_state` copied;
  4. open g2 (blocking initial sync when signed in) and commit `UserDataImported` unless the remote has events;
  5. shut down the legacy store and delete its OPFS directory;
  6. set the marker.
- [ ] Test → PASS. Commit.

### Task 8: Docs and end-to-end verification

**Files:**
- Modify: `CONTEXT.md` (new term **Library cache**, `sync_state` ownership, `playCount` derived from history), `docs/livestore-sync.md` (the library no longer syncs across devices; each device syncs its Providers)

- [ ] Playwright Firefox on a fresh profile against `http://localhost:5176` with the Subsonic Provider `http://localhost:5274`:
  - the first sync reaches `SELECT COUNT(*) FROM media WHERE outside = 0` = the local dedupe total (63,805 on the 2026-11-20 library) in one visit;
  - reload at 30 s and again at 60 s: each boot starts at or above the last cursor minus one page.
- [ ] Chromium, the same library: the Collection's first rows appear and the Home stats show their final numbers in the same frame once the app is ready, with no counting up.
- [ ] Migration on a copy of a bloated profile, or a seeded legacy store with 50k events: the marker is set, OPFS usage drops by roughly the legacy store size, and playlists and favorites are intact.
- [ ] Commit `docs: library cache owns provider media`.
