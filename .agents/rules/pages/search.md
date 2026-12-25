# Pages: Search

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- A first page without genres and countries is drawn from Kinopoisk's own answer (`cardsFirst`): a
  title, year, poster and score. The whole films of that answer (`wholeFilms`) complete the cards in
  place (`MovieCard.complete`, genres above all), remove from the queue what the API does not know and
  are what a press on a card stores (`wholeMovie` of `MovieCardActions`). Cards never wait for the
  personal marks or for the sign-in this browser keeps (`mayStart`), and a guest's answer clears
  the list.
- Without a query `showStart` puts back the invitation of the markup with the last five searches as
  chips (`showEarlierSearches`). The page takes the focus into the field only when nothing else has it,
  and its own focus does not open the list under the field: a press, a letter or the person's focus does.
  With a query the grid is filled at once with `MovieCard.skeletons` under `aria-busy`.
- One list is one `searchGeneration` with one `AbortController`: `startList` ends the last one, and
  whatever comes after an `await` checks the generation first. A failure keeps its cards or takes
  the place of the loader (`page.showError`), and is never shown as an empty list.
- What was found is kept for «Назад» under the key in `history.state` (`keepFound`, `showFound`),
  short cards included: those are completed after the return.
- Kinopoisk search accepts only a title and years: genres, countries and exclusions filter the
  titles already loaded, so the counter under filters counts those. Year bounds start empty.
- Viewer-facing searches pass results through `KinopoiskService.withoutEmptyRecords`; ID mapping and
  Admin use `searchMovies` as it is, because they must see every record.
