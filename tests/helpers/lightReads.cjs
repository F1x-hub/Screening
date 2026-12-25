/**
 * readFields() and queryFields() of FirebaseManager over a test's own `db`, for services that ask the
 * database for named fields. A field nobody asked for is left out, as the real answer leaves it out.
 */
module.exports = function lightReads(db) {
    const DOCUMENT_ID = '__name__';
    const pick = (data, fields) => (fields
        ? Object.fromEntries(Object.entries(data).filter(([name]) => fields.includes(name)))
        : { ...data });
    return {
        db,
        async readFields(collectionId, ids, fields) {
            const { docs } = await db.collection(collectionId).where(DOCUMENT_ID, 'in', ids).get();
            return new Map(ids.map(id => {
                const found = docs.find(doc => doc.id === id);
                return [id, found ? pick(found.data(), fields) : null];
            }));
        },
        async queryFields(collectionId, { where = [], orderBy = [], limit, after }, fields) {
            let query = db.collection(collectionId);
            for (const condition of where) query = query.where(...condition);
            for (const order of orderBy) query = query.orderBy(...order);
            if (limit) query = query.limit(limit + 1);
            if (after) query = query.startAfter(after);
            const { docs } = await query.get();
            const shown = docs.slice(0, limit);
            return {
                rows: shown.map(doc => ({ ...pick(doc.data(), fields), id: doc.id })),
                next: docs.length > shown.length ? shown.at(-1) : null
            };
        }
    };
};
