# Pages: Home and Catalogue

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Home runs the TMDB-only path (`HomeDataController` passes `tmdbOnly: true`; the cache is
  `home_discovery_cache_v16`, per language; bump it when a card's stored fields change): no
  Kinopoisk API mapping during load. A card click
  opens the internal `resolveTmdbId` route, which finds the KP ID through the browser-context HTML
  search (`HomeMovieNavigationService`) and replaces itself with the canonical route. The older
  KP-mapped path (`CACHE_KEY`, v10) is still in `HomeCacheService`, but Home does not use it.
- Home sections are ranked by merged charts, not by one TMDB list. `HomeChartsService` owns the
  audience charts (Ex-FS front-page «Популярные» tabs: views over 90 days; Shikimori and AniList
  anime airing now, mapped to TMDB TV IDs by arm.haglund.dev); `HomePopularityRanker` is the pure
  fusion (reciprocal rank × weight × freshness, exact title + year matching); the signal lists,
  `HOME_SIGNAL_WEIGHTS`, vote floors and section rules stay in
  `HomeCacheService.refreshTmdbOnlyDiscoveryData`. Invariants:
  - every audience chart is optional: `HomeChartsService` never throws, returns its last good copy
    (`home_charts_v1_views|anime`: fresh 3 h, usable 3 days, 20 min back-off after a failure) or
    null, and the same code then ranks from TMDB's week and day lists. A chart that has not
    answered in `CHART_WAIT_MS` (4 s) is left out of that refresh. Passing `false` as the
    fourth `HomeCacheService` argument turns the charts off (Node tests get that by default: the
    class is taken from the page's global);
  - the four tabs never share a title; the hero (`featured`, films and series together) may repeat
    tab leaders. Removing hero titles from «Фильмы» left the tab without the week's hits;
  - `filler` signals (cinema listing, animation and anime catalogues) only fill free places, and
    places past `TRENDING_CHART_DEPTH` of a TMDB trending list count as filler too: evergreen
    series sit in that tail all year;
  - a chart row becomes a card only by exact normalized title plus year (±1), first among loaded
    cards, then by TMDB search (at most `CHART_MAX_SEARCHES` per refresh, answers kept in
    `home_chart_matches_v1_<language>`, a failed search writes no miss). Unreleased search results
    are dropped; never match by name alone;
  - chart requests go out with `credentials: 'omit'`. The Ex-FS chart is read from front-page
    markup with regular expressions (`parseExFsHome`); a page without the tabs counts as a
    failure, not an empty chart. arm.haglund.dev must be asked without `include` (it then returns
    null for rows of another source) and rejects a whole batch for an ID above `ARM_MAX_ID`;
  - Anime still takes nothing from trending TV (year-round long-runners); the charts' own
    two-year start limit keeps them out there. Series drop TMDB's News, Reality, Soap and Talk
    genres;
  - a cold load answers in two steps. With `onPartial`, the refresh hands over `featured`,
    `films`, `series` and `cartoons` with `pending: ['anime']` before it waits for the anime
    lists and the anime chart; the page draws them and later fills only the pending tabs
    (`renderDiscovery(…, { only })`). Anime is ranked last from what the others left, so the
    first sections must be identical in the final payload: never rank one of them from an
    anime-step list (checked in `tests/homePageAuditRound5.test.cjs`). Without `onPartial`
    every list still goes out in one batch; `pending` is never written to the cache.
- Negative Home mappings and card ratings are provisional (retried after 15 minutes; legacy ones
  without `retryAfter` are stale), and a technical search failure writes no negative. The route
  shows `KINOPOISK_NOT_FOUND` only for a search that finished without a card; one that did not
  finish keeps «Повторить».
- Same-name results (two «Надежда» within the year tolerance) are never guessed from names. With
  the card's TMDB facts (`getIdentityFacts`: countries, runtime) the search reads the full search
  page once (`skipGraphql`; GraphQL suggest has no such fields and its query text cannot change)
  and picks the single result with an agreeing fact and none disagreeing. Still no answer → the
  film page opens `HomeMatchPicker`; the choice is saved as `userChosen` in
  `home_kp_html_mapping_v5`, skips the identity check and TTL, and no automatic write replaces it.
  Search pictures are drawn after the results, so the scraper may return no `posterUrl`; the
  picker then uses `st.kp.yandex.net` posters by KP ID (`posterFallbacks`).
- Non-Russian payloads carry the Russian `searchTitle` for Kinopoisk searches and never wait for
  Russian data.
- The personal parts (`home.js`, `person`: bookmarks, ratings, community list) are in the page's first
  frame, from what this browser keeps (`HomeDataController.readPerson`), and come once more from the
  database (`askPerson`), each on its own: a part that failed keeps what is shown, or offers
  «Повторить» when nothing is kept. `showPerson(uid)` is the one way in: the saved account, then
  Firebase's answer, then a sign-in or a sign-out in any tab. A guest's invitation has its place held
  (`reserveGuestInvitation`) and shows only after that answer. Changes of other pages come through
  `chrome.storage.onChanged` (`followStorage`), and every draw is idempotent.
- The first frame waits for those storage reads, so they are small records only. Whole film copies
  are read after it: `findArtwork` keeps the frames of «Продолжить просмотр» in
  `profile_cache_home_art_{uid}`, and «Потому что вы оценили» keeps its row in
  `profile_cache_because_{uid}` for a day, for the same three newest films rated 8 or higher.
- Layout, top to bottom: the hero (`renderHero`: the first five `featured` cards, films or series, one shown at a
  time, picked in «Топ недели»; only `featured` cards carry `backdrop` and `description`), the
  personal tier, «Потому что вы оценили», «Популярное» (the four discovery grids are tab panels;
  hidden ones keep their cards), then the box office and community list panels. Rows are
  `.home-row`: one line that scrolls sideways, never trimmed to full rows. The personal rows
  show up to `HOME_PERSONAL_PREVIEW_LIMIT` (14) films, more than one screen of seven.
- A poster card (`HomeRenderer.createMovieCard`, also the catalogue and the studio page) shows
  one score in the upper left corner (`ratingBadges: 'single'`: Kinopoisk, or IMDb when
  Kinopoisk has none), the viewer's own on the right under the ⋮ (`MovieCard.setUserRating`) and
  the airing label in the lower left. The ⋮ menu appears only where the page loads
  `MovieCardActions.js` and `FavoriteService.js` (Home, the catalogue, the studio page). Cards are drawn without
  bookmarks and mostly without a Kinopoisk ID; an opening menu reads both, so do not read
  bookmarks for a whole grid.
- Hero cards stay `.featured-card`, so `MovieRatingsEnrichmentService.updateFeaturedRatings` fills
  them; card navigation treats a click anywhere inside one as «open», so «Смотреть» and «Буду
  смотреть» are handled in a capture listener on the stage that stops the event. Both resolve the
  KP ID on demand (`resolveHomeMovie`): «Смотреть» opens `movieId=…&autoplay=true` (the
  `resolveTmdbId` route drops `autoplay`), «Буду смотреть» is the quick action `toggle-watchlist`
  of `MovieCardActions` (`getHeroActions`), so it behaves and undoes as in every film menu.
- The hero's «Буду смотреть» never keeps its state in the DOM: the hero is redrawn on a
  language change and outlives a sign-out. `syncHeroWatchlist` paints it from the user's
  plan-to-watch list (after a render, an auth or bookmark-revision event, and when a card gets
  its `data-movie-id`), using the card's ID or the locally verified mapping
  (`findKnownHomeMovieId`, no search), and leaves a card with a press on its way alone.
- Hero actions call `resolveHomeMovie` with `reportFailure`: an unfinished search is not «not
  found». «Смотреть» without an ID opens the `resolveTmdbId` route (retry, same-name picker).
- `renderDiscoveryError` writes its message into all four tab panels and hides `#home-hero`
  (`setHeroVisible`); `renderHero` and the hero placeholder show it again.
- A hero card is kept across refreshes by `heroSignature`, which adds the backdrop and the
  description length to `discoverySignature`: a card cached by an older version lacks both.
  Genre numbers become Kinopoisk's names (`TMDBService.genreNames`), which a bookmark stores and
  `Utils.genreNames` shows in the interface language.
- A hidden «Популярное» panel's posters are lazy, so pointing at or focusing its tab switches
  the first eight to eager; do not preload all three hidden panels on load.
- Home keeps the tab, the hero index and the scroll position for «Назад» as every list page does
  (`agent.md`, «Back»).
- The New Year season is bound to Home by class names, and a rename breaks each silently:
  `seasonal/newyear/fx.js` flies Santa under `.home-hero` (the band is the hero's seasonal
  98px bottom margin in `seasonal-newyear.css`, and the team is sized to it) and cuts snow piles
  at the edge of a sideways-scrolling `.home-row`; `frost.js` skips `.featured-card`, or the
  hero's loading placeholder gets frost that vanishes when the film arrives; and the season's
  solid-card rule is undone for `.home-row .movie-card-component.mc-variant-search`, whose
  posters have no frame. Snow lies on Home's panels («Топ недели», «Сейчас в кино», «Выбор
  сообщества», the invitation and empty strips) because they carry `data-snow-surface`; a new
  panel needs it too.
- «Продолжить просмотр» cards are wide: `backdropUrl` and `movieLength` come from the film's copy in
  the local movie cache (no request), a frame that does not load gives way to the poster, and the
  progress bar shows only when a length is known (`watchProgress.duration`, or a film's runtime).
- The catalogue (`src/pages/catalog/`) is TMDB-only until a click and never resolves KP IDs for a
  whole page; old `search.html?type=...` links redirect to `catalog.html?category=...`. It does not load
  `home.css`: its cards enter by the card's own `fade-in`, whose `backwards` fill keeps a card that waits
  for its turn out of sight. Its countries are `CATALOG_COUNTRIES`, sent to TMDB as
  `with_origin_country`; a code only a link names is added to the list.
