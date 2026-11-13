# Radio and Autoplay (with Octo) — Design

Date: 2026-11-13. Status: agreed with the user, builder-checked. Vocabulary: `CONTEXT.md` (**Radio**, **Seed**, **Autoplay**, **Outside track**).

## Intent

The user wants Spotify-style listening in deplayer: hit "Start radio" on a song, artist or album and get an endless stream of similar music, and have playback keep going with similar music when the queue runs out. When the Subsonic provider is an [Octo](https://github.com/winters27/octo) server (a Subsonic proxy in front of Navidrome), the radio should reach beyond the library: Octo's radio mixes library songs with **Outside tracks** (YouTube previews) and learns from what the user plays, and a heart on an outside track makes Octo download it into the library.

Success: the user plays an album, it ends, music keeps flowing; they start a radio from an artist and hear songs they don't own, heart one, and it lands in their Navidrome library.

## Goals

1. **Start radio** from a track (song context menu), an artist page, an album page, and from the player ("radio from what's playing").
2. **Autoplay**: when the queue runs out, start a radio seeded by the last track played.
3. On Octo: radio content comes from Octo and may contain Outside tracks.
4. Without Octo (plain Navidrome, Jellyfin, Mstream, local): radio still works, built from the user's own library.
5. Plays are reported to every Subsonic provider (`scrobble`) so Octo's radio learns and server play counts stay current.
6. Hearts are mirrored to the Subsonic provider (`star`/`unstar`).
7. Provider search must stop storing Outside tracks as library tracks.

## Non-goals (later phases)

- Octo's server-curated stations ("Your Radio", discovery, genre/decade mixes, "Popular right now") via `getPlaylists` / `getInternetRadioStations`.
- An "Outside your library" section in search results.
- Octo extensions: acquisitions/download log (`octoAcquisitions`), charts (`octoTopSongs`), imports, lyrics, library actions.
- Changing Subsonic auth (plaintext `p=` in URLs) — known risk, out of scope.

## Anti-goals (failure even if it "works")

- Outside tracks showing up in the Collection view, its counts, filters, or Play All. The collection must stay "what I own".
- Radio that plays music the user didn't ask for after they deliberately chose new music (playing an album must end the current radio).
- A second queue system. Radio lives inside the existing **Playback queue**.

## Constraints (from the current code)

- The queue can only hold tracks that exist as `media` rows: `queue_items.trackId` → `media.id`; a missing id renders as a skeleton row forever (`SongRowDirect` / `useMediaById`).
- `media.id` is content-derived: `generateMediaId` slugs `artist_album_disc_track_title` (`src/utils/generateIds.ts`). Octo tags downloads with full release metadata (album, track number), which an Outside track from a radio answer often lacks or has differently, so **the library copy will usually get a different id** than the outside copy. Supersession therefore needs a matching rule (see Outside tracks).
- `favorites` is local-only today (`v1.MediaFavorited` / `v1.MediaUnfavorited`); nothing calls `star`.
- Nothing calls `scrobble` today.
- At end of queue `PlaybackController` dispatches `PLAYBACK_IDLE` and stops (`enqueueTrackChange`).
- `src/sagas/search/index.ts` `performSingleProviderSearch` commits every provider search result into `media` through `batchedMediaCommitter.add`. Against Octo, `search3` returns outside songs, so today they would land in the collection as library tracks.
- `SubsonicApiProvider` builds URLs with `u`/`p` query params, API version 1.11.0/1.16.1, `f=json`.
- Existing local similarity: `getLocalRecommendations` (genre overlap, `services/Recommendations/RecommendationService.ts`) and `LastfmProvider` (`artist.getsimilar`), used today by `BecauseYouListened` via `useRecommendations`.

## Approaches considered

**Where Outside tracks live** (user picked **A**):
- **A. `media` rows flagged as outside**, excluded from collection queries. Survives reloads, one queue system; costs a cleanup policy and a flag every collection query must respect. **Chosen.**
- B. In-memory only. Clean collection, but a reload leaves skeleton rows in the queue.
- C. A separate outside-tracks table. Same behaviour as A, cleaner separation, but the queue and every row renderer would need to resolve ids from two tables.

**Radio source** (user picked **Octo first, local fallback**):
- Octo `getSimilarSongs2` when the provider is Octo; local library similarity otherwise. Octo-only was rejected because radio would vanish for half the providers.

**Search** (user picked **mark now, UI later**): the search saga uses the same outside-track check as radio, so search stops polluting the collection; a visible outside-results section is deferred.

## Decided behaviour

### Radio
- A Radio has a **Seed**: a track, an artist, or an album.
- Its upcoming tracks are real **Playback queue** items, visibly marked as radio tracks. They can be removed, reordered, and jumped to like any other item.
- About 10 radio tracks are kept ahead; when 3 or fewer remain unplayed, the next batch is fetched and appended.
- Tracks the user adds ("play next" or "add to queue") always play before the remaining radio tracks; refills append after the last radio track. Adding tracks does not end the Radio. *(My call.)*
- With shuffle on, refilled radio tracks play in the order they arrived, after the tracks already in the shuffled order (the permutation is extended, not reshuffled). *(My call.)*
- While repeat is on, the Radio stops refilling; turning repeat off resumes it. *(My call.)*
- If a fetch fails or returns nothing: Octo failure falls back to local similarity once; if that also yields nothing, playback stops as today (`PLAYBACK_IDLE`) with a short notice. Refill failures retry on the next track change. *(My call.)*
- Replacing the queue (play an album, Play All, play a playlist, etc.) ends the current Radio. "Start radio" itself replaces the queue.
- Radio avoids immediately repeating tracks already in the current radio session.

### Autoplay
- On by default. A toggle sits in the player next to shuffle/repeat (and mirrors a setting).
- Never starts while repeat is on (repeat restarts the queue).
- Seeds from the last track played when the queue runs out. The batch is fetched when the last queued track starts, so playback continues without a gap; if the queue ends before it lands, playback resumes once it does.

### Source of radio tracks
- **Octo provider** (detected via `getOpenSubsonicExtensions`, e.g. presence of `octoRadioSources`): call `getSimilarSongs2` for the seed. Octo's README (Radio sources): "An album id starts from its first song, an artist id from artists like them", so the seed's Subsonic id is passed as-is. Results may include Outside tracks; each carries `octoSuggestedBy`.
- **Otherwise**: local library similarity (genre overlap + Last.fm similar artists, reusing the existing recommendation code), library tracks only.
- With several providers, the radio uses the seed's provider; the local fallback draws on the whole library. (Builder's call.)

