const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { rebuildSeriesEpisodeStats } = require("./seriesEpisodeAggregation");
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret, defineString } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { getDatabaseWithUrl } = require("firebase-admin/database");
const { createKinopoiskProxyHandler } = require("./kinopoiskProxy");
const { getFirestoreUsage } = require("./firestoreUsage");
const { createAdminAuthVerifier, setAdminCors } = require("./adminAuth");
const { createProviderKeyVault } = require("./providerKeyVault");
const { createIdentityAiJudge, createIdentityAiJudgeHandler } = require("./identityAiJudge");
const { createProviderKeyPool } = require("./providerKeyPool");
const { createTmdbProxyHandler } = require("./tmdbProxy");
const { createTmdbImageProxyHandler } = require("./tmdbImageProxy");
const { createSpotifyTokenHandler } = require("./spotifyToken");
const { createScreeningAnnounceHandler } = require("./screeningAnnounce");
const { createImdbRatingsHandler } = require("./imdbRatingsProxy");
const {
  createProviderKeyManagementHandler,
  createProviderKeyManagementService,
} = require("./providerKeyManagement");
const { createWatchRoomService } = require("./watchRoomService");
const { createWatchRoomsStagingHandler } = require("./watchRoomsStaging");
const { createExpiredWatchRoomCleanup } = require("./watchRoomCleanup");
const { createRandomMarathonHandler } = require("./randomMarathon");
const { createBattleshipHandler } = require("./battleship");
const { createChessHandler } = require("./chess");
const { createTvLoginHandlers } = require("./tvLogin");
const { createZalpHandler } = require("./zalp");
const {
  buildMovieRatingProjection,
  isAggregateRelevantRatingChange,
} = require("./ratingAggregation");
const { scanRatingProjectionIntegrity } = require("./ratingIntegrityService");
const { createReactionNotifier } = require("./reactionNotifications");
const { achievementStatsDelta, rebuildStats, statsUpdate } = require("./achievementStats");
const { runNewsCollector } = require("./newsCollector");
const { createTmdbClient } = require("./newsTmdb");
const { createNewsDigester } = require("./newsDigest");
const { runYearAudience } = require("./yearReviewAudience");
const { runBoxOfficeHistory } = require("./boxOfficeHistory");

const app = initializeApp();
const db = getFirestore(app);
const TMDB_API_TOKEN = defineSecret("TMDB_API_TOKEN");
const KINOPOISK_API_KEYS = defineSecret("KINOPOISK_API_KEYS");
const SPOTIFY_CLIENT_ID = defineSecret("SPOTIFY_CLIENT_ID");
const SPOTIFY_CLIENT_SECRET = defineSecret("SPOTIFY_CLIENT_SECRET");
const ANNOUNCE_BOT_SECRET = defineSecret("ANNOUNCE_BOT_SECRET");
const WATCH_ROOM_STAGING_DATABASE_URL = defineString("WATCH_ROOM_STAGING_DATABASE_URL");
const RATING_INTEGRITY_AUTO_REPAIR = defineString("RATING_INTEGRITY_AUTO_REPAIR", {
  default: "false",
});
// Russian headlines and retellings in «Новости», paid from the DeepSeek balance: off until the owner
// sets it to "true".
const NEWS_AI_DIGEST = defineString("NEWS_AI_DIGEST", { default: "false" });
const verifyAdminRequest = createAdminAuthVerifier({ auth: getAuth(), db });
const notifyReactionOwner = createReactionNotifier({ db });
let providerKeyManagementHandler = null;
const providerKeyPools = new Map();
let newsTmdbKeyPool = null;
let newsDigester = null;
const DEFAULT_COMMENT_REACTION_TYPES = [
  "like",
  "love",
  "laugh",
  "wow",
  "sad",
  "fire",
  "clap",
  "rocket",
  "party",
  "thinking",
  "eyes",
  "hundred",
];

/**
 * Active reaction types plus the catalog definitions (emoji, image, label)
 * from one read of the shared config document.
 */
