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
- **The Numbers** (`TheNumbersService`, opt-in, personal use): verified source URLs first;
  generated slugs are validated against title, year tolerance and `#movie_finances`; an exact year
  wins over a one-year verified mapping; no cookies; a 24-hour cache; a failure never blocks
  Movie Details.
- **Box office charts** (`BoxOfficeService`, the «Прокат» page): The Numbers' weekend chart,
  all-time worldwide and domestic records and `/market/{year}/top-grossing-movies`, parsed as text
  (fixtures in `tests/fixtures/the-numbers/`). Its market and genre pages are gone (404), so genre
  shares and year totals are sums of the yearly top 100 and the page says so. A year table's
  gross is what a film took in that calendar year (December releases appear in two years).
  Its distributor names are cut short ("20th Century Stud…"); `DISTRIBUTOR_NAMES` restores the
  known ones. «Мир» on the genre and year tabs reads `/box-office-records/worldwide/all-movies/
  cumulative/released-in-{year}` (films released that year, whole run, no genres); genres come
  from the US tables of that year and the next by slug, else `worldGenre` maps the TMDB match's
  `genreIds`; only the shown year asks TMDB (`marketFilms(year, { lookUp: true })`), and the
  twelve-year genre trend counts films whose genre is known (US table or cached match, read with
  `matchFilms(..., { search: false })`). Background answers repaint through requestAnimationFrame
  (a hidden tab repaints once visible); `render()` must never cause another repaint by itself,
  skips identical markup and updates the panel in place (`repaint` from `shared/utils/repaint.js`,
  rows and bars keyed by `data-key`), so focus, selection and posters survive; never go back to
  `innerHTML` replacement. Repaints wait while a pointer is down, because a button replaced
  between mousedown and mouseup loses its click. Data requests live in `requestData()`;
  «Рекорды» errors are per scope. Bar charts are drawn at their measured width (ResizeObserver),
  so SVG text stays at the type scale. The running year never shows a change (no same-period
  figure exists) and its bar is `.is-partial`. Cached in
  `box_office_v1_*` (weekend 6 h, records and the last two years a day, older years 30 days;
  the weekend before is one `weekend_previous` key checked by its path), fetched one at a time
  with a 15 s timeout; a failed, timed-out or empty refresh (`BOX_OFFICE_PARSE_EMPTY`: a parse
  with no films is never cached) returns the last copy marked stale. TMDB searches go through one
  queue per service (`queueMatch`, `MATCH_CONCURRENCY` 4, `first` for rows on screen). Films
  match TMDB by `pickMatch`: the same normalized title within a year (a dated candidate when The
  Numbers' year is known), else (only with a year) a title
  holding the other's every word or sharing most words in the same year. Non-English films have
  no English title in ru-RU results, so `findTmdbFilm` also searches en-US and keeps the ru-RU
  result with the same id. Cached in `box_office_tmdb_matches_v3` (misses kept 3 days; bump the
  key when the rules change). No match means no poster and no link, never a guess. A match opens the film page by
  `resolveTmdbId`, like Home's TMDB-only cards (`BoxOfficeService.filmPageUrl`).
  Home's «Сейчас в кино» (`HomeBoxOffice.js`) is a list panel at the bottom of the page, beside
  «Выбор сообщества»; it starts when the page is idle and stays hidden until a chart is there. The film page asks
  `findChartPlace(sourceUrl, { year, titles })` once The Numbers lookup ends, found or not: the
  weekend chart only for this or last year's films, then the worldwide records, matched by The
  Numbers slug, or without one by the same normalized title within a year (The Numbers' own
  slugs move the article, so a new film's page is often not found). The place rides on
  `movie.boxOfficePlace` and shows in its own «Прокат · The Numbers» group when there are no
  The Numbers figures. «Прокат» marks `?film=<slug>` and scrolls to it once.
- **Usage**: `QuotaTrackerService` (Home, PersonDetails) only records and never changes fetch or
  fallback behaviour. Firestore usage comes only from the admin-only `firestoreUsage` function
  (Cloud Monitoring; it can lag by minutes and needs `monitoring.timeSeries.list`); usage
  snapshots are never stored.
