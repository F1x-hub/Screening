const assert = require("node:assert/strict");
const { runBoxOfficeHistory, withSum } = require("../boxOfficeHistory");
const { createMemoryFirestore } = require("./helpers/memoryFirestore.cjs");

const at = day => Date.parse(`${day}T12:00:00Z`);

/** TMDB with these films: id → { revenue, release_date }, or null for a page that fails. */
function tmdb(films, { listFails = false } = {}) {
  const asked = [];
  const request = async (path, params) => {
    asked.push({ path, params });
    if (path === "/discover/movie") {
      if (listFails) return { ok: false, status: 500, data: null };
      return { ok: true, status: 200, data: { results: params.page === 1 ? Object.keys(films).map(id => ({ id: Number(id) })) : [] } };
    }
    const film = films[path.split("/").at(-1)];
    return film ? { ok: true, status: 200, data: film } : { ok: false, status: 500, data: null };
  };
  return Object.assign(request, { asked });
}

(async () => {
  // A day has one sum, an unchanged sum adds no day, a lower one takes the mistakes away.
  const first = withSum(undefined, "2026-12-16", "2026-12-29", 100);
  assert.deepEqual(first, { releaseDate: "2026-12-16", dates: ["2026-12-29"], sums: [100] });
  assert.deepEqual(withSum(first, "2026-12-16", "2026-12-30", 100), first);
  assert.deepEqual(withSum(first, "2026-12-16", "2026-12-29", 120).sums, [120], "the last sum of the day");
  const grown = withSum(first, "2026-12-16", "2026-12-30", 150);
  assert.deepEqual([grown.dates, grown.sums], [["2026-12-29", "2026-12-30"], [100, 150]]);
  assert.deepEqual(withSum(grown, "2026-12-16", "2026-12-31", 110), { releaseDate: "2026-12-16", dates: ["2026-12-29", "2026-12-31"], sums: [100, 110] });

  const db = createMemoryFirestore();
  const film = (revenue, release_date = "2026-12-16") => ({ revenue, release_date });
  const request = tmdb({ 1: film(100), 2: film(40, "2026-11-05"), 3: film(0) });
  assert.deepEqual(await runBoxOfficeHistory({ db, request, now: at("2026-12-29") }), { films: 2, read: 2, failed: 1 });
  assert.equal(request.asked[0].params["primary_release_date.gte"], "2026-10-30");
  assert.equal(request.asked[0].params["primary_release_date.lte"], "2026-12-29");
  assert.deepEqual(db.read("boxOffice/history"), {
    since: "2026-12-29", updatedAtMs: at("2026-12-29"),
    films: {
      1: { releaseDate: "2026-12-16", dates: ["2026-12-29"], sums: [100] },
      2: { releaseDate: "2026-11-05", dates: ["2026-12-29"], sums: [40] },
    },
  });

  // A film's failed page keeps its notes; a film out of the window goes; the first day stays.
  await runBoxOfficeHistory({ db, request: tmdb({ 1: null, 4: film(7, "2027-01-02") }), now: at("2027-01-05") });
  const later = db.read("boxOffice/history");
  assert.equal(later.since, "2026-12-29");
  assert.deepEqual(Object.keys(later.films), ["1", "4"]);
  assert.deepEqual(later.films[1].sums, [100]);

  // Without the list, or without a single sum, nothing is written.
  const writes = db.counters.writes;
  await assert.rejects(runBoxOfficeHistory({ db, request: tmdb({ 1: film(1) }, { listFails: true }), now: at("2027-01-06") }), /LIST_FAILED/);
  await assert.rejects(runBoxOfficeHistory({ db, request: tmdb({ 1: null }), now: at("2027-01-06") }), /NO_SUMS/);
  assert.equal(db.counters.writes, writes);

  console.log("Box office history tests passed");
})().catch(error => { console.error(error); process.exit(1); });
