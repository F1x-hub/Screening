# Pages: News page

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `src/pages/news/` draws only; reading, caching and filtering stay in `NewsFeedService` (the
  page never calls `collection()`). Quick filters (section tabs, «Моё», type chips) pass to
  `filterNewsItems` as `quick`, and the search filters its result on the page (`matchesSearch`,
  loaded days only); none of them changes saved settings. Saved settings have one place, the
  side panel; the item menu and the fold of «Главное» also save at once, through `updateSettings`.
- One reading column; on wide screens «Главное» stands to its right (`#newsTopStories`, above
  the feed up to 1024px). No left column and no «Вид» popover (both removed 2026-12-05; do not
  bring a second settings surface back). `settings.view.textSize`/`spacing` become `data-size`/
  `data-spacing` on `#newsPage` and CSS variables in `news.css`; `images` (all/top/none, «top» =
  `visibleOutletCount >= 2`) and `summary` are applied when items are drawn.
- An open item is `.news-open[data-action="collapse-area"]`: a press anywhere but `KEEPS_OPEN`
  (links, buttons, video, the menu, outlets, the title chip) closes it, unless text is selected;
  Esc closes the current or last opened one. Its bar is `position: sticky;
  top: var(--nav-height)`, which needs `body:has(> .news)` to stop being a scroll box
  (`overflow-x: clip`): `common.css` gives `body` `overflow-x: hidden`. The theme greys every `<p>` (`.light-theme p`), so the article's blocks take `color: inherit` with a heavier selector.
- Every part is drawn through `repaint`; a day is a `data-rows` list filled by `repaintRows`, the
  items that fit the window first and the rest right after that picture. What watches the items or the
  end of the feed (`observeRead`, `observeSentinel`) starts after them. One item is drawn anew by
  `renderItem(id)`, never by changing its DOM: an unchanged row is not touched again. A running
  trailer plays on, because moves use `Element.moveBefore`.
- Cards carry `data-no-frost`: the New Year frost stays off them (their whole width is text). Read marks (`news_read_v1`) and the last
  visit (`news_last_visit_v1`, for «Вы остановились здесь» and the «Афиша» count) are local only.
- The page draws the days this browser keeps (`NewsFeedService.getKept(days)`, no request) before the
  sign-in is confirmed, but only with the copy of the bookmarks at hand: they decide which spoilers
  stay hidden. The loading frame is drawn only after that copy was looked for. A guest cannot read the feed.
- Offline with a cached head the page sets `service.headReadAt` itself (the service has no stale
  mode) and shows the stale bar. «Моё» is the user's bookmarks only: followed people, rated 8+
  and episode progress for spoilers are not wired yet.
- «Афиша» → «Новости» count: `Navigation.refreshNewsCount` loads `NewsFeedService.js` on demand
  and counts the newest day's visible items after the last visit (signed-in users only; usually
  no Firestore read, since the head and parts are cached until the next server run).
- `src/pages/settings/NewsSettingsPane.js` has two hosts: Settings → «Новости» and the page's side panel
  (`<dialog id="newsSettingsPanel">`, `showHeader: false`). Both save every change at once; onChange
  reaches the feed before the write, a refused write puts the former settings back, and `flush()` ends the
  writes when the panel or the page is left. The page links
  `../settings/settings.css` for the pane's controls; every rule there is class-scoped, keep it so.
  Four sections and one fold: «Что показывать», «Не показывать» (`data-news-hide`, pressed =
  hidden; «Продление» carries «Закрытие»), «Издания» (a `<details>` per language), «Чтение»,
  «Дополнительно». Every change repaints the pane, so open folds are remembered in `this.folds`
  and focus is restored by `focusKey`.
- Both hosts and the page follow `chrome.storage.onChanged` on `newsSettings`
  (`applyExternal`). The page's own writes (item menu, fold of
  «Главное») go through `updateSettings`, which starts from the stored copy: saving the tab's
  copy is what once brought English news back after «Русскоязычные» alone was saved elsewhere.
  Tests: `tests/newsPage.test.cjs` (keys, scripts, wiring, sync), rig
  `tests/e2e/specs/news.spec.cjs` (seeded feed, two tabs, the panel, both themes, phone width).
- The page draws the publication `filterNewsItems` leads with (`preferLang`): `displayLang`,
  `displayTitle`, `displaySummary`, `displayImage`, `displayPublishedAt`, `displayUrl`,
  `displayKind`. The RSS text in `newsBodies` belongs to the stored publication only, so it is
  loaded and shown only while `displayIsStoredMain` is not false.
- Translation is always from the item's language into the interface language (`uiLang()`);
  «Перевести» appears only when they differ. A translation is kept with its `from`, `to` and
  `sourceId` and ignored when any of them no longer matches.
- Settings v2 (`languages`, `preferLang`, `origin`, `kinds`, `types.digest`) come from
  `normalizeNewsSettings`; the pane keeps one language on by disabling the last checked one.
