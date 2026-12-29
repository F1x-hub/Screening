# Providers and quotas

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- **Kinopoisk API**: the breaker in `kinopoisk.config.js` keeps a six-hour exhausted marker;
  `kinopoiskProxy` answers `KP_QUOTA_EXHAUSTED`, `KinopoiskService` maps it to
  `QuotaExhaustedError`, and `IdMappingService` leaves the remaining candidates unresolved without
  new attempts.
- **Kinopoisk search** (`KinopoiskService.searchMovies`): a first page without filters is Kinopoisk's
  own search and keeps its order; later pages and filters are the API's (`searchByApi`).
  Suggestions (`KinopoiskGraphqlService`, 0.2-0.7 s) are waited for alone for 1.5 s. When they fail,
  stay silent or know no such title, the hidden search page and the API are asked side by side and
  the first to find something wins; after a failure at once the page has 1.2 s alone, which spares
  the quota. The API may be silent for `API_WAIT_MS`. Nobody answering throws, and is never an
  empty list. `cardsOnly` takes the suggestions as they are and costs no API request (the popup, Random,
  Admin); `cardsFirst` adds the whole films as a promise. A suggestion's `posterUrl` is the
  untouched picture, up to 2 MB: draw it through `Utils.pictureAt`.
- **Kinopoisk GraphQL**: the query texts are byte-exact copies of the site's, since the server rejects
  others, so no field can be added; `tests/kinopoiskGraphqlService.test.cjs` pins them by checksum.
- **Kinopoisk lists by ID** (`getMoviesByIdsBatch`, `getFilmCardsByIds`) name their fields with
  `selectFields`: thirty whole films are megabytes, and the proxy refuses answers over 2 MB.
- **Hidden Kinopoisk frames**: `SEARCH_FRAME_SLOTS` (2) run in parallel
  and results are routed by `requestId`. The scraper acts only in frames carrying
  `#agy_req_<id>`, and the ID ends at the first character that cannot belong to it because
  Kinopoisk appends `?socialAlias=...` for signed-in users. Among same-named results only the one
  whose localized and original titles both match counts; a nearer year alone decides nothing. A
  «ничего не найдено» page answers at once, and rating-required searches wait for the result
  cards' ratings to hydrate.
- **Kinopoisk HTML pages** (film, awards, video): `fetch` them with
  `credentials: 'include'`. A request without Kinopoisk's cookies gets a 302 to
  `sso.passport.yandex.ru/push`, which the extension has no host permission for, so it fails
  with a CORS error. That 302 sets `disable_server_sso_redirect`, so one retry after a failed
  first attempt passes. The search page's HTML holds no results: only a frame that runs its scripts
  sees them.
- **TMDB**: all requests go through `TMDBService`, and through `tmdbProxy` unless the ignored local
  config supplies a token. Requests abort after 12 s, and a page sends at most
  `TMDB_PROXY_MAX_CONCURRENT` (6) proxy requests at once because the proxy cold-starts instances
  under bursts. TMDB publishes no daily remaining-requests figure: never show an `N / N` quota for
  it.
- **IMDb**: ratings come from the `imdbRatings` function (`functions/imdbRatingsProxy.js`). Direct
  title pages (HTTP 202 bot challenge) and the suggestion API (no CORS) are not used for cards.
  The proxy's back-off is shared through
  `localStorage['movielist:imdb-ratings-proxy-unavailable-until']`.
- **The Numbers is not used** (removed 2026-12-29): it sends every program to `api.the-numbers.com`,
  which wants a paid key, and its licence forbids showing the data in one's own app. Do not bring it
  back by posing as a visitor.
- **Box office charts** (`BoxOfficeService`: «Прокат», Home's «Сейчас в кино», a film's place on its
  page) are worldwide grosses from TMDB. `getChart(key)`: `'now'` (20 films released within 60 days),
  a year or `'records'` (100 films each).
  - `/discover/movie` orders by `revenue.desc` but does not return the sum, so every film costs one
    more request: 21 for `'now'`, 105 for a year or the records (about 5 s). Kept 12 h, a day, and 30 days
    for years before the last one. The bars of finished years are `YEAR_TOTALS`: add the finished year each January.
  - TMDB has one sum per film, its whole run: no weekends, countries or US part. Its users write
    the sums; invented films have no votes, hence `vote_count.gte` (3, and 50 for the records).
  - A film's page that fails twice fails the chart, or the ranks below would be wrong. The last copy then
    stands in, marked stale. An empty chart (`BOX_OFFICE_EMPTY`) never replaces a copy.
  - Russian titles and posters come from the ru-RU list, English titles and sums from the en-US page.
    A film TMDB has no Russian title for shows the English one.
  - `getEdits(films)` reads how the sums grew, for «Кто идёт быстрее», from `/movie/{id}/changes` (key
    `revenue`; at most 14 days a request, so up to 5 a film once, then one per film every 6 h). The log is what
    TMDB's users typed: several edits a day, slips ($1.8M for $1.8B, `1`) and corrections. `rising()` keeps the
    longest run that never falls; `growth()` fills the days between, `isKnown: false`, shown with «≈».
  - `findPlace` reads the records only for a film that took `RECORDS_FROM`; for others a kept copy serves.
- **«Прокат»** (`src/pages/box-office/`) only draws. `render()` must never cause another repaint by
  itself: `askChart()` asks once and remembers a failure until «Повторить», and shows the kept copy
  first. It updates in place (`repaint`, `data-key`), and repaints wait while a pointer is down, because
  a button replaced between mousedown and mouseup loses its click.
  - The running year is never compared with a whole one. In January, until TMDB has sums for films of
    the new year, «Год» opens on the last whole one.
  - «Видели» comes from the browser's own copies of bookmarks and ratings, matched by title and year. A
    rated film without a bookmark is therefore not marked.
  - At 1024px and below the film's card opens under its row, only when asked.
  - Films open by `resolveTmdbId`, like Home's TMDB-only cards (`BoxOfficeService.filmPageUrl`).
    `?film=<TMDB id>` marks a film and scrolls to it once.
  - `HomeBoxOffice.js` starts when Home is idle and stays hidden until a chart is there. On the film
    page the place rides on `movie.boxOfficePlace`.
- **Usage**: `QuotaTrackerService` (Home, PersonDetails) only records and never changes fetch or
  fallback behaviour. Firestore usage comes only from the admin-only `firestoreUsage` function
  (Cloud Monitoring; it can lag by minutes and needs `monitoring.timeSeries.list`); usage
  snapshots are never stored.
