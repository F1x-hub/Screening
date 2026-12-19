# Pages: Bookmarks

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `src/pages/bookmarks/`: `bookmarks.js` (ES module, `BookmarksPage`) draws and handles events;
  pure logic (items, counts, filters, sorting, collections, picker, «Продолжить», random pick) is
  in `bookmarksModel.js` and is tested there (`tests/bookmarksModel.test.mjs`); the create/edit
  collection `<dialog>` is `collectionModal.js`. The page uses no MovieCard: cards, table rows,
  the `popover="auto"` menus (anchor positioning) and the bulk bar are its own markup. The whole
  card opens the film through the title's `.card-link`; buttons on the poster sit in `.card-media`,
  above that link, or they stop taking clicks.
- Data: one `getFavorites(uid, 'all')` and one `getCollections()` per visit, cached as
  `bookmarks_cache_{uid}` / `collections_cache_{uid}` for 7 days (a removed key means another page
  changed the data → reload). Films come once per visit from `getBatchCachedMovies`; tab, chip,
  sort and search changes filter in memory and load nothing. Progress, user scores and the
  Calendar snapshot (`CalendarProgress.js`, no own TMDB calls) only add labels and load after.
- Addresses: `?filter=` takes a tab (`watchlist`→`plan_to_watch`, `favorites`→`favorite`) or
  `collection:<id>`; the page writes it back with `replaceState`. The old Favorites, Watchlist,
  Watching and collection pages only redirect here.
- A guest sees the sign-in screen and no collections (a guest's local ones are never shown). The
  empty screen shows only with no bookmarks and no collections, so collections stay reachable.
- «Продолжить» play opens `movie-details.html?movieId=X&autoplay=true`. «Что посмотреть?» picks a
  random «Буду смотреть» title of the kind chip (never the last pick twice in a row, kept in
  `sessionStorage`) and opens it in the same tab; hidden when that list is empty, disabled with a
  hint when the chip leaves nothing. It is not `random.html` and adds no mode there.
- The Calendar snapshot is read through a static import of `CalendarProgress.js` (owned by the
  Calendar; ids there are strings). ProgressService stays the progress source, since the bars need
  `timestamp`/`duration`, which `readWatchingProgress` does not carry.
