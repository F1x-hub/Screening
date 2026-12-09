/**
 * The year in review as a full-screen story: one modal <dialog> that takes the whole window.
 * This file is the stage: the dialog, the progress segments with a timer per page, the left
 * and right zones and arrows, hold or Space to pause, Esc to close, the cuts between scenes,
 * count-ups and fitted lines. The pages themselves are scenes (year-review/scenes/<key>.js,
 * listed in year-review/scenes.js); the contract they follow is at the top of year-review/kit.js.
 * The data comes ready from YearReview.js and the view; a page whose data is missing is left
 * out, never shown with empty numbers. Colour comes only from posters and photos.
 * The stage loads its own stylesheets (shared/styles/year-review/), so it opens on any page.
 */

import { SceneKit } from './year-review/kit.js';
import { SCENES } from './year-review/scenes.js';

const DEFAULT_MS = 11000;
const HOLD_MS = 220;
/** Entrances of a page that came in by a cut start after most of the cut. */
const CUT_DELAY_MS = 260;
const STYLE_BASE = new URL('../../shared/styles/year-review/', import.meta.url);
// Until stage.css is read the dialog already covers the window in the page's colour.
const COVER = 'position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;overflow:hidden;background:var(--theme-bg-primary)';

// The story's numerals and Latin are set in Outfit up to this weight. Only a few pages link the
// family (the profile does, the ratings page stops at 700), so the stage brings it itself.
const FONT_FAMILY = 'Outfit';
const FONT_WEIGHT = 800;
const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&display=swap';
/** The first page waits for the font no longer than this; later it swaps in and the lines refit. */
const FONT_WAIT_MS = 900;
/** The waiting line gets this long to fade before the countdown takes the leader over. */
const WAIT_OUT_MS = 180;
/** A waiting leader whose turn never ends (a tab in the background) is not waited for longer. */
const TURN_LIMIT_MS = 1800;

let stylesReady = null;

/** Whether the document already declares the story's family at its heaviest weight. */
function hasStoryFont() {
    return [...document.fonts].some(face => {
        if (face.family.replace(/["']/g, '') !== FONT_FAMILY) return false;
        const [from, to = from] = String(face.weight).split(/\s+/).map(Number);
        return from <= FONT_WEIGHT && FONT_WEIGHT <= to;
    });
}

/** Links the story's font where the page has none, and waits a moment for its heaviest face. */
function loadFont() {
    if (!document.fonts) return Promise.resolve();
    const face = () => document.fonts.load(`${FONT_WEIGHT} 1em ${FONT_FAMILY}`).catch(() => {});
    const linked = hasStoryFont() ? Promise.resolve() : new Promise(resolve => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.dataset.yearReview = 'font';
        link.href = FONT_HREF;
        link.addEventListener('load', resolve, { once: true });
        // Offline the story plays in the page's fallback face.
        link.addEventListener('error', resolve, { once: true });
        document.head.append(link);
    });
    return Promise.race([linked.then(face), new Promise(resolve => setTimeout(resolve, FONT_WAIT_MS))]);
}

/** Links stage.css, one stylesheet per scene and the font, once per document. */
function loadStyles() {
    if (stylesReady) return stylesReady;
    const names = ['stage', ...SCENES.map(scene => scene.key)];
    const sheets = names.map(name => new Promise(resolve => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.dataset.yearReview = name;
        link.href = new URL(`${name}.css`, STYLE_BASE).href;
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', () => {
            console.warn(`YearReview: stylesheet ${name}.css did not load`);
            resolve();
        }, { once: true });
        document.head.append(link);
    }));
    stylesReady = Promise.all([...sheets, loadFont()]);
    return stylesReady;
}

const easeOut = t => 1 - (1 - t) ** 4;

