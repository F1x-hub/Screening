/**
 * The last page: the card of the year. The picture that is saved or copied is always a
 * 1080×1920 portrait PNG drawn on a canvas; the page shows a scaled replica of it (.yr-card,
 * sized in shares of its own width) with the style switch and the actions beside it.
 *
 * The card from the top: whose year it is, the year, the viewer type, the best-rated posters as
 * a fan around the film of the year, that film's title, three figures and the product's name.
 * renderCard() sets it by the measures of final.css (1cqi there is 10.8px here) and in the same
 * order: the head from the top, the foot from the bottom, the fan in the middle of what is left
 * between them.
 */

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1920;
const PAD = 88;
const INNER = CARD_WIDTH - PAD * 2;
// Neutral pairs of the share card, the same in the page (final.css) and in the saved picture.
const CARD_STYLES = {
    light: { bg: '#f4f4f5', fg: '#09090b' },
    dark: { bg: '#09090b', fg: '#f4f4f5' },
    poster: { bg: '#09090b', fg: '#ffffff' }
};
const STYLE_CHOICES = [['', 'card_theme'], ['light', 'card_light'], ['dark', 'card_dark'], ['poster', 'card_poster']];

/** Up to three figures for the foot of the card: [the value, what it counts]. */
function cardStats(kit, review) {
    // The noun of a counted phrase without its number: «оценок» of «328 оценок».
    const noun = (key, n) => kit.tn(key, n, { n: '' }).trim();
    const stats = [];
    if (review.watch.films) stats.push([kit.t('hours_short', { n: kit.number(review.hours) }), kit.t('card_hours')]);
    stats.push([kit.number(review.count), noun('card_ratings', review.count)]);
    const difference = review.temper ? Math.round(review.temper.difference * 10) / 10 : 0;
    const temper = difference ? [kit.signed(difference), kit.t(difference > 0 ? 'card_kind' : 'card_strict')] : null;
    const countries = review.geo.countries.length;
    // A clear lean against the room says more than a count of countries; a slight one says less.
    if (temper && (Math.abs(difference) >= 0.5 || countries < 2)) stats.push(temper);
    else if (countries) stats.push([kit.number(countries), noun('card_countries', countries)]);
    return stats.slice(0, 3);
}

function shortName(kit) {
    const [first, last] = String(kit.user.name || '').split(/\s+/);
    return last ? `${first} ${last.charAt(0)}.` : first || '';
}

function backgroundOf(kit, review) {
    return kit.titleOf(review.film?.movieId || review.top[0]).posterUrl;
}

/**
 * The fan's posters from left to right: the film of the year in the middle, the other
 * best-rated ones by turns on its left and on its right.
 */
function fanPosters(review) {
    const ranked = [...new Set([review.film?.movieId, ...review.top].filter(movieId => movieId != null).map(String))].slice(0, 5);
    const row = [];
    ranked.forEach((movieId, index) => (index % 2 ? row.unshift(movieId) : row.push(movieId)));
    return row;
}

/** What the card says, the same for the replica and for the picture. */
function cardModel(kit, review) {
    const type = kit.typeName(review);
    return {
        top: kit.t('card_top', { name: shortName(kit) }),
        year: String(review.year),
        type,
        // One line at any length: a letter of this weight takes about 0.6 of the size.
        typeSize: Math.round(Math.min(56, INNER / (Math.max(1, type.length) * 0.6))),
        posters: fanPosters(review),
        film: review.film ? kit.titleOf(review.film.movieId).title : '',
        stats: cardStats(kit, review),
        foot: kit.t('card_foot')
    };
}

/** Where each poster of the fan stands: its distance from the middle one, in posters. */
function fanOffsets(count) {
    return Array.from({ length: count }, (_, index) => index - (count - 1) / 2);
}

function setStyle(ctx, value) {
    ctx.memory.cardStyle = CARD_STYLES[value] ? value : '';
    ctx.slide.querySelector('[data-card]').className = `yr-card${ctx.memory.cardStyle ? ` yr-card--${ctx.memory.cardStyle}` : ''}`;
    ctx.slide.querySelectorAll('[data-card-style]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.cardStyle === ctx.memory.cardStyle)));
}

async function loadImage(url) {
    if (!url) return null;
    try {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) return null;
        return await createImageBitmap(await response.blob());
    } catch {
        return null;
    }
}

