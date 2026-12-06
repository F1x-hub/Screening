const assert = require('node:assert/strict');
const RatingService = require('../src/shared/services/RatingService');

// Pages without RatingsCacheService.js (the movie page among them) still rate titles:
// a rating write there must clear the popup's ratings cache instead of failing.
function storageWith(entries) {
  const data = { ...entries };
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => ({ ...data }),
        remove: async (keys) => { [].concat(keys).forEach((key) => delete data[key]); }
      }
    }
  };
  return data;
}

(async () => {
  assert.equal(typeof globalThis.RatingsCacheService, 'undefined');
  globalThis.window = {
    firebaseManager: {
      getRatingsCacheService() { throw new Error('RatingsCacheService class not found.'); }
    }
  };
  const service = new RatingService({ db: null });
  assert.equal(service.getLoadedRatingsCacheService(), null);

  let data = storageWith({
    recent_ratings_cache: 1,
    recent_ratings_cache_user: 1,
    recent_ratings_timestamp_user: 1,
    average_ratings_cache: 1,
    average_ratings_timestamp: 1,
    ratings_cache_user: 1
  });
  await service.clearRatingsCacheStorage();
  assert.deepEqual(Object.keys(data), ['ratings_cache_user']);

  data = storageWith({ recent_ratings_hash: 1, average_ratings_cache: 1 });
  await service.invalidateRatingTextCaches('user', 'rating');
  assert.deepEqual(Object.keys(data), ['average_ratings_cache']);

  console.log('Rating service cache fallback passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