export class YearReviewStory {
    /**
     * @param {object} options
     * @param {object} options.i18n - the page's I18n instance
     * @param {Function} options.escape - quote-safe HTML escaper
     * @param {Function} options.safeImageUrl - image URL filter
     * @param {Function} options.movieUrl - Movie Details URL by movie ID
     */
    constructor({ i18n, escape, safeImageUrl, movieUrl }) {
        this.i18n = i18n;
        this.escape = escape;
        this.safeImageUrl = safeImageUrl;
        this.movieUrl = movieUrl;
        this.kit = new SceneKit({ i18n, escape, safeImageUrl, movieUrl });
        /** The <dialog> while the stage is shown (waiting or playing), null otherwise. */
        this.dialog = null;
        /** True while the waiting stage of openPending() is shown. */
        this.pending = false;
        this.list = null;
        this.slides = [];
        this.bars = [];
        this.counters = [];
        this.raf = 0;
        this.index = -1;
        this.elapsed = 0;
        this.started = 0;
        this.clock = 0;
        this.paused = false;
        this.waiting = false;
        // What a scene keeps between openings (the card style), by scene key.
        this.memory = {};
        /** Called when the last page comes up, once per opening. */
        this.onFinal = null;
        /** Called after the stage closed, however it did. */
        this.onClose = null;
        this.onVisibility = () => { if (document.hidden) this.setPaused(true); };
    }

    // ---- Text (the view uses these too) ---------------------------------------------

    get locale() {
        return this.kit.locale;
    }

    t(key, params = {}) {
        return this.kit.t(key, params);
    }

    /** A text whose noun form follows the number: `key_one`, `key_few`, `key_many`, `key_other`. */
    tn(key, n, params = {}) {
        return this.kit.tn(key, n, params);
    }

    /** A page is on: the keys and the taps page through the story. */
    get playing() {
        return Boolean(this.list) && this.index >= 0;
    }

    // ---- Opening and closing -----------------------------------------------------------

    /**
     * Shows the stage at once with the waiting scene («в зале гаснет свет») while the caller
     * loads the data. A following open() goes on in the same dialog; close() cancels it.
     * `dialog` is null again once the person closed the stage.
     * @param {object} context - {year, user, opener}; `user` may be missing
     */
    openPending({ year, user = null, opener = null } = {}) {
        this.close();
        this.opener = opener || document.activeElement;
        this.mount({ year, user, waiting: true });
        this.pending = true;
    }

    /**
     * Opens the story, or goes on in the waiting stage of openPending().
     * @param {object} review - buildYearReview() plus the view's extra parts
     * @param {object} context - {titles, movies, user, opener, atCard}
     */
    open(review, { titles, movies, user, opener = null, atCard = false }) {
        const continued = Boolean(this.dialog && this.pending);
        if (!continued) {
            this.close();
            this.opener = opener || document.activeElement;
            this.mount({ year: review.year, user, waiting: false });
        }
        this.pending = false;
        this.review = review;
        this.user = user;
        this.kit.use({ titles, movies, user });
        this.released = new Set();
        this.finalShown = false;
        this.list = this.pages(review);

        const dialog = this.dialog;
        dialog.setAttribute('aria-label', this.t('dialog_label', { year: review.year }));
        dialog.querySelector('.yr-meta__who').innerHTML = this.who(review.year, user);
        dialog.querySelector('.yr-progress').innerHTML = this.list.map(() => '<i></i>').join('');
        dialog.querySelector('.yr-slides').insertAdjacentHTML('beforeend', this.list.map((page, index) => `
            <section class="yr-slide yr-slide--${page.key}${page.className ? ` ${page.className}` : ''}${page.ink ? ' yr-ink' : ''}${page.dark ? ' yr-dark' : ''}" data-index="${index}" aria-hidden="true" inert>${page.html}</section>`).join(''));
        this.slides = [...dialog.querySelectorAll('.yr-slide[data-index]')];
        this.bars = [...dialog.querySelectorAll('.yr-progress i')];
        this.index = -1;
        this.setPaused(false);
        cancelAnimationFrame(this.raf);
        this.last = 0;
        this.raf = requestAnimationFrame(now => this.tick(now));
        document.addEventListener('visibilitychange', this.onVisibility);
        // The first page starts once the stage can be seen, so its countdown is never played
        // behind the cover. Over a waiting leader that is already up it starts as the hand
        // closes a turn: the same leader goes on and begins to count.
        this.revealed
            .then(() => (this.dialog === dialog && this.index < 0 && continued && !atCard ? this.leaderTurn(dialog) : false))
            .then(led => {
                if (this.dialog !== dialog || this.index >= 0) return;
                this.show(atCard ? this.list.length - 1 : 0, { cut: continued && atCard ? undefined : 'none', opening: !led });
            });
    }

