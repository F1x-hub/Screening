/**
 * Hours in front of the screen. The number is the scene; beside it stands the viewer's place
 * among everyone (or, without the audience data, two plain facts), and along the foot the year
 * runs as a strip of film: twelve frames, one per month, each filled by its hours.
 */

/** Hours a week and the average film's length, when there is no audience chart. */
function facts(kit, review) {
    const length = Math.round(review.watch.minutes / review.watch.films);
    const weekly = Math.round((review.watch.minutes / 60 / 52) * 10) / 10;
    return `
        <div class="yr-time__facts yr-rise" style="--d:4">
            <div><b class="yr-figure">${kit.escape(kit.t('hours_short', { n: kit.decimal(weekly) }))}</b><span>${kit.escape(kit.t('time_weekly'))}</span></div>
            <div><b class="yr-figure">${kit.escape(kit.t('time_length', { h: Math.floor(length / 60), m: length % 60 }))}</b><span>${kit.escape(kit.t('time_average_film'))}</span></div>
        </div>`;
}

/** The viewer's place among the extension's viewers, over a histogram of everyone's hours. */
function audience(kit, percentile) {
    const max = Math.max(...percentile.buckets, 1);
    const bars = percentile.buckets.map((count, index) => `<i${index === percentile.bucket ? ' class="is-you"' : ''} style="--h:${Math.max(3, Math.round((count / max) * 100))}%"></i>`).join('');
    return `
        <div class="yr-time__audience yr-rise" style="--d:4">
            <div class="yr-time__ahead" role="img" aria-label="${kit.escape(kit.t('time_percentile', { pct: kit.percent(percentile.share) }))}">
                <b class="yr-figure" aria-hidden="true">${kit.count(kit.percent(percentile.share), { d: 5 })}%</b>
                <span aria-hidden="true">${kit.escape(kit.t('time_ahead'))}</span>
            </div>
            <div class="yr-time__dist" role="img" aria-label="${kit.escape(kit.t('time_dist_label'))}">${bars}</div>
            <div class="yr-time__axis"><span>${kit.escape(kit.t('hours_short', { n: 0 }))}</span><span>${kit.escape(kit.t('time_dist_axis'))}</span><span>${kit.escape(kit.t('hours_short', { n: kit.number(percentile.buckets.length * percentile.size) }))}</span></div>
        </div>`;
}

/** The year as a strip of film. Without two months of hours the frames stay empty. */
function reel(kit, review) {
    const months = review.months || [];
    const charted = months.filter(Boolean).length >= 2;
    const max = Math.max(...months, 1);
    const peak = charted ? months.indexOf(max) : -1;
    const month = (index, options) => kit.date(new Date(review.year, index, 1), options).replace(/\.$/, '');
    const frames = Array.from({ length: 12 }, (_, index) => {
        const minutes = charted ? months[index] || 0 : 0;
        return `
            <div class="yr-reel__frame${index === peak ? ' is-peak' : ''}" style="--i:${index}">
                <div class="yr-reel__window">${index === peak ? `<b>${kit.escape(kit.t('hours_short', { n: kit.number(Math.round(minutes / 60)) }))}</b>` : ''}<i style="--h:${charted ? Math.max(2, Math.round((minutes / max) * 100)) : 0}%"></i></div>
                <span class="yr-reel__month">${kit.escape(month(index, { month: 'short' }))}</span><span class="yr-reel__letter">${kit.escape(month(index, { month: 'narrow' }))}</span>
            </div>`;
    }).join('');
    return `
        <div class="yr-reel yr-rise" style="--d:3">
            ${charted ? `<div class="yr-kicker yr-reel__caption">${kit.escape(kit.t('time_months', { month: month(peak, { month: 'long' }) }))}</div>` : ''}
            <div class="yr-reel__band"${charted ? ` role="img" aria-label="${kit.escape(kit.t('time_months_label'))}"` : ' aria-hidden="true"'}>${frames}</div>
        </div>`;
}

export default {
    key: 'time',

    build(kit, review) {
        if (!review.watch.films) return null;
        const days = Math.floor(review.watch.minutes / 1440);
        const note = [
            kit.tn('time_ratings', review.count),
            review.series ? `${kit.tn('time_films', review.films)} ${kit.tn('time_series', review.series)}` : kit.tn('time_films_only', review.films)
        ];
        if (review.previousHours !== null && review.hours !== review.previousHours) {
            const diff = Math.abs(review.hours - review.previousHours);
            note.push(kit.tn(review.hours > review.previousHours ? 'time_more' : 'time_less', diff, { year: review.year - 1 }));
        }
        return {
            ms: 12000,
            html: `
                <div class="yr-split yr-time__top">
                    <div class="yr-time__main">
                        <div class="yr-kicker yr-rise">${kit.escape(kit.t('time_kicker'))}</div>
                        <div class="yr-hero yr-fit" data-fit><span class="yr-mask" style="--d:1"><span>${kit.count(review.hours, { d: 1, ms: 1800 })}</span></span></div>
                        <div class="yr-title yr-rise" style="--d:2">${kit.escape([kit.tn('time_unit', review.hours), days >= 1 ? kit.tn('time_days', days) : ''].filter(Boolean).join(' '))}</div>
                    </div>
                    <div class="yr-time__side">
                        ${review.percentile ? audience(kit, review.percentile) : facts(kit, review)}
                        <p class="yr-note yr-rise" style="--d:5">${kit.escape(note.join(' · '))}</p>
                    </div>
                </div>
                ${reel(kit, review)}`
        };
    }
};
