# Pages: News page

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `src/pages/news/` draws only; reading, caching and filtering stay in `NewsFeedService` (the
  page never calls `collection()`). Quick filters (section tabs, «Моё», type chips) pass to
  `filterNewsItems` as `quick`, and the search filters its result on the page (`matchesSearch`,
  loaded days only); none of them changes saved settings. Saved settings have one place, the
  side panel; the item menu and the view switch also save at once, through `updateSettings`.
- Two views, `settings.view.layout`: «Выпуск» (`issue`, the default) and «Лента» (`feed`). Ask
  `view()`, not the setting: a search always shows the feed. What goes where in the issue is decided
  only in `newsIssue.js` (pure, `tests/newsIssue.test.mjs`); `news.js` draws its answer. A news item
  stands in the issue once, except a trailer, which may also be an event of its story. «Не вошло в
  выпуск» lists what was left out and why (lists, streaming charts of old titles, games,
  advertising); never drop a news item without a trace. Fewer than `MIN_DATES` release dates make no
  section: that news stands where it would without a date.
- The issue must hold up without the server's `story`, `event`, `ru` and `noise`: the AI part may be
  off or out of balance. Headlines from `ru` are shown only in the Russian interface, with the
  outlet's own headline in the open news.
- No left column and no «Вид» popover (both removed 2026-12-05; do not bring a second settings
  surface back). `settings.view.textSize`/`spacing` become `data-size`/`data-spacing` on `#newsPage`
  and CSS variables in `news.css`; `images` (all/top/none, «top» = `visibleOutletCount >= 2`, feed
  only) and `summary` are applied when items are drawn. A site's favicon and pictures under 480px
  are never used as large ones.
- News is read in the middle of the window (owner's decision, 2026-12-28: never in a panel at the
  side): `<dialog id="newsReader">` fills the window and scrolls, so the wheel works beside the text,
  and `.news-reader__page` is the 800px page in it with 680px of text. A press on the dialog itself
  is a press beside the page and closes it, which `closedby="any"` cannot do here. The arrows are
  sticky in the grid row of the page, so that row must be as tall as the article (`max-content`).
  They follow `order`, the ids as the open view shows them; opening marks as read; closing gives the
  focus to the news read last. The theme greys every `<p>` (`.light-theme p`), so the article's
  blocks take `color: inherit` with a heavier selector.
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
  (`applyExternal`). The page's own writes (item menu, view switch) go through `updateSettings`, which starts from the stored copy: saving the tab's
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
