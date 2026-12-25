# Openings, credits and the scenes after them

Owners: `SkipSegmentsService.js` (databases, what the player found, which marks to believe),
`PlayerSkipControls.js` (the policy `decide`, the button, reading credits),
`PlayerOpeningSearch.js` (finding an opening), `GhostPlayer` (the hidden video that reads frames
ahead), `player-cleaner.js` (wiring in the player), `PlayerHost.js` (wiring on the page).

## Who tells what

- The player asks, never the page pushes. The cleaner posts `PLAYER_SKIP_SEGMENTS_REQUEST
  {requestId, duration}` on every `loadedmetadata` / `durationchange` of its video;
  `answerSkipSegmentsRequest` answers twice with `PLAYER_SKIP_SEGMENTS` (at once `episodic` /
  `automatic`, then the segments) for the canonical selection, and drops the answer if the
  episode changed meanwhile. A selection change posts `PLAYER_SKIP_SEGMENTS_RESET`.
- An episode's answer also carries `search: { credits, opening: { references } | null }`: what the
  player should still look for in the picture. The frame only finds and posts
  (`PLAYER_EPISODE_MARKS`, `PLAYER_OPENING_PRINTS`); the page keeps it, weighs it against the
  databases and answers the same `requestId` again. `setSegments` therefore keeps a skip or a
  dismissal of a stretch that did not move. No search during a broadcast, for `OPAQUE` sources
  (Rutube may play another episode) or for videos of 600 s and less.
- A film's answer is `{ episodic: true, film: true, episodeKey: 'film:<kinopoiskId>' }` (for
  `OPAQUE` sources `episodic: false, film: true`, so chapters stay off while the near-end rating
  still works). Its frame applies what it found at once and posts `PLAYER_CREDITS_DETECTED`.
- A new message type from the frame also goes into `isTrustedPlayerMessage`.
- «Следующая серия» clicks the cleaner's own next arrow, so it goes wherever that arrow goes.
  Automatic skipping is one seek per segment (Venom switches its engine after three quick seeks)
  and is off in broadcasts and watch rooms.

## Which marks of an episode to believe (`getEpisodeSegments`)

- What the player found in this video always wins. It is kept per episode and video length
  (`skipSegments:v1:episode1:<id>:<season>:<episode>`, ±2 s: another dub has its adverts elsewhere).
