/** Search of a film by title in a list that is here: every word of the query, in any order, «е» finds «ё». */

const searchable = text => String(text ?? '').toLowerCase().replaceAll('ё', 'е');

/**
 * @param {string} query
 * @returns {(...names: string[]) => boolean} whether one of a film's names holds the query; an empty one is in all
 */
export function titleMatcher(query) {
    const words = searchable(query).split(/\s+/).filter(Boolean);
    return (...names) => !words.length || names.map(searchable).some(name => words.every(word => name.includes(word)));
}
