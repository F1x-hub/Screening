# Visual design

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

`CONTEXT.md` defines the vocabulary and `docs/design-system.md` is the contract and the review
checklist; `npm run test:visual-design` enforces much of it.

- UI chrome is neutral grayscale (Yin-Yang / Obsidian-Zinc) in both themes. Colour belongs only to
  content (posters, photos, games), provider and brand marks and essential status, and status
  colour always comes with a non-colour cue: text, icon, shape, border style or pattern.
- `src/shared/styles/tokens.css` owns the semantic `--ui-*` roles and `theme.css` maps them per
  theme; legacy variables in `common.css` and page-local tokens are aliases only. New colour
  literals go only into the token layer or a documented exception, never into fallbacks, inline
  styles, SVG attributes or JS templates. New accent variables are normally rejected.
- Dark and light keep the same hierarchy, states and geometry. `--theme-text-muted` is `#85858e`
  in dark and `#66666e` in light to stay at 4.5:1; low opacity is never the only disabled cue.
- Surfaces are solid (page → surface → muted → strong): no frosted glass, gradients or glow.
  `test:visual-design` allows `backdrop-filter` in the player only. Typefaces are local: Inter for text, Onest for
  headings (`fonts.css`, linked before `common.css` on every page).
- The frame of every page is `.page-shell` with `.page-header` and `.section-header`; the bar is
  `--nav-height` tall and `body` leaves that room, so sticky parts use `top: var(--nav-height)`.
  Markup and variants of all shared classes: "Shared component classes" in
  `docs/design-system.md`.
- **Stretched card links**: a card's title link covers the card at z-index 1, and its poster
  (`.mc-poster-container`, `.card-media`) and buttons stay above it at 2 or more. A poster that
  lifts on hover is a layer of its own: a button on it that falls under the link opens the film.
- One owner per shared component, all in `src/shared/styles/components.css`: `.btn` and its
  variants, `.icon-btn`, `.tabs`, `.segmented`, `.chip`, `.option-tile`, `.toggle-switch`, `.range`,
  `.sidebar-link`, `.tag`, `.sr-only`, fields, banners, the modal shells, `.custom-dropdown` (only the
  Settings language list; list pages sort and filter with native selects enhanced by
  `SortControl`, `data-size="sm"` in toolbars), `.menu-item`,
  `.tooltip-surface`, `.popover-surface` (owns `--popover-surface-*`; do not restore
  `--popover-bg`/`--popover-border`) and `.movie-actions-container`. Page styles add only scoped
  layout, placement, density or content variants. Loaders use the `app-loader` namespace from
  `common.css`. Every movie card is `src/shared/components/MovieCard.js`, which also owns its menu.
- Card menu quick actions (three status items, the «Избранное» heart and the collection items)
  on Search, Ratings, Bookmarks, Home and the catalogue run through `src/shared/components/MovieCardActions.js`,
  loaded before the page script (after `MovieCard.js` where the page has it). One status per
  film: the shown one removes the bookmark, another switches it. The heart (`toggleFavorite`,
  `FavoriteService.setFavorite`) sits on top of the status and never changes it; on a film
  without a bookmark it creates «Просмотрено» with the heart. A MovieCard repaints at once
  (`setStatusButtons`, `setFavoriteButton`) and rolls back on a failed write. Pages pass only
  callbacks (film data, `getStatus`/`getFavorite`, `onStatusChange`/`onFavoriteChange`, a remove
  confirmation); keep no per-page copies. Bookmarks draws its own cards (no MovieCard), so there
  `paint` is a no-op and the page redraws from the callbacks. Movie Details has its own status
  buttons. Person Details draws the status items but nothing handles them yet.
- Generic names (`.movie-info`, `.movie-poster`, `.icon`) never go into `components.css`: it is on every
  page, so such a rule repaints markup its author has not seen. A page's own row is styled by the page.
- HTML entry points link `common.css` and `components.css` once, and no stylesheet re-imports
  them. Adding or moving a stylesheet means updating its classification in `test:visual-design`.
- `search.css` belongs to the Search page alone; no other page links it.
- **One rating dialog**: rating a film, on Movie Details and on Ratings, is
  `src/shared/components/RatingDialog.js` with `src/shared/styles/rating-dialog.css`. It builds
  its own markup (`#ratingModal`), keeps Escape, Tab and focus return, locks the choice until
  its fresh read answers and stays undismissable during a write; `RatingDialog.write()` is the
  one way a save becomes `updateRatingText` or `addOrUpdateRating`, and an untouched review is
  never sent. Pages give it the film, the franchise theme and icons, the read and the save; add
  no second rating dialog.
