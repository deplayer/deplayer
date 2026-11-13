# Radio and Autoplay (with Octo) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Spotify-style Radio (start from track/artist/album/player) and Autoplay in deplayer, drawing on Octo's `getSimilarSongs2` (with Outside tracks) or local similarity, plus heart→`star` and play→`scrobble` mirroring.

**Architecture:** Outside tracks are `media` rows with an `outside` flag that every collection-style query excludes. The Radio lives on the queue head row (`radio` JSON: seed + radio track ids) so replacing the queue (`QueueUpdated`) ends it in the materializer. A `radio` saga keeps ~10 radio tracks ahead after every `TRACK_STARTED`, and starts Autoplay when the queue is about to run out. Subsonic calls (star/scrobble/similar/extensions) are derived from the media row's stream URI, which already carries base URL, credentials and Subsonic id.

**Tech Stack:** React 19, Redux-Saga, LiveStore 0.4 (SQLite materializers), Vitest, axios.

**Spec:** `docs/superpowers/specs/2026-11-13-radio-octo-design.md` (glossary `CONTEXT.md`).

## Global Constraints

- Outside tracks never appear in the Collection window, its counts, filters, Play All, artist/album/genre listings, local search, most-played, recommendations; only exception: a hearted outside track under the favorites filter.
- Radio keeps ~10 tracks ahead; refill when ≤ 3 upcoming remain. Never refills or autostarts while repeat is on.
- Autoplay default ON (`settings.app.autoplay.enabled`, absent ⇒ true).
- Scrobble: `submission=false` at start, `submission=true` at min(duration/2, 240 s) played, once per play.
- Raw SQL binds are positional arrays (CONTEXT.md).
- Schema change bumps the history header to v0.9.

## Review Focus

1. A library track whose content id equals an outside row's id: the library copy must win (flag cleared, stream replaced), never the reverse.
2. Octo unreachable / no extension: radio must fall back to local similarity, not throw or stall.
3. Radio refill racing with itself (several `TRACK_STARTED` quickly): single-flight, no duplicate batches.
4. Replacing the queue mid-refill: a late batch must not resurrect the ended radio.
5. Heart on an outside track when `star` fails: user sees an error toast.

---

### Task 1: Outside flag on media

**Files:** `src/stores/livestore/schema.ts` (media table + MediaAdded/BulkAdded/BulkUpdated materializers + header), `src/stores/livestore/events/media.ts`, `src/types/media.ts`, `src/utils/normalizeMedia.ts`, `src/stores/livestore/query.ts`, `src/stores/livestore/services/mediaDiff.ts` (+spec), `src/stores/livestore/services/BatchedMediaCommitter.ts`, `src/providers/SubsonicApiProvider.ts` (+spec).

**Produces:** `MediaRow.outside: boolean`; `RawMediaInput.outside?: boolean`; event item field `outside?: boolean`; `media.outside` column (boolean, default false).

- [ ] Failing tests: `mediaDiff.spec.ts` — "drops an outside item whose id is already a library row"; "marks a library item over an outside row as changed"; `SubsonicApiProvider.spec.ts` — "maps isExternal songs to outside media".
- [ ] Implement: column + materializers write `outside ?? false`; `partitionSyncBatch` rules above (`ExistingMediaRow.outside`); committer SELECT adds `outside`; `mapSongs` sets `outside: song.isExternal === true`; `MEDIA_ROW_COLUMNS` adds `outside`.
- [ ] `npm test -- src/stores/livestore/services src/providers` → PASS. Commit.

### Task 2: Hide Outside tracks from collection queries

**Files:** `collection/filter.ts` (+spec), `hooks/useArtists.ts`, `hooks/useAlbums.ts`, `hooks/useGenres.ts`, `hooks/useMetadata.ts`, `hooks/useMedia.ts` (byArtist, byAlbum, search, searchIds, mostPlayed), `hooks/useRecommendations.ts`.

- [ ] Failing tests in `filter.spec.ts` (real store): "unfiltered window/count exclude outside rows"; "favorites filter includes hearted outside rows".
- [ ] Implement: `buildCollectionClauses` adds `m.outside = 0` unless `filter.favorites`; every listed hook adds `outside = 0` / `.where({ outside: false })`.
- [ ] `npm test -- src/stores/livestore` → PASS. Commit.

### Task 3: Subsonic client from a media row; hearts and scrobbles

**Files:** Create `src/services/Subsonic/trackRef.ts` (+spec), `src/services/Subsonic/subsonicApi.ts`, `src/services/Subsonic/hearts.ts`, `src/services/Subsonic/ScrobbleTracker.ts` (+spec), `src/sagas/scrobble.ts`; modify `src/components/common/FavoriteButton.tsx`, root saga.

