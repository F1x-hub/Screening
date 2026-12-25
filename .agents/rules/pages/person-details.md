# Pages: Person Details

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- IDs are provider-namespaced (`tmdb:{id}`, `kp:{id}`); bare numeric IDs are rejected, and the
  route's provider is authoritative. The one cross-provider step is Kinopoisk enrichment of a TMDB
  person: found by a Cyrillic alias and accepted only with the same birthday
  (`PersonDetailsService.matchKinopoiskPerson`); awards are requested only after that match.
- Without that match, TMDB→KP title mapping needs title and year (±1); a title alone decides only
  when one side has no year, and a film never matches a series. Filmography mapping never enters
  the unmapped queue.
- Kinopoisk's person API lists films without poster, year, type and votes. `PersonDetailsService`
  reads them with `KinopoiskService.getFilmCardsByIds` (one request per 250) before the first
  render, waiting 2.5 s at most; `_meta.filmDetailsVersion` marks a healed DTO. Titles past 250 are
  read only when the user opens their role. Film pages are the fallback when the batch fails.
- A title's bookmark is read when its card's menu opens, never for the whole filmography.
- A film without a poster has `gallery.posters.vertical: null` in its page state while
  `img.film-poster` shows a shared picture: the state decides.
- Sort key `personFilmographySortV1`; every person has the same five orders. `syncCards` updates
  cards in place: `replaceChildren` would insert every card again.
- The first role tab: TMDB's department, else the role with the votes of the Known For titles
  (`getRoleByKnownForVotes`: 70 % counts as equal, uncredited parts are excluded), else profession.
- The biography stands in the head of the page as the shared folded text (`Utils.foldHtml`,
  `fitFolds` after `showContent`). `professions` of the DTO are Russian words whatever the language:
  `professionLabel` finds their key in `person_details.jobs`, so a new one needs a key in both
  languages.
- An answer without a single title is never kept (`PersonDetailsService._writeCache`): it is half an
  answer more often than the truth.
- Facts are decoded once in the data (`_meta.factsVersion`) and escaped on output; the page never
  decodes them again.
- `CharacterNameTranslator` uses Chrome's Translator API in the Russian interface only. A
  `downloadable` model starts on a later `click` or `keyup`, because starting the download needs
  and consumes user activation.
- Awards (`AwardsParsingService`, `AwardsList`): a category link counts only inside its own
  ceremony, and the ceremony page (about 2 MB) loads only when its card scrolls into view.
