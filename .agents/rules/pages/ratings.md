# Pages: Ratings

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`; the ratings themselves and the `movies` projection are in
> `.agents/rules/firestore-data.md`.

- The server is asked only for an order and a range of averages (`serverQuery()`, kept as
  `loadedQuery`); search (`titleMatcher`), year, genre, person and every other order are the page's
  own work. Firestore orders the average and «Сначала новые» (`avg-rating-desc` is forced while the
  range of averages is on); «Сначала старые» has no index and, like my rating, title and year, needs
  every film (`needsFullList`). Ties compare movie IDs as strings. Sort keys split at their last `-`.
- Every choice (a filter, an order, a range, the search, a chip, «Сбросить») ends in
  `applyChoice()`. A list that is here whole answers it without a request (`hasEveryFilm`).
  Otherwise films come in parts: 12 for a list read from its top, 100 and then 500 where most are
  passed over. A part of 500 reads all ratings beside the films (`RatingService.readEveryRating()`),
  a smaller one takes them in one `getMovieRatingsBatch()` call, never film by film.
- Until the chosen list is here (`isListPending`) the last one stays, dimmed (`.refreshable`), and
  «ничего не найдено» is said only about a complete list. After a failed part the page waits for
  «Повторить» (`canLoadMore`).
- The line over the list (`updateResultsInfo`) is the number of all rated films while nothing is
  filtered, never the loaded part. With a filter it is how many are found, «из {total}» only once the
  whole list is looked through.
- The filters are folded up to 640px and open above it, until the viewer folds or opens them
  (`ratingsFiltersCollapsed`); `showFilters()` sets both classes and `aria-expanded`. The markup
  has neither class, so the first frame is right at every width. The search is never folded.
- Years and genres of the menus come from the look through all rated films
  (`MovieCacheService.getRatedScan`, kept for 12 hours), not from the films loaded so far.
- Cards wait for the films and the raters only. Names and photos of raters and the scores of
  Kinopoisk and IMDb come after them, the scores only for cards that are drawn. The grid draws
  `shownCount` cards and adds `SHOWN_STEP` near the end of the page; the place for «Назад» holds
  that number. `watchNewestRatedMovies()` listens to one document and reads the rest lightly.
- Rating writes must not delete `ratings_cache_{uid}`: `invalidateRatingsCache()` removes only
  `recent_ratings_cache`. Live updates insert new films directly only on the default newest-first
  view near the top of a visible tab; otherwise they wait behind `#ratingsLivePill`, so the grid
  never shifts under the user.
- Controls use `click` and keyboard handlers, never `mousedown` alone. "Edit rating" opens the
  shared rating dialog; `showRating()` updates the card at once and returns the rollback, which
  touches only that card. `myRating`/`myComment` belong to the signed-in user, `rating`/`comment`
  to the featured rater.
- The old exploration ("sphere") view is gone: `tests/ratingsPageContract.test.js` keeps it out,
  and the service worker deletes its retired poster cache. Do not bring it back from old notes.
- Tests: `npm run test:ratings-page`; in a browser `node tests/ratingsDialogBrowser.cjs`.
