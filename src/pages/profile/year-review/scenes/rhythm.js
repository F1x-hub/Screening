/**
 * The rhythm of the year. The calendar is the picture: every week of the year across the
 * stage, the longest run of days framed and flagged on it. Under it stands the run's length
 * (or, without a run, the number of days with ratings) as the numeral, and beside it the day
 * by its hours, the favourite day of the week and the two peak hours.
 */

const pad = hour => `${String(hour).padStart(2, '0')}:00`;

/** «каждая третья оценка» and the like, or a percentage. */
function share(kit, value) {
    if (value >= 0.45) return kit.t('share_half');
    if (value >= 0.3) return kit.t('share_third');
    if (value >= 0.23) return kit.t('share_quarter');
    return kit.t('share_pct', { pct: kit.percent(value) });
}

/** «1–4 мар»: the run's dates as the flag on the calendar, months as the calendar spells them. */
function range(kit, from, to) {
    try {
        return new Intl.DateTimeFormat(kit.locale, { day: 'numeric', month: 'short' }).formatRange(from, to).replaceAll('.', '');
    } catch {
        return `${kit.date(from)} – ${kit.date(to)}`;
    }
}

/**
 * The year as columns of weeks. A week carries its month's name when the month starts in it,
 * and a frame around its days of the run; the run's flag hangs under its first week, or under
 * its last one when the run is near the right edge.
 */
function calendar(kit, review, run) {
    const { weeks } = review.rhythm;
    const level = count => (count >= 5 ? 4 : count >= 3 ? 3 : count);
    const inRun = day => Boolean(run && day && day.date >= run.from && day.date <= run.to);
    const month = (index, style) => kit.escape(kit.date(new Date(review.year, index, 1), { month: style }).replace(/\.$/, ''));
    const runWeeks = weeks.map((days, index) => (days.some(inRun) ? index : -1)).filter(index => index >= 0);
    const flagAtEnd = runWeeks.length > 0 && runWeeks[0] > weeks.length * 0.7;
    const flagWeek = flagAtEnd ? runWeeks[runWeeks.length - 1] : runWeeks[0];
    const columns = weeks.map((days, week) => {
        const cells = days.map(day => {
            if (!day) return '<i class="is-out"></i>';
            return `<i${day.count ? ` data-l="${level(day.count)}"` : ''}></i>`;
        }).join('');
        const first = days.find(day => day?.date.getDate() === 1);
        const label = first
            ? `<span class="yr-rhythm__month">${month(first.date.getMonth(), 'short')}</span><span class="yr-rhythm__month yr-rhythm__month--letter">${month(first.date.getMonth(), 'narrow')}</span>`
            : '';
        const rows = days.map((day, row) => (inRun(day) ? row : -1)).filter(row => row >= 0);
        const frame = rows.length ? `<b class="yr-rhythm__run" style="grid-row:${rows[0] + 1} / ${rows[rows.length - 1] + 2}"></b>` : '';
        const flag = week === flagWeek ? `<span class="yr-rhythm__flag${flagAtEnd ? ' is-end' : ''}">${kit.escape(range(kit, run.from, run.to))}</span>` : '';
        return `<div class="yr-rhythm__week" style="--w:${week}">${label}${cells}${frame}${flag}</div>`;
    }).join('');
    return `<div class="yr-rhythm__cal" style="--weeks:${weeks.length};--half:${Math.ceil(weeks.length / 2)}" role="img" aria-label="${kit.escape(kit.t('rhythm_calendar', { year: review.year }))}">${columns}</div>`;
}

/** The day by its hours: twenty-four bars, the two peak hours in full ink. */
function hoursChart(kit, rhythm) {
    const max = Math.max(...rhythm.hours, 1);
    const peak = rhythm.peak;
    const hot = hour => peak && (hour === peak.start || hour === (peak.start + 1) % 24);
    const bars = rhythm.hours.map((count, hour) => `<i${hot(hour) ? ' class="is-hot"' : ''} style="--h:${Math.max(3, Math.round((count / max) * 100))}%;--i:${hour}"></i>`).join('');
    const axis = [0, 6, 12, 18, 23].map(hour => `<span style="grid-column:${hour + 1}">${String(hour).padStart(2, '0')}</span>`).join('');
    return `
        <div class="yr-rhythm__day yr-rise" style="--d:4">
            <div class="yr-kicker">${kit.escape(kit.t('rhythm_hours'))}</div>
            <div class="yr-rhythm__hours" role="img" aria-label="${kit.escape(kit.t('rhythm_hours_label'))}">${bars}</div>
            <div class="yr-rhythm__axis" aria-hidden="true">${axis}</div>
        </div>`;
}

export default {
    key: 'rhythm',

    build(kit, review) {
        const { rhythm } = review;
        const run = rhythm.streak.length >= 2 ? rhythm.streak : null;
        const activeDays = rhythm.weeks.flat().filter(entry => entry?.count).length;
        const weekday = rhythm.weekday === null ? '' : kit.date(new Date(2024, 0, 1 + rhythm.weekday), { weekday: 'long' });
        const facts = [];
        if (weekday) facts.push([weekday.charAt(0).toUpperCase() + weekday.slice(1), kit.t('rhythm_weekday')]);
        if (rhythm.peak) facts.push([`${pad(rhythm.peak.start)}–${pad(rhythm.peak.end)}`, share(kit, rhythm.peak.share)]);
        return {
            ms: 14000,
            html: `
                <div class="yr-rhythm__head">
                    <div class="yr-kicker yr-rise">${kit.escape(kit.t('rhythm_kicker'))}</div>
                    ${run ? `<div class="yr-kicker yr-rise" style="--d:1"><b>${kit.number(activeDays)}</b> ${kit.escape(kit.tn('rhythm_days', activeDays))}</div>` : ''}
                </div>
                ${calendar(kit, review, run)}
                <div class="yr-split yr-rhythm__body">
                    <div class="yr-rhythm__main">
                        <div class="yr-hero yr-fit yr-rhythm__hero" data-fit><span class="yr-mask" style="--d:2"><span>${kit.count(run ? run.length : activeDays, { d: 2 })}</span></span></div>
                        <div class="yr-title yr-rise" style="--d:3">${kit.escape(run
                            ? kit.tn('rhythm_streak', run.length, { from: kit.date(run.from), to: kit.date(run.to) })
                            : kit.tn('rhythm_days', activeDays))}</div>
                        ${kit.delta(review.vs && (run ? review.vs.streak : review.vs.activeDays), { unit: 'days', year: review.vs?.year, d: 4 })}
                    </div>
                    <div class="yr-rhythm__side">
                        ${hoursChart(kit, rhythm)}
                        ${facts.length ? `<div class="yr-rhythm__facts">${facts.map(([value, text], index) => `
                            <div class="yr-rise" style="--d:${index + 5}"><b class="yr-figure yr-fit" data-fit><span>${kit.escape(value)}</span></b><span>${kit.escape(text)}</span></div>`).join('')}</div>` : ''}
                    </div>
                </div>`
        };
    }
};
