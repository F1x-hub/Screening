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
  the theme. The New Year aurora is painted in a worker (`newyear/aurora.js`, both the page's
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
