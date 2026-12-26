# Visual Design System

This document is the visual contract for the Movie Rating Extension. It exists
to keep all pages, shared components, popup surfaces, and admin tools inside one
coherent visual language.

## Product principle

The interface follows a Yin-Yang / Obsidian-Zinc direction. Black and white are
the two poles; the intermediate grayscale values provide hierarchy, depth, and
readability. Dark and light themes are two contrast modes of the same system,
not independent color themes.

The interface frame should be calm and monochrome. Posters, photographs, logos,
provider content, and games may supply color inside their own content boundary.

Surfaces are solid: the page, the navigation bar, cards, panels, menus and dialogs have an
opaque fill and a one-pixel line, without frosted glass, gradients or glow. A picture of a
film may lie behind a page's header (Home and Movie Details); what stands directly on it
uses the `.on-media` variants. Four surfaces build the depth, page → surface → muted →
strong (`--ui-color-page`, `-surface`, `-surface-muted`, `-surface-strong`), and shadows
belong only to what floats: menus, popovers and dialogs. `backdrop-filter` is allowed only
in the files listed in `tests/visualDesignContract.test.js`; a page that moves to the shared
components leaves that list.

## Palette rules

### UI chrome: neutral only

These surfaces must use semantic grayscale tokens:

- page, surface, elevated surface, cards, navigation, and player shell;
- buttons, links, tabs, filters, dropdowns, menus, popovers, and modals;
- forms, loaders, skeletons, focus rings, admin controls, and page headers;
- hover, active, selected, disabled, and pressed states.

Do not add decorative amber, cyan, indigo, blue, purple, pink, orange, or green
to these surfaces. Do not create a page-specific `--accent-*` variable to bypass
this rule.

Charts that shade by amount (the profile's activity calendar, the «Страны» world
map) mix `--ui-color-content` into `--theme-bg-primary` in steps with
`color-mix()`, so both themes follow without new literals; the chosen item is the
content colour itself and never one of the steps, and every amount is also in
text (a legend, a tooltip, the list beside the map).

### Explicit exceptions

Color is allowed only when it carries content or an unavoidable semantic:

1. posters, photos, thumbnails, avatars, and title artwork;
2. external provider or brand marks such as IMDb, Kinopoisk, Telegram, or Google;
3. game boards, pieces, and game-specific feedback (the Battleship board draws
   hulls in the content colour and hits in the semantic danger red, always as a
   cross, with misses as dots; its WebGL version is slate water in a graphite
   frame with steel-grey ships, sunk ships as darker wrecks, flame and smoke over
   the cross of a burning hit, and a white ghost for a placement that fits or a
   red hatched one for a placement that does not; its page chrome stays neutral; the chess board is porcelain
   and obsidian pieces on grey stone, with a steel tint for the last move and the
   danger red only for check and a clock under twenty seconds, each next to a
   text or an icon; the flat board and the piece glyphs reuse those greys, and
   the chess page chrome stays neutral; Salvo («Залп») draws its sky, islands,
   water or lava, fighters and up to eight team colours as game content, with each
   team colour next to the team's or the player's name, while its menus, room, HUD panels and buttons
   take only the neutral `--ui-*` tokens and `zalp.css` holds no colour literal);
4. essential success, warning, or danger feedback;
5. seasonal decoration owned by `SeasonalThemeService` (see below);
6. collection icons: the franchise tiles from
   `src/shared/data/collectionIcons.js`. They are artwork the user picks, drawn
   at the icon's size and always next to the collection's name. They use flat
   colours and opacity only (no gradients, masks or clip paths, which need ids),
   and none reproduces a logo or wordmark. Collections cannot use uploaded
   pictures: that feature was removed, and an old picture shows the folder icon;
7. franchise rating icons: in the rating dialog (Movie Details and Ratings), films of
   Spider-Man, Star Wars, Iron Man, Avengers, Superman and Dune are rated with
   their own pictures instead of stars (`src/shared/assets/icons/ratings/`,
   chosen by `src/shared/config/franchiseRatingThemes.js`). The selected look is
   coloured and the unselected one grey, and the status line above the row
   («Ваша оценка: 7») and each button's `aria-pressed` say the score as well.
   The pictures added for Iron Man, Avengers, Superman and Dune share one size,
   read at 16–20px in both themes, and reproduce no logo or wordmark.
8. the announce stamp: in the film page's announce scene
   (`src/pages/movie-details/announce-stamp/`) the stamp is an object, not
   chrome. It is drawn in WebGL as the extension's two poles made physical: an
   obsidian lacquered body and handle, a zinc collar and a zinc cap engraved with
   the clapperboard mark, on a graphite desk. The ink of its impression (red by
   default, set in the scene's settings; dark blue, black or white where red
   would not read on the poster, or as the owner switches it) is content drawn
   over the poster, on a soft halo of its own shape (white under dark ink,
   near-black under white ink) so it reads on busy posters: a
   cinema ticket with the clapperboard mark, the label, the date and, on the
   stub, «НАЧАЛО» and the time, always as text. While the owner aims, the place
   is a dashed outline of that ticket in the ink, on a halo that contrasts with it. The stage behind it
   is a dark scrim in both themes; its status panel, buttons and close control
   use only the neutral `--ui-*` tokens, and a sent or failed result has an icon
   next to its text.
9. the cat trail: inside `.cat-scene` (the den opened from the achievements tab and
   its silhouette in the frame picker) a cinema storeroom at night with a cat, a
   cardboard box and the pink of the cat's frame, the same in both themes; on the
   secret card only the cat's eyes. The dialog around it, its texts, paw prints and
   buttons stay neutral, and every state is also told in text. The dialog keeps its
   size while the text changes. The cat lives only while the scene is open, a press
   plays any story to its end, and under reduced motion poses change at once.
10. the ambient light behind the player: on the film page the colours of the playing
   picture, blurred, spread over the scrim around the video
   (`src/pages/movie-details/PlayerAmbientLight.js`, `.player-ambient` in `player.css`).
   It is the picture itself, not a colour chosen by the interface: the player dialog,
   its buttons and the menu paint over it and stay neutral, it carries no meaning, and
   «Подсветка» in the player menu turns it off. The same in both themes, since the
   scrim is dark in both.
11. achievement badges (`AchievementBadge.js`): metal from bronze to
   the full parade with a small scene inside, the same in both themes. The metal is
   never the only sign of a tier: the shape changes with it (round, eight-sided,
   shield, laurel, wings, crown, rays), the ribbon carries the tier numeral, and the
   card and the dialog say «Ступень N из M». A locked badge is grayscale and faded
   in both themes, a secret one a single steel «?» medal. Rank frames
   (`RankFrameArt.js`) are pictures, in the manner of the cat's frame, and one
   picture for all seven ranks: a cinema marquee ring with bulbs, a tub of
   popcorn on its upper right and a ticket with the rank's name where a medal's
   ribbon would hang. The first rank is the plain one; each next keeps what the
   rank below has and adds its own: running bulbs with their light, a soda cup and
   a second ticket; a strip of film; its reel; projector light; laurels and five
   stars; and for the last a crown on the ring, rubies and a sunburst. The ring's
   red lacquer turns to gold on the way, from its outer edge inwards. So the rank
   reads from the shape, not from the colour alone, and it is still spelled out
   beside the name. A step up must show at every size the frame is worn at, and
   first in the navbar, where the photo is 26 px: the picture there is drawn for
   that size (plain ring, bulbs and light, film, a gold reel, a gold band, rays
   with laurels and a star, a crown), and a change to a rank is judged there
   before the profile. The pictures keep fixed colours and a dark outline of their
   own, so they read on any cover and in both themes. Their parts move a little
   (`.rf-*` in `achievements.css`): under reduced motion they stand still with
   every bulb lit. A moving part must look as sharp as when it stands still, at
   any display scale. The navbar's small picture stands still but for one thing: on
   the gold ring of the last two ranks a glint runs round, a second and a half in
   every twelve, and not at all under reduced motion. Everything
   around them on
   the achievements tab stays neutral: `.ach-chip` is a neutral label; `--ok` (all
   tiers earned) is the only coloured one, the success colour with its word;
   `--rare` and `--new` are a stronger neutral fill with heavier text, and `--live`
   (a season running now) is an outline, never a new hue.

