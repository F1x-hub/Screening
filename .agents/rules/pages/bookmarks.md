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
- The lists on screen are this browser's copies (`firestore-data.md`, «Copies»), drawn before the
  sign-in is known and however old. Bookmarks are refreshed by `FavoriteService.refreshCopy`, collections
  are read on every visit. A change made in this browser is in the copies already, so another tab follows
  `chrome.storage.onChanged` (`followCopies`) and reads nothing. A copy waits while a change of
  this page is on its way (`busy`, `whenIdle`): it does not have that change yet. Changes another page
  left behind are laid over the copy (`FavoriteService.withKept`), so they are in the first frame.
- Films: light cards kept in `bookmarks_films_v1_{uid}` (7 days, 24 hours without a name), read by
  `MovieCacheService.getFilmCards`; a film without a document whose bookmark lacks a name or a
  poster is asked from Kinopoisk (`getFilmCardsByIds`; the service is imported only then). Tabs,
  chips, orders and search filter in memory. Progress (`getLocalProgress`; positions of other
  computers arrive through storage), user scores and the Calendar snapshot (`CalendarProgress.js`,
  no own TMDB calls) only add labels.
- Every redraw goes through `repaint`/`repaintRows` with a `data-key` on each card, row and shelf,
  never `innerHTML`: that drops the focus, the pictures and an open picker. New rows that fill the
  window come first; until the rest is there the list is `aria-busy` and `.bm-loadmore` is hidden, or
  the observer of the list's end would ask for one more portion. A pressed card keeps its
  place (`places`) until a tab or an order is chosen (`openList`).
- A failed read is an error with «Повторить», never the empty screen, and never replaces the copy
  on screen. Quick actions change the list at once (`applyState`); the record a change replaced is
  kept, so «Отменить» and a failed write bring it back whole. A group (the bulk bar, the picker) is
  one write. A press before the sign-in is known waits for `getVisitor()`.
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
