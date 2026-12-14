/**
 * The countries of the year. The number of countries is the scene; beside it they stand as a
 * ranked wall of names, the first one largest, each over the bar of its share, the ones seen
 * for the first time stamped; along the foot the year's titles lie by release decade, under
 * the oldest one.
 */

/** Rows of the wall: every country up to this many, otherwise one fewer and «+N». */
const MAX_ROWS = 8;
// A row's share of the wall's height by rank: the names step down like a cast list.
const WEIGHTS = [1.7, 1.32, 1.14, 1, 0.92, 0.86, 0.8, 0.76];
const MORE_WEIGHT = 0.58;
// Shades of the decades, newest first: shares of the page's ink.
const SHADES = [100, 62, 22, 12];

export default {
    key: 'geo',

    build(kit, review) {
        const { countries, decades, oldest } = review.geo;
        if (!countries.length) return null;
        const shown = countries.slice(0, countries.length > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS);
        const more = countries.length - shown.length;
        const top = shown[0];
        const fresh = kit.t('geo_new');
        const rows = shown.map((country, index) => {
            const name = kit.country(country.code);
            // What the line holds, in letters of the name's size: the name and, for a new country, its stamp.
            const length = Math.max(5, name.length + (country.isNew ? fresh.length * 0.5 + 1.5 : 0));
            return `
                <div class="yr-geo__row yr-rise" style="--s:${WEIGHTS[index]};--len:${length.toFixed(1)};--d:${index + 2};--i:${index}">
                    <div class="yr-geo__line">
                        <b class="yr-geo__name">${kit.escape(name)}</b>
                        ${country.isNew ? `<i class="yr-geo__new">${kit.escape(fresh)}</i>` : ''}
                        <span class="yr-geo__n">${kit.escape(index ? kit.number(country.count) : kit.tn('films_count', country.count))}</span>
                    </div>
                    <div class="yr-geo__bar" aria-hidden="true"><i style="--w:${Math.max(2, Math.round((country.count / top.count) * 100))}%"></i></div>
                </div>`;
        }).join('');
        const tail = more ? `
                <div class="yr-geo__row yr-geo__row--more yr-rise" style="--s:${MORE_WEIGHT};--len:8;--d:${shown.length + 2}">
                    <div class="yr-geo__line"><b class="yr-geo__name">+${kit.number(more)} ${kit.escape(kit.t('geo_more'))}</b></div>
                </div>` : '';
        const label = item => (item.decade === null ? kit.t('geo_earlier') : kit.t('geo_decade', { decade: item.decade }));
        const oldestInfo = oldest ? kit.titleOf(oldest.movieId) : null;
        const eras = decades.length ? `
            <div class="yr-geo__eras yr-rise" style="--d:5">
                <div class="yr-kicker">${kit.escape(oldestInfo ? kit.t('geo_oldest', { title: oldestInfo.title, year: oldest.year }) : kit.t('geo_eras'))}</div>
                <div class="yr-geo__decades" role="img" aria-label="${kit.escape(decades.map(item => `${label(item)}: ${kit.percent(item.share)}%`).join(', '))}">${decades.map((item, index) => `<div style="--w:${Math.max(1, Math.round(item.share * 100))};--k:${SHADES[index]}%;--i:${index}"><b>${kit.percent(item.share)}%</b><span>${kit.escape(label(item))}</span></div>`).join('')}</div>
            </div>` : '';
        const share = review.count ? kit.percent(Math.min(1, top.count / review.count)) : 0;
        return {
            ms: 13000,
            html: `
                <div class="yr-geo__top">
                    <div class="yr-geo__main">
                        <div class="yr-kicker yr-rise">${kit.escape(kit.t('geo_kicker'))}</div>
                        <div class="yr-hero yr-fit" data-fit><span class="yr-mask" style="--d:1"><span>${kit.count(countries.length, { d: 1, ms: 1200 })}</span></span></div>
                        <div class="yr-title yr-rise" style="--d:2">${kit.escape(kit.tn('geo_title', countries.length))}</div>
                        ${kit.delta(review.vs?.countries, { year: review.vs?.year, d: 3 })}
                        ${share ? `<p class="yr-lead yr-rise" style="--d:3">${kit.rich(kit.t('geo_lead', { country: kit.country(top.code), pct: share }))}</p>` : ''}
                    </div>
                    <div class="yr-geo__wall" style="--rows:${shown.length + (more ? 1 : 0)}">${rows}${tail}</div>
                </div>
                ${eras}`
        };
    }
};