**Produces:**
- `subsonicTrackRef(media: Pick<MediaRow,'stream'>): SubsonicTrackRef | null` with `{ baseUrl, auth: URLSearchParams (u,p,c,v), id }`.
- `subsonicGet(ref, method, params?) : Promise<SubsonicResponse>` (`f=json`, throws on `status: failed`).
- `starTrack(media, starred: boolean)`, `scrobbleTrack(media, submission: boolean)`, `getSimilarSongs2(ref, count)` → raw songs, `hasOctoRadio(baseUrl): Promise<boolean>` (cached `getOpenSubsonicExtensions`, `octoRadioSources`).
- `toggleHeart(store, media: MediaRow): Promise<boolean>` (toggle + mirror; outside failure → `toast.error`).
- `ScrobbleTracker` class: `start(media)`, `progress(playedSeconds)`; calls injected `send(media, submission)`.

- [ ] Failing tests: trackRef parses `…/rest/stream.view?u=a&p=b&c=deplayer&v=1.11.0&id=X`; returns null for non-subsonic streams. ScrobbleTracker: now-playing on start; submission at 50 % for a 200 s track; at 240 s for a 600 s track; only once.
- [ ] Implement; saga: `takeEvery(TRACK_STARTED)` → `tracker.start`, subscribe `usePlaybackProgress` → `tracker.progress`.
- [ ] Tests PASS. Commit.

### Task 4: Radio state on the queue

**Files:** `schema.ts` (queue `radio` JSON nullable column; `QueueUpdated`/`QueueCleared` set null; new materializers), `events/queue.ts`, `queue/types.ts`, `queue/storeReaders.ts`, `queue/actions.ts` (+spec), `queue/index.ts`.

**Produces:**
- `RadioSeed = { kind: 'track' | 'artist' | 'album'; id: string; label: string }`, `RadioState = { seed: RadioSeed; trackIds: string[] }`.
- Events `v1.RadioExtended { queueId, seed, trackIds }` (append rows at end, create/merge radio), `v1.RadioEnded { queueId }`.
- `QueueState.radio?: RadioState | null`.
- Actions: `startRadioAction(store, seed, trackIds)` (replace queue + extend, current = 0), `extendRadioAction(store, seed, trackIds)`, `endRadioAction(store)`. `addToQueueAction` inserts before the first upcoming radio track when radio is active.

- [ ] Failing tests (real store): replace ends radio; extend appends and marks; addToQueue during radio lands before upcoming radio tracks.
- [ ] Implement; PASS; commit.

### Task 5: Radio engine + saga (Octo, local fallback, Autoplay)

**Files:** Create `src/services/Radio/RadioService.ts` (+spec), `src/sagas/radio.ts`; modify `SubsonicApiProvider.ts` (`getSimilarSongs2(id,count): Promise<NormalizedMedia[]>`), `services/settings/shape.ts`, `constants/ActionTypes.ts` (`START_RADIO`), root saga.

**Produces:** `fetchRadioBatch(deps, seed, anchor: MediaRow, exclude: ReadonlySet<string>, count=10): Promise<string[]>`; saga handles `START_RADIO { seed }` and maintains on `TRACK_STARTED`, `PLAYBACK_IDLE`.

- [ ] Failing tests: Octo path commits outside media and returns new ids; Octo failure falls back to local; local excludes already-used ids.
- [ ] Implement (single-flight, discard batch if radio ended meanwhile); PASS; commit.

### Task 6: UI — start radio, autoplay toggle, markers

**Files:** `MusicTable/ContextualMenu.tsx`, `Player/ContextualMenu.tsx`, `AlbumView/index.tsx`, `ArtistView/index.tsx`, `MusicTable/SongRow/index.tsx`, locale files.

- [ ] Menu "Start radio" (song), player menu "Radio from this song" + Autoplay toggle, buttons on album/artist pages; outside badge + radio badge in rows; i18n keys.
- [ ] Verify in browser; commit.

### Task 7: Supersession and pruning

**Files:** `schema.ts` (`v1.OutsideTrackSuperseded`, `v1.OutsideTracksPruned`), `events/media.ts`, `services/Radio/outsideTracks.ts` (+spec), committer hook, saga boot.

- [ ] Failing tests: matching by normalized artist+title; ambiguous match leaves outside; superseded moves queue/favorite refs and deletes outside row; prune keeps queued/hearted outside rows.
- [ ] Implement; PASS; commit.