/**
 * The families of the card, the same the replica takes from the stylesheets: the headings' face
 * for the year, the type, the film and the figures, the text face for the rest. A canvas does
 * not wait for a font it has not seen, so every face is loaded for the text it will draw.
 */
async function cardFonts(model, labels) {
    const styles = getComputedStyle(document.documentElement);
    const text = styles.getPropertyValue('--font-family').trim() || 'sans-serif';
    const heading = styles.getPropertyValue('--font-heading').trim() || text;
    const big = [model.year, model.type, model.film, ...model.stats.map(([value]) => value)].join(' ');
    const small = [model.top, model.foot, labels, ...model.stats.map(([, label]) => label)].join(' ');
    await Promise.all([
        ...[700, 800].map(weight => [`${weight} 72px ${heading}`, big]),
        ...[500, 600, 700].map(weight => [`${weight} 30px ${text}`, small])
    ].map(([face, sample]) => document.fonts.load(face, sample).catch(() => {})));
    return { text, heading };
}

/** Draws the share card at 1080×1920; pictures that cannot be read become plain tiles. */
async function renderCard(ctx) {
    const { kit, review } = ctx;
    const style = ctx.memory.cardStyle || '';
    const canvas = document.createElement('canvas');
    canvas.width = CARD_WIDTH;
    canvas.height = CARD_HEIGHT;
    const context = canvas.getContext('2d');
    // «Как тема» takes the pair the page shows.
    const shown = getComputedStyle(ctx.slide.querySelector('[data-card]'));
    const { bg, fg } = CARD_STYLES[style] || { bg: shown.backgroundColor, fg: shown.color };
    const model = cardModel(kit, review);
    const fonts = await cardFonts(model, `${kit.t('card_film')} ${kit.user.name || ''}`);
    const [backdrop, face, ...images] = await Promise.all([
        style === 'poster' ? loadImage(backgroundOf(kit, review)) : null,
        loadImage(kit.safeImageUrl(kit.user.photo || '')),
        ...model.posters.map(movieId => loadImage(kit.titleOf(movieId).posterUrl))
    ]);

    const setFont = (size, weight, { heading = false, spacing = 0 } = {}) => {
        context.font = `${weight} ${size}px ${heading ? fonts.heading : fonts.text}`;
        context.letterSpacing = `${spacing}px`;
    };
    // The picture fills the box and keeps its proportions, as object-fit: cover does.
    const cover = (image, x, y, width, height, zoom = 1) => {
        const scale = Math.max(width / image.width, height / image.height) * zoom;
        context.drawImage(image, x + (width - image.width * scale) / 2, y + (height - image.height * scale) / 2, image.width * scale, image.height * scale);
    };
    const cut = (text, width) => {
        let fitted = String(text);
        while (context.measureText(fitted).width > width && fitted.length > 2) fitted = `${fitted.slice(0, -2).trimEnd()}…`;
        return fitted;
    };
    // Lines as the page breaks them: at spaces and after hyphens. A text longer than `limit`
    // lines ends with the mark after the last word that fits, as line-clamp ends it.
    const wrap = (text, width, limit) => {
        const lines = [];
        let current = '';
        for (const piece of String(text).split(/(?<=[\s-])/)) {
            if (current && context.measureText((current + piece).trimEnd()).width > width) {
                if (lines.length === limit - 1) return [...lines, cut(`${current.trimEnd()}…`, width)];
                lines.push(current.trimEnd());
                current = '';
            }
            current += piece;
        }
        if (current.trim()) lines.push(cut(current.trimEnd(), width));
        return lines;
    };
    // One line set as the page sets it: in a box `leading` sizes tall whose top edge is `top`.
    const line = (text, x, top, size, leading, alpha = 1) => {
        const metrics = context.measureText(text);
        context.globalAlpha = alpha;
        context.fillText(text, x, top + (size * leading - metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2 + metrics.fontBoundingBoxAscent);
        context.globalAlpha = 1;
    };

    context.fillStyle = bg;
    context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    if (backdrop) {
        context.filter = 'blur(6px) brightness(0.42)';
        cover(backdrop, 0, 0, CARD_WIDTH, CARD_HEIGHT, 1.06);
        context.filter = 'none';
    }
    context.fillStyle = fg;
    context.strokeStyle = fg;
    context.textBaseline = 'alphabetic';

    // ---- The head, from the top: whose year, the year, the viewer type.
    // The avatar is the one circle.
    context.save();
    context.beginPath();
    context.arc(PAD + 40, 136, 40, 0, Math.PI * 2);
    if (face) {
        context.clip();
        cover(face, PAD, 96, 80, 80);
    } else {
        setFont(30, 700);
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        const initials = String(kit.user.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word.charAt(0).toUpperCase()).join('');
        context.fillText(initials, PAD + 40, 138);
    }
    context.restore();
    context.globalAlpha = 0.3;
    context.lineWidth = 3;
    context.beginPath();
    context.arc(PAD + 40, 136, 38.5, 0, Math.PI * 2);
    context.stroke();
    context.globalAlpha = 1;
    setFont(34, 600);
    line(cut(model.top, INNER - 104), PAD + 104, 96 + (80 - 34 * 1.2) / 2, 34, 1.2);
    setFont(400, 800, { heading: true, spacing: -24 });
    line(model.year, PAD - 16, 220, 400, 0.78);
    setFont(model.typeSize, 700, { heading: true });
    line(cut(model.type, INNER), PAD, 562, model.typeSize, 1.15);
    const headEnd = 562 + model.typeSize * 1.15;

    // ---- The foot, from the bottom: the product's name, the figures, the film of the year.
    const column = (INNER - 48) / 3;
    setFont(28, 500);
    const labels = model.stats.map(([, label]) => wrap(label, column, 2));
    const footTop = CARD_HEIGHT - PAD - 28 * 1.2;
    const statsTop = footTop - 64 - (2 + 40 + 68 * 1.1 + 8 + Math.max(1, ...labels.map(lines => lines.length)) * 28 * 1.2);
    setFont(72, 800, { heading: true, spacing: -1.44 });
    const title = model.film ? wrap(model.film, INNER, 2) : [];
    const filmTop = statsTop - 44 - (title.length ? 30 * 1.2 + 10 + title.length * 72 * 1.1 : 0);
    if (title.length) {
        title.forEach((text, index) => line(text, PAD, filmTop + 46 + index * 79.2, 72, 1.1));
        setFont(30, 500);
        line(kit.t('card_film'), PAD, filmTop, 30, 1.2, 0.65);
    }
    context.globalAlpha = 0.22;
    context.fillRect(PAD, statsTop, INNER, 2);
    context.globalAlpha = 1;
    model.stats.forEach(([value], index) => {
        const x = PAD + index * (column + 24);
        setFont(68, 800, { heading: true });
        line(cut(value, column), x, statsTop + 42, 68, 1.1);
        setFont(28, 500);
        labels[index].forEach((text, row) => line(text, x, statsTop + 124.8 + row * 33.6, 28, 1.2, 0.65));
    });
    setFont(28, 500);
    line(cut(model.foot, INNER), PAD, footTop, 28, 1.2, 0.6);

    // ---- The fan stands in the middle of what is left; the outer posters are drawn first.
    const middle = (headEnd + filmTop) / 2 - 16;
    fanOffsets(model.posters.length).map((offset, index) => ({ offset, image: images[index] }))
        .sort((first, second) => Math.abs(second.offset) - Math.abs(first.offset))
        .forEach(({ offset, image }) => {
            const scale = 1.12 - Math.abs(offset) * 0.06;
            context.save();
            context.translate(CARD_WIDTH / 2 + offset * 136, middle + offset * offset * 10);
            context.rotate((offset * 4 * Math.PI) / 180);
            context.scale(scale, scale);
            context.shadowColor = 'rgba(0, 0, 0, 0.35)';
            context.shadowBlur = 40;
            context.shadowOffsetY = 18;
            context.beginPath();
            context.roundRect(-150, -225, 300, 450, 14);
            context.fillStyle = bg;
            context.fill();
            context.shadowColor = 'transparent';
            if (image) {
                context.clip();
                cover(image, -150, -225, 300, 450);
            } else {
                context.fillStyle = fg;
                context.globalAlpha = 0.12;
                context.fill();
            }
            context.restore();
        });
    return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Canvas is empty'))), 'image/png'));
}

function saveCard(button, ctx) {
    return ctx.busy(button, async () => {
        try {
            const blob = await renderCard(ctx);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = ctx.kit.t('card_file', { year: ctx.review.year });
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            ctx.toast(ctx.kit.t('card_saved'), 'success');
        } catch (error) {
            console.warn('YearReview: card not saved', error);
            ctx.toast(ctx.kit.t('card_failed'), 'error');
        }
    });
}

function copyCard(button, ctx) {
    return ctx.busy(button, async () => {
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderCard(ctx) })]);
            ctx.toast(ctx.kit.t('card_copied'), 'success');
        } catch (error) {
            console.warn('YearReview: card not copied', error);
            ctx.toast(ctx.kit.t('card_copy_failed'), 'error');
        }
    });
}