- AniLiberty and AniSkip say how long their episode is; another length (> 20 s) is ignored.
- TheIntroDB and IntroDB do not, so their marks are judged by IntroDB's end of the credits, which is
  the episode's length in most entries: within 5 s the marks stand and nothing is searched; a video
  more than 5 s longer (something is cut in) or more than 20 s shorter has the opening and recap
  withheld and the credits counted from the end; 5–20 s shorter (IntroDB's end lies 8–13 s past the
  file's in KP 404900), or with no entry, they stand until the player sees the credits. Credits seen
  within 10 s of theirs bring everything back, credits elsewhere withhold the opening.
- A withheld opening still tells its length and where it may begin, no earlier than theirs and later
  by what was cut in at most (`search.expected`).
- One shift per episode does not fix them. Releases with adverts cut into the picture (KP 7918857 on
  Alloha, 1XBET) have them in other places in every episode: one before the opening moves both
  marks, one after it only the credits.

## Credits in the picture

- `GhostPlayer` runs `CreditsTailSearch` once the video plays steadily (`FILL_MIN_AHEAD_S` = 12 s
  buffered, paused at once on seek/hover). A film: the last 15%, a frame every 15 s, then each edge
  narrowed to ≤ 4 s (60–75 frames). An episode (`EPISODE_TAIL`): the last 15% but 150–420 s, every
  5 s; a scene is 3 film frames (two studio cards of 5 s follow the credits of KP 7918857), at
  least 3 `credits` frames, never small type alone: the next episode opens by itself over them. The
  black frame right before them is theirs (`fromBlack`; KP 404900 holds it for 6 s).
- Points beyond the served end wait (torrents); an undecodable point counts as `blank`, and 6 of
  them give up without a report. A cross-origin video without CORS leaves every search off.
- `analyseCreditsTail` judges stretches, not frames: 3 film frames in a row are a scene (in a film 2
  at the very end, where trailing `blank`/`weak` frames don't count: KP 1287545's last scene ends
  on a title), a lone `weak`/`blank` frame between two film frames is film, the credits are the last
  stretch with a `credits` frame, extended back over a scene while the stretch before it holds ≥ 3
  of them (KP 1287545: titles, mid-credits scene, roll, post-credits scene), and a ≥ 6-frame
  text-like last stretch of a film is credits too (KP 75871's small type). The bisection that assumed
  «film, then only credits» put «Титры» minutes early and never saw scenes after them; don't
  bring it back.
- Live sampling (`probeCredits`, once a second, 12 s run; `blank` frames are neutral) only marks
  where credits begin (`scanned: false` for a film). Seeking straight into a film's credits for 6 s
  activates the rating card and «Титры» without saving a late start.
- A film's finds live in `skipSegments:v1:detected3:film:<id>` (`detected2:` held bisection finds and
  is no longer read) with up to 4 scenes, up to four lengths, ±20 s. `getFilmSegments` reads them,
  then TheIntroDB by `tmdb_id`, then `imdb_id` (only the second-half and 30-minute bounds apply; a
  film's intro is not a chapter). Another cut (Allplay's «Версия») gets its own search.
- Chapters and the button use `creditsParts(credits, duration)`: each scene is a «Сцена после
  титров» chapter, each stretch of credits skips to the scene after it under its own dismissal key
  (`credits`, `credits:<i>`).

- «Титры» (`movieExtensionSkipPrefsV1.credits`) also rules the page's card «Следующая серия»: `off` no
  card, `button` a card without a countdown. The picker's switch «Следующая серия сама» moves it
  between `countdown` and `button`.

### The classifier

Frames are `CREDITS_FRAME_WIDTH/HEIGHT` (128×72). Check it against real frames before changing
thresholds: the ghost video sought through a synthetic `mousemove` on `.player-progress-track` gives
true frames; setting its `currentTime` directly does not (its hls.js is stopped).
`classifyCreditsFrame(data, width)` returns `credits`, `weak`, `blank` or `film`.

- Text over a picture (from 96 wide) needs light grey upright strokes ≥ 0.55% of the frame on ≥ 6
  rows (`weak` alone: bright scenes of KP 41149, 88173 and 1287545 reached it on 30–50% of their last
  minutes, a cartoon for minutes on end) and, for `credits`, ≥ 3 runs of rows exactly 2–3 tall
  making ≥ 60% of the runs, no run over 4 rows and strokes on ≥ 12% of light pixels (KP 345's
  credits measured 3–11 runs, ≤ 3 rows, ≥ 15%).
- Black or one flat tone is `blank`: the black between shots looks like the black before credits.
- Cards: pure monochrome on a dark or plain card (`avgChroma < 3`: cards measure 0–1, dark scenes
  keep a tint of 3–9, KP 345's basement once put «Титры» 13 min early) and coloured text on black
  (`avgChroma >= 10`, `median < 8 && near >= 0.68`, the background's own chroma `< 6`; KP 7118's red
  names 0.6–4.4, scenes 15–40).

## An opening in the picture

- An opening is known by one thing: another episode shows it too. The beginning of an episode (the
  first 45%, at most 12 min) is kept as prints of its frames (`framePrint`: 128 signs, 18 bytes with
  the time), and `OpeningSearch` looks for the longest stretch two episodes share at one offset. In
  the first episode watched there is nothing to compare with, so it only leaves its prints.
- Every picture votes for the offsets at which the other episode shows it. The right offset has 4–14
  votes in a row, any other 1–2, so the votes say where to look and `stretchesAt` says where the
  opening begins and ends.
- Frames come from the film twice a second; from the hidden video every 2 s ahead of the viewer
  (before the credits search when there is another episode to compare with), every second over what
  they jumped past and around the edges found, every half second where two votes in a row point at a
  place (`_suspectPoint`). Don't thin these out or lower `SAME_BITS`: two readings of a moment are
  up to half a step apart, and the 16 s opening of KP 404900 is all quick cuts; read once a second and
  every 3 s it was never found. A result is told once its edges are read. It is `final` when nothing
  is left to read, or at once when it is as long as `expected` says and begins where it may.
- On Venom (Collaps, KinoGo, Ex-FS) the hidden video has no address: `provider-preview-bridge.js` looks
  for the film inside Venom's container, and the cleaner has moved it out. Matching
  `.native-player-wrapper` as well makes it read, but the film then stopped for good in 2 runs of 4
  on KP 7918857; find out why before bringing that back. Until then everything rests there on the
  film's own frames, as on Alloha.
- Alloha serves segments only to its own player, whose requests carry its key; the hidden video gets
  403. Don't copy that key. After `MAX_REFUSALS` the hidden video leaves such an address alone, and
  everything rests on the film's own frames: a known opening is recognised 4–7 s after it begins
  (`KNOWN_S`), in the second episode of a season too when `expected` gives the length
  (`_beginning`), and the credits are the ones counted from the end.
- Logos repeat as well: only frames with enough signs count as pictures (`PICTURE_SIGNS`), and a
  stretch needs three different ones. An advert both episodes carry is shorter than the opening, so
  the longest stretch wins.
- `skipSegments:v1:openings1:<id>:<season>` keeps two episodes with a known opening (its prints alone,
  enough to recognise it by its first seconds) and two without one (the whole beginning). Finding the opening in
  one episode also marks the other one it was compared with.

## The rating card

`shouldOfferRating` shows `#playerRatingPrompt` at credits, detected credits, near the end
(6% capped at 5 min for films, 8% capped at 2 min for episodes) or `ended`, reusing `saveRating`
(`RatingDialog.store()`) for films and `rateEpisodeByNumbers` (`SeriesEpisodeRatingService`) for episodes.
Signed-out users, broadcasts, unreleased episodes and already rated titles or episodes are never
prompted. The card shares `.player-cards`, the corner above the player's row, with
`#playerAutoNextPrompt` (below 480px the next episode hides it); `#playerResumeHint` has the other
corner. Once the page offers the next episode, the player's own button for it gives way
(`yieldNext`) until a seek back.

Tests: `tests/playerSkipSegments.test.cjs`, `tests/playerOpeningSearch.test.cjs`,
`tests/playerInPlayerRatingAndEmbeds.test.cjs`.