A state written in words (a tag, a message, a result) takes `--ui-color-danger-text`,
`--ui-color-success-text` or `--ui-color-warning-text`: they read at 4.5:1 or more in both
themes, on their own tint too. `--ui-color-status-*` are fills for bars, dots and tints and
are too pale for text on the light theme.

Exceptions must remain local, documented, and visually subordinate to the
neutral interface. Semantic states require a label, icon, shape, border style, or
pattern in addition to color. Color must never be the only carrier of meaning.

IMDb's yellow `#f5c518` and Kinopoisk's orange `#ff5500` fall to about 1.6:1 and
2.9:1 on a light surface. Provider text that sits on a light surface in the light
theme uses a deep shade of its own family, `#7e5400` for IMDb and `#a03b02` for
Kinopoisk, so it reads at 4.5:1 or more and looks the same on every page: the film
page's tiles, cards and Random. Badges with a yellow or
orange fill keep the brand fill in both themes and carry near-black text: white
on Kinopoisk's orange is only about 3.4:1.

## Seasonal decoration

`SeasonalThemeService` owns holiday windows (inclusive local days), the
`seasonalDecorEnabled` opt-out in `chrome.storage.local` with a synchronous
`localStorage` mirror for first paint, the `season-*` class on `<html>`, and the
decorative `#seasonalDecor` layer. `ThemeService` still owns dark/light state;
seasonal decor is a layer on top of either theme, never a third theme.
`src/shared/styles/seasonal.css` and `seasonal-newyear.css`, imported by `common.css`, are its only stylesheets.

The Halloween window is 17 October – 7 November. Its palette (pumpkin ember
`#ff8a2a`/`#d9620f`, a violet accent in the navigation edge, lit windows and a
night-sky gradient) exists only as tokens on the season root; every other
seasonal rule consumes those tokens or neutral values. The set is intentionally
small, so the season is obvious without crowding content:

- an orange-violet lower edge on the solid navigation bar and the carved
  pumpkin logo wearing a left-tilted witch hat (also in the popup);
- in `#seasonalDecor` (over posters and text, under menus, floating controls, the
  navigation and dialogs,
  `pointer-events: none`): seven pumpkin lanterns hanging from the navigation,
  hidden once the page scrolls (every other one on narrow screens), and three
  bats crossing on page load at most every three minutes;
- side art in the empty page margins at 1640px and wider: a shaded bark branch
  with dry leaves and a sleeping bat wrapped in its wings, a black-widow spider
  with an ember hourglass on a fading thread, and a graveyard on the left (shaded headstones, a crow on a
  cross, an iron fence, a candle, fog and a floating ghost), a dangling spider
  and a pumpkin patch on the right (two lit jack-o'-lanterns, a plain pumpkin,
  fallen leaves and a glow pool). Both corners use SVG gradients whose stop
  colors come from `.season-stop--*` CSS classes and fade toward the content
  with a mask instead of ending at a hard edge. It is sized from the widest
  page content (1440px) so it stays out of posters and text, and it sits in the
  decor layer because some pages paint an opaque root over the backdrop;
- Home's night-scene `HomeSeasonalBanner` (moon, graves, a dead tree and a house
  with lit windows, kept left of the call-to-action), dismissible per season and
  year, with an ember call-to-action scoped to that banner.

Every 20–35 seconds one rare side-art scene plays, in rotation: the spider climbs
its thread and glides back down (entry animations never replay), the ghost vanishes and peeks out by the headstones, and the jack-o'-lanterns gutter
out and flare. Scenes wait while the tab is hidden and never run under reduced
motion; they are classes on `#seasonalDecor`, so CSS owns every movement.

Shared buttons, menus, focus rings, form controls and navigation links never
take seasonal color. Reduced motion removes the flight and stops sway, ghost,
spider and flicker animations.
`npm run test:seasonal-theme` covers window boundaries, the countdown, opt-out,
Settings preview, banner copy and token-only scene markup; `test:visual-design`
requires every chromatic seasonal value to be a season-root token and blocks
seasonal restyling of shared buttons, menus and navigation links.

The New Year window is 15 December – 14 January with its peak on 1 January. It
crosses the turn of the year, so the season's `year` is the year it starts in and
a collapsed sign stays collapsed for the whole window. The look is «Новогодний сеанс», a
cinema under the snow at night, and it belongs to this season alone:

- a snowed-in clapperboard logo with a warm Play window that claps now and then, in
  the navigation and in place of the big app icon on Random (`data-seasonal-logo`);
- behind the content, on `z-index: -1`: stars, a northern-lights canvas and, on
  Home only, Santa's sleigh and six reindeer crossing the free band of sky between
  the hero and the sign, passing behind posters and the tree's star. The hero is a
  solid card to its last pixel, so the band is its seasonal bottom margin, 98px; the team
  is sized to the band, from Santa's hat to the lowest hoof, so nothing of it is cut off.
  The wide sign adds 26px above itself so its tree's
  star stays clear of «Топ недели». A pass waits while that band has scrolled away, a
  page scrolled during a pass takes Santa along with his band, and the next pass comes
  45 seconds after the last;
- a snowy forest in the page margins at 1640px and wider, with pointer parallax;
- in `#seasonalDecor`: falling snow in three depths that the cursor pushes aside;
- hoarfrost on the left and right edges of panels. `src/shared/seasonal/newyear/frost.js`
  finds them (a neutral solid or gradient fill, rounded corners, at least 160×34, not
  clickable, not a menu, popover, switch, field, poster, loading placeholder, Home's hero or the
  sign, not inside a frosted panel) and
  gives each its own frost: which sides, how many patches, which of the nine pre-rendered
  patches per side (`frost-{l,r}{0-8}-{dark,light}.webp`: three cling to the top corner,
  three to the bottom, three to the middle), how wide (at most 26% and 200px), how tall and
  where. The choice is seeded by the panel's place (page path, its stable classes and its
  index among like siblings), so a panel keeps the same frost on every visit and in both
  themes; sizes come from the panel's height and keep the patch near its 1:2 proportions.
  A patch reaches only into the empty margin between the edge and the panel's text, pictures
  and controls, and a side with no such margin stays clear; `data-no-frost` keeps a panel out
  entirely (the «Новости» cards and the player's window carry it). They are background layers set through `--ny-frost-*`
  (`.ny-frosted`), the panel's own gradient stays beneath them, and the colors are the
  `--ny-frost*` tokens;
- snow piles on the top edges of Home's hero, movie cards, panels (`data-snow-surface`:
  «Топ недели», «Сейчас в кино», «Выбор сообщества», the invitation and empty strips) and the sign. They live
  on `.ny-piles`, a layer inside the page's scroll, so they cannot lag behind a poster;
  a row that scrolls sideways (`.home-row`) cuts the snow of the cards it hides.
  Calm scrolling and the page sliding when the sign collapses leave them alone; a
  card's own hover lift or a fast fling knocks some off, a fling never more than half.
  Below a pixel of height nothing is drawn;
- Home's `.ny-marquee`: an Art Deco sign, night in both themes, with a neon title in
  the bundled Poiret One, running lamps, a film-leader dial and flip digits counting
  to midnight on 1 January, a decorated tree breaking through its top edge and twelve
  gifts. The ornaments (`src/shared/seasonal/newyear/ornaments.js`) are glass balls, angels,
  a snowman, bells, a candy cane, a mitten, a snowflake, a star, a frosted cone, an icicle,
  and from the cinema a popcorn tub, a clapperboard and a film reel. None is yellow: the
  needles already glow warm, so a yellow ornament disappears there. The lamps' glow is
  drawn behind the ornaments for the same reason, because over them it would turn every
  color toward yellow. Slots are in `tree.js`, and the art generator paints their sprigs
  and shadows; who hangs in which slot is the arrangement in `ornaments.js`. Any gift opens onto a New Year film from TMDB (keyword 207317, requested on
  the first opening only and again after an answer without films; `«Случайный»` is
  the fallback). All gifts share one card, which says so while the film is on its way
  and belongs to the gift opened last, even while an earlier one still closes. It
  takes clicks only once it has arrived, so a click meant for a gift cannot land on
  its link. On 1 January the title
  becomes «С Новым годом!», the countdown goes away and fireworks fly. The sign has
  `wide`, `compact` and `stacked` layouts chosen from the content column's width;