async function getCommentReactionCatalog() {
  try {
    const snapshot = await db.collection("settings").doc("commentReactions").get();
    const data = snapshot.exists ? snapshot.data() || {} : {};
    const definitions = Array.isArray(data.reactions) ? data.reactions : [];
    const configuredTypes = data.reactionTypes;
    if (Array.isArray(configuredTypes) && configuredTypes.length > 0) {
      const types = [...new Set(configuredTypes
        .map((type) => String(type ?? "").trim().toLowerCase())
        .filter((type) => /^[a-z0-9](?:[a-z0-9_-]{0,47})$/.test(type))
      )].slice(0, 24);
      if (types.length > 0) return { types, definitions };
    }
    return { types: DEFAULT_COMMENT_REACTION_TYPES, definitions };
  } catch (error) {
    console.warn("[CommentReactions] Failed to load shared config; using defaults:", error.message);
  }
  return { types: DEFAULT_COMMENT_REACTION_TYPES, definitions: [] };
}

function getProviderKeyPool(provider = "kinopoisk") {
  if (!providerKeyPools.has(provider)) {
    providerKeyPools.set(provider, createProviderKeyPool({
      db,
      vault: createProviderKeyVault(),
      provider,
    }));
  }
  return providerKeyPools.get(provider);
}

function getWatchRoomStagingDatabase() {
  const url = WATCH_ROOM_STAGING_DATABASE_URL.value();
  if (!/^https:\/\/[a-z0-9-]+\.firebaseio\.com$/i.test(url || "")) {
    throw new Error("Watch-room staging database URL is invalid");
  }
  return getDatabaseWithUrl(url, app);
}

exports.kinopoiskProxy = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 60,
    memory: "256MiB",
    secrets: [KINOPOISK_API_KEYS],
  },
  createKinopoiskProxyHandler({
    getSecretValue: () => KINOPOISK_API_KEYS.value(),
    verifyIdToken: (idToken) => getAuth().verifyIdToken(idToken),
    keyPool: {
      getActiveKeys: () => getProviderKeyPool("kinopoisk").getActiveKeys(),
      reportOutcome: (outcome) => getProviderKeyPool("kinopoisk").reportOutcome(outcome),
    },
  })
);

/**
 * Read Firestore free-tier usage through Cloud Monitoring for the admin panel.
 * Usage data is intentionally not persisted in Firestore. The admin check still
 * performs one normal user-document read per request.
 */
exports.firestoreUsage = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (req, res) => {
    if (!setAdminCors(req, res)) {
      res.status(403).json({ error: "Origin is not allowed" });
      return;
    }

    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }
    if (req.method !== "GET") {
      res.status(405).json({ error: "Only GET requests are supported" });
      return;
    }

    try {
      await verifyAdminRequest(req);
      const usage = await getFirestoreUsage();
      res.set("Cache-Control", "no-store");
      res.status(200).json(usage);
    } catch (error) {
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      if (statusCode >= 500) {
        console.error("[firestoreUsage] Failed to read usage:", error);
      }
      res.status(statusCode).json({
        error: statusCode === 500 ? "Firestore usage is temporarily unavailable" : error.message,
      });
    }
  }
);

function getProviderKeyManagementHandler() {
  if (!providerKeyManagementHandler) {
    const service = createProviderKeyManagementService({
      db,
      vault: createProviderKeyVault(),
    });
    providerKeyManagementHandler = createProviderKeyManagementHandler({
      service,
      verifyAdminRequest,
      setCors: setAdminCors,
    });
  }
  return providerKeyManagementHandler;
}

exports.providerKeysAdmin = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 60,
    memory: "256MiB",
  },
  async (req, res) => getProviderKeyManagementHandler()(req, res)
);

let identityAiJudgeHandler = null;

/**
 * «Проверка ID» AI judge: DeepSeek picks the Kinopoisk card for one TMDB title.
 * Admin-only; the DeepSeek key comes from the provider key vault ("deepseek").
 */
exports.identityAiJudge = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 120,
    memory: "256MiB",
  },
  async (req, res) => {
    if (!identityAiJudgeHandler) {
      identityAiJudgeHandler = createIdentityAiJudgeHandler({
        judgeService: createIdentityAiJudge({
          keyPool: {
            getActiveKeys: () => getProviderKeyPool("deepseek").getActiveKeys(),
            reportOutcome: (outcome) => getProviderKeyPool("deepseek").reportOutcome(outcome),
          },
        }),
        verifyAdminRequest,
        setCors: setAdminCors,
      });
    }
    return identityAiJudgeHandler(req, res);
  }
);

