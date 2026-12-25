# Pages: Year in review («Сеанс года»)

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Year in review («Сеанс года», the signed-in user's own year): `YearReview.js` holds the pure
  counts. `YearReviewStory.js` is the stage: one full-window modal `<dialog>`, the timer, keys
  and cuts; it links its own stylesheets (`src/shared/styles/year-review/stage.css` and one
  `<key>.css` per scene) and `fonts.css` where the page has none, so it opens on any page
  and must not depend on `profile.css`. Each page is a scene, `year-review/scenes/<key>.js`,
  registered in `year-review/scenes.js`; the contract a scene follows (page fields, `ctx`, the
  two colour poles, the `--yr-*` size scale, motion, the harness) is the comment at the top of
  `year-review/kit.js`: read it before touching a scene. A new scene needs its stylesheet
  classified in `tests/visualDesignContract.test.js`. Scene pitfalls: nothing scrolls and a
  page without data is left out, never shown empty; `[data-fit]` only fits inside a
  `minmax(0, 1fr)` track (an auto track grows with the line); `-webkit-text-stroke` draws seams
  inside Onest's glyphs (a variable font's contours overlap); story paragraphs need `.yr-layer`-scoped colours (`.light-theme p`
  beats a single class and vanishes on reversed pages); a control that must work on pause
  uses a transition, since the stage pauses animations; `--yr-pad-x` already clears the side
  arrows. A real browser window is about 2:1 (2560×1225, 1920×940, 1366×650), lower than 16:9:
  a page whose `dvh` sizes add up past the stage's height runs under its foot there, so give
  one block the height that is left (`flex: 1 1 0; min-height: 0; container-type: size`) and
  size its content in `cqh`, and check a page at those sizes, not only at 1920×1080. A picture
  shown far above its own size is soft: `kit.larger()` asks TMDB and Google for a larger copy,
  and a Kinopoisk person photo (360px wide, no larger copy) keeps a frame capped near its own
  width (`--own` in `people.css`). The share card exists twice, the replica in `final.css` and
  the canvas in `scenes/final.js` (`renderCard`), by the same measures: change both. Big words and
  numerals are `--font-heading` (Onest), running text `--font-family` (Inter), in the CSS and on the
  canvas alike; a canvas never waits for a font, so `cardFonts` loads each face for the text it
  draws (Onest keeps Latin and Cyrillic in two files), and a new weight on the card goes there too.
  `scratch/year-review-harness/` plays the story from a fixture without Firebase (`?real=1` a
  heavy viewer's year, `?long=1` the longest texts); its `shots.cjs` writes full-size stills
  of every page at the given window sizes with a layout audit, and `card.cjs` saves the card's
  replica and its PNG side by side.
  Every entry point opens it through `openYearReview({ opener, atCard })` in
  `YearReviewLauncher.js` (one launcher and one story per page): the card and the account menu
  item through `Navigation.openYearReviewHere`, which imports the launcher on the click with a
  literal relative `import()` and falls back to `profile.html?yearReview=open`; the profile's
  banner, «Статистика» link and `?yearReview=open|card` through `YearReviewView.js`, which hands
  over what the page loads (`launcher.handOver`; the ratings are a promise, so the stage opens before
  they come). The banner and the link are drawn from a few facts (`factsOf`) kept in
  `yearReviewAvailable.facts`: `showKept` puts them into the profile's first frame, and `load` changes
  only what differs. Nothing is read on page load. On
  another page the launcher loads the classic service scripts the page lacks, including
  `kinopoisk.config.js` (`MovieCacheService` checks a document's age with `KINOPOISK_CONFIG`), and
  reads through the profile's own loaders (`RatedLibrary.js`, `YearReviewExtras.js`); what it
  loaded lives until the page reloads. The stage contract the launcher relies on:
  `openPending({ year, user, opener })`, `open(review, { titles, movies, user, opener, atCard })`,
  `close()`, `dialog` non-null while the stage is shown, `toast(...)` (inside the dialog: the
  page's toasts lie under it), `onFinal` (the last page came up, once per opening) and `onClose`.
  `open()` builds the pages at once but shows the first one only when the stage can be seen
  (`revealed`), so read `index`/`playing` rather than assume a page is on. The film leader is one
  for the waiting stage and the opening scene: the waiting frame comes up only after
  `--yr-wait-in`, turns at the countdown's pace, and `leaderTurn` starts the countdown as its
  hand closes a turn; a year ready before that starts from the dark (`.is-opening`). Keep both
  leaders at the same geometry and sweep period, or the hand-over shows. Dates live in
  `src/shared/utils/yearReviewWindow.js`: the banner, the card and the menu item show from
  24 December to 31 January, and so does the «Статистика» link (with `?yearReview=open|card`);
  the past year's story is never offered outside the window, it shows only as `review.vs`
  (`compareYears`, null under `MIN_YEAR_RATINGS` ratings the year before), drawn on the
  pages by `kit.delta()`;
  `localStorage` `movieExtensionYearReviewPreviewDate` (YYYY-MM-DD) pins the clock for testing.
  The film-frame card over the page (`YearReviewInvite.js`, styles in `navigation.css`, shown
  by `Navigation.refreshYearReviewCue` on every page but profile and admin) covers what stands in
  that corner, so it is whole once per browser session (`chrome.storage.session.yearInviteShown`)
  and folds (`.is-folded`) at the first press, key or wheel on the page or after 8 s to a frame that
  fits the margin of a 1366px window; the pointer or the focus opens it. It is decided by
  `yearReviewCue.js`: signed in, in the window, the year has `MIN_YEAR_RATINGS` (owned there,
  re-exported by `YearReview.js`), not opened (`yearReviewOpened`) and banner not hidden;
  availability is cached per uid and year (`yearReviewAvailable`, written by the profile, the
  launcher or one `limit(5)` ratings query); Navigation refreshes on any `yearReview*` storage
  change, so keep that prefix for these keys. «Зал» is the extension's own viewers, never
  Kinopoisk: room average `(ratingsSum − own)/(ratingsCount − 1)`, only with at least 5 others.
  Audience numbers come only from `yearReviews/{year}` and `yearReviews/{year}/viewers/{uid}`,
  written by `buildYearReviewAudience` (`functions/yearReviewAudience.js`; hourly, but it builds
  only when the newest reviewable year has no document, or once a day from 24 December to
  31 January); never count users in the client. Its hours must use the same
  `movieLength`/`duration` and series rule as `computeWatchTime`, or the percentile drifts.
