/**
 * A minimal in-memory Firestore for collector tests: collection/doc, get, set (with
 * merge of nested maps), delete, and read/write counters.
 */
function deepMerge(target, source) {
  const result = { ...(target || {}) };
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === "object" && !Array.isArray(value) && result[key] && typeof result[key] === "object" && !Array.isArray(result[key])) {
      result[key] = deepMerge(result[key], value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function createMemoryFirestore(initial = {}) {
  const store = new Map(Object.entries(initial).map(([path, data]) => [path, structuredClone(data)]));
  const counters = { reads: 0, writes: 0, deletes: 0 };
  function doc(collection, id) {
    const path = `${collection}/${id}`;
    return {
      id,
      path,
      async get() {
        counters.reads += 1;
        const data = store.get(path);
        return { exists: data !== undefined, id, data: () => (data === undefined ? undefined : structuredClone(data)) };
      },
      async set(data, options = {}) {
        counters.writes += 1;
        const copy = structuredClone(data);
        store.set(path, options.merge ? deepMerge(store.get(path), copy) : copy);
      },
      async delete() {
        counters.deletes += 1;
        store.delete(path);
      },
    };
  }
  return {
    counters,
    store,
    collection: name => ({ doc: id => doc(name, id) }),
    read: path => (store.has(path) ? structuredClone(store.get(path)) : undefined),
    paths: prefix => [...store.keys()].filter(path => path.startsWith(prefix)).sort(),
  };
}

module.exports = { createMemoryFirestore };