/**
 * Bounded TMDB proxy for extension clients without a local token.
 * The token is injected from Firebase Secret Manager and never reaches the client.
 */
exports.tmdbProxy = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 60,
    memory: "256MiB",
    secrets: [TMDB_API_TOKEN],
  },
  createTmdbProxyHandler({
    getLegacySecretValue: () => TMDB_API_TOKEN.value(),
    keyPool: {
      getActiveKeys: () => getProviderKeyPool("tmdb").getActiveKeys(),
      reportOutcome: (outcome) => getProviderKeyPool("tmdb").reportOutcome(outcome),
    },
  })
);

/**
 * Fallback image proxy for image.tmdb.org when direct CDN access is blocked
 * by regional ISPs. Strictly allowlists bounded TMDB /t/p/<size>/<file> paths,
 * downscales `original` to `w1280`, and sets 7-day immutable caching.
 */
exports.tmdbImageProxy = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
    maxInstances: 10,
    concurrency: 40,
  },
  createTmdbImageProxyHandler()
);

/**
 * Short-lived Spotify catalogue token for signed-in extension users. The client
 * secret lives in Secret Manager (SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET).
 */
exports.spotifyToken = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 20,
    memory: "256MiB",
    secrets: [SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET],
  },
  createSpotifyTokenHandler({
    getCredentials: () => ({
      clientId: String(SPOTIFY_CLIENT_ID.value() || "").trim(),
      clientSecret: String(SPOTIFY_CLIENT_SECRET.value() || "").trim(),
    }),
    verifyIdToken: (idToken) => getAuth().verifyIdToken(idToken),
  })
);

/**
 * Announcements of screenings for the Telegram bot (telegram-bot/). Admin-only; the secret the bot
 * asks for lives in Secret Manager and equals API_SECRET of the bot's Vercel project.
 */
exports.screeningAnnounce = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 60,
    memory: "256MiB",
    secrets: [ANNOUNCE_BOT_SECRET],
  },
  createScreeningAnnounceHandler({
    getBotSecret: () => String(ANNOUNCE_BOT_SECRET.value() || "").trim(),
    verifyAdminRequest,
    setCors: setAdminCors,
  })
);

/**
 * IMDb ratings for extension cards, batched through IMDb's public GraphQL
 * endpoint. No secrets: IMDb blocks direct extension reads, not the data.
 */
exports.imdbRatings = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 20,
    memory: "256MiB",
  },
  createImdbRatingsHandler()
);

/**
 * Temporary private staging proof surface. It uses the separately provisioned staging
 * RTDB instance. It stores no playback URLs or credentials.
 */
exports.watchRoomsStaging = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  createWatchRoomsStagingHandler({
    service: createWatchRoomService({ db, collectionPrefix: "watchRoomsStaging", emitAclOutbox: false }),
    verifyIdToken: (idToken) => getAuth(app).verifyIdToken(idToken),
    getRealtimeDatabase: getWatchRoomStagingDatabase,
  })
);

/**
 * Server-owned mutations for the shared Random-page movie marathon.
 * Firestore remains the read/subscription surface; this endpoint owns
 * authorization, the per-user proposal cap, and state transitions.
 */
exports.randomMarathon = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  createRandomMarathonHandler({
    db,
    auth: getAuth(app),
    FieldValue,
  })
);

/**
 * Referee for networked Battleship between extension users. Firestore is the
 * read/subscription surface; this endpoint owns every game change, keeps each
 * fleet away from the opponent and resolves every shot.
 */
exports.battleship = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  createBattleshipHandler({
    db,
    auth: getAuth(app),
  })
);

/**
 * Turn keeper for networked Salvo (Залп) between extension users. Firestore is the
 * read/subscription surface; this endpoint owns every change: rooms, teams, the order
 * of turns, each turn's control stream, its resulting state, skipped turns and the end.
 */
