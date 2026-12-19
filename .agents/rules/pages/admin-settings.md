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
- Admin look: the section menu, buttons, fields, switches, segments, tags and panels are the shared
  classes; `admin.css` only lays them out. A state is `.tag--success`, `--warning` or `--danger`;
  `data-tone` is left for the menu counters and the overview's attention list. Classes such as `btn-resolve` or `identity-task-find` next to `.btn` are hooks for the code
  and tests, not styles. Monospace is for codes and logs only (`.admin-code`, stack traces).
- `settings.css` is also linked by the News page: its side panel shows `NewsSettingsPane`. Scope rules
  by class, not by page, and check both places. Unsaved changes are a square mark in `#saveBtn`
  (`is-dirty`); the button keeps its colour.
- Settings: `settings.js` loads render-blocking from `<head>` and applies the saved language from
  `localStorage['movieExtensionLanguage']` before the first paint. Without a saved language the UI
  follows the browser's locale when it exists, otherwise English. Theme and «Курсор» apply at
  once on every open page and are outside Save/Reset: `ThemeService` and `CursorService`
  (`localStorage['movieExtensionCursor']`, absent for the defaults) own them. Cursors are five
  variables (default, pointer, text, grab, grabbing); `CursorService` draws the grab hands for every
  variant, and `cursors.css` must equal its defaults (`cursorService.test.cjs` for the first three,
  the visual contract for the grab ones). A bare `grab`/`grabbing` is never allowed
  (`tests/visualDesignContract.test.js`).