    /**
     * Resolves when the countdown may take over from the waiting stage: at once (false) while
     * the waiting leader has not come up yet, else (true) at the end of its hand's turn.
     */
    leaderTurn(dialog) {
        const wait = dialog.querySelector('[data-wait]');
        const frame = wait?.querySelector('.yr-leader__frame');
        const sweep = wait?.querySelector('.yr-leader__sweep');
        if (this.reduced || !sweep || !(Number(getComputedStyle(frame).opacity) > 0)) return Promise.resolve(false);
        wait.classList.add('is-going');
        return new Promise(resolve => {
            const since = performance.now();
            const done = () => {
                clearTimeout(limit);
                sweep.removeEventListener('animationiteration', turn);
                resolve(true);
            };
            const turn = () => { if (performance.now() - since >= WAIT_OUT_MS) done(); };
            const limit = setTimeout(done, TURN_LIMIT_MS);
            sweep.addEventListener('animationiteration', turn);
        });
    }

    close() {
        if (!this.dialog) return;
        this.leaveScene();
        cancelAnimationFrame(this.raf);
        clearTimeout(this.holdTimer);
        this.resizer?.disconnect();
        document.removeEventListener('visibilitychange', this.onVisibility);
        const dialog = this.dialog;
        this.dialog = null;
        this.pending = false;
        this.list = null;
        this.slides = [];
        this.bars = [];
        this.counters = [];
        this.index = -1;
        if (dialog.open) dialog.close();
        dialog.remove();
        if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
        this.onClose?.();
    }

    /** «Сеанс 2026 · 1 янв — 31 дек» with the viewer's avatar, when there is a viewer. */
    who(year, user) {
        const period = `${this.kit.date(new Date(year, 0, 1), { day: 'numeric', month: 'short' })} — ${this.kit.date(new Date(year, 11, 31), { day: 'numeric', month: 'short' })}`;
        return `${user ? this.kit.avatar(user) : ''}<b>${this.escape(this.t('session', { year }))}</b><span>${this.escape(period.replace(/\./g, ''))}</span>`;
    }

    /** Builds the dialog and shows it; the content appears once the stylesheets are read. */
    mount({ year, user, waiting }) {
        this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const dialog = document.createElement('dialog');
        dialog.className = `yr-layer${waiting ? ' is-pending' : ''}`;
        dialog.style.cssText = COVER;
        dialog.setAttribute('aria-label', this.t('dialog_label', { year }));
        dialog.innerHTML = `
            <div class="yr-story" tabindex="-1" style="opacity:0">
                <div class="yr-slides">
                    <div class="yr-tap yr-tap--prev" data-prev aria-hidden="true"></div>
                    <div class="yr-tap yr-tap--next" data-next aria-hidden="true"></div>
                    ${waiting ? `
                    <section class="yr-slide yr-slide--wait is-active" data-wait>
                        <div class="yr-leader yr-leader--wait" aria-hidden="true"><div class="yr-leader__frame"><div class="yr-leader__sweep"></div></div></div>
                        <p class="yr-wait__text" role="status">${this.escape(this.t('pending'))}</p>
                    </section>` : ''}
                </div>
                <div class="yr-top">
                    <div class="yr-progress"></div>
                    <div class="yr-meta">
                        <div class="yr-meta__who">${this.who(year, user)}</div>
                        <span class="yr-grow"></span>
                        <button class="yr-icon-btn" type="button" data-pause aria-label="${this.escape(this.t('pause'))}">${this.kit.icon('PAUSE')}</button>
                        <button class="yr-icon-btn" type="button" data-close aria-label="${this.escape(this.t('close'))}">${this.kit.icon('CLOSE')}</button>
                    </div>
                </div>
                <button class="yr-side yr-side--prev" type="button" data-prev aria-label="${this.escape(this.t('prev'))}">${this.kit.icon('CHEVRON_LEFT')}</button>
                <button class="yr-side yr-side--next" type="button" data-next aria-label="${this.escape(this.t('next'))}">${this.kit.icon('CHEVRON_RIGHT')}</button>
                <div class="yr-paused" aria-hidden="true">${this.escape(this.t('paused'))}</div>
            </div>`;
        document.body.append(dialog);
        this.dialog = dialog;
        this.story = dialog.querySelector('.yr-story');
        this.paused = false;
        this.bind();
        dialog.showModal();
        // Focus sits on the story, so Space pauses instead of pressing the close button. Until
        // the stylesheets are read the story is transparent, not hidden: a hidden element
        // cannot take focus, and the keys would go to the page under the dialog.
        this.story.focus({ preventScroll: true });
        this.layout();
        this.revealed = loadStyles().then(() => {
            if (this.dialog !== dialog) return;
            dialog.style.cssText = '';
            this.story.style.opacity = '';
            // The page's time starts when it can be seen.
            this.elapsed = 0;
            this.clock = 0;
            this.started = performance.now();
            this.layout();
            document.fonts?.ready.then(() => this.layout());
        });
    }

