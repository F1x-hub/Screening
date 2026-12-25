# Pages: Random and marathons

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- Random: the personal pool is device-local (`RandomPoolService`); a film taken out offers «Отменить»
  (`restoreMovie`, at its old place). Rows of the pool, of the marathon and of its history are links; a
  row whose change is being saved is `aria-busy`, and the focus goes to the same control of the next
  row. The page shows its own changes of the marathon before the server's list has them
  (`_marathonPendingAdds`, `_marathonPendingRemovals`). The marathon round is Firestore
  `randomMarathons/current`, with admin actions in transactions; the function's `normalizePoster`
  matches the page's `PosterUrl` (`tests/randomMarathonFunction.test.cjs`).
- Marathon history (`shared/utils/marathonHistory.js`) is counted on the client: items of every round
  stay in `randomMarathons/current/items`, while the round document is overwritten. Finished rounds are
  immutable (the function refuses older rounds), so `loadMarathonItems` keeps them in
  `profile_cache_marathon_items` and reads `roundId >=` the latest seen, in full once a day. «watched» on an
  item is the admin's mark for the company; that a person watched a film is their own rating from
  `selectedAt` to a week after `resolvedAt`. A film's score averages that round's bringers and those
  raters; one rated only by its own bringer says nothing about the company (`ratedByOthers`). Never show `userName` stored with a rating there: it can be the account's real name.
- Random filters: included genres and countries combine with OR. The API answers 400 to a type it
  does not know (`tv-show` among them). `_toRequestFilters` drops the upper vote bound at the last
  stop. The votes slider is `RangeControl` with `stops`; the hidden native pair keeps real values.
  The panel's action bar is sticky: an ancestor with `overflow: hidden` (`body` included) unsticks it.
- Random modes: Pick, Pool and Marathon are tab panels on one page, not dialogs; only the wheel is a
  modal (`_activeModalId` is the wheel or nothing). The hash (`#pick|#pool|#marathon`) wins over
  `localStorage['random_page_mode']`. `R` rolls only in Pick. The Marathon render mirrors the server:
  each movie is its own spin among `queued` items, so the list groups states and never numbers an
  order; action buttons live in the panel (`#randomPanelMarathon [data-marathon-action]`).
- The Pick result is `MovieCard.createCompactDetail`, dressed by `_dressResultCard` (a panel, shared
  buttons, source badges, sentence-case labels); `random.css` styles its `.cmc-*` parts. The wheel's
  hidden action row keeps its height, so the wheel does not jump when it stops.
