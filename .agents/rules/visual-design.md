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
- **Picture sizes**: records keep the full address of a poster, frame or logo, and markup takes
  `Utils.pictureAt(url, width)` with the width of the place in CSS pixels. Without it a card
  downloads 600×900 or a TMDB original. `data-full` on an `<img>` is the whole picture for a zoom.
  Kinopoisk answers 404 to sizes outside `Utils.KINOPOISK_POSTER_WIDTHS`. A logo is asked wider
  than its place: it is never enlarged, so a smaller file shows smaller.
- One owner per shared component, all in `src/shared/styles/components.css`: `.btn` and its
  variants, `.icon-btn`, `.tabs`, `.segmented`, `.chip`, `.option-tile`, `.toggle-switch`, `.range`,
  `.sidebar-link`, `.tag`, `.sr-only`, fields, banners, the modal shells, `.custom-dropdown` (only the
  Settings language list; list pages sort and filter with native selects enhanced by
  `SortControl`, `data-size="sm"` in toolbars), `.menu-item`,
  `.tooltip-surface`, `.popover-surface` (owns `--popover-surface-*`; do not restore
  `--popover-bg`/`--popover-border`) and `.movie-actions-container`. Page styles add only scoped
  layout, placement, density or content variants. Loaders use the `app-loader` namespace from
  `common.css`. Every movie card is `src/shared/components/MovieCard.js`, which also owns its menu: a closed
  card carries the ⋮ button alone, and the menu is drawn into it as it opens. `MovieCardActions`
  completes it on `mc-menu-open` with the film's bookmark and the user's collections, on every page
  that loads both files; a page passes neither and builds no menu of its own.
- Bookmark quick actions (three status items, the «Избранное» heart, the collection items) are
  `src/shared/components/MovieCardActions.js` everywhere: the card menus of Search, Ratings, Home,
  the catalogue, the studio, Person Details and «Похожие», the cards of Bookmarks, the menu of
  Movie Details and the hero of Home. It loads before the page script, and its file comment lists
  the callbacks a page gives; keep no per-page copies. One status per film: the shown one is taken
  off, another replaces it. The heart never changes the status, and a film may have the heart
  alone. A press repaints at once and the toast's «Отменить» puts the whole stored record back, so
  nothing asks before removing. Writes of one film go one after another; after a failed one the
  page shows what is stored. A page that repaints from a read of its own skips a film while
  `pending()` answers for it: that read is older than the press.
- Generic names (`.movie-info`, `.movie-poster`, `.icon`) never go into `components.css`: it is on every
  page, so such a rule repaints markup its author has not seen. A page's own row is styled by the page.
- HTML entry points link `common.css` and `components.css` once, and no stylesheet re-imports
  them. Adding or moving a stylesheet means updating its classification in `test:visual-design`.
- `search.css` belongs to the Search page alone; no other page links it.
- **One rating dialog**: rating a film, on Movie Details, on Ratings and in the popup, is
  `src/shared/components/RatingDialog.js` with `src/shared/styles/rating-dialog.css`. It builds
  its own markup (`#ratingModal`), keeps Escape, Tab and focus return, and reads and stores the
  rating itself. Nothing in it waits: the stars are free before the read answers (which fills only
  what the user has not touched), and «Сохранить» closes it while the write goes on. A page gives
  the film, the franchise theme and icons, `known` and `show(request) → undo`, which puts the
  rating on the page and takes it off after a failed write; a save made outside the dialog goes
  through `store()`, and `remove()` deletes a rating. Nothing typed is lost: texts live as a draft (`rating_draft_v1_{uid}_{movieId}`
  in localStorage) until their write has ended, a closed dialog and a failed write lead back to it
  from their toast, and a write cut off with its page is ended by the next one
  (`RatingService.finishSaves()`, started with the service). Add no second rating dialog.
