# Pages: Admin and Settings

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Admin: hidden until the Firestore admin check passes; user-facing copy is Russian; «Проверка ID» is
  one queue (`IdentityAiJudgeService.buildQueueTasks`): Home's local unmapped TMDB titles and the
  Firestore `tmdbFallbackQueue` (Kinopoisk films without an IMDb ID); a manual link is inspect
  first, then confirm. `AdminWorkspace.js`
  extends `AdminPanelManager` and owns routing (`#section` in the URL), first-show loading
  (`ensureSectionLoaded`) and «Обзор»; `init()` must not await section data. The overview also
  loads approvals, the ID queue, keys, Firestore usage and `getCommunityCounts`, because they feed
  the menu counters. User counters come from `getUserActivityCounts` (aggregate `count()` only,
  after the rows render); never count by downloading documents. The bundled compat SDK has no `count()`: `AdminService.countDocuments` falls back to the REST `runAggregationQuery` with the admin's ID token. Overview redraws are queued as a microtask, not `requestAnimationFrame`, which stalls in a background tab. `firestoreUsage` returns `reads.hourly` (Pacific day, by hour) and `reads.byLabel`; use them before guessing who spent the read quota. The «Эфир» card mirrors
  `#liveNowCard` from `admin-live.js` and reads nothing itself. `body.admin-page-body` uses
  `overflow-x: clip` so the sticky sidebar works.
  «Оценки каталога» lists one row per rating (all of `ratings`, read in pages of 500 and kept in
  the 24 h local cache without review text); search, user and «Показать» filter that whole list
  and pages are cut afterwards, so never filter one page of `movies` again. Admin edits go through
  `AdminService.updateRatingAsAdmin` and the separate admin `allow update` in the rules (score,
  comment, review, `ratingSource`, timestamps, `adminEditedBy` only). Deleting a rating removes
  only that document; collections live in the author's browser and are not touched.
  Its automatic check (`AdminIdentityAi.js`, `IdentityAiJudgeService.js`, `functions/identityAiJudge.js`)
  runs on opening the section over tasks not checked for a week (`aiNote.at`); it saves only above the
  threshold and after the type/year gates (`applyGates`), defers via `snoozedUntil` (Home) or
  `deferredUntil` (ratings, still `pending`, so no new index). A failed TMDB `external_ids` request is
  an error, never «no IMDb». The judge function only answers admins and only accepts candidate IDs it
  was sent. AI provenance for Home stays in the local mapping cache (the shared Firestore mapping keeps
  its fixed field set); ratings mappings record `resolvedVia`/`tmdbId`. Keep `SYSTEM_PROMPT`
  byte-stable, DeepSeek caches its prefix.
- Admin accounts: `AdminService.getUsers()` reads all of them at once from the server; tabs, search, pages
  and the search of the header work over that list, never over one page. The copies in this browser
  (`AdminRatingsCacheService`) only fill the first moment: a list says when it was read
  (`formatReadTime`), and an empty offline answer must not replace it (`{ source: 'server' }`; `users` is
  closed to `queryFields`, which sends no sign-in). A decision is `decideAccounts(accounts, status)`:
  it carries the accounts themselves, because the queue opens before the list is read, changes both in
  place and offers «Отменить». A deleted account leaves everything through `forgetUser`. Tests:
  `adminUsers.test.cjs`.
- «Диагностика» shows `clientDiagnostics`, written only by `TelemetryService.js`. The rules check every
  field of every event and stop at 1000 expressions, so a report holds three events
  (`EVENTS_PER_REPORT`); a longer list of fields needs a new measurement. A report refused with
  `permission-denied` is dropped, any other failure puts its events back. «ResizeObserver loop» is not
  recorded: Chrome only delivers those sizes a frame later.
- Admin look: the section menu, buttons, fields, switches, segments, tags and panels are the shared
  classes; `admin.css` only lays them out. A state is `.tag--success`, `--warning` or `--danger`;
  `data-tone` is left for the menu counters and the overview's attention list. Classes such as `btn-resolve` or `identity-task-find` next to `.btn` are hooks for the code
  and tests, not styles. Monospace is for codes and logs only (`.admin-code`, stack traces).
- `settings.css` is also linked by the News page: its side panel shows `NewsSettingsPane`. Scope rules
  by class, not by page, and check both places.
- Settings apply at once: there is no «Сохранить» and no unsaved state. What `chrome.storage.local` keeps
  goes through `SettingsState`: `change` shows the value, writes it and takes it back when storage
  refuses, `changeSoon` gathers a slider's steps, `follow` takes what another page wrote. Open pages
  learn of a change from `storage.onChanged`; only what they do not follow there (`MESSAGE_NAMES` and the
  language, after its sync write) is told as `SETTINGS_UPDATED`. The News, updates and MediaPlayer sections,
  the theme, the cursor, the mascot and the integrations keep their own. «Сбросить настройки» leaves the
  language, the integrations and whatever the MediaPlayer service keeps.
- The first frame of Settings is final. `settings.js` loads render-blocking from `<head>`; the language kept in
  `localStorage['movieExtensionLanguage']` (`I18n.js`) and the values shown last
  (`localStorage['movieExtension.settingsCopy']`, written only at `pagehide`) are applied before the first
  paint, and storage corrects them. Without a saved language the UI follows the browser's locale when it
  exists, otherwise English. The download folder never gets into any browser storage. Rig:
  `settings-first-paint.spec.cjs`.
- `MediaPlayerPane.js` asks the program only while its section is open. Everything asked belongs to a
  `session`: switched off or checked anew, late answers are dropped. The service has no answer for "no
  indexers", it refuses the list (`indexers_unavailable`): «Добавить» must work then, and the last indexer
  can be neither switched off nor deleted. Test: `mediaPlayerDownloadFolderBrowser.test.cjs`.
- «Очистить кэш» removes the keys of `SAFE_LOCAL_STORAGE_CACHE_PREFIXES` and
  `SAFE_WEB_STORAGE_CACHE_PREFIXES`. A new kind of copy that can be loaded again belongs there; what a person
  made never does (changes on their way, drafts, places, reminders, ID links made by hand).
- Theme and «Курсор» belong to `ThemeService` and `CursorService`
  (`localStorage['movieExtensionCursor']`, absent for the defaults). Cursors are five
  variables (default, pointer, text, grab, grabbing); `CursorService` draws the grab hands for every
  variant, and `cursors.css` must equal its defaults (`cursorService.test.cjs` for the first three,
  the visual contract for the grab ones). A bare `grab`/`grabbing` is never allowed
  (`tests/visualDesignContract.test.js`).
