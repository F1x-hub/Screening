/**
 * «Кто идёт быстрее» on the «Прокат» page: how the worldwide grosses of new films grow.
 *
 * TMDB keeps one sum per film and no history, so this job writes the sums down as they change:
 *   boxOffice/history { since, updatedAtMs, films: { [tmdbId]: { releaseDate, dates: [], sums: [] } } }
 * `since` is the day the notes began; what a film took before it is unknown. A day has one
 * sum, the last seen. A sum that has not changed adds nothing: TMDB's users enter the sums, so a
 * standing one means nobody has updated it, not that the film has stopped.
 * The client side: BoxOfficeService.getHistory.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
// The page's own window and votes (BoxOfficeService.NOW_DAYS, MIN_VOTES).
const NOW_DAYS = 60;
const MIN_VOTES = 3;
// The page shows 20 films; the next 20 are noted too, so one that climbs up has its past.
const PAGES = 2;

const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

/** A film's notes with today's sum in them. */
function withSum(film, releaseDate, date, sum) {
  const points = (film?.dates || []).map((day, index) => [day, film.sums[index]])
    // A sum lower than an earlier one is a correction: the higher ones were mistakes.
    .filter(([day, value]) => day !== date && value <= sum);
  if (points.at(-1)?.[1] !== sum) points.push([date, sum]);
  return { releaseDate, dates: points.map(point => point[0]), sums: points.map(point => point[1]) };
}

/** One run. `request(path, params)` is the TMDB client of newsTmdb.js. */
async function runBoxOfficeHistory({ db, request, now = Date.now() }) {
  const today = isoDay(now);
  const from = isoDay(now - NOW_DAYS * DAY_MS);
  const lists = await Promise.all(Array.from({ length: PAGES }, (_, index) => request("/discover/movie", {
    "primary_release_date.gte": from,
    "primary_release_date.lte": today,
    "vote_count.gte": MIN_VOTES,
    sort_by: "revenue.desc",
    include_adult: "false",
    page: index + 1,
  })));
  // Without the list nothing is known to be over, so the notes stay as they are.
  if (lists.some(list => !list.ok)) throw new Error("BOX_OFFICE_LIST_FAILED");
  const ids = [...new Set(lists.flatMap(list => list.data?.results || []).map(film => film.id))];
  const pages = await Promise.all(ids.map(id => request(`/movie/${id}`, { language: "en-US" })));

  const ref = db.collection("boxOffice").doc("history");
  const kept = (await ref.get()).data() || {};
  // A film out of the window is dropped; one whose page failed keeps its notes.
  const films = Object.fromEntries(Object.entries(kept.films || {}).filter(([, film]) => film.releaseDate >= from));
  let read = 0;
  pages.forEach((page, index) => {
    const sum = Number(page.data?.revenue) || 0;
    if (!page.ok || !sum || !page.data.release_date) return;
    read += 1;
    films[ids[index]] = withSum(films[ids[index]], page.data.release_date, today, sum);
  });
  if (!read) throw new Error("BOX_OFFICE_NO_SUMS");
  await ref.set({ since: kept.since || today, updatedAtMs: now, films });
  return { films: Object.keys(films).length, read, failed: ids.length - read };
}

module.exports = { runBoxOfficeHistory, withSum };