exports.zalp = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  createZalpHandler({
    db,
    auth: getAuth(app),
  })
);

/**
 * Referee for networked chess between extension users. Firestore is the
 * read/subscription surface; this endpoint owns every game change, replays and
 * checks each move, runs the clocks and moves ratings.
 */
exports.chess = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  createChessHandler({
    db,
    auth: getAuth(app),
  })
);

/**
 * Device sign-in for the Android TV app (functions/tvLogin.js): the TV starts a login and
 * polls for it, an approved user confirms the code from the extension or the Hosting page
 * `/tv`. Minting the custom token needs "Service Account Token Creator" on the runtime
 * service account. Low instance caps bound the cost of abuse.
 */
let tvLoginHandlers = null;
function getTvLoginHandlers() {
  if (!tvLoginHandlers) {
    tvLoginHandlers = createTvLoginHandlers({
      db,
      auth: getAuth(app),
      toTimestamp: (millis) => Timestamp.fromMillis(millis),
    });
  }
  return tvLoginHandlers;
}
const TV_LOGIN_OPTIONS = {
  region: "us-central1",
  timeoutSeconds: 15,
  memory: "256MiB",
  maxInstances: 2,
};
exports.tvLoginStart = onRequest(TV_LOGIN_OPTIONS, (req, res) => getTvLoginHandlers().start(req, res));
exports.tvLoginApprove = onRequest(TV_LOGIN_OPTIONS, (req, res) => getTvLoginHandlers().approve(req, res));
exports.tvLoginPoll = onRequest(TV_LOGIN_OPTIONS, (req, res) => getTvLoginHandlers().poll(req, res));

exports.cleanupExpiredWatchRoomsStaging = onSchedule(
  {
    schedule: "15 4 * * *",
    timeZone: "Asia/Tbilisi",
    region: "us-central1",
    memory: "256MiB",
    timeoutSeconds: 120,
    maxInstances: 1,
    retryCount: 1,
    maxRetrySeconds: 300,
  },
  async () => createExpiredWatchRoomCleanup({
    db,
    getRealtimeDatabase: getWatchRoomStagingDatabase,
  }).run()
);

/**
 * Rebuild public episode statistics after a private episode-rating write.
 */
exports.aggregateSeriesEpisodeRatings = onDocumentWritten("seriesEpisodeRatings/{docId}", async event => {
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const movieIds = new Set([after?.movieId, before?.movieId]);
  for (const movieId of movieIds) {
    await rebuildSeriesEpisodeStats(db, movieId, () => FieldValue.serverTimestamp());
  }
});

/**
 * Trigger on Firestore ratings document create, update, or delete (v2).
 * Automatically aggregates ratingsCount, ratingsSum, and avgRating for the movie.
 */
exports.aggregateMovieRatings = onDocumentWritten("ratings/{ratingId}", async (event) => {
  const dataAfter = event.data?.after?.exists ? event.data.after.data() : null;
  const dataBefore = event.data?.before?.exists ? event.data.before.data() : null;

  if (!isAggregateRelevantRatingChange(dataBefore, dataAfter)) {
    console.log(`[Cloud Function v2] Ignored text-only rating update ${event.params?.ratingId || "unknown"}`);
    return null;
  }

  const movieId = (dataAfter && dataAfter.movieId) || (dataBefore && dataBefore.movieId);
  if (!movieId) return null;

  const numMovieId = Number(movieId);
  if (!Number.isInteger(numMovieId) || numMovieId <= 0) return null;
  const movieIdCandidates = [...new Set([numMovieId, movieId.toString()])];

  // Query all ratings for this movie
  const ratingsSnapshot = await db
    .collection("ratings")
    .where("movieId", "in", movieIdCandidates)
    .get();

  const projection = buildMovieRatingProjection(
    ratingsSnapshot.docs.map((doc) => ({
      id: doc.id,
      data: doc.data(),
      updateTime: doc.updateTime,
      createTime: doc.createTime,
    })),
    numMovieId
  );

  const movieRef = db.collection("movies").doc(movieId.toString());
  if (!projection) return null;

  // Aggregates are derived state. Keep the movie document so metadata remains
  // available for repair and make the zero-rating state explicit instead of
  // deleting the projection from an eventually ordered trigger.
  await movieRef.set(projection, { merge: true });

  console.log(`[Cloud Function v2] Aggregated movie ${movieId}: count=${projection.ratingsCount}, sum=${projection.ratingsSum}, avg=${projection.avgRating}`);
  return null;
});