- **Voice input** of its two texts, three files before `RatingDialog.js` on each of its pages:
  `services/DictationService.js` records and recognises (`DictationService.engine` is the
  replaceable part), `services/DictationText.js` cleans by rules (`tests/dictationText.test.cjs`
  holds the examples; run new rules over ordinary prose, they must not touch it) and
  `components/DictationField.js` is the button and the row under the text. Always
  `processLocally: true`: without it Chrome may send the voice to Google. Facts of Chrome 159:
  `available()` says `downloadable` for an extension even when the language is there, and
  `install()` then answers at once, offline too; `install()` needs a fresh press, so it runs before
  the question about the microphone; `stop()` drops the words after the first finished sentence,
  so the engine mutes the track, waits for the words to settle and keeps the rest itself; a popup
  gets no question about the microphone, so its button opens `movie-details.html?movieId=…&rate=1`,
  where the dialog opens with the draft. While the microphone is open, `document` has heard
  `dictation` (`detail.on`; `PlayerHost.holdFilm()` pauses the film) and a `dictation` port keeps
  the radio silent in `offscreen.js` until it is cut, by a closed popup too.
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
  phones on the radio alone, as games move to the burger). Counts sit by
  «Новости» (new since the last visit) and «Календарь» (out today, from the saved calendar; the
  Calendar clears it for the day), in the bar's menu and its phone copy (`setRowCount`), with one
  rounded-square dot on the menu's button. «Афиша» and «Моё» are `setupBarMenu` menus: in the bar,
  `inert` while closed, `aria-expanded`, no `aria-haspopup`, Escape and an outside click close
  them, Escape returns focus to their button. The radio is one button whose panel is
  `#navRadioPanel`. The offscreen page plays and is the only one that knows: it tells every page
  (`ANIME_RADIO_CHANGED`) of the first sound, a stop and a failure, 15 s without data included. The
  worker passes commands on and remembers nothing; the station (`animeRadioSource`) and the sound
  (`animeRadioSound`) live in storage. `showAnimeRadio` is read before the first paint, because the
  radio sits in the bar's flow, and followed live: hidden means stopped. Settings also shows and hides
  it by `#navigationLeft`. Below 640px the radio panel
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
  for a user's avatar and spinners only.
- **Sign-in window** (`FullPageAuth.js`, `full-page-auth.css`): the views `login`, `register` and `reset`
  of one window, opened by any `[data-sign-in]` button. The typed address goes from view to view. A
  mistake takes the focus to its field and its text leaves with the first correction;
  `Utils.signInErrorKey` names the reason for the pages and the popup alike. A reset answers the same
  for an address without an account (`tests/signInWindow.test.cjs`).
- Player geometry lives in `player.css`, not inline markup; `player-cleaner.js` adds only
  iframe-safe boundary styles and placement variants.
- `Utils.avatarHtml(name, photo, className)` draws a person's photo or the first letter of the
  name (`.avatar-letter`), `Utils.posterHtml(poster, width, className)` the small poster beside a
  film's name. Both check the address and escape it, and the `error` listener in `Utils.js` puts
  the letter or the stand-in in place of a picture that does not load. `Utils.NO_POSTER` is the
  only stand-in for a poster; an application icon never stands for a person or a film
  (`tests/iconFallbackContract.test.js`). `IconUtils.js` is only the toolbar's icon and belongs
  to the background worker.
- **Mascot** (`src/shared/mascot/`), Popcorn. Off by default: `Navigation.js` imports `Mascot.js` only
  while `localStorage['movieExtension.mascot']` is `'on'`, so nothing of him loads for anybody else.
  `mascotOptions.js` owns the three keys (the switch, `mascotOptions`: size, calm, sound;
  `mascotFriend`: friendship, hat, records, on this computer only); Settings and `Mascot.js` go
  through it, and «Сбросить настройки» switches him off but keeps the friendship.
  - `Mascot.js` is the only file that knows the extension (cards, bar, pages, i18n).
    `mascotEngine.js` puts the parts together: `mascotBody.js` (place, movement, popcorn, the pose),
    `mascotLife.js` (what he does by himself and his reactions), `mascotGames.js`, `mascotHands.js` (the
    mouse), `mascotUi.js` (his menu and the panel of a game), `mascotStage.js` (canvases), `mascotWorld.js`
    (what he can stand on or would cover). Behaviours are generators: `yield` a time in ms or a function
    that says when to go on. `mascotArt.js`, `mascotProps.js` and `mascotMoves.js` are art, exempt from the
    interface palette. These files are the source; the prototypes in `scratch/` and `artifacts/` are not.
  - Pages and services tell him what happens with `document.dispatchEvent(new CustomEvent('mascot:signal',
    { detail: { type, … } }))` (`tellMascot` of `mascotSignal.js` in modules): `rated { score }`, `added`,
    `removed`, `achievement`, `won`, `lost`, `downloaded`, `error`; `loading { on }`, `player { on }`;
    `settings`. Senders must work without him. A page marks its main empty state with `data-mascot-empty`.
  - He must not get in the way: his canvases take no input, only the box over him, the ball and the field of
    a game do; he steps aside from a control the pointer goes for; a new kind of card he may stand on goes
    into `PERCHES`. On the pages in `QUIET_PAGE` and with reduced motion he keeps to the bar, and in a bar too
    full for him he is hidden. Nothing runs in a hidden tab or in full screen, and display frames are asked for
    only while something moves (`body.pause()`).
  - A film card dropped on him is dispatched to the card as `mc-drop`; `MovieCardActions` adds it.
  - The example in Settings (`mascotPreview.js`) is the same body in a box: `createStage(host)`.
  - The rig needs nothing to keep him away; `specs/mascot.spec.cjs` switches him on and places him with
    `mascotPlace` in `sessionStorage`.
