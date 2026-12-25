# Card ratings

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `movie_card_ratings_v4` (cap 1000) is the shared card-rating cache. `kp:<id>` is the canonical
  record for Home, Catalog, Movie Details and Ratings, and the newer of it and a `tmdb:` alias
  wins. A pending record carries no `imdbCheckVersion`, so `ProviderRatingsBackfill` does not take
  it for a real "no IMDb" answer. Parallel writes share a Web Lock.
- Sources run cheapest first: Kinopoisk GraphQL, then one `imdbRatings` call for every pending
  card, then the hidden KP movie page only for what is still missing. Cached ratings paint as
  soon as a card is observed, fetching starts near the viewport, and each card takes its answer
  without waiting for the others. `MovieRatingsEnrichmentService` cancels work for cards that
  leave the viewport, and its scheduler stays the only place that deduplicates physical
  requests. Leaving a page sends one `KINOPOISK_OFFSCREEN_CANCEL_SESSION`.
- A title without a known Kinopoisk ID is searched on its own, at most `maxTitleSearches` (6) at a
  time and the cards on screen first; a search longer than `titlePlaceMs` (1.5 s) gives up its place,
  and no hidden page is loaded for a card that left meanwhile (`isWanted`). Never wait for a group
  of titles: one that Kinopoisk does not know takes up to 10 s. A write of the cache merges the live
  copy at that moment. `localStorage['movielist:debug-ratings'] = '1'` prints the tracing.
- The viewer's own scores: a page calls `MovieCard.showOwnScores(...roots)` once (Home, Search,
  Studio). It marks the cards inside, those drawn later and those that learn their `data-movie-id`
  later, from the kept ratings first; the score stays in `data-user-rating`, so redrawn badges keep
  it. A page with its own cards takes `RatingService.followScores`. Never ask scores film by film.
- Provider ratings print one decimal (`MovieCard.formatProviderRating`) and keep their badge place
  in every state; a person's score is never shown as one. Only Movie Details calls
  `RatingsRefreshService`.
- `kpState: 'forming'`: a known KP ID with votes (`votes.kp`) and no rating yet. The card shows
  «КП» with a clock and the vote count in the tooltip, Movie Details «Формируется»; it is a
  negative record, so it is asked again. «—» stays for no KP title or no votes.
- A TMDB card's `tmdb:` record is dropped (`HomeMovieNavigationService.forgetCardRatings`) when a
  person picks its title (always) or the film page resolves it (only without a KP rating), so
  Home asks again instead of keeping «КП —» until expiry. A pick is `userChosen` and passes the
  enrichment identity check without the TMDB title/year match.
