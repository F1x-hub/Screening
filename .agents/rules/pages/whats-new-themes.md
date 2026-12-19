# Pages: What's new and themes

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- What's new: draft entries never open by themselves, and release packaging checks that the
  catalog covers the manifest version.
- Themes: `ThemeService` owns theme state, and `theme-init.js`, Navigation, the popup and Settings
  delegate to it. `movieExtensionTheme` always holds `dark` or `light`, what an older version reads;
  `movieExtensionThemeAuto` marks following the browser. Opening a page never stores the default.
  A page in a frame takes the stored theme: its own media query describes the page around it. The
  toolbar icon follows the browser's mode (`toolbarScheme`), because the worker has no media queries. `SeasonalThemeService` owns the holiday windows, the opt-out, the `season-*`
  class and `#seasonalDecor`, loads `src/shared/seasonal/<id>/` only in season and never changes
  the theme. `apply()` re-arms a timer for just after local midnight, so an open page starts and
  ends a season by itself; a failed season script is not cached (the next `apply()` retries).
  Every seasonal logo, the bar's included, is a `[data-seasonal-logo]` host that `apply()`
  re-mounts for the current season: markup drawn once for the season at first paint would show
  the wrong mark (`.season-<id> .season-logo` shows any mark). A `prefers-reduced-motion` rule in
  `seasonal-newyear.css` must be at least as specific as the rule that starts the animation.
  `NewYearDecor` restarts its loop on a theme or reduced-motion change, and drops a ticker that
  throws. Snow piles are cut at the sides by the card's nearest ancestor whose `overflow-x` is
  not `visible` (`sideClipOf` in `newyear/fx.js`), never by a page's class. A pile is rebuilt
  only when the card's `offsetWidth` changes, never on its rect: a pressed card is scaled, and a
  rect width that never matches rebuilt the pile endlessly in one frame (frozen page). A
  frameless card (`.mc-variant-search`) is measured by its `.mc-poster-container`; rows of
  `.movies-grid--list` are not surfaces, the list is, and a card that stops matching
  `SURFACE_SELECTOR` is let go. `#seasonalDecor` is at z-index 8: over the card parts
  (1 to 5), under a hovered card (10), card menus and dropdowns (20 and up), `--z-floating`
  and the bar; never raise it back above menus. In the dark theme the aurora's mask keeps
  the 1280px column calm from the first frame (headings stand on the page without cards). The frame
  loops over a copy of `active`, since a rebuilt pile is added to it. The New Year aurora is painted in a worker (`newyear/aurora.js`, both the page's
  script and the worker's) on a canvas given away with `transferControlToOffscreen`: such a
  canvas takes no 2D context on the page again, so `NyAurora.create` puts a copy in its place
  when the same element comes back. Seasonal achievements count only ratings inside their window and stay out of
  `maxPoints()`; `tests/seasonalTheme.test.cjs` keeps the dates of those named after a theme season in step.
  `YEARLY_SERIES` (year review, Halloween, New Year) are one catalog entry per year, `<series>_<year>`,
  from the series' `first` year to next year; their metrics are maps by season year, texts live under
  the series with `{year}` (`textKey`, `yearLabel`), and the page lists the years earned plus the one
  that runs or opens next. An entry under a series' old single id is moved by `migrateLegacy`
  (`mergeUnlocks` and `earnOneOff` delete the old field), and every reader of a stored map goes through
  it. «Итоги года <year>» is written only by `YearReviewLauncher.earnAchievement`, on opening the story
  while `windowYear` is that year; its notice waits for the last page or the closing (`tellNews`), and
  `earnOneOff` says with `earned` whether the entry is new. The rules allow 128 achievement entries, room for three a year. «Путешественник»
  counts `countryKey` (an ISO code, or the folded name of a historical or unknown country), so
  one country spelled two ways counts once; earned tiers never go down (`mergeUnlocks`).