export default {
    key: 'final',

    build(kit, review, memory) {
        const model = cardModel(kit, review);
        const background = backgroundOf(kit, review);
        const style = CARD_STYLES[memory.cardStyle] ? memory.cardStyle : '';
        const fan = fanOffsets(model.posters.length).map((offset, index) => `<span class="yr-card__sheet" style="--o:${offset}">${kit.poster(model.posters[index])}</span>`).join('');
        return {
            own: true,
            html: `
                ${kit.backdrop(background, { veil: 84 })}
                <div class="yr-final__card yr-pop">
                    <div class="yr-card${style ? ` yr-card--${style}` : ''}" data-card>
                        ${background ? `<img class="yr-card__bg" src="${kit.escape(background)}" alt="" referrerpolicy="no-referrer">` : ''}
                        <div class="yr-card__top">${kit.avatar(kit.user)}<span>${kit.escape(model.top)}</span></div>
                        <div class="yr-card__year">${kit.escape(model.year)}</div>
                        <div class="yr-card__type" style="font-size:${(model.typeSize / 10.8).toFixed(2)}cqi">${kit.escape(model.type)}</div>
                        <div class="yr-card__fan">${fan}</div>
                        ${model.film ? `<div class="yr-card__film"><span>${kit.escape(kit.t('card_film'))}</span><b>${kit.escape(model.film)}</b></div>` : ''}
                        <div class="yr-card__stats">${model.stats.map(([value, label]) => `<div><b>${kit.escape(value)}</b><span>${kit.escape(label)}</span></div>`).join('')}</div>
                        <div class="yr-card__foot">${kit.escape(model.foot)}</div>
                    </div>
                </div>
                <div class="yr-final__side">
                    <div class="yr-final__copy">
                        <div class="yr-kicker yr-rise" style="--d:1">${kit.escape(kit.t('final_kicker'))}</div>
                        <div class="yr-title yr-rise" style="--d:2">${kit.escape(kit.t('final_title'))}</div>
                        <p class="yr-lead yr-rise" style="--d:3">${kit.escape(kit.t('final_lead'))}</p>
                    </div>
                    <div class="yr-final__controls yr-rise" style="--d:4">
                        <div class="yr-seg" role="group" aria-label="${kit.escape(kit.t('card_style'))}">
                            ${STYLE_CHOICES.map(([value, key]) => `<button type="button" data-card-style="${value}" aria-pressed="${value === style}">${kit.escape(kit.t(key))}</button>`).join('')}
                        </div>
                        <div class="yr-final__actions">
                            <button class="yr-btn yr-btn--primary" type="button" data-save>${kit.icon('DOWNLOADS')}${kit.escape(kit.t('card_save'))}</button>
                            <button class="yr-btn" type="button" data-copy>${kit.icon('COPY')}${kit.escape(kit.t('card_copy'))}</button>
                            <button class="yr-btn" type="button" data-restart>${kit.icon('RESET')}${kit.escape(kit.t('card_restart'))}</button>
                        </div>
                    </div>
                </div>`
        };
    },

    click(event, ctx) {
        const target = event.target;
        const style = target.closest('[data-card-style]');
        if (style) {
            setStyle(ctx, style.dataset.cardStyle);
            return true;
        }
        const save = target.closest('[data-save]');
        if (save) {
            saveCard(save, ctx);
            return true;
        }
        const copy = target.closest('[data-copy]');
        if (copy) {
            copyCard(copy, ctx);
            return true;
        }
        return false;
    }
};
