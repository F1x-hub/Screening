# Pages: Achievements, rank frames and the cat

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Achievement ranks are fixed points, `RANK_THRESHOLDS` in the catalog (100 … 6200), never shares
  of the catalog total: a new achievement must not lower anyone's rank, and points past the last
  threshold are kept for later frame levels. Retiering or adding an achievement means updating
  `ACHIEVEMENT_TIERS` / `YEARLY_SERIES` in `functions/achievementStats.js` (checked by
  `tests/achievementStatsCatalog.test.mjs`) and redeploying `aggregateAchievementStats` and
  `rebuildAchievementStats`. `achievementStats/global` counts approved (or legacy) users and catalog
  ids only, each tier capped at that achievement's tier count.
- Achievement recompute: `AchievementService.sync` keeps one promise per uid (`inflight`), and
  `recompute` is a transaction that merges into the freshly read user document, so a stale tab never
  writes back tiers it read long ago; `earnOneOff` waits for it. Writers of counted data
  (`RatingService`, `FavoriteService`, `CollectionService`, `gameResults.js`) call
  `firebaseManager.markAchievementsPending(uid)` (`achievementsPending_<uid>` in
  `chrome.storage.local`). The profile recomputes at once when that mark is set, otherwise at most
  every 6 h and 30 min after a failure. Other pages recompute through `achievements/pendingSync.js`,
  which Navigation imports on signed-in pages outside the profile, admin and popup; it runs only
  where the four data services are loaded and shares the clock `achievementsNextRunAt_<uid>`
  across tabs. Every notice goes through `AchievementNotice.announceAchievements` (one toast, the
  cat's first, the news 4 s later); don't show achievement toasts any other way.
- Achievements tab: the tier dialog is a native `<dialog>` (`showModal`, `closedby="any"`), and
  closing it returns focus to the card. Filters toggle `hidden` on the built cards and never rebuild
  the SVGs. A secret achievement draws `renderBadge(def, tier, { secret: true })` and still shows
  its season chip. `show({ isKept: true })` draws the tiers of the kept profile and asks the database for
  nothing; the profile itself then starts the recompute, and equal cards stay (`setMarkup`).
- Badge look = `badgeLevel(def, tier)`: first tier 1, last tier 7, evenly between; the ribbon
  numeral and the scene use the real tier. One-offs draw a rosette, `secret: true` a shared «?»
  medal. Badge shapes of one style are merged into one `<path>` by `Ink`: keep same-fill shapes
  from overlapping with opposite winding. All gradients live in scenes; ids stay per badge
  (`ach<N>`).
- Avatar frames: `rankFrameLevel` is 1-7 for a reached rank, `CAT_FRAME` (-1) for the cat's frame,
  absent to follow the rank; 0 means no frame and is never stored. `rules/firestore.rules` lists the
  same values; whether the cat's frame is shown depends on the viewed user's stored trail.
- Rank frames (`RankFrameArt.js`, through `renderAvatarFrame`): one cinema frame for all seven
  ranks. A rank is the rank below plus its own addition (the file's header lists them), so a
  part is drawn by one function that takes the rank; keep it that way when a rank changes.
  `label` is the rank's name for the ticket (`profile.js` passes it; `true` keeps «ADMIT ONE»),
  `false` in small previews. `compact` (the navbar, 26 px across the photo) is not the large
  picture made smaller but one drawn for that size by `small()`: a unit there is a third of a
  pixel, so only the ring's metal, what stands out past the ring and one thing of five pixels or
  more can tell ranks apart. A rank-up has to show there first: after changing a rank, compare
  neighbours at 26 px in both themes (a row of all seven, magnified without smoothing), not only
  in the profile. The small picture may reach a few units past the square (the crown, the rays),
  never as far as the name 10 px beside the photo.
  A picture's gradient ids are new on every call, so the same frame can stand in the header, the
  picker and the navbar; a caller that repaints through `setMarkup` passes a key (`profile.js`:
  `frame:<level>:<words>`), or the motion restarts on every re-render. Motion is the `.rf-*`
  classes in `achievements.css`, which only `profile.html` loads: the compact picture (every
  page) must carry none of them, and what shows only while moving is hidden by an attribute
  (`.rf-chase` and `.rf-gleam` have `opacity="0"`). The compact picture's one moving part is the
  glint on the gold ring of ranks VI-VII (`.rank-frame__glint`, moved by `navigation.css`). It
  is on every page, so it has to rest for free, and anything else that moves there follows the
  same two rules. Keyframes, the `.rf-*` ones too, use `transform` and `opacity` only: Chrome
  animates those off the main thread for a part of an SVG, while the `rotate`, `translate` and
  `scale` properties get a style recalculation on every frame, at rest too. It does so only
  where the part's zoom is exactly 1, and a display at 125 % zooms the whole page, so the
  pictures take the scale back out: `zoom: calc(1 / var(--display-scale, 1))` on `.rank-frame`
  and `.nav-rank-frame svg`, with the usual scales named in `tokens.css` (an unlisted one counts
  as 1 and brings the recalculation back; their size is a percentage, which zoom leaves alone).
  And the part is drawn last, cut out by a `<clipPath>` (`glintWindow`)
  where it should pass behind something: a part that moves in the middle of the picture makes
  Chrome redraw what lies above it in another layer, which at 26 px fades the crown and the
  tub. The large picture has many moving parts, and each still stretch painted after one gets a
  layer too; a layer begins on a whole unit of the picture, between pixels at 5/3 px a unit, and
  blurs. So `stack()` opens every such stretch with an unseen `SHEET` whose corner lies a whole
  picture out (the picture's own corner fails: Chrome takes the leaning tub by its box, which
  reaches above it), the header frame is a multiple of 4 px taken down and centred by offsets,
  never a transform, and parts that turn, shift or grow sit in `.rf-crisp`, whose never-reached
  `scale(2)` has Chrome draw them at twice the size. Keep moving parts together: each still
  stretch after one costs a layer of 255 units square. A paused animation keeps its layer, so a
  still reference has to pose the parts with `animation: none`. Layout limits of the large picture, in the
  frame's 120 units: still, it stays inside the square (the picker gives it no more; only the
  kernel that hops out of the tub leaves it, upwards), nothing but the ring's light sits right of
  x ≈ 112 below the photo's middle (the name starts 24 px from the photo), nothing reaches lower
  than the ticket (y ≈ 114). A rotated part's `getBoundingClientRect` overstates it: measure
  contours (`getPointAtLength` through `getScreenCTM`) when checking these. `tests/achievementBadge.test.mjs`
  holds the node budget (150, compact 56) and the rank each part appears at.
- Cat trail (`catTrail.js`, `CatDen.js`): `steps` are stored in `achievements.cat_trail`
  beside the tier and never go down. The recompute finds steps 1-2; step 3 is written only by
  `completeTrail` and cannot be recomputed, so `sync` writes changed entries by field path, never the
  whole `achievements` map.
- The cat's scene: `CatDenArt` only draws, `CatPuppet` owns every movement as springs (a pose is a set of
  targets, see `CatPoses`), `cat-den.css` owns light and colors through registered `--night`, `--moon`,
  `--beam`, `--face` and `--warm`. Stories are chains of `wait`/`tween`, so a press can skip them and
  closing drops them. The room is a layer of its own and the drawing has no SVG filters; `lights()`
  rehearses every pose behind a dark stage, because a first drawing stalls the GPU. `CatFrameParts`
  pictures are cut from the same artwork as `kitty-label.webp`: replace them together.