    // ---- Pages ---------------------------------------------------------------------------

    pages(review) {
        const pages = [];
        for (const scene of SCENES) {
            let page = null;
            try {
                page = scene.build(this.kit, review, (this.memory[scene.key] ??= {}));
            } catch (error) {
                console.warn(`YearReview: scene ${scene.key} left out`, error);
            }
            if (page) pages.push({ ...page, key: scene.key, scene });
        }
        // The poles alternate; a page with its own background takes no turn.
        let pole = 0;
        for (const page of pages) {
            if (page.own) continue;
            page.ink = pole % 2 === 1;
            pole++;
        }
        return pages;
    }

    /** What a scene's enter(), leave() and click() get. */
    context(page = this.list?.[this.index]) {
        if (!page) return null;
        const story = this;
        page.context ??= {
            key: page.key,
            slide: this.slides[this.list.indexOf(page)],
            dialog: this.dialog,
            review: this.review,
            kit: this.kit,
            memory: (this.memory[page.key] ??= {}),
            reduced: this.reduced,
            get paused() { return story.paused; },
            next: () => this.show(this.index + 1),
            prev: () => this.show(this.index - 1),
            restart: () => this.show(0),
            release: () => this.release(page),
            toast: (message, type) => this.toast(message, type),
            busy: (button, action) => this.withPending(button, action)
        };
        return page.context;
    }

    callScene(hook, page = this.list?.[this.index], event = null) {
        const handler = page?.scene?.[hook];
        if (!handler) return false;
        try {
            return event ? handler.call(page.scene, event, this.context(page)) : handler.call(page.scene, this.context(page));
        } catch (error) {
            console.warn(`YearReview: ${page.key}.${hook}() failed`, error);
            return false;
        }
    }

    leaveScene() {
        if (this.list && this.index >= 0) this.callScene('leave');
    }

    duration(index = this.index) {
        return this.list?.[index]?.ms || DEFAULT_MS;
    }

    paint() {
        const ms = this.duration();
        this.bars.forEach((bar, index) => bar.style.setProperty('--fill', index < this.index ? 1 : index > this.index ? 0 : Math.min(this.elapsed / ms, 1)));
        for (const counter of this.counters) {
            if (counter.done) continue;
            const progress = Math.max(0, Math.min(1, (this.clock - counter.delay) / counter.ms));
            counter.done = progress >= 1;
            counter.element.textContent = this.kit.format(counter.value * easeOut(progress), counter.format);
        }
    }

    tick(now) {
        if (!this.dialog || !this.list) return;
        // Before the first page is up there is nothing to time.
        if (this.index < 0) {
            this.raf = requestAnimationFrame(next => this.tick(next));
            return;
        }
        const passed = Math.min(now - (this.last || now), 100);
        this.last = now;
        if (!this.paused) this.clock += passed;
        if (!this.paused && !this.waiting) this.elapsed = now - this.started;
        else this.started = now - this.elapsed;
        this.paint();
        if (this.elapsed >= this.duration() && this.index < this.list.length - 1) this.show(this.index + 1);
        this.raf = requestAnimationFrame(next => this.tick(next));
    }

