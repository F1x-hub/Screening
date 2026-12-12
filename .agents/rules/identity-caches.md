# Identity, caches and aggregation

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `IdMappingService` keeps TMDB `movie:` and `tv:` namespaces apart; title heuristics never produce
  IDs, and quota or API errors never write negatives. Reverse lookups (`kp:{mediaType}:{id}`)
  trust only `VERIFIED` mappings: exact TMDB external IDs, admin verification, verified provider
  exceptions or verified context. Their negatives carry `{ attemptedAt, retryAfter }` (legacy ones
  without it are stale) and `metadataRecoveryVersion` (currently 4); `forceRefresh` bypasses them.
  Canonical Movie Details URLs never require a TMDB ID.
- Admin-verified mappings live in Firestore `tmdbKinopoiskMappings`, with
  `tmdbKinopoiskReverseIndex` as the transactional uniqueness lock; local storage is a derived
  cache. A curated override needs a completed provider lookup and a check of the canonical KP
  document, never a title match. Known exceptions: KP `1309570` → `movie:634649`, used only after
  the real external-ID lookup comes back empty; the Raimi trilogy (TMDB 557/558/559 → KP
  838/2898/82441), which wins over conflicting shared mappings.
- Kinopoisk's `externalId.tmdb` is not unique and can be wrong: an obscure record may carry a
  famous film's ID. Among candidates `_pickExternalIdCandidate` takes the most voted, a record with
  few KP votes is accepted only after TMDB's IMDb ID, and automatic `exact_external_*` mappings are
  rechecked in the background 30 days after `checkedAt` (a failed or empty answer changes nothing;
  manual and shared ones are never rechecked). A cache that stores its own KP IDs reads
  `getKnownKinopoiskIds()` so that corrections reach it. Movie Details leaves a record that borrowed
  a famous title through `findSupersedingKinopoiskId()`, before anything else loads for it.
- `MediaAggregatorService` builds the `UnifiedMovieDTO` with `kinopoiskId > 0` as the root
  identity. Identity status (`VERIFIED`/`UNVERIFIED`), metadata quality and field provenance
  (`_meta.fieldSources`) stay separate, and so do provider ratings (`rating.kp`, `rating.imdb`,
  `rating.tmdb`): a badge never shows TMDB as KP.
- Cached DTOs heal through schema markers (`logoSelectionVersion`, `relationsSchemaVersion`,
  `castSchemaVersion` and the like): an older DTO is aggregated again once, a newer one is left
  alone so clients sharing the Firestore cache do not rewrite each other. Raise the marker when
  the shape changes. A KP-only DTO is not a warm cache while TMDB is configured. Relation arrays
  and their flags never go into shared writes. A TMDB-only DTO stays `UNVERIFIED` and
  `localOnly`, carries `provenance: 'synthetic-tmdb-only'` and never replaces another record.
- `clearMovieCache=1` on a Movie Details route clears only that film's local metadata and reverse
  mapping, never community documents or the whole mapping cache.