- `.ny-strip`: the sign collapsed. «Свернуть» never removes the sign: one line of the
  same cinema front stays in its place, with two of the gifts, the title, the time left
  and «Развернуть». It is the form a season starts with; opening the sign is kept per
  season in `movieExtensionSeasonSceneOpen`, so the next page view opens as it was left, and
  a collapsed one loads neither the tree nor the other gifts. `NewYearScene` owns the move between the two forms: the box eases
  between their heights while the sign rolls up or down, at once under reduced motion.
  The plain Halloween banner keeps its close button.

Everything specific to the season loads on demand: `SeasonalThemeService.loadRuntime()`
adds `src/shared/seasonal/newyear/*.js` only while the season is active (`runtime` on every
page, `sign` on Home, each list fetched together), and pages off-season fetch none of it. The forest, tree and gift pictures in
`src/shared/assets/seasonal/newyear/` are pre-rendered needle by needle, because every
page is a full load and painting them costs about a second of main thread. Regenerate
them with `node scripts/generate-newyear-art.cjs` after changing
`scripts/newyear-art/painters.js`, the arrangement or the `--ny-*` painter tokens; moving
art (ornaments, lamps, the film garland, Santa) keeps its colors in code as part of the
illustration. Everything in the air is drawn by a worker (`sky.js`) on its own frames, so it
takes nothing from scrolling and clicks. The page draws only a pile of snow that changed and
the opened sign, and the forest moves by CSS. All of it stops while the tab is hidden, while
the player is open and in fullscreen. A machine that misses frames gets half the snow at half
the rate, for the rest of the tab's life. Under reduced motion the sky is a single still frame
and nothing falls. The live broadcast page keeps the
forest and a still sky, but no falling snow or moving aurora, because the video is
part of that page. A page root that paints the theme background hides the sky, so such
a root goes on the transparent list in `seasonal-newyear.css`. Text never lies on the
bright aurora: surfaces with a translucent tint go on the solid list there (Home's rows
are the exception: their posters have no frame, and the season adds none). In the dark
theme the aurora keeps its full light only above the page's head and in the margins and
is calm under the 1280px column from the first frame, since headings, labels and lists
stand on the page without cards; it also dims to a quarter over the first 320px of
scrolling, because the sky stays in place while the page moves over it. Falling snow
(`#seasonalDecor`, z-index 8) is drawn over posters and text but under a hovered card,
card menus, page dropdowns, floating controls, the navigation and dialogs. Snow lies on
a frameless card's poster, not on the card, and a list of rows (Ratings' «Список») holds
one pile on the list, not one per row. The sign's buttons are solid controls; the sign
around them is art. Side art is sized from 1440px of page content on every page and
hidden below 1640px.
`npm run test:new-year-browser` runs the built extension with a pinned clock. To look
at a season out of its dates, run `localStorage.setItem('movieExtensionSeasonPreviewDate', '2026-12-20')`
on any extension page and reload; `removeItem` returns to the real date.

## Token ownership

### Corner radius

The corner of an element follows its role, not its page. The scale lives in
`common.css`; write the token, never a pixel value.

| Token | Value | Role |
| --- | --- | --- |
| `--radius-xs` | 2px | Only lines and dots under 6px: progress tracks, a tab's underline, status dots |
| `--radius-sm` | 4px | Text labels: status, studio, genre, "new" and live badges; number badges (a place in a list, a count); slider and switch knobs; calendar cells |
| `--radius-md` | 8px | Anything clickable: buttons, inputs, selects, tabs, filter choices, menu items (`--ui-control-radius`) |
| `--radius-lg` | 12px | Cards, posters, photos of people, banners, menus and popovers |
| `--radius-xl` | 16px | Panels (sections of a page), modals, empty and error states |
| `--radius-pill` | 999px | Do not use: the interface has no pills |
| `--radius-circle` | 50% | The avatar of a user. Besides it, only spinners, which turn, and objects drawn inside games and seasonal art |

**The shape of the product is a rounded square. The only circle is a user's avatar.**
A photo of an actor, a number, an icon, a plus sign, a status dot, a counter, a slider
or switch knob is a rounded square, like the cards and controls around it: a circle
inside a rounded square looks foreign. Before shipping, check new number badges, people
photos, icon wells, dots and empty states for this. The visual-design test lists the
avatars, spinners and game objects and fails on any other circle.

A person without a photo is the first letter of the name in the photo's place
(`Utils.avatarHtml`). A film without a poster is the film strip of the icon set
(`Utils.NO_POSTER`), and a window or a page head that has room for a picture leaves it out.

Buttons, tabs and choices are never pill-shaped, and icon-only buttons (close,
remove, clear, play, small actions) are never circles: like every control they
are rounded squares with `--radius-md`, or `--radius-sm` below about 16px.
`npm run test:visual-design` fails on a control selector with a circular radius. `50%` on a wide element draws
an ellipse, so wide bars use `--radius-pill`; `--radius-full` is a
legacy alias of it. A child inset in a rounded frame takes the frame's radius
minus the inset (`calc(var(--radius-xl) - 1px)` inside a 1px border).
Files that load without `common.css` keep fallbacks; see "Files loaded without
`common.css`" below.

### Icons

The product has its own icon set, drawn for it on a 20px grid and shown at 20px, so one
unit is one pixel: a whole outline (2px, round caps and joins) with one solid part. A
simple shape has its right half solid; a compound one has a part of its own solid (a
calendar's header, a person's head, the download arrow).

- The drawings live in `scripts/icon-set/icons.cjs`; `node scripts/icon-set/build.cjs`
  writes them into the `<icon-set>` block of `src/shared/utils/Icons.js` and into every
  `<svg data-icon="NAME" viewBox="0 0 20 20" fill="none">` in `src` and `content-scripts`,
  HTML and script strings alike. Never edit either by hand; change the drawing and run the script. `kit.cjs` cuts
  the right half of any outline.
- A toggled icon has a second, fully solid drawing, `NAME_FILLED`. Switch the drawing, not
  the svg's `fill`.
- An icon alone in a wrapper sits in a `span` whose class names an icon (`btn-icon`,
  `sidebar-icon`): `common.css` centres it there. In a bare `span` it stands above the
  text's centre.
- Sizes are 20px, or 16px next to small text, 24px in the well of an empty state and 40px in
  poster placeholders. Utility marks may be 14px; smaller ones blur.
- Readability at the real size comes first. Judge a drawing at 20px and 100% display
  scaling (device pixel ratio 1), then at 125% and 150%, never only enlarged. Put the edges
  of straight lines on whole pixels. Keep the silhouette whole: a wave inside the shape and
  a gap between its halves were tried and fell apart at this size.
- Icons are plain paths in `currentColor`: no masks, clips, gradients or ids.
- Small utility marks (close, check, plus, chevrons, arrows, menus, refresh) are plain
  lines of the same weight. REFRESH (two arrows) loads again, RESET (one arrow back) undoes
  or turns; do not swap them. Brands, franchise tiles, achievement badges and game pieces
  are not part of the set.

The whole interface uses the set, the buttons inside the player included
(`content-scripts/player-cleaner.js`: 20px in the dock, 30px on the centre button). The rating
star stays an outline: half filled, it would read as half a point. The collection picker
offers the set's icons, but a collection keeps the icon saved in its data as markup, so
collections made earlier show the older drawings.
`npm run test:visual-design` checks that everything generated is up to date.

