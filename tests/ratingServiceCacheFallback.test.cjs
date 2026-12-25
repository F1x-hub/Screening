const assert = require('node:assert/strict');
const RatingService = require('../src/shared/services/RatingService');

// Pages without RatingsCacheService.js (the movie page among them) still rate titles:
// a rating write there must clear the popup's ratings cache instead of failing.
function storageWith(entries) {
  const data = { ...entries };
  globalThis.chrome = {
    storage: {
      local: {
        getKeys: async () => Object.keys(data),
        remove: async (keys) => { [].concat(keys).forEach((key) => delete data[key]); }
      }
    }
  };
  return data;
}

(async () => {
  assert.equal(typeof globalThis.RatingsCacheService, 'undefined');
  const marked = [];
  globalThis.firebaseManager = { markAchievementsPending: (uid) => { marked.push(uid); } };
  const service = new RatingService({ db: null });

  const data = storageWith({
    recent_ratings_cache: 1,
    recent_ratings_cache_user: 1,
    recent_ratings_schema_version: 2,
    ratings_cache_user: 1
  });
  await service.invalidateRatingsCache('user');
  assert.deepEqual([Object.keys(data), marked], [['ratings_cache_user'], ['user']], 'the Ratings page keeps its own copy');

  console.log('Rating service cache fallback passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
