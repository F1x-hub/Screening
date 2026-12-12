# Pages: Search

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- The order is parser, then order, then filter, then chunk, and cards are appended only when
  complete. No per-card Firestore read or personal hydration happens before
  `resultsGrid.appendChild(fragment)`, and every later patch checks the search generation. The
  accessible loader holds the grid until cards, an empty state or an error take over. `traceId`
  stays separate from `requestKey`, the cache identity.
- Kinopoisk search accepts only a title and years: genres, countries and exclusions filter the
  titles already loaded, so the counter under filters counts those. Year bounds start empty.
- Viewer-facing searches pass results through `KinopoiskService.withoutEmptyRecords`; ID mapping and
  Admin use `searchMovies` as it is, because they must see every record.
