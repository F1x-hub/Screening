# Pages: Calendar

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `CalendarService.js` loads «Смотрю» and «Буду смотреть» through TMDB (ID and event caches in
  `calendar_cache_v2`, a pool of 6) and writes `calendar_snapshot_v2` `{ userId, shows, events }`:
  merged events from 60 days back to two years ahead plus undated ones (`airDate: null`).
  `onProgress(result, { done, total })` feeds the subtitle's «Собираем даты: N из M» of a first load;
  dates already on the page are refreshed in silence.
- The page draws the snapshot before the sign-in is confirmed (`showKept`), with the local positions,
  the reminders' mirror and the rated episodes it knew last time (`calendar_rated_{uid}`), then the
  fresh dates over it.
- A list that was not read and a TMDB that answers for no title are failures, not «Пока ничего не
  выходит»: `fetchCalendarEpisodes` throws and leaves the snapshot alone (Bookmarks takes the new
  episodes from it), and the page keeps the saved calendar under the «Повторить» line.
- `src/shared/utils/CalendarProgress.js` is the only reader of the snapshot and is shared with
  Bookmarks: `readCalendarEvents`, `missedEpisodes`, `nextEvent`, `readRatedEpisodes` (through the
  service it is given), no network of its own. Changing the event
  shape or the snapshot key breaks Bookmarks; keep the contract fields (`kinoId` is a string).
- Dates are TMDB days kept as `YYYY-MM-DD` and compared as strings; never `new Date('YYYY-MM-DD')`
  (UTC midnight moves the day west of Greenwich). They are not shifted to the viewer's
  timezone: TMDB gives no air time, so the day cannot be derived reliably.
- Same-day consecutive episodes of a season merge into one event (`episode`..`episodeEnd`);
  tags `season_premiere`, `season_finale`, `full_season` use the season size from TMDB. Movies
  get one event per TMDB release type shown (cinema, digital; RU before US), or an untyped one.
- «Вышло, пока вас не было»: «Смотрю» series only. The position is the further of the player's
  (local `watching_progress_*` plus the cloud `watchProgress` via `ProgressService.getAllProgress`)
  and the last rated episode in `seriesEpisodeRatings` (`watchedPosition` / `withRatedEpisodes`;
  one get per «Смотрю» series, no list query is allowed); Bookmarks applies the same merge.
  A rated episode counts as finished;
  a title with no season/episode, season 0 or numbering beyond TMDB's season size is skipped.
  Hidden titles live in `calendar_missed_hidden_{uid}`; hiding one offers «Отменить». «Смотреть N серию» opens Movie Details
  with `autoplay=true&season=S&episode=E` of the first missed episode.
- Reminders: `users/{uid}/settings/calendarReminders` `{ items, updatedAtMs }`, mirrored to local
  `calendar_reminders_v1` (`CalendarReminderService.js`). A bell changes one reminder, never the list
  (`changeReminder`): the change is in the copy at once, among its `changes`, until a transaction has
  added it to the account's list, which another computer may have changed; `loadReminders` sends what
  is left. A bell pressed while the list is read stays as pressed (`state.bellsPressed`).
  `src/background/calendarReminders.js`
  runs one daily alarm (`calendarReminders`, 09:00 local) and on startup, refreshes the mirror
  over Firestore REST with the stored ID token, keeps `changes`, notifies once per reminder per day
  (`calendar_reminders_notified_v1`) and opens the title on click. Never one alarm per event.
- The view choice is per browser (`localStorage.calendarView`); filters are not kept.