- Cat den (`CatDen.js`): one `state` object and one `CatDenClock` per `open()`. Every timer goes
  through `clock.later/wait/pause` (one `Set`, cleared in `dispose()`); async continuations check
  `clock.disposed`. A skip is `clock.skip(fxLayer)`; reward animations go through `clock.play`, so a
  skip lands them at their end. The stage is `role="button"` from opening; its `aria-label` and the
  grab cursor follow `data-mode` (story, watching, petting, startled, saving, reveal, done), and E2E
  waits for `aria-label="Погладить кота"`, not for `role`. `catDenSeen_<uid>` is written in
  `settle()`, after the story played or was skipped, never at `open()`.
- Cat den host API: `open(steps, uid, { restoreFocus })`; `advance(steps) → boolean` (false when
  closed; `TRAIL_STEPS` means the last step is stored and brings the reveal); `onPetted({ writing })`,
  where the host calls `writing()` as the write starts (`AchievementsView.finishTrail`: 10 s timeout
  from then, 30 s before). `StrokeMeter.js` measures speed over `WINDOW_MS` (28 ms) from the
  interpolated window start, and a gap longer than the window is a hand at rest. `CatDen.js` keeps
  re-exporting `StrokeMeter` and `STROKES` (`tests/achievementEngine.test.mjs` imports them from
  there); unit tests are in `tests/catDen.test.mjs`.