### Scrollbars

The extension has one scrollbar, in `src/shared/styles/scrollbars.css`. Pages get it
through `common.css`; a page without `common.css` links the file. Do not style
scrollbars anywhere else. `scrollbar-width: thin` and `scrollbar-color` are forbidden:
in Chrome they switch the `::-webkit-scrollbar` rules off, and the system bar with
arrows comes back. `scrollbar-width: none` (a row that shows no bar, such as tabs) and
`scrollbar-gutter` are fine. Player controls inside provider frames carry a copy of the
declarations in `content-scripts/player-cleaner.js`, because our stylesheets do not
load there; `npm run test:visual-design` keeps the copy identical.

A page always keeps the bar's room (`scrollbar-gutter: stable` on `html` in
`common.css`), so nothing steps aside when its content outgrows the window. A layer that
takes the whole window (full screen, «Сеанс года», the popup) sets it back to `auto`, or a
strip stays at its right edge.

Every scroll container can also be dragged with the mouse:
`src/shared/services/DragScrollService.js`, loaded on every page right after
`CursorService.js`, handles it for the whole page, so a new container needs nothing. A
surface with its own drag opts out with `data-drag-scroll="off"`, or takes the press with
`preventDefault()` on pointerdown or mousedown, or shows a grab, move or resize cursor.
A link or a picture pulled across the only axis its container scrolls is dragged by the
browser, as outside a container.

### Cursors

The extension draws its own cursors in the standard shapes people know: an arrow, a
pointing hand over anything clickable, a text bar, and an open and a closed hand for
dragging. Each is a thin skeleton under a
thick round stroke, so no edge is sharp, at 28px (Chrome hides cursors over 32px near its
own interface). The hotspot is the arrow's tip, the fingertip, the bar's middle and the
palm's centre.
High-contrast modes (`forced-colors`, `prefers-contrast: more`) get the system cursors
back. Settings → General → «Курсор» turns them off and sets the variant, size (24–32px)
and roundness; `src/shared/services/CursorService.js` draws the images from those choices
and overrides the variables in one `<style>`, live on every open page. The default set in
`cursors.css` must equal the service's defaults (`tests/cursorService.test.cjs`); a new
variant is one more entry in the service's `VARIANTS` and one more card in Settings.
A variant with its own `ink` (the pixel-art «Китти»: a 64px PNG per picture, inlined as
base64 inside the SVG) looks the same in both themes and on the player; size still
applies, roundness only to its text bar. The default images live only in
`src/shared/styles/cursors.css`, as `--cursor-default`, `--cursor-pointer`,
`--cursor-text`, `--cursor-grab` and `--cursor-grabbing`; pages get them through
`common.css`, and a page without `common.css` links the file. Elsewhere write
`cursor: var(--cursor-pointer, pointer)` (or the `default`/`text`/`grab`/`grabbing`
pair), never the bare keyword; the keyword stays the fallback where
the file is not loaded, such as inside provider frames. Each theme has its own ink:
light arrow with a dark edge in `.dark-theme`, the reverse in `.light-theme`; player
surfaces keep the dark-theme ink in both themes. Other system cursors (not-allowed,
wait, resize, zoom) stay as they are. `npm run test:visual-design` checks the rule.

### Type scale

Two typefaces, both in the extension (`src/shared/styles/fonts.css`, linked on every page
right before `common.css`): **Inter** for text and controls (`--font-family`) and
**Onest** for headings (`--font-heading`, which h1–h6 take by themselves). Data in columns
uses `--font-data` (Inter with tabular figures); a single changing number takes
`font-variant-numeric: tabular-nums`. Nothing loads from Google Fonts. `ThemeService.js`
starts loading them before the first paint, so text does not move when a weight arrives.

Font sizes come from one scale in `common.css`; write the token, not a size. The smallest
size is 12px; 11px is only for the sign of a rating's source (`.source-badge`).

| Token | Size | Typical use |
| --- | --- | --- |
| `--font-size-3xs` | 11px | Legacy name, do not use |
| `--font-size-2xs` | 11px | The sign of a rating source only |
| `--font-size-xs` | 12px | Labels of fields, tags, counts, hints |
| `--font-size-sm` | 13px | Secondary text, chips, small buttons |
| `--font-size-md` | 14px | Body text and controls (`--ui-control-font-size`) |
| `--font-size-base` | 16px | Titles of panels, cards and empty states |
| `--font-size-lg` | 18px | Off the scale, do not use: one game still has it |
| `--font-size-xl` | 20px | Section and dialog titles |
| `--font-size-2xl` | 24px | Page titles on phones |
| `--font-size-3xl` | 32px | Page titles |
| `--font-size-4xl` | 48px | Off the scale: games and seasonal art |

`--font-size-sm` was 14px before this scale; it is 13px now and 14px is `md`.
Fluid hero titles may use `clamp()`, and `em` sizes stay relative. Weights are
400, 500, 600, 700 and 800 only.

### Elevation

Drop shadows use `--elevation-2` (menus, popovers) or `--elevation-3` (dialogs, floating
panels). Cards and panels lie flat: a film card rises 2px and its line brightens on hover,
without a shadow. `--elevation-1` remains for surfaces not moved over yet. They adapt
to the theme: a hairline ring plus a deep shadow in dark, soft shadows in light.
`--shadow-sm/md/lg/xl` are legacy aliases of them. Focus rings, inset shadows
and coloured glows are separate effects and are written where they are used.

### Stacking

`theme.css` owns the only global layers: `--z-floating` 900 (back-to-top, live
pill), `--z-dropdown` 1000 (navigation bar and menus), `--z-popover` 1050 (pickers,
notices, selection popup), `--z-modal` 10000 (modal overlays, dialogs, toasts) and
`--z-top` 100000 (lightbox). A modal always covers the navigation bar. Numbers 1–10
stay local to one component.

### Breakpoints

A page changes at 1024px (side columns narrow, the bar shows sections as icons), 768px
(columns stack, `.page-header` becomes a column) and 640px (phone: the burger menu, 16px
gutters). Other steps are for a component's own content.