### Outside tracks
- Stored as `media` rows marked outside. Never in the Collection window, its live count, filters, or Play All.
- Exception: a **hearted** outside track not yet acquired appears in the Favorites filter, with the outside marker, so pending or failed downloads stay visible. It still never appears in the unfiltered Collection, counts, or Play All. *(User's decision.)*
- Shown with a distinct marker wherever they appear (queue, player). Exact visual: builder's call.
- When the provider acquires it, the library copy supersedes it: the outside copy is dropped, queue references and the heart move to the library copy. Because ids usually differ, matching is by provider + normalized artist + normalized title (case, punctuation, "feat." stripped); checked at every track change and whenever the radio stores library tracks (background sync brings the library copy). An ambiguous match (several library candidates) leaves the outside copy alone. *(My call.)*
- Cleanup: an outside track neither in the queue nor hearted can be removed (builder picks when: e.g. on queue replace or app start).
- How to recognise an outside track from a Subsonic response: builder to determine from Octo's responses (id shape and/or missing library-only fields). Must be a provider-level fact, not a UI guess.

### Hearts
- Heart → `star` on the track's Subsonic provider, always. Library track = server favorite; Outside track = Octo acquires it.
- Unheart → `unstar`. Removing a heart does not cancel a download in progress.
- The local `favorites` behaviour stays; the server call is a mirror. Failure handling: builder's call, but a failed `star` on an outside track must be visible to the user (it's a download request).

### Play reporting
- Every Subsonic provider receives `scrobble` with `submission=false` when a track starts and `submission=true` once it counts as played: half its duration or 4 minutes, whichever comes first (builder's call, Last.fm rule).
- Applies to library and outside tracks.

### Search
- Outside tracks in provider search results are stored as outside (hidden), never as library tracks.

## Left to the builder

- Data model details for the outside flag and for marking queue items as radio (subject to CONTEXT.md: one queue, shuffle as permutation, positional binds).
- Batch size / refill threshold tuning around 10/3.
- Octo detection caching per provider instance.
- Scrobble threshold, retry policy for `star`/`scrobble`.
- Outside track marker visuals and the radio marker in the queue.
- Cleanup timing for orphaned outside tracks.