/**
 * Rebuild the derived reaction summary for one comment.
 * Reaction documents never touch /ratings, so this trigger cannot invoke the
 * movie rating aggregate function above.
 */
exports.aggregateCommentReactions = onDocumentWritten("commentReactions/{reactionId}", async (event) => {
  const dataAfter = event.data?.after?.exists ? event.data.after.data() : null;
  const dataBefore = event.data?.before?.exists ? event.data.before.data() : null;
  const ratingId = dataAfter?.ratingId || dataBefore?.ratingId || event.params?.reactionId?.split("_")[0];
  if (!ratingId) return null;

  // The rating is the authoritative movie binding. This also prevents an
  // orphaned reaction document from creating a publicly readable summary.
  const ratingSnapshot = await db.collection("ratings").doc(ratingId).get();
  if (!ratingSnapshot.exists) {
    await db.collection("commentReactionSummaries").doc(ratingId).delete();
    return null;
  }
  const rating = ratingSnapshot.data() || {};

  const reactionsSnapshot = await db
    .collection("commentReactions")
    .where("ratingId", "==", ratingId)
    .get();

  const reactionCatalog = await getCommentReactionCatalog();
  const activeReactionTypes = reactionCatalog.types;
  const counts = Object.fromEntries(activeReactionTypes.map((type) => [type, 0]));

  const movieId = rating.movieId ?? dataAfter?.movieId ?? dataBefore?.movieId ?? null;
  const orderSet = new Set();
  const sortedDocs = reactionsSnapshot.docs.slice().sort((a, b) => {
    const dataA = a.data() || {};
    const dataB = b.data() || {};
    const timeA = dataA.createdAt?.toMillis ? dataA.createdAt.toMillis() : (dataA.createdAt ? new Date(dataA.createdAt).getTime() : 0);
    const timeB = dataB.createdAt?.toMillis ? dataB.createdAt.toMillis() : (dataB.createdAt ? new Date(dataB.createdAt).getTime() : 0);
    return timeA - timeB;
  });

  sortedDocs.forEach((reactionDoc) => {
    const reaction = reactionDoc.data() || {};
    const rawTypes = Array.isArray(reaction.types) ? reaction.types : [reaction.type];
    const reactionTypes = [...new Set(rawTypes
      .map((reactionType) => String(reactionType ?? "").trim().toLowerCase())
      .filter((reactionType) => Object.prototype.hasOwnProperty.call(counts, reactionType))
    )].slice(0, 3);
    reactionTypes.forEach((reactionType) => {
      counts[reactionType] += 1;
      orderSet.add(reactionType);
    });
  });

  const order = Array.from(orderSet).filter((type) => counts[type] > 0);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  await db.collection("commentReactionSummaries").doc(ratingId).set({
    ratingId,
    movieId,
    counts,
    order,
    total,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  console.log(`[Cloud Function v2] Aggregated reactions for ${ratingId}: total=${total}`);

  // Tell the rating owner about a newly added reaction. A failure here must
  // not fail (and retry) the summary rebuild above.
  try {
    await notifyReactionOwner({
      ratingId,
      rating,
      dataBefore,
      dataAfter,
      reactionDefinitions: reactionCatalog.definitions,
    });
  } catch (error) {
    console.warn(`[CommentReactions] Owner notification failed for ${ratingId}:`, error.message);
  }
  return null;
});

/**
 * One-time backfill: finds ALL unique movieIds from the ratings collection
 * and re-aggregates them into the movies collection.
 *
 * This ensures every rated movie has:
 *   hasCommunityRating, hasRatings, ratingsCount, ratingsSum, avgRating, lastRatingUpdatedAt
 *
 * IMPORTANT: lastRatingUpdatedAt is set to the LATEST rating timestamp for each movie
 * (from updatedAt or createdAt on rating docs), NOT FieldValue.serverTimestamp().
 * Using serverTimestamp() would give all movies the same time, destroying sort order.
 *
 * Call with an admin ID token after deploying. GET/POST is dry-run by default;
 * add ?apply=true only after inspecting the complete response.
 *
 * Safe to call multiple times — it's idempotent.
 */
exports.backfillMovieAggregates = onRequest(
  { region: "us-central1", timeoutSeconds: 540, memory: "512MiB" },
  async (req, res) => {
    try {
      if (!setAdminCors(req, res)) {
        res.status(403).json({ success: false, error: "Origin is not allowed" });
        return;
      }
      if (req.method === "OPTIONS") {
        res.status(204).send("");
        return;
      }
      if (!["GET", "POST"].includes(req.method)) {
        res.status(405).json({ success: false, error: "Only GET or POST is supported" });
        return;
      }
      await verifyAdminRequest(req);

      const apply = String(req.query.apply || "").toLowerCase() === "true";
      const result = await scanRatingProjectionIntegrity({ db, apply });
      const response = { success: true, dryRun: !apply, ...result };
      console.log("[backfill]", response);
      res.status(200).json(response);
    } catch (error) {
      console.error("[backfill] Error:", error);
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      res.status(statusCode).json({ success: false, error: error.message });
    }
  }
);

/**
 * Bounded integrity check for the ratings -> movies projection.
 * Dry-run is the default; ?apply=true requires an admin token and repairs only
 * derived movie fields through the shared projection calculator.
 */
exports.auditRatingIntegrity = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  async (req, res) => {
    try {
      if (!setAdminCors(req, res)) {
        res.status(403).json({ success: false, error: "Origin is not allowed" });
        return;
      }
      if (req.method === "OPTIONS") {
        res.status(204).send("");
        return;
      }
      if (req.method !== "GET" && req.method !== "POST") {
        res.status(405).json({ success: false, error: "Only GET or POST is supported" });
        return;
      }
      await verifyAdminRequest(req);

      const apply = String(req.query.apply || "").toLowerCase() === "true";
      const rawMovieIds = String(req.query.movieIds || "").trim();
      const movieIds = rawMovieIds
        ? rawMovieIds.split(",").map((value) => value.trim()).filter(Boolean)
        : null;
      const result = await scanRatingProjectionIntegrity({ db, apply, movieIds });
      res.status(200).json({ success: true, dryRun: !apply, ...result });
    } catch (error) {
      console.error("[auditRatingIntegrity] Error:", error);
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      res.status(statusCode).json({
        success: false,
        error: statusCode === 500 ? "Rating integrity audit is temporarily unavailable" : error.message,
      });
    }
  }
);

exports.auditRatingIntegrityDaily = onSchedule(
  {
    schedule: "45 4 * * *",
    timeZone: "Asia/Tbilisi",
    region: "us-central1",
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
    retryCount: 1,
    maxRetrySeconds: 300,
  },
  async () => {
    const apply = String(RATING_INTEGRITY_AUTO_REPAIR.value()).toLowerCase() === "true";
    const result = await scanRatingProjectionIntegrity({ db, apply });
    console.log("[auditRatingIntegrityDaily]", {
      ...result,
      dryRun: !apply,
    });
    if (result.violationCount > 0 && !apply) {
      console.warn("[auditRatingIntegrityDaily] Violations found while auto-repair is disabled");
    }
    return result;
  }
);

/**
 * «Новости»: collects the outlets' RSS feeds every 10 minutes (the third Cloud Scheduler
 * job). Screen Rant's ten-item feed covers about 30-60 minutes, so a longer interval loses
 * items. Layout, budget and limits: functions/newsCollector.js.
 */
exports.collectNewsFeeds = onSchedule(
  {
    schedule: "every 10 minutes",
    timeZone: "Asia/Tbilisi",
    region: "us-central1",
    memory: "256MiB",
    cpu: "gcf_gen1",
    concurrency: 1,
    timeoutSeconds: 180,
    maxInstances: 1,
    retryCount: 0,
    secrets: [TMDB_API_TOKEN],
  },
  async () => {
    // Its own pool with a six-hour cache: a warm instance between 10-minute runs then
    // reads the key secrets a few times a day, inside Secret Manager's free accesses.
    newsTmdbKeyPool = newsTmdbKeyPool || createProviderKeyPool({
      db,
      vault: createProviderKeyVault(),
      provider: "tmdb",
      cacheTtlMs: 6 * 60 * 60 * 1000,
    });
    const request = createTmdbClient({
      keyPool: newsTmdbKeyPool,
      getLegacySecretValue: () => TMDB_API_TOKEN.value(),
    });
    const isDigestOn = NEWS_AI_DIGEST.value() === "true";
    if (isDigestOn) {
      newsDigester = newsDigester || createNewsDigester({
        keyPool: createProviderKeyPool({
          db,
          vault: createProviderKeyVault(),
          provider: "deepseek",
          cacheTtlMs: 6 * 60 * 60 * 1000,
        }),
      });
    }
    const { head, ...summary } = await runNewsCollector({
      db,
      request,
      digester: isDigestOn ? newsDigester : null,
      toTimestamp: (ms) => Timestamp.fromMillis(ms),
    });
    console.log("[collectNewsFeeds]", JSON.stringify({ ...summary, days: head.days.length }));
  }
);

/**
 * «Сеанс года»: numbers across all viewers (hours histogram, closest taste) in
 * yearReviews/{year}. Hourly, but each run reads one document and builds only when the
 * newest reviewable year has none yet, or once a day inside 24 December – 31 January.
 * Details: functions/yearReviewAudience.js.
 */
exports.buildYearReviewAudience = onSchedule(
  {
    schedule: "every 60 minutes",
    timeZone: "Asia/Tbilisi",
    region: "us-central1",
    memory: "512MiB",
    timeoutSeconds: 300,
    maxInstances: 1,
    retryCount: 0,
  },
  async () => {
    const result = await runYearAudience({ db, toTimestamp: (ms) => Timestamp.fromMillis(ms) });
    if (!result.skipped) console.log("[buildYearReviewAudience]", JSON.stringify(result));
  }
);

/**
 * «Кто идёт быстрее» on «Прокат»: notes the worldwide grosses of new films in boxOffice/history,
 * about 42 TMDB requests and one write a run. Details: functions/boxOfficeHistory.js.
 */
exports.recordBoxOfficeHistory = onSchedule(
  {
    schedule: "every 6 hours",
    timeZone: "Asia/Tbilisi",
    region: "us-central1",
    memory: "256MiB",
    timeoutSeconds: 120,
    maxInstances: 1,
    retryCount: 1,
    secrets: [TMDB_API_TOKEN],
  },
  async () => {
    const request = createTmdbClient({
      keyPool: getProviderKeyPool("tmdb"),
      getLegacySecretValue: () => TMDB_API_TOKEN.value(),
    });
    console.log("[recordBoxOfficeHistory]", JSON.stringify(await runBoxOfficeHistory({ db, request })));
  }
);

/**
 * One-time cleanup for legacy movie cache documents without a community rating.
 * Use ?dryRun=true to inspect candidates or ?confirm=true to delete them.
 */
exports.cleanupUnratedMovies = onRequest(
  { region: "us-central1", timeoutSeconds: 540, memory: "512MiB" },
  async (req, res) => {
    try {
      if (!setAdminCors(req, res)) {
        res.status(403).json({ success: false, error: "Origin is not allowed" });
        return;
      }
      if (req.method === "OPTIONS") {
        res.status(204).send("");
        return;
      }
      if (req.method !== "GET" && req.method !== "POST") {
        res.status(405).json({ success: false, error: "Only GET or POST is supported" });
        return;
      }
      await verifyAdminRequest(req);

      const dryRun = String(req.query.dryRun || "").toLowerCase() === "true";
      const confirmed = String(req.query.confirm || "").toLowerCase() === "true";
      if (!dryRun && !confirmed) {
        res.status(400).json({
          success: false,
          error: "Use ?dryRun=true to inspect candidates or ?confirm=true to delete them."
        });
        return;
      }

      let lastDoc = null;
      let matchedCount = 0;
      let deletedCount = 0;
      const ratingsSnapshot = await db.collection("ratings").get();
      const ratedMovieIds = new Set(
        ratingsSnapshot.docs
          .map((doc) => String(doc.data()?.movieId ?? "").trim())
          .filter(Boolean)
      );

      while (true) {
        let query = db.collection("movies").orderBy("__name__").limit(500);
        if (lastDoc) query = query.startAfter(lastDoc);
        const snapshot = await query.get();
        if (snapshot.empty) break;

        const staleDocs = snapshot.docs.filter((doc) => {
          const data = doc.data();
          const movieId = String(data.kinopoiskId ?? doc.id).trim();
          return data.hasCommunityRating !== true && !ratedMovieIds.has(movieId);
        });
        matchedCount += staleDocs.length;

        if (confirmed && staleDocs.length > 0) {
          const batch = db.batch();
          staleDocs.forEach((doc) => {
            const data = doc.data();
            console.log("[cleanupUnratedMovies] Deleting movie", {
              documentId: doc.id,
              kinopoiskId: data.kinopoiskId ?? doc.id,
              name: data.name ?? null,
            });
            batch.delete(doc.ref);
          });
          await batch.commit();
          deletedCount += staleDocs.length;
        }

        lastDoc = snapshot.docs[snapshot.docs.length - 1];
        if (snapshot.size < 500) break;
      }

      const response = { success: true, dryRun, matchedCount, deletedCount };
      console.log("[cleanupUnratedMovies]", response);
      res.status(200).json(response);
    } catch (error) {
      console.error("[cleanupUnratedMovies] Error:", error);
      // Auth failures carry 401/403 from verifyAdminRequest; they are not server errors.
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      res.status(statusCode).json({ success: false, error: error.message });
    }
  }
);

/**
 * Keeps achievementStats/global in step with users/{uid}.achievements so the
 * client can show the share of users who reached each tier. Only approved users
 * and catalog achievements count (achievementStats.js); writes that change
 * neither return before touching the stats document.
 */
exports.aggregateAchievementStats = onDocumentWritten("users/{userId}", async (event) => {
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const delta = achievementStatsDelta(before, after);
  if (delta.empty) return null;
  await db.collection("achievementStats").doc("global").set(statsUpdate(delta, FieldValue), { merge: true });
  return null;
});

/**
 * Admin-only rebuild of achievementStats/global from every users document, with
 * the trigger's rules and no zero keys. It repairs what increments cannot: lost
 * or repeated events, users counted before the approval and catalog checks, and
 * zero or unknown keys. One read per user document; POST only. A user write in
 * the same moment may be counted twice, so a second run settles it.
 */
exports.rebuildAchievementStats = onRequest(
  { region: "us-central1", timeoutSeconds: 120, memory: "256MiB", maxInstances: 1 },
  async (req, res) => {
    try {
      if (!setAdminCors(req, res)) {
        res.status(403).json({ success: false, error: "Origin is not allowed" });
        return;
      }
      if (req.method === "OPTIONS") {
        res.status(204).send("");
        return;
      }
      if (req.method !== "POST") {
        res.status(405).json({ success: false, error: "Only POST is supported" });
        return;
      }
      await verifyAdminRequest(req);

      const snapshot = await db.collection("users").select("achievements", "approvalStatus").get();
      const stats = rebuildStats(snapshot.docs.map((doc) => doc.data()));
      await db.collection("achievementStats").doc("global").set({
        participants: stats.participants,
        tiers: stats.tiers,
        updatedAt: FieldValue.serverTimestamp(),
        rebuiltAt: FieldValue.serverTimestamp(),
      });

      const response = {
        success: true,
        users: snapshot.size,
        participants: stats.participants,
        achievements: Object.keys(stats.tiers).length,
      };
      console.log("[rebuildAchievementStats]", response);
      res.status(200).json(response);
    } catch (error) {
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      if (statusCode >= 500) console.error("[rebuildAchievementStats] Error:", error);
      res.status(statusCode).json({
        success: false,
        error: statusCode === 500 ? "Achievement stats rebuild failed" : error.message,
      });
    }
  }
);