Media queries use 360, 480, 640, 768, 900, 1024 and 1280px (`max-width`; the
catalogue alone adds 1100px, where its filters go to two columns), with the matching `min-width` one pixel above or `max-width` one pixel below (639,
1023…) for a split at the same step. The popup, the player and seasonal decor
keep their own widths. A new split where content stops fitting is written as a
range, `(width < 640px)`: with display scaling a window can be 639.2px wide, which
`max-width: 639px` does not match (Home's guest invitation kept its row there).

### Files loaded without `common.css`

`theme.css` and `player.css` also load on the YouTube player page. Tokens in them
carry fallbacks (`var(--radius-md, 8px)`), and their transitions are written as
literal values because `tokens.css` is not there.

Sorting uses `src/shared/components/SortControl.js` and the `.sort-control`
rules in `components.css`. Enhance a labelled native select; keep its option
values, persistence and ordering logic in the owning page. Selected labels and
options wrap without truncation; `data-size="sm"` on the select makes the 32px one for
toolbars, whose value stays on one line. Use `setValue` for silent state restoration,
`setOptions` for category-dependent choices, and `setDisabled` with a visible
reason for range-filter locks. A committed selection emits one native change.
Menus stay within the viewport and the owning modal dialog; keyboard navigation
uses a select-only combobox with Escape cancellation and Tab commitment.

Filtering uses `src/shared/components/FilterControls.js` and
`src/shared/styles/filter-controls.css`. Use `FilterChoice` for page-owned
include/exclude cycles and single-choice groups; keep values, persistence and
filtering rules in the page. A tri-state choice is a real button with visible
check/cross states and a shared cycle legend. Use `RangeControl` to normalize
paired numeric bounds or multi-thumb ranges; provide a label for each bound,
preserve the native controls as the source of truth, and pass the page's existing
step and minimum-gap rules. One committed range change calls the page callback
once, while restore and localization updates remain silent.
Discovery panels use `--radius-xl`; their header/body own padding once. Choices
are 32px with `--radius-md` corners, like a `.chip`; the chosen one is the page's inverse,
an excluded one is dashed and struck through. Fields and the sorting control are 40px. Range inputs display one pair of integrated numeric bounds
before the slider rather than duplicate value rows. The inline range variant
fits beside sorting on wide Rated layouts and stacks on narrow screens.
Pass `compactLimit`, `moreLabel` and `lessLabel` to `FilterChoice.enhanceGroup`
for long discovery lists. Below 600px, neutral overflow choices collapse behind
one localized disclosure; included/excluded choices remain visible. Disclosure
preserves values, expanded state and keyboard focus across updates.
Search wraps genre/country choices in native `details` with project chevrons;
`FilterChoice.enhanceSummary` keeps the closed header's include/exclude summary
in sync with selection, restore, reset and localization. Groups start closed so
opening filters does not push results below a full reference list. Random uses the same
groups (`.filter-disclosures`) and a sticky `.config-footer` action bar.
For uneven scales pass `stops` to `RangeControl`: the sliders move over the stops while the
native pair, hidden, keeps exact values.
`common.css` removes OS numeric spin buttons and native select/details arrows.
Numeric keyboard editing stays native; select indicators use one neutral custom
chevron, while `disclosure-summary` provides the shared details indicator. Existing
specialized chart and game disclosures keep their own custom indicators.
`NumberStepper.js` enhances numeric inputs on every extension page, including
dynamic fields, with compact increase/decrease buttons inset inside the input.
Their two rows derive from the input height, rather than a fixed block that can
extend past a shorter field. The original input
still owns step, bounds and validation; custom steps emit native input/change
events, preserve input focus, and respect disabled/read-only state. Range editors
sync the buttons against their current paired constraints. Arrow keys remain
the numeric input's keyboard interaction.
`npm run test:filter-controls-browser` checks paired keyboard focus, contextual
numeric names, and pointer/touch access to both slider handles at their minimum
gap in Chromium.
`npm run test:filter-controls-layout` checks real Random, Search and Rated markup
and styles at 320, 390, 768 and 1440px in both themes, including mobile disclosure
and focus restoration, plus plain Admin/Settings selects under theme background
overrides. Set `FILTER_CAPTURE_DIR` to save screenshots from that run.

`src/shared/styles/tokens.css` is the canonical owner of semantic `--ui-*`
roles. Use roles such as page/surface/content/border/interactive/control and
button roles instead of raw colors. `src/shared/styles/theme.css` provides the
dark/light values for those roles and owns theme mode mapping.

The broadcast standby screen is fixed dark media content in either shell theme.
Its neutral `--ui-broadcast-*` roles live in `tokens.css`; the surrounding page,
programme card and admin editor follow the selected theme. The original
`src/shared/assets/live/standby-pattern.webp` is the approved TV test-pattern art,
not a copy of the stock reference images. Standby is silent and static, with no
flashing noise. The admin programme uses one calendar day from 00:00 to 24:00,
inline zoom controls and labelled draggable blocks with fixed duration. New
blocks match source runtime; moving existing reservations preserves their exact
length. The end is calculated automatically and there are no resize handles.
`CustomDatePicker` supplies the calendar and `SortControl` supplies zoom; their
popups sit outside the clipped grid, fit the viewport and support keyboard use.
The calendar uses neutral page-scoped styling. Overlap feedback includes text
as well as a border.

A full-day overview above the detailed track shows scheduled slots and its
visible window. Drag the window, click the overview or use its slider keyboard
controls to pan without changing the programme. Its window and time labels
follow scrolling and 24/12/6/3-hour zoom, including narrow panes. The overview
always keeps the entire day visible.

Series use season buttons and episode cards within the existing source library.
One action adds one episode, with its runtime fixed; an unknown runtime requires
an explicit value. The next episode is prepared at the saved end, then added only
by an explicit button. Conflicts show the occupied screening and offer a free
start without moving neighbours. Added and unreleased episodes have text labels,
and saved slots keep their season and episode when moved. Catalogue loading,
retry and missing-runtime feedback remain inside the editor in either theme.

The viewer's common next-show strip sits outside both the player and standby
containers. It expands into today's public programme with all-day/current-and-next
filters, labelled playback states and explicit dates across midnight. The strip
sticks below the actual navigation height while reading the programme. Expansion
preserves playback, keyboard focus, theme parity and the selected filter. Loading,
empty, unavailable and stale schedules have distinct text states.

`common.css`, old `--theme-*` variables, `--accent-*` variables, Bootstrap
status variables, and page-local palettes are migration compatibility layers.
Do not add new consumers. A migration may temporarily preserve an alias, but
the alias must point to a canonical semantic role and have a removal path.

`--theme-text-muted` is theme-specific rather than a shared literal: dark mode
uses `#85858e` and light mode uses `#66666e`. Both maintain at least 4.5:1
contrast against their page backgrounds for ordinary text. The player's surfaces are
lighter than the page, so inside `.player-stage` the same variable is `#8f8f98`, and
`content-scripts/player-cleaner.js` repeats it for provider frames.

`ThemeService` remains the only owner of theme persistence, DOM theme classes,
cross-tab synchronization and the toolbar icon. There are three choices: dark (the
default), light, and «Как в системе», which follows `prefers-color-scheme`, that is
Chrome's own mode. There are no user-made themes; one from the removed editor
becomes its base. The choice is made in place, without a dialog: a `.segmented` of three
radios in the account menu (`.nav-theme`) and three cards with previews in Settings. A guest reaches
it through the Settings button beside «Войти».

A theme change reaches the whole page in one frame: `.theme-switching` switches
transitions off while the classes change. Do not add transitions that exist only to
fade a theme change.

`theme.css` sets `color-scheme` with the theme, so native parts (select lists,
autofill) match it. Frames of other sites stay `color-scheme: light`: under a dark
one the browser paints white behind a transparent document.

## Motion

`tokens.css`, imported by `common.css`, owns separate motion durations (instant
0ms, press 80ms, fast 120ms, base 180ms, slow 240ms), easing (`out`, `in`,
`standard`, `spring`), entry distance (6px) and entry scale (0.985). Their names
use the `--motion-duration-*`, `--motion-ease-*`, `--motion-distance-*` and
`--motion-scale-enter` prefixes. Legacy `--ease-*` aliases resolve to these shared roles,
and `--transition-fast/base/slow` are duration-plus-easing aliases of the fast,
base and slow steps. Transitions name their duration and easing through these
tokens; only deliberately long motion (over 350ms) and delays are written as
literal times.

Menus use `--motion-duration-menu` (160ms), disclosures use
`--motion-duration-disclosure` (200ms), and panes use `--motion-distance-pane`
(4px). What opens leaves faster than it came: 120ms, ease-in. History and locale
rerenders do not replay an entry. Resolve, callbacks, acknowledgement and focus
restoration never wait for decorative motion.

**A press** is answered by `PressService.js`, loaded in the `<head>` of every page: a
control sinks by 4% (6px at most) while it is held and comes back in 160ms, off the main
thread, so a slow handler does not hold the answer. `data-press="lively"` (the heart, the
stars, «Оценить», episode ratings, achievements) sinks twice as deep and springs back, and
the icon of a switch that was turned on pops. Write no `:active` transform and let no button
grow. The service animates `scale`: a control centred by `transform: translate(-50%, …)` is
centred by `translate` instead. `data-press="off"` leaves a part alone (the player, game
boards). A control without a press of its own (a slider's knob, a field) answers to the mouse
over it: the frame of a field takes `--ui-color-content-subtle`.

**The mark of the chosen one** in `.tabs` and `.segmented` is one box anchored to it, so it
slides to the next choice in 200ms. A choice only changes its colour; it paints no fill or line
of its own. `scroll-initial-target` belongs only to rows that are scrollers themselves (`.tabs`,
`.segmented--scroll`): in any other row it scrolls the page to that row.

**Windows** enter in 180ms and leave in 120ms by one rule in `components.css`, for
`.modal-overlay > .modal` and `<dialog class="modal">` alike. A new window is a native
`<dialog class="modal" closedby="any">` opened with `showModal()`: the browser keeps the focus
in it, closes it by Escape and by a press beside it and gives the focus back. One made for a
single opening is taken out with `dialog.addEventListener('close', () => Utils.removeAfterExit(dialog))`,
which waits for the exit. A window still made of a `div.modal-overlay` closes where the press on
the scrim begins (`mousedown` with `event.target === overlay`): text selected in a field and let
go over the scrim must not close it. Fields stand in `.modal-body--form`, and what went wrong is a
line `.form-error` under them. The page under a window stands still because the scrim is a
scroll container with `overscroll-behavior: contain`; never lock the scrolling of the page itself.

**Menus, lists under a field and notices in a corner** share the next rule of the same file:
opacity and 6px of way from the side of their control (`--surface-enter`), 160ms in and 120ms
out, whatever closes them (`hidden`, a class, the popover API). While they leave, they take no
presses. A new one is added to that rule and gets no keyframes of its own.

**Lists over the film** (the player's settings, its keys, the episodes, the sources, «Вместе») are open
one at a time: another one takes the place of the first. Escape and a press beside close the open one, and
that press does not pause the film. The focus goes back to the button only if Tab had reached it, so after
a press with the mouse nothing holds the title bar over the picture. In a picture narrower than 760px the
list of episodes hangs below it, and the picture grows to 320px while the settings or the keys are open.

**A notice** is `Utils.showToast(message, type, duration, { actionLabel, onAction })` (success,
error, warning or info; Settings and Admin included, no page-owned toasts). One that only
confirms gives way to the next; an error and one with a button stay for their time, three in the
stack at most. A longer text stays longer, one with a button at least 6s, and none leaves under
the pointer, with the focus in it or while the tab is hidden. The stack is a popover in the last
open dialog, so a window never covers it. What takes something away from a list offers
«Отменить» (`confirm_dialog.undo`) there instead of asking before. Status and alert roles and
live regions come with it.

`Utils.bindImageReveal` reveals MovieCard posters/avatars, Home hero pictures
and PersonDetails portraits after load/decode without changing their reserved
geometry. Cached images, decode rejection and errors reach a visible terminal
state; source generations prevent old decode work from revealing reused images.
Existing poster-container surfaces remain the loading placeholders. Content
fades never hold ready content behind a loader; Home/Catalog keep their existing
stagger instead of adding a second container animation. Hover movement applies
only to devices supporting hover. Closed disclosures and exiting menus are inert.

List explicit transition properties; never insert a complete transition list
after another property name. Namespace keyframes and scope animation utilities
to their owner so stylesheet order does not change another component's effect.
Focus indicators appear immediately. Motion must not delay semantic close,
hidden/ARIA updates, focus restoration, persistence, or playback readiness.

With `prefers-reduced-motion: reduce`, shared CSS stops decorative animations,
shimmer, float, and spinners and disables transitions and smooth CSS scrolling.
Loading remains visible with its existing accessible label; decorative hover and
press transforms are suppressed without removing positioning transforms. JS
scroll commands select `auto`, and motion-only removal waits are skipped. Games
keep their own reduced-motion rules and simulation loops. Injected site UI owns
equivalent local rules because extension-page styles do not reach host documents.

Run `node tests/motionP0BrowserSmoke.cjs` for computed-style coverage of page
stylesheet graphs, both theme classes, reduced motion, drawer/toast timing,
keyframe isolation and injected adapters. This fixture check does not replace a
reloaded-extension visual pass.

Run `node tests/motionP1BrowserSmoke.cjs` for dialog entry/exit and immediate
semantics, rapid reopen, toasts giving way to the next, cached/slow/error image loads,
stale decode, and reduced motion in both themes. These are Chromium fixtures,
not proof of the installed extension or real provider behavior.

Home applies one 25ms stagger to at most six initially visible cards per grid,
capped at 120ms. Refreshes and below-viewport cards do not replay it. Random's
decorative glow, float, shimmer and poster motion have finite cycles; wheel,
audio and game simulation keep their own owners. GamesModal motion (the
«Мини-игры» page and its dialog mode) belongs to its surface and game-content
boundary, never the game loop.

Image reveal uses one document observer and capture-phase image load/error
handlers rather than one observer per card. Roots/images are registered weakly;
source generations still reject stale decode work and artwork fallbacks remain
owned by the component. A source that has loaded once is marked ready
immediately on later renders, with no fade, so re-created card markup matches
the previous markup and owners that diff card HTML (Ratings) do not blink.
Lightbox navigation and report preview reads likewise
invalidate old work on replacement or close. Release-note acknowledgement starts
before semantic dialog removal; automatic-open decisions share the storage
serialization boundary and never wait for decorative exit.

The P2 Chromium fixtures (`motionP2DecorationBrowserSmoke.cjs`, `motionP2SurfacesBrowserSmoke.cjs` and
`motionP2ImageAckSmoke.cjs`)
exercise surface lifecycles, image/ack behavior, reduced motion and bounded decoration.
Synthetic timings are regression evidence, not installed-extension frame-rate
or production-network measurements.

Cross-context acknowledgement serialization requires Web Locks. Its fallback
queues operations sharing the same storage object within one JavaScript context;
it does not provide a cross-tab lock in browsers without that API.

## CSS ownership

Each generic visual primitive has one owner:

| Primitive | Owner |
| --- | --- |
| Base tokens and theme roles | `src/shared/styles/tokens.css` and `theme.css` |
| Seasonal decoration and Home season banner | `src/shared/styles/seasonal.css` and `SeasonalThemeService.js` |
| Typefaces | `src/shared/styles/fonts.css` |
| Page frame, section lists, buttons, tabs, segments, chips, choice tiles, switches, sliders, fields, tags, banners, panels, modals, dropdowns, menus, tooltips, popovers, page states | `src/shared/styles/components.css` |
| Filter choices, ranges and discovery panels | `src/shared/components/FilterControls.js` and `src/shared/styles/filter-controls.css` |
| Movie cards | `src/shared/styles/movie-card.css` and `MovieCard.js` |
| Rating dialog (Movie Details, Ratings, the popup) | `src/shared/styles/rating-dialog.css` and `RatingDialog.js` |
| Voice input in a text field (`.dictation`) | `src/shared/styles/rating-dialog.css` and `DictationField.js` |
| Cat trail scene | `src/shared/styles/cat-den.css`, `CatDen.js`, `CatDenArt.js`, `CatPuppet.js` and `CatPeek.js` |
| Awards and nominations (film tab, person page) | `src/shared/styles/awards.css` and `AwardsList.js` |
| Navigation | `src/shared/styles/navigation.css` and `Navigation.js` |
| The answer to a press | `src/shared/services/PressService.js` |
| Icons | `scripts/icon-set/` (drawings) and `src/shared/utils/Icons.js` (generated block) |
| Player geometry and overlays | `src/shared/styles/player.css` |
| Page layout and content variants | The owning page CSS, scoped below its page root |

`components.css` owns the popover surface contract. Variants may set the scoped
`--popover-surface-*` values on the same rendered component, but legacy generic
`--popover-bg`, `--popover-border`, `--popover-radius`, `--popover-shadow`, and
`--popover-backdrop` must not be introduced or reused.

`search.css` belongs to the Search page alone. What other lists share with it is in
`components.css`, `filter-controls.css` and `movie-card.css`.

## Shared component classes

Everything here lives in `components.css` and works on any page that links it. A page gives
these classes a place (grid, margins) and does not repaint them: no page colours, heights
or radii for a `.btn`, a tab or a chip. State is an ARIA attribute, not a class, so the look
and the meaning cannot part.

### Page frame

```html
<main class="page-shell">
  <div class="page-header">
    <div class="page-header__body">
      <a class="page-back" href="…">…Закладки</a>            <!-- only on a nested page -->
      <h1>Оценённые</h1>
      <p class="page-header__sub">128 фильмов и сериалов</p>
    </div>
    <div class="page-header__actions"><button class="btn">…</button></div>
  </div>
  <section>
    <div class="section-header">
      <h2>Новинки</h2><span class="section-header__count">24</span>
      <a class="section-header__link" href="…">Все</a>
    </div>
  </section>
</main>
```

| Class | What it is |
| --- | --- |
| `.page-shell` | The column: 1280px with 24px gutters (16px at 640px and below), 32px above, 96px below, text 14/1.5. `--narrow` keeps its children within 960px for reading and forms, at the left edge of the same column, `--wide` 1440px for admin tables. The numbers are `--page-width*` and `--page-gutter`, for a full-bleed block that has to line up with the column |
| `.page-header` | h1 32/700 (24px on phones), one muted line, actions on the right; a column from 768px down |
| `.section-header` | h2 20/600, the count and `.section-header__link` on the right, an `<a>` or a `<button>` |
| `.sidebar-nav` > `.sidebar-link` | The sections of a long page (Settings, the admin panel): a list beside the content with `.active` on the open one, `.icon` and `.sidebar-link-label` inside. From 768px down it is one row that scrolls sideways; the page scrolls it to the open section |
| `.list-toolbar`, `.result-count` | The row of controls over a list; «Найдено **128**» |

`.page-atmosphere` is a film's own frame, blurred, behind the top of its page (Home and Movie
Details): an empty `<div class="page-atmosphere" aria-hidden="true">` before `.page-shell`,
filled by `Utils.setPageAtmosphere(layer, url)`. A film without a frame has no layer. A page
may lower `--page-atmosphere-opacity` and `--page-atmosphere-height`; text over it still lies
on the page's own colour, so do not raise them. No other page decoration sits behind content.

The navigation bar is `--nav-height` (56px) tall, and `body` leaves that room: write
`top: var(--nav-height)` for anything sticky under it.

### Buttons

| Class | Use |
| --- | --- |
| `.btn` | The ordinary button: transparent with a line, 40px, 14/500. Works on `<button>` and `<a>` |
| `.btn-primary` | The one main action of a block: the page's inverse colour |
| `.btn-ghost` | A quiet action without a line (cancel, reset) |
| `.btn-danger` | Deletes or signs out: a red line and text, never a red fill |
| `.btn-sm` | 32px, in rows, cards and banners |
| `.btn.on-media`, `.btn-primary.on-media` | On a poster or a film frame, the same in both themes. Replaces a page's own white buttons |
| `.icon-btn` | An icon alone, 36px; `--lg` 40px beside fields, `--sm` 32px in dense rows, `--outline` with a line, `.on-media` on a picture, `aria-pressed="true"` when on. Always with an `aria-label` |

`.btn-secondary` (a solid surface), `.btn-outline` (the same as `.btn`), `.btn-accent` and
`.btn-lg` stay for pages not moved over yet; new markup does not use them. A running action
takes `.btn--pending`, see "Component behavior".

A control answers in at least 32px, however small it is drawn. A quiet one without a surface takes
padding and the same negative margin, so nothing around it moves; one that has to look small (the ×
of a chip, a counter) takes an `::after` of `max(100%, 32px)`.

### Choices

| Class | Use and markup |
| --- | --- |
| `.tabs` | Switches the view of a page: `<div class="tabs" role="tablist"><button role="tab" aria-selected="true">Серии <span class="tabs__count">16</span></button>…`, or `<nav class="tabs">` with links and `aria-current="page"`. 44px, an underline under the open one; a long row scrolls, opens with the open tab in view and fades at an edge that has more beyond it; a tab its edge cuts comes into view when it is pressed. A switch that stands in the row without being one of the choices takes `anchor-name: none` and its own line, or the shared one leaves the open tab |
| `.tabs.tabs--boxed` | The same inside a panel: 36px, the open one filled |
| `.segmented` | One of two to five short options: `<div class="segmented" role="group" aria-label="…"><button aria-pressed="true">`, links with `aria-current`, or `<label><input type="radio" …>Текст</label>`. `--fill` shares the width equally, `--scroll` scrolls like `.tabs`. A number inside is `.segmented__count` |
| `.chips` > `.chip` | On/off choices and applied filters, 32px. `<button class="chip" aria-pressed="true">`; a removable one is `<span class="chip">Драма <button class="chip__remove" aria-label="Убрать: Драма">…</button></span>`; `--exclude` is dashed and struck through, pressed or not. A number inside is `.chip__count`. `.chips--scroll` is one row that scrolls sideways up to 640px |
| `.option-tiles` > `.option-tile` | A choice that needs a line of explanation: `<button role="radio" aria-checked="true" class="option-tile"><span class="option-tile__title">…</span>…</button>` in a `role="radiogroup"`, or `<label class="option-tile"><input type="radio">…</label>` around a native radio, like `.segmented`. The chosen one has an outline and a tick |
| `.toggle-switch` | On or off at once: `<label class="toggle-switch"><input type="checkbox" role="switch" aria-label="…"><span class="toggle-slider"></span></label>`, or the two spans without the input inside a `<button role="switch" aria-checked>`. Square, 40×24, on is the inverse. It works from the press, without «Сохранить»; one that was refused goes back and a notice says why. In Settings its whole row can be pressed |
| `.range` | `<input type="range" class="range">` with one value. The page's code sets `--range-fill` ("40%") whenever the value changes. It answers in 32px around a 4px track. Two-ended ranges are `FilterControls.js` |
| `.filter-choice` | The same look for the three-state choices of `FilterControls.js` |

Tabs change what is shown, segments change how (a period, a sort, a layout), chips narrow a
list. Chosen is always the inverse of the page, for tabs the underline.

### Fields

```html
<div class="form-group">
  <label class="form-label" for="name">Название</label>
  <input class="form-input" id="name">
  <p class="form-hint">Видно только вам</p>
</div>
<label class="field-box"><svg data-icon="SEARCH">…</svg><input type="search" aria-label="Поиск"></label>
```

`.form-input` (input, select, textarea) and `.field-box` (a frame with an icon, a unit or an
`.icon-btn--sm` around a bare input) are 40px, `--sm` 32px, with the `--ui-color-border-field`
line that reads at 3:1. `aria-invalid="true"` on the input turns the frame red.

A text with voice input (`.dictation`, built by `DictationField.js` around a textarea) is one frame
around the text and a row under it: a line of state on the left, one ghost button at most, and the
microphone (`.icon-btn--sm`) in the corner, so words never run under it. While it records, the
microphone is a filled square with a ring going out from it (`aria-pressed="true"`). The field grows
with its text up to half of the window; a problem too long for the row stands above its button.

`.sr-only` is text for screen readers alone: a hidden label, a column's name, the page's h1. A
box that scrolls sideways around it needs `position: relative`, or the text widens the page.

`hidden` hides whatever `display` a class sets (one rule in `common.css`), so a component needs no
`[hidden]` rule of its own. A part that keeps its room while hidden sets `display` with
`!important` and `visibility: hidden`.

`.holds-place` is for a part that comes with the data: it takes its room from the first frame and
is not seen or read out until the class goes. Draw the part once with empty values of the same
height, then take the class off together with the real ones. An empty `.page-header__sub` keeps
its line by itself.

### Surfaces and messages

| Class | Use |
| --- | --- |
| `.panel`, `.panel-title` | A section on its own surface: radius 16, padding 24; its title is 16/600 |
| `.card` | A smaller box: radius 12, padding 16 |
| `.icon-well` | A 40px square behind an icon |
| `.tag` | A word about the thing beside it, 22px, never clickable. `--success`, `--warning`, `--danger` for a state the word itself names, `--outline` for a quieter one, `--live` for what is on air now |
| `.source-badge--kp`, `--imdb` | `<i class="source-badge source-badge--kp">КП</i> 8.4`. As plain text the source's colour is `--ui-source-kp-text` / `--ui-source-imdb-text` |
| `.banner` | `.banner__icon`, `.banner__body` > `.banner__title` + `.banner__text`, `.banner__actions` with `.btn-sm`. `--danger` for a failure, `--warning` when something is off but nothing is lost (only the icon is coloured), `--promo` for an invitation with an `.icon-well`, `--list` for the line beside a list that was not refreshed (`--warning`, over it) or continued (`--danger`, under it): `Utils.retryBanner()` makes it |
| `.empty-state`, `.error-state` | Nothing here / it failed: a dashed frame, see "Component behavior"; `.empty-state--sm` inside a panel, buttons in `.empty-state-actions` |
| `.guest` | A page that needs an account, seen by a guest: `Utils.guestHtml(key, outline)`, see "Component behavior" |
| `.fold` | A long text (a biography): `Utils.foldHtml(html)` shows its first `--fold-lines` lines and «Читать полностью»; the page calls `Utils.fitFolds()` once the text stands on it. A text that hides two lines or fewer stays whole |
| `.modal-overlay` > `.modal` | `.modal-header` (`.modal-title`, `.modal-close`), `.modal-body`, `.modal-footer`. Up to 90% of the window (480px for a confirmation), radius 16, the scrim does not blur. A new one is `<dialog class="modal">` with the same parts, see "Motion" |
| `.popover-surface` with `.menu-item` | Menus: radius 12, padding 6, rows of 36px with an 18px icon; `.delete-item` is red. A menu is `popover="auto"` anchored to its button: the browser closes it by a press elsewhere and by Escape and returns the focus. Give it `position-try-fallbacks` for a narrow and for a low window (Chrome uses the first five) and look at it at 390px |

### A card that is one link

```html
<article class="…" style="position: relative">
  <div class="card-media"><img …><button class="btn on-media btn-sm">Продолжить</button></div>
  <a class="card-link" href="…">Название</a>
</article>
```

`.card-link` is stretched over the whole card; `.card-media` lies above it and lets clicks
through everywhere but on its buttons. Keep both: a poster that rises on hover becomes a
layer of its own, and without `.card-media` its buttons end up under the link and open the
film. `MovieCard` follows the same rule by itself; a row that scrolls sideways gives its
cards `--mc-lift: 0px`.

### What the classes replace

| On a page | Use |
| --- | --- |
| White or glass buttons over the hero | `.btn.on-media`, `.btn-primary.on-media` |
| Own tab rows | `.tabs` / `.tabs--boxed` |
| Own segmented switches | `.segmented` |
| Pills and filter tags | `.chip`, `.tag` |
| Square icon buttons (36–44px) | `.icon-btn` |
| Own switches, sliders, choice tiles, `…-visually-hidden` | `.toggle-switch`, `.range`, `.option-tile`, `.sr-only` |
| Colours by `data-tone` or a status class on a tag | `.tag--success`, `--warning`, `--danger` |
| `:active` transforms, buttons that swell, a moving mark of its own | nothing: `PressService.js` and the mark of `.tabs`, `.segmented` |
| Own notices, «Удалить?» before a thing that can be put back | `Utils.showToast` with «Отменить» |
| Page wrappers with their own `max-width` and glass | `.page-shell`, `.panel` |
| Own page titles | `.page-header`, `.section-header` |

## Component behavior

- Use neutral solid or grayscale surfaces; avoid hue-based gradients and glows.
- Keep borders, shadows, radius, spacing, and motion consistent across pages.
- Use `:focus-visible` with a visible neutral focus treatment; never remove focus
  outlines globally without a replacement.
- A button whose action is running stays the same size and swaps its label for a
  spinner with `.btn--pending`, alongside `disabled` and `aria-busy`. The spinner
  waits 150ms, so a quick action does not flash it. `Utils.whilePending(button, work)` does
  all of it and gives the focus back. In a list the pressed button is only `aria-busy`:
  a disabled one loses the focus.
- A list that still shows the last choice while the new one loads is `.refreshable` with
  `aria-busy="true"`: it dims after 150ms, so a quick answer never blinks. A long list
  draws the rows of the window first and the rest after `nextPicture()` (`repaint.js`).
- Keep provider badges and game visuals small and bounded by their content area.
- Awards are neutral too: every ceremony has an outline emblem in the text colour
  (a statuette for the Oscar, a globe, a mask for BAFTA, a laurel for festivals, a
  trophy for the rest), and a win differs from a nomination by its word, a filled
  rather than outlined trophy and a heavier weight, not by gold.
- Use explicit modifier classes for intentional variants instead of overriding a
  generic class from a page stylesheet.
- Page states have one look everywhere, owned by `components.css`. Empty results
  use `.empty-state` with `.empty-state-icon`, `-title`, `-text`; a failed load
  uses `.error-state` with the same parts (`.error-state-*`, or the older
  `.error-icon` / `.error-title` / `.error-text` / `.error-message` names). Both
  are a dashed frame with a 48px icon well, a 16px title and a line of up to 420px; the
  error's icon is its only red part. A
  single action is `.btn.btn-primary` plus `.empty-state-btn` / `.error-state-btn`;
  several go in `.empty-state-actions` / `.error-actions`. Content that is loading shows
  skeletons of its own shape (film cards: `MovieCard.skeletons`); a page or a window with nothing to outline yet uses `.app-loader` (`common.css`) with a
  size modifier (`--page`, `--section`, `--compact`, `--inline`). Page stylesheets
  do not restyle these classes; only the popup has a compact variant under
  `.popup-page`. The card of a whole page (it failed, or a guest has to sign in) is
  drawn by `Utils.createPageStateManager`, never by the page's own markup, and never as
  a dialog over an empty page. A guest does not meet a dashed frame: `Utils.guestHtml(key,
  outline)` shows a still outline of the page itself (`cards`, `rows`, `film`,
  `profile`), fading downwards, behind a card that looks like the sign-in window it opens
  and says what an account gives here, with «Войти» and «Создать аккаунт». Any button with
  `data-sign-in="login"` or `"register"` opens the window on that view.
- Keep dark/light hierarchy equivalent: the same element must remain primary,
  secondary, muted, interactive, or disabled in both modes.
- Text must not inherit a decorative or legacy accent token. Ordinary secondary
  and muted text must meet at least 4.5:1 contrast; disabled controls retain
  readable text and communicate their state through interaction and structure,
  not a low-opacity label alone.

## Review checklist

Before completing UI work, verify:

- [ ] The change uses an existing semantic `--ui-*` token or adds a reviewed role
      to the canonical token owner.
- [ ] No unapproved color literal was added to HTML, JavaScript, inline styles,
      SVG, or page CSS.
- [ ] Any exception is listed above and is limited to content, brand, game, or
      essential semantic feedback.
- [ ] The component has one CSS owner and no duplicate generic token definitions.
- [ ] Dark and light themes preserve the same hierarchy and interaction states.
- [ ] Success/warning/danger/active states include a non-color cue.
- [ ] Desktop and narrow layouts were checked for contrast, focus, overflow, and
      visual alignment.
- [ ] Relevant build, lint, contract tests, and visual checks were run.

The automated guard is `npm run test:visual-design`. It classifies every source
stylesheet, checks canonical theme contrast, blocks the retired blue/cyan/purple
palette in migrated UI chrome, and rejects legacy generic popover tokens. Add a
new stylesheet to that classification before it can ship; do not create a
page-specific palette exception to bypass the test.

## Current migration note

The first migration slice neutralized the canonical theme/shared foundations and
the primary Home and Catalog chrome. The next slice extended that contract to
MovieDetails, Player, Profile, Search, Admin, Ratings, Watchlist, MovieCard,
PersonDetails, Random, Collection, Popup, and external watchlist affordances.
Remaining chromatic styles are limited to documented semantic, provider-brand,
and game/content exceptions, plus a few legacy surfaces still queued for review.
New work must follow this contract and must not expand those palettes. Existing
exceptions should be reduced during the visual migration rather than copied into
new components.