    /**
     * Moves to a page. The page before stays under the new one for the time of the cut.
     * @param {number} target
     * @param {object} [options]
     * @param {'wipe'|'fade'|'none'} [options.cut] - instead of the page's own cut
     * @param {boolean} [options.opening] - the page comes up out of the dark, not after a leader
     */
    show(target, { cut, opening = false } = {}) {
        if (!this.list) return;
        const index = Math.max(0, Math.min(this.list.length - 1, target));
        if (index === this.index) return;
        // Moving to another page plays it: a paused page would stay blank before its entrance.
        this.setPaused(false);
        this.leaveScene();
        this.dialog.classList.remove('is-pending');
        const wait = this.dialog.querySelector('[data-wait]');
        const before = this.index >= 0 ? this.slides[this.index] : wait;
        const back = index < this.index;
        this.index = index;
        const page = this.list[index];
        const slide = this.slides[index];
        const kind = this.reduced || !before ? 'none' : (cut || page.cut || (page.dark ? 'fade' : 'wipe'));

        for (const other of this.slides) {
            if (other === slide) continue;
            other.classList.remove('is-entering', 'is-fade', 'is-back');
            other.classList.toggle('is-leaving', kind !== 'none' && other === before);
            if (other !== before || kind === 'none') other.classList.remove('is-active');
            other.setAttribute('aria-hidden', 'true');
            other.inert = true;
        }
        if (wait) {
            if (kind === 'none' || wait !== before) wait.remove();
            else wait.classList.add('is-leaving');
        }
        slide.classList.remove('is-active', 'is-leaving', 'is-entering', 'is-fade', 'is-back', 'is-opening');
        slide.classList.toggle('is-opening', opening);
        slide.style.setProperty('--yr-in', kind === 'none' ? '0ms' : `${CUT_DELAY_MS}ms`);
        void slide.offsetWidth;
        slide.classList.add('is-active');
        if (kind !== 'none') {
            slide.classList.add('is-entering');
            slide.classList.toggle('is-fade', kind === 'fade');
            slide.classList.toggle('is-back', back);
        }
        slide.setAttribute('aria-hidden', 'false');
        slide.inert = false;

        const top = page.dark ? 'var(--ui-broadcast-content)' : page.ink ? 'var(--theme-bg-primary)' : 'var(--ui-color-content)';
        this.story.style.setProperty('--yr-top', top);
        this.dialog.querySelector('.yr-side--prev').disabled = index === 0;
        this.dialog.querySelector('.yr-side--next').disabled = index === this.list.length - 1;
        this.elapsed = 0;
        this.clock = kind === 'none' ? 0 : -CUT_DELAY_MS;
        this.started = performance.now();
        this.waiting = Boolean(page.wait) && !this.released.has(page.key);
        if (index === this.list.length - 1) this.elapsed = this.duration();
        this.prepare(slide);
        this.callScene('enter');
        this.paint();
        if (index === this.list.length - 1 && !this.finalShown) {
            this.finalShown = true;
            this.onFinal?.();
        }
    }

    /** The cut is over: the page under it leaves the stage. */
    settle(slide) {
        slide.classList.remove('is-entering', 'is-fade', 'is-back');
        for (const other of this.slides) {
            if (other !== slide) other.classList.remove('is-active', 'is-leaving');
        }
        this.dialog?.querySelector('[data-wait]')?.remove();
    }

    /** Ends a page's `wait`: its timer starts now, and coming back to it waits no more. */
    release(page) {
        this.released.add(page.key);
        if (this.list?.[this.index] !== page) return;
        this.waiting = false;
        this.elapsed = 0;
        this.started = performance.now();
    }

    /** Fits the page's lines and arms its count-ups. */
    prepare(slide) {
        this.fit(slide);
        this.counters = [...slide.querySelectorAll('[data-count]')].map(node => ({
            element: node.querySelector('.yr-count__live'),
            value: Number(node.dataset.count) || 0,
            format: node.dataset.countFormat || 'number',
            delay: Number(node.dataset.countDelay) || 0,
            ms: Number(node.dataset.countMs) || 1400,
            done: false
        })).filter(counter => counter.element);
        if (this.reduced) {
            for (const counter of this.counters) counter.element.textContent = this.kit.format(counter.value, counter.format);
            this.counters = [];
        }
    }

    /**
     * [data-fit]: whole lines, never broken inside a word. The size is the largest one, up to
     * the stylesheet's own, at which the widest line fits the element's width.
     */
    fit(slide) {
        for (const element of slide.querySelectorAll('[data-fit]')) {
            element.style.fontSize = '';
            const max = parseFloat(getComputedStyle(element).fontSize);
            const room = element.clientWidth;
            const widest = Math.max(0, ...[...element.children].map(line => line.scrollWidth));
            if (room > 0 && widest > room) element.style.fontSize = `${Math.floor(max * room / widest)}px`;
        }
    }