- **Navigation bar** (`Navigation.js`, `navigation.css`): `.nav-container` is a grid of logo |
  sections | `.nav-end` (right side) with `minmax(max-content, 1fr) auto minmax(max-content, 1fr)`,
  so the sections sit in the page's middle while the sides allow it. The bar shows «Случайный» and
  «Оценённые» (`[data-nav-section]`) and «Афиша» (`#navMoreItem`/`#navMoreBtn`, `navbar.afisha`),
  whose menu always lists the `[data-nav-afisha]` entries («Эфир», «Прокат», «Новости»; hidden in the bar
  above 640px, burger rows on phones). `fitSections()` adds the last sections to that menu while
  they do not fit between the 16px column gaps or would lie under the open search field (it holds
  the left column while the field is open), and marks «Афиша» when the open page is in it; the
  open page's links carry `aria-current="page"`. A new section is a `[data-nav-section]` or a
  `[data-nav-afisha]` entry. Right side: search | «Моё» (`.nav-group--mine`: `#navMineBtn` with
  `#navMineMenu`, the bookmarks, calendar and downloads rows, downloads shown only when MediaPlayer
  is set up) | radio and games (`.nav-group--play`) | the account, a line before each group; the
  play group hides itself through `:has()` on the inline `display: none` both are toggled with (on
  phones on the radio alone, as games move to the burger). Counts for «Моё» go through
  `setMineCount(page, count)`: by the row, plus one rounded-square dot on the button while a shown
  row has one (nothing feeds them yet). «Афиша» and «Моё» are `setupBarMenu` menus: in the bar,
  `inert` while closed, `aria-expanded`, no `aria-haspopup`, Escape and an outside click close
  them, Escape returns focus to their button. The radio is one button whose player opens in
  `#navRadioPanel` (station choice writes `animeRadioSource`, which the background turns into the
  stream); `showAnimeRadio` is read before the first paint, because it sits in the bar's flow, and
  followed live; Settings also shows and hides it by `#navigationLeft`. Below 640px the radio panel
  and the open search field are anchored to their buttons across the bar. From 641 to 1024px
  the sections are icons: their names stay in the page for screen readers and `fitSections()`
  repeats them in `title`. Phones (640px and down)
  keep search, radio and the account in the bar and list sections, lists and games in the burger
  menu (`.nav-menu-mine` mirrors the downloads and games visibility). Pages can create Navigation
  twice (Home: the auto-init and the page's own): the bar's controls are bound once
  (`.nav-header[data-listeners-attached]`), and a toggle bound elsewhere needs the
  `dataset.listenerAttached` guard, or the second instance's click closes what the first opened
  (`tests/navigationBar.test.cjs`). Each menu closes on its own outside clicks and its own Escape;
  `closeAllDropdowns` is for opening one menu. Colours of sections, the account trigger and menu
  rows live only in `navigation.css`; `theme.css` must not set them for the light theme.
- Buttons centre icon and text with an explicit `inline-flex` or `grid` layout and line-height.
  The `M8 5v14l11-7z` Play path needs a 1.5px left and 0.5px up optical correction, only in the
  Play state and only in the control's owner. Controls use the rounded-square radius; circles are
  for avatars, dots and spinners. Fixed report controls keep a narrow-screen safe area and never
  cover alerts; up to 1024px the report handle draws a 10px strip of its 24px target, so it stays
  off the first letters of the page's column.
- Player geometry lives in `player.css`, not inline markup; `player-cleaner.js` adds only
  iframe-safe boundary styles and placement variants.
- Page-level app-icon fallbacks use `IconUtils.getCurrentThemeIconPath(size)`; the icons live in
  `src/shared/assets/icons/app/` (the old root `icons/` folder is gone).
- **Mascot** (`src/shared/mascot/`): `Navigation.init()` loads `Mascot.js` lazily on every page
  with the bar but Admin. `mascotArt.js` and `Mascot.js` were generated from a prototype in the
  owner's untracked `scratch/` (`make-mascot-module.cjs` there); a regeneration overwrites edits
  made here, so ask before editing these files directly. They share nothing through `window`:
  every name the engine uses from the art must be imported (`no-undef` is on for this folder in
  `eslint.config.mjs`; a missing `CX` once broke the refill at home). It is character art on canvases (`mascot.css`, layers
  `--z-dropdown` + 1..3): colours and its pixel oval shadow are art, not UI chrome. Pages and
  services talk to it only with `document.dispatchEvent(new CustomEvent('mascot:signal',
  { detail: { type } }))` (`rated`, `added`, `error`, `loading` and `player` with `on`,
  `enabled` after the switch changed); senders must work without it. The Settings switch writes
  `localStorage['movieExtension.mascot']` (`'off'` keeps it away); other tabs follow through the
  `storage` event, and a switched-off engine is hidden and paused, not torn down. The hello is
  once per browser session in `chrome.storage.session` (`mascotHello`); the bucket, place and sleep
  carry to the next page of the tab in `sessionStorage` (`mascotState`, 30 min). A page shows
  its main empty state to it with the attribute `data-mascot-empty` (it watches visibility, no
  on/off signal). The rig sets the switch
  off for every journey except `specs/mascot.spec.cjs`.
