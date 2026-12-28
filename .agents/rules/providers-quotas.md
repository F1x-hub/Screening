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
- **The Numbers blocks an address that reads much** (HTTP 403, seen 2026-12-28 from this
  computer). Both services keep one shared breaker, `the_numbers_blocked_until_v1`: after 401, 403 or
  429 nothing asks the site for 6 hours, except «Повторить» of «Прокат» (`force`). Never add a loop
  over films or years, and test parsers on saved pages, not on the live site.
- **The Numbers** (`TheNumbersService`, opt-in, personal use): verified source URLs first;
  generated slugs are validated against title, year tolerance and the page's sums; an exact year
  wins over a one-year verified mapping; no cookies; a 24-hour cache; a failure never blocks
  Movie Details. Since late 2026 a film's page has no `#movie_finances`: the sums are tiles
  (`profile-hero-label`, the exact value in `title`); disc sales were on none of the 16 pages seen, all of 2026. The old
  table is still read when it is there.
- **Box office charts** (`BoxOfficeService`, the «Прокат» page): the weekend chart, past weekends by
  date, the all-time worldwide and domestic records, a year's top 100 worldwide
  (`released-in-{year}`: films released that year, whole run, no genres) and in the US
  (`/market/{year}/top-grossing-movies`: what a film took in that calendar year, with genres), and a
  film's own page (`parseFilm`). Parsed as text, fixtures in `tests/fixtures/the-numbers/`.
  - A first visit costs about 12 requests, one at a time with 1.5 s between them (`gapMs`): 9 for
    «Уикенд», 2 for «Год», 1 for «Рекорды»; each tab asks only when it is opened, a film's page only
    when the film is chosen. Kept: the weekend 6 h, a film 12 h (40 films), records and recent years a
    day, older years 30 days. A past weekend is final once it has no estimates or was read two weeks
    after its date; 12 are kept under one key.
  - The bars of finished years are `YEAR_TOTALS`, constants in the service: add the finished year each
    January (until then the page reads that year's table once a day).
  - Its distributor names are cut short; `DISTRIBUTOR_NAMES` restores the known ones.
  - A failed, timed-out (15 s) or empty refresh (`BOX_OFFICE_PARSE_EMPTY`: a parse with no films is
    never cached) returns the last copy marked stale.
- **«Прокат»** (`src/pages/box-office/`) only draws. Everything is a sum of The Numbers' rows, and the
  notes say of what. `render()` must never cause another repaint by itself: `ask()` asks once and
  remembers a failure until «Повторить». It updates in place (`repaint`, `data-key`), and repaints wait
  while a pointer is down, because a button replaced between mousedown and mouseup loses its click.
  - The running year is never compared with a whole one. In January, until The Numbers has films of the
    new year, «Год» opens on the last whole one.
  - Genres of a year: the US table by slug, else `worldGenre` maps the TMDB match's `genreIds`; the
    chips wait until every film has one.
  - «Видели» comes from the browser's own copies of bookmarks and ratings, matched by title and year
    (the charts know no Kinopoisk ids). A rated film without a bookmark is therefore not marked.
  - At 1024px and below the film's card opens under its row, only when asked.
- **Films of the charts on TMDB**: searches go through one
  queue per service (`queueMatch`, `MATCH_CONCURRENCY` 4, `first` for rows on screen). Films
  match TMDB by `pickMatch`: the same normalized title within a year (a dated candidate when The
  Numbers' year is known), else (only with a year) a title
  holding the other's every word or sharing most words in the same year. Non-English films have
  no English title in ru-RU results, so `findTmdbFilm` also searches en-US and keeps the ru-RU
  result with the same id. Cached in `box_office_tmdb_matches_v4` (misses kept 3 days; bump the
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
