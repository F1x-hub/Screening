# Live channel and watch rooms

> Part of the subsystem reference. The index, the project layout and the cross-cutting rules
> are in `.agents/rules/agent.md`.

- **Live channel** (`CinemaChannelService`, `LiveSchedulePlanner`, `LiveStandby`,
  `LiveProgramme`): scheduled entries reserve `[startedAt, endsAt)`, and `playbackStartedAt` is a
  separate seek clock, never a grid boundary. Occupancy edits use a fresh bounded query and the
  `settings/cinemaScheduleState.revision` guard, so a stale edit is rejected. Admin pause, resume
  and seek are published only after a typed press on the player's own controls, and every other
  media move is pulled back; viewers have no playback control. A catalogue length never ends a
  fixed slot early (`lengthIsExact`); the first admin player on air stores the real file length
  once (`movie.durationMeasured`) and extends the slot only when the file is longer. Personal
  progress never picks a broadcast episode, and the player locks the broadcast selection. With nothing
  on air `LiveStandby` says once what comes and when, in words and in the viewer's own time; the strip
  `#liveProgramme` hides while it has nothing to show, the button beside the heading stays. The circles
  and scales behind the text are the approved standby picture. Run `npm run test:live-planner`.
- **Watch rooms** (staging): the `watchRoomsStaging` function uses server-only
  `watchRoomsStaging*` collections and the isolated `watchrooms-staging` RTDB, whose public URL
  `FirebaseManager` owns; RTDB rules, not URL secrecy, guard access. Roles are server-owned. The
  owner and controllers publish play, pause, seek and the series selection, while tracks,
  subtitles, quality, volume and speed stay local. `effectiveAtMs` is estimated server time, and
  drift is corrected by seeking only. Presence is per tab (`presenceV2/{uid}/{connectionId}` with
  `onDisconnect`); a transient disconnect never calls `join`, and terminal `409`s are not retried.
  The client checks the invite's film and sends only the server part of the code.
  `WatchRoomStagingController` waits up to 10 s for auth and calls `globalThis.setTimeout` and
  `clearTimeout` as window methods, never as unbound callbacks. Its texts are `player.room_*` keys:
  a code becomes words in `watchRoomErrorMessage(code, status)`, technical causes go to the trace. RTDB
  reports codes in capitals (`PERMISSION_DENIED`), so compare them without case. «Участник» as a stored
  name is data (`NAMELESS_MEMBER`), not a text.
