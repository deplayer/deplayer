# Deplayer

Music player PWA: React + Redux-Saga UI over a LiveStore (SQLite/WASM/OPFS) media library, federating remote music providers into a local collection.

## Language

**Provider**:
A remote music source (Subsonic, Jellyfin, Mstream) exposing its catalogue through the IMusicProvider seam.
_Avoid_: backend, server, connector

**Provider instance**:
One configured connection to a Provider, stored under a settings key: `<type>` for the first (`subsonic`), `<type><n>` for repeats (`subsonic2`). The provider registry (`providers/registry.ts`) is the only owner of the key-to-type rule, schema lookup and construction. A constructed Provider's `providerKey` is always its type, never the instance key (it is persisted on media rows as the display-only `stream.service`).
_Avoid_: provider key (for the settings key)

**Provider connections**:
The stored set of Provider instances and its mutations (save, remove, enable, add), expressed as pure transforms in `components/Providers/connections.ts` and persisted by `useProviderConnections`.

**Streaming provider**:
A Provider implementing the optional streaming-sync members (`getScanStatus`, `streamAlbumsSince`), and therefore participating in background library sync.
_Avoid_: syncable provider, sync backend

**Library cache**:
The Provider media library (`media`, `artists`, `albums`, `media_genres`, `sync_state`) in a plain SQLite/OPFS database (`stores/library`), outside LiveStore. It can be rebuilt from the Providers at any time, so it has no eventlog and is never replicated: each device syncs its own Providers. User data (playlists, hearts, history, queue, lyrics, settings) stays in LiveStore and refers to media by id.
_Avoid_: collection store, media store

**Sync resume state**:
Per-Provider persisted progress of an incremental library sync: delta boundary, cursor, cursor page geometry, completion flag. One `sync_state` row per Provider in the **Library cache**, written in the same transaction as the page it follows (`applySyncPage`), so wiping the cache also restarts the sync.
_Avoid_: sync state (unqualified)
**Stream source**:
A resolved play target (`{url, kind}`) returned by StreamUriService. Blob-kind sources pin a whole file in memory until released; remote sources need no release.
_Avoid_: stream URI (unqualified), blob URL

**Playback queue**:
The app's single deep module owning the playback queue domain: the ordered track list plus the playback head (current position, shuffle, repeat), persisted as a `queue` head row plus `queue_items` rows (one per track in the ordered list). The shuffle order is not a second row set: it is a permutation of ordered indices stored on the head row, so toggling shuffle writes one row regardless of queue length. Callers read the normalized `QueueState` (whose `randomTrackIds` is reconstructed from that permutation) and mutate only through the queue actions; the raw row shapes (`QueueHeadRow`, `QueueItemRow`) are an implementation detail.
_Avoid_: queue state (for the raw rows), Redux queue

**Collection filter**:
The canonical filter value for the Collection view (genres/types/artists/providers/favorites). Owned by the `stores/library/collection` module, which is the single owner of its match semantics (OR within a category, AND across categories, exact genre/provider matching, favorites requiring membership), expressed as one shared SQL clause set over the **Library cache** from which the count and all-ids statements are derived. Favorite ids come from LiveStore as binds. Smart playlists persist a projection of it (no favorites field).
_Avoid_: active filters (for the value object), filtered songs

**Collection window**:
The ordered id snapshot of the filtered collection the Collection view renders, full length (rows load per visible block by id). Refetched on filter/search change and when the live count changes. Play All resolves the full id list as a one-shot query at click time.

**Sync batch**:
The unit a Streaming provider's page becomes when handed to `applySyncPage`: partitioned against existing media rows into new / changed / unchanged and written to the **Library cache** with its **Sync resume state** in one transaction. Unchanged rows write nothing.
_Avoid_: sync diff, upsert batch

**Cursor geometry**:
The page size a saved album-list cursor was produced with. A resume whose page size differs from the stored geometry restarts the walk instead of trusting the offset.
_Avoid_: cursor version


**Radio**:
An endless stream of tracks similar to a **Seed**, extended as it plays. Started explicitly ("Start radio") it replaces the **Playback queue**; started by **Autoplay** it continues after it.
_Avoid_: station (reserved for server-curated stations), mix

**Seed**:
The track, artist or album a **Radio** is built from.

**Autoplay**:
Starting a **Radio** automatically when the **Playback queue** runs out, seeded by the last track played.
_Avoid_: auto mode, continuous play

