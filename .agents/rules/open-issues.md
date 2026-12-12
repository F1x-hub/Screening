# Open issues

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- `docs/TASKS.md` tracks open work; remove an entry when it is done.
- The updater is Windows-only, and the first install still needs Developer Mode and one Load
  unpacked. Native Host end-to-end acceptance, multi-profile path mapping and the signing secret
  setup remain deployment work.
- Watch rooms are staging-only: multi-profile acceptance with native providers (owner
  play/pause/seek, viewer correction) is still needed before production.
- The Numbers relies on manually verified mappings and a small local HTML cache; it is not a
  licensed OpusData feed.
- Adding a Jackett tracker still needs Jackett's own administration; Settings only configures or
  deletes existing ones. Arbitrary unprepared seeking in a downloading torrent is unsupported.
- Legacy scalar reaction fields stay readable until a separately reviewed minimum-client-version
  migration.