    /** The window changed: the fitted lines follow it. */
    layout() {
        if (!this.dialog) return;
        const slide = this.slides[this.index];
        if (slide) this.fit(slide);
    }

    setPaused(value) {
        if (this.paused === value && this.dialog?.dataset.ready) return;
        this.paused = value;
        if (!this.dialog) return;
        this.dialog.dataset.ready = 'true';
        this.story.classList.toggle('is-paused', value);
        const button = this.dialog.querySelector('[data-pause]');
        button.setAttribute('aria-label', this.t(value ? 'resume' : 'pause'));
        button.setAttribute('aria-pressed', String(value));
        button.innerHTML = this.kit.icon(value ? 'PLAY' : 'PAUSE');
    }

    /** The shared toast, moved into the dialog: the page's own layer lies under the stage. */
    toast(message, type = 'info', ...rest) {
        globalThis.Utils?.showToast?.(message, type, ...rest);
        const toast = document.querySelector('.utils-toast');
        if (toast && this.dialog) this.dialog.append(toast);
    }

    async withPending(button, action) {
        if (button.disabled) return;
        button.disabled = true;
        button.classList.add('btn--pending');
        button.setAttribute('aria-busy', 'true');
        try {
            await action();
        } finally {
            button.disabled = false;
            button.classList.remove('btn--pending');
            button.removeAttribute('aria-busy');
        }
    }

    bind() {
        const dialog = this.dialog;
        let held = false;
        // Esc closes the dialog natively. The cleanup runs on `cancel` already: `close` comes
        // with the next frame, and until then `dialog` must not name a stage that is gone.
        dialog.addEventListener('cancel', () => { if (this.dialog === dialog) this.close(); });
        dialog.addEventListener('close', () => { if (this.dialog === dialog) this.close(); });
        dialog.addEventListener('click', event => {
            if (held) {
                held = false;
                return;
            }
            const target = event.target;
            if (target.closest('[data-close]')) { this.close(); return; }
            if (!this.playing) return;
            // A mouse click leaves focus on the story, where Space still pauses.
            if (event.detail > 0 && target.closest('[data-prev], [data-next], [data-pause]')) queueMicrotask(() => this.story?.focus({ preventScroll: true }));
            if (target.closest('.yr-slide') && this.callScene('click', undefined, event)) return;
            if (!this.dialog) return;
            if (target.closest('[data-next]')) { this.show(this.index + 1); return; }
            if (target.closest('[data-prev]')) { this.show(this.index - 1); return; }
            if (target.closest('[data-restart]')) { this.show(0); return; }
            if (target.closest('[data-pause]')) this.setPaused(!this.paused);
        });
        const slides = dialog.querySelector('.yr-slides');
        slides.addEventListener('pointerdown', event => {
            if (!this.playing || event.button !== 0 || event.target.closest('button, a, input, select, textarea, [data-live]')) return;
            clearTimeout(this.holdTimer);
            this.holdTimer = setTimeout(() => {
                held = true;
                this.setPaused(true);
            }, HOLD_MS);
        });
        const release = () => {
            clearTimeout(this.holdTimer);
            if (held) {
                this.setPaused(false);
                // The click that follows a hold is not a tap.
                setTimeout(() => { held = false; }, 0);
            }
        };
        slides.addEventListener('pointerup', release);
        slides.addEventListener('pointercancel', release);
        slides.addEventListener('pointerleave', release);
        slides.addEventListener('animationend', event => {
            if (event.target.classList?.contains('is-entering') && event.animationName.startsWith('yr-cut')) this.settle(event.target);
        });
        dialog.addEventListener('keydown', event => {
            if (!this.playing) return;
            if (event.target.closest?.('button') && (event.key === ' ' || event.key === 'Enter')) return;
            if (event.key === 'ArrowRight') { event.preventDefault(); this.show(this.index + 1); }
            else if (event.key === 'ArrowLeft') { event.preventDefault(); this.show(this.index - 1); }
            else if (event.key === ' ') { event.preventDefault(); this.setPaused(!this.paused); }
        });
        this.resizer = new ResizeObserver(() => this.layout());
        this.resizer.observe(dialog);
    }
}