**Outside track**:
A track a Provider offers but your library does not hold (e.g. an Octo YouTube preview). It can be played and hearted; a heart asks the Provider to acquire it, after which it arrives as an ordinary library track.
_Avoid_: external song, preview (the playback, not the track)

## Relationships
- A **Streaming provider** owns exactly one **Sync resume state** row, keyed by its provider key
- An **Outside track** is kept in the collection so the **Playback queue** can hold it across reloads, but it never appears in the **Collection window**, its counts, or Play All — except that a hearted, not-yet-acquired one appears under the favorites filter, marked as outside. Once the Provider acquires it, the library copy supersedes it (matched by Provider, artist and title) and inherits its queue places and heart
- A **Radio** draws on the Provider's own similar-tracks answer when the Provider offers one (Octo), which may include **Outside tracks**; otherwise it falls back to similarity over your own library, and contains library tracks only
- Every Subsonic Provider is told when one of its tracks starts playing and when it counts as played; that is what lets a learning **Radio** (Octo) adapt and keeps the server's play counts current
- A heart is always mirrored to the track's Subsonic Provider: on a library track it is a server-side favorite; on an **Outside track** it asks the Provider to acquire it. Removing a heart does not cancel an acquisition in flight
- **Autoplay** is on by default and can be switched off from the player; it never starts while repeat is on (repeat restarts the **Playback queue** instead)
- A **Radio**'s upcoming tracks live in the **Playback queue**, marked as radio tracks, and can be removed, reordered or jumped to like any other; it tops itself up as they run low. Tracks queued with "play next" play before the remaining radio tracks
- Replacing the **Playback queue** (playing an album, Play All, etc.) ends the current **Radio**; only **Autoplay** can start a new one, seeded from the new queue's last track
- Provider search results that are **Outside tracks** are stored as such, never as library tracks; showing them in the search view is not yet part of the model
- A **Sync resume state** is written in the same library transaction as its page; a failed page write leaves the row untouched
- Play counts are not stored on media rows: they are counted from LiveStore's `playback_history`
- **Cursor geometry** is persisted alongside the cursor it describes
- A **Stream source** of blob kind is released exactly when playback moves past it (PlaybackController), or when the SongView download list is replaced/unmounted
- The **Playback queue** is read via `useQueue`/`readQueue`; the playback head resolves to the persisted `currentTrackId` column, falling back to a point read of the item at the active position in `queue_items`
- Shuffle reorders the random list only and keeps the active track in position; the **Stream source** release on playback advance is the queue's one effect on media
- The shuffle order is a permutation of ordered indices on the head row, never a set of `queue_items` rows: a toggle is a single head-row write, and navigation maps the active position through the permutation before point-reading the ordered row it needs
- A shuffle flag with no stored permutation (the append path omits it) means the active list IS the ordered list. The UI (`getActiveTrackIds`), the materialized `currentTrackId`, and the step actions all resolve the active order through that same fallback, so they cannot disagree about which track a position points at
- A **Sync batch** can only detect drift in fields the content-derived media id does not cover (type, duration, discNumber, genres, stream membership, externalId, shareUrl, filePath); renames produce new ids and arrive as adds. Stream/cover JSON blobs are deliberately not compared — URL rotation is not an update
- All raw SQL against LiveStore uses positional array binds — object-form binds are mangled into `$key` named params (keys absent from the SQL text are dropped), and raw `store.query` returns an array of row objects. Pinned by `livestore-bind-contract.spec.ts`

## Example dialogue

> **Dev:** "Provider B just enabled streaming sync — where does its first sync start?"
> **Domain expert:** "At a null boundary: no **Sync resume state** row for B exists. A's cursor never leaks into B — each Provider resumes only from its own row."

> **Dev:** "Where do play counts come from?"
> **Domain expert:** "From `playback_history` in LiveStore — one row per play. Media rows in the **Library cache** carry none."
> **Dev:** "Which list does `currentPlaying` index into?"
> **Domain expert:** "The active list of the **Playback queue**: `randomTrackIds` when shuffle is on, `trackIds` otherwise. The stored `currentTrackId` always wins when present."


## Flagged ambiguities

- "sync state" was used for both the LiveStore table and Redux-era sync flags — resolved: **Sync resume state** means only the per-Provider persisted progress.
