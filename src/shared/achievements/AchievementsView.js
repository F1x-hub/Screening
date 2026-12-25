/**
 * The achievements tab of the profile: rank and overall progress, filters,
 * every achievement grouped by category, and a dialog that pages through all
 * tiers of one achievement with its unlock date and the share of users who
 * reached that tier.
 *
 * Progress to the next tier is known only for the signed-in owner (it is
 * recomputed here); other users see the tiers stored on their user document.
 * Cards are built when the data changes; a filter only hides and shows them.
 */
import { ACHIEVEMENTS, ACHIEVEMENTS_BY_ID, CATEGORIES, clampTier, textKey, yearLabel } from './AchievementCatalog.js';
import { frameChoices, frameLevel, inSeason, migrateLegacy, rankFor, rankThresholds, totalPoints, upcomingSeasonYear } from './AchievementEngine.js';
import { renderAvatarFrame, renderBadge } from './AchievementBadge.js';
import { AchievementService } from './AchievementService.js';
import { announceAchievements } from './AchievementNotice.js';
import { CatPeek } from './CatPeek.js';
import { CAT_FRAME, TRAIL_ID, TRAIL_STEPS, catFrameUnlocked, trailSteps } from './catTrail.js';
import { setMarkup } from '../utils/setMarkup.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const NO_FRAME_MARK = '<span class="ach-frame-none"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true">'
    + '<path stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg></span>';

const ELEMENT_IDS = ['achIntro', 'achFramePrev', 'achFrameNext', 'achFrameName', 'achFramePhoto', 'achRankFrame', 'achRankName', 'achRankNext', 'achRankBar',
    'achEarned', 'achTiers', 'achTiersBar', 'achFilters', 'achFilterProgress', 'achNote', 'achSections', 'achEmpty', 'achEmptyText', 'achLoader',
    'achMessage', 'achMessageText', 'achRetry', 'achModal', 'achClose', 'achPrev', 'achNext', 'achDialogTags', 'achDialogBadge',
    'achDialogTitle', 'achDialogCondition', 'achDialogLevel', 'achDialogText', 'achDialogProgress', 'achDialogBar'];
/** A tier earned this recently is marked «Новое». */
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;
/** At most this share of users makes a tier rare. */
const RARE_SHARE = 10;
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class AchievementsView {
    /**
     * @param {Object} options
     * @param {Object} options.i18n
     * @param {Object} options.db - Firestore (compat)
     * @param {Object} [options.profileService] - for a service of its own when none is given
     * @param {AchievementService} [options.service] - the page's one service
     * @param {Function} [options.recompute] - uid → the page's one recompute promise; the page
     *   stores and announces its result
     * @param {Function} [options.onSynced] - receives {stored, points} after a write made here
     * @param {Function} [options.onFrameChange]
     */
    constructor({ i18n, db, profileService = null, service = null, recompute = null, onSynced = null, onFrameChange = null }) {
        this.i18n = i18n;
        this.db = db;
        this.service = service || new AchievementService({ db, profileService });
        this.recompute = recompute || (uid => this.service.sync(uid, this.profile).then(result => {
            announceAchievements(result, { i18n });
            return result;
        }));
        this.onSynced = onSynced;
        this.onFrameChange = onFrameChange;
        this.filter = 'all';
        this.stored = {};
        this.results = null;
        this.stats = null;
        this.isOwn = false;
        this.loadedUid = null;
        // Drawn from this browser's copy of the profile, before the database answered.
        this.isKept = false;
        this.loading = false;
        this.failed = false;
        // A frame not yet earned (the cat's, or a rank still ahead) looked at in the picker without being chosen.
        this.preview = null;
        this.dialog = null;
        this.el = Object.fromEntries(ELEMENT_IDS.map(id => [id, document.getElementById(id)]));
        this.photo = document.getElementById('profilePhoto');
        if (this.photo && this.el.achFramePhoto) {
            new MutationObserver(() => this.copyPhoto()).observe(this.photo, { subtree: true, childList: true, characterData: true, attributeFilter: ['src', 'style'] });
            this.copyPhoto();
        }
        this.bindEvents();
    }

    /** The header's photo (or initials) drawn inside the previewed frame; the header loads it late and can replace it. */
    copyPhoto() {
        const copy = this.photo.cloneNode(true);
        copy.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
        this.el.achFramePhoto.replaceChildren(...copy.childNodes);
    }

    t(key, params = {}) {
        let text = this.i18n.get(`achievements.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    }

    /** An achievement's text; a yearly one reads its series' text with its year. */
    item(id, field, params = {}) {
        const def = ACHIEVEMENTS_BY_ID[id];
        return this.t(`items.${textKey(def) ?? id}.${field}`, { year: yearLabel(def), ...params });
    }

    /** An optional text, or '' when the locale has none. */
    optional(key) {
        const full = `achievements.${key}`;
        const text = this.i18n.get(full);
        return text && text !== full ? text : '';
    }

    get locale() {
        return this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    }

    number(value) {
        return Number(value).toLocaleString(this.locale);
    }

    /** «1 240 очков» with the plural the number takes. */
    points(value) {
        const rule = new Intl.PluralRules(this.locale).select(value);
        const text = this.optional(`points_${rule}`) || this.t('points_other');
        return text.replace('{n}', this.number(value));
    }

    /** Forget the shown profile (another user was opened). */
    reset() {
        this.loadedUid = null;
        this.results = null;
        this.stored = {};
        this.preview = null;
        this.failed = false;
        this.closeDialog();
    }

    /**
     * Shows a profile's achievements. The owner's progress is recomputed once
     * per profile load; switching tabs back and forth does not repeat reads.
     * @param {boolean} [options.isKept] - this browser's copy: its tiers are drawn at once,
     *   and everything asked of the database waits for the profile itself
     */
    async show({ uid, isOwn, profile, isKept = false }) {
        if (!uid || !profile) return;
        this.isOwn = Boolean(isOwn);
        this.profile = profile;
        if (this.loadedUid === uid && this.isKept === isKept) {
            this.render();
            return;
        }
        this.loadedUid = uid;
        this.isKept = isKept;
        this.results = null;
        this.failed = false;
        // Another user's record may still hold a yearly series under its old id.
        this.stored = migrateLegacy(profile.achievements).stored;
        this.el.achIntro.hidden = !this.isOwn;
        this.el.achNote.hidden = this.isOwn;
        this.el.achNote.textContent = this.isOwn ? '' : this.t('other_note');
        // Progress is known only for the owner: another profile has no «В процессе».
        this.el.achFilterProgress.hidden = !this.isOwn;
        if (!this.isOwn && this.filter === 'progress') this.setFilter('all');
        this.loading = this.isOwn && !isKept;
        this.render();
        if (isKept) return;
        this.loadStats().then(() => this.loadedUid === uid && this.render());
        if (this.isOwn) await this.runRecompute(uid);
    }

    async runRecompute(uid) {
        this.loading = true;
        this.failed = false;
        this.renderStatus();
        try {
            this.syncing = this.recompute(uid);
            const synced = await this.syncing;
            if (this.loadedUid !== uid) return;
            this.stored = synced.stored;
            this.results = Object.fromEntries(synced.results.map(result => [result.id, result]));
        } catch (error) {
            if (this.loadedUid !== uid) return;
            console.warn('[Achievements] Recompute failed:', error);
            this.failed = true;
        } finally {
            if (this.loadedUid === uid) {
                this.loading = false;
                this.render();
            }
        }
    }

    /** Share of users per tier, maintained by the aggregateAchievementStats function. */
    async loadStats() {
        if (this.stats) return;
        try {
            const snapshot = await this.db.collection('achievementStats').doc('global').get();
            this.stats = snapshot.exists ? snapshot.data() : { participants: 0, tiers: {} };
        } catch (error) {
            console.warn('[Achievements] Owner shares unavailable:', error?.code || error);
            this.stats = { participants: 0, tiers: {} };
        }
    }

    /**
     * Who else has a tier: {percent, rare, only} or null when unknown. A zero count means
     * the statistics have not counted the tier yet.
     */
    shareOf(id, tier) {
        const participants = Number(this.stats?.participants) || 0;
        const count = Number(this.stats?.tiers?.[id]?.[tier]) || 0;
        if (participants <= 0 || count <= 0) return null;
        const percent = Math.min(100, (count / participants) * 100);
        return {
            percent: percent.toLocaleString(this.locale, { maximumFractionDigits: percent < 10 ? 1 : 0 }),
            rare: percent <= RARE_SHARE,
            // Only the owner has it so far.
            only: count === 1 && this.isOwn && this.tierOf(id) >= tier
        };
    }

    shareChip(id, tier) {
        const share = this.shareOf(id, tier);
        if (!share) return '';
        if (share.only) return `<span class="ach-chip ach-chip--rare">${escape(this.t('share_only'))}</span>`;
        return share.rare
            ? `<span class="ach-chip ach-chip--rare">${escape(this.t('share_rare', { n: share.percent }))}</span>`
            : `<span class="ach-chip ach-chip--share">${escape(this.t('share', { n: share.percent }))}</span>`;
    }

    /** The open den plays a step the recompute found; false when it is closed. */
    advanceDen(step) {
        return Boolean(this.den?.advance?.(step));
    }

    tierOf(id) {
        return clampTier(ACHIEVEMENTS_BY_ID[id], this.stored[id]?.tier);
    }

    stateOf(def) {
        const tier = this.tierOf(def.id);
        if (tier >= def.tiers.length) return 'done';
        if (tier > 0) return 'earned';
        const progress = this.results?.[def.id];
        return progress && progress.value > 0 ? 'progress' : 'locked';
    }

    matchesFilter(state) {
        if (this.filter === 'earned') return state === 'earned' || state === 'done';
        if (this.filter === 'progress') return state === 'progress' || state === 'earned';
        if (this.filter === 'locked') return state === 'locked';
        return true;
    }

    isSecret(def) {
        return def.hidden && this.tierOf(def.id) === 0;
    }

    /** Earned within the last week: the card says «Новое». */
    isNew(def, now = Date.now()) {
        const tier = this.tierOf(def.id);
        const at = Date.parse(this.stored[def.id]?.at?.[tier] ?? '');
        return tier > 0 && Number.isFinite(at) && now - at < NEW_FOR_MS;
    }

    /**
     * The achievements the page lists: every lasting one and, of a yearly series,
     * the years earned plus the one whose window runs now or opens next. A year
     * missed is not listed.
     */
    visibleDefs(now = Date.now()) {
        return ACHIEVEMENTS.filter(def => def.year === undefined || this.tierOf(def.id) > 0 || def.year === upcomingSeasonYear(def.season, now));
    }

    /** A season boundary as «15 декабря» / "15 December": day before month, as the texts write dates. */
    seasonDay({ month, day }) {
        const locale = this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-GB';
        return new Date(2000, month - 1, day).toLocaleDateString(locale, { day: 'numeric', month: 'long' });
    }

    /** {start, end} for a seasonal achievement's condition text. */
    seasonDates(def) {
        return def.season ? { start: this.seasonDay(def.season.start), end: this.seasonDay(def.season.end) } : {};
    }

    /**
     * When a seasonal achievement not earned yet can be earned: until its last day while the
     * season runs (marked), otherwise from its first. A secret one shows it too, so nobody
     * misses its season for a year.
     */
    seasonChip(def, now = Date.now()) {
        if (!def.season || this.tierOf(def.id) > 0) return '';
        return inSeason(def.season, now)
            ? `<span class="ach-chip ach-chip--live">${escape(this.t('season_until', { date: this.seasonDay(def.season.end) }))}</span>`
            : `<span class="ach-chip">${escape(this.t('season_from', { date: this.seasonDay(def.season.start) }))}</span>`;
    }

    /** «Ступень II из V»; a one-off has none. */
    tierLabel(def, tier) {
        return def.oneOff ? '' : this.t('tier_of', { n: ROMAN[tier - 1] ?? tier, m: ROMAN[def.tiers.length - 1] ?? def.tiers.length });
    }

    /** What a secret achievement says before it is earned: its hint, or nothing at all. */
    secretText(def) {
        if (def.trail && this.isOwn) return this.t(`cat.title_${trailSteps(this.stored)}`);
        return this.optional(`items.${textKey(def) ?? def.id}.hint`) || this.t('hidden_text');
    }

    render() {
        const visible = this.visibleDefs();
        const totalTiers = visible.reduce((sum, def) => sum + def.tiers.length, 0);
        const reachedTiers = visible.reduce((sum, def) => sum + this.tierOf(def.id), 0);
        const earned = visible.filter(def => this.tierOf(def.id) > 0).length;
        const rank = rankFor(totalPoints(this.stored));
        const points = this.points(rank.points);
        this.renderFramePicker(rank.level);
        this.el.achRankName.textContent = rank.level ? this.t('rank_' + rank.level) : this.t('rank_none');
        this.el.achRankNext.textContent = rank.next === null
            ? `${points} · ${this.t('rank_max')}`
            : `${points} · ${this.t('rank_next', { name: this.t('rank_' + (rank.level + 1)), left: this.points(rank.next - rank.points) })}`;
        this.el.achRankBar.style.width = Math.round(rank.progress * 100) + '%';
        this.el.achEarned.textContent = this.t('earned_count', { n: earned, m: visible.length });
        this.el.achTiers.textContent = this.t('tiers_progress', { n: reachedTiers, m: totalTiers });
        this.el.achTiersBar.style.width = `${Math.round((reachedTiers / totalTiers) * 100)}%`;
        const cards = CATEGORIES.map(category => {
            const all = visible.filter(def => def.category === category);
            if (!all.length) return '';
            const got = all.filter(def => this.tierOf(def.id) > 0).length;
            return `<section class="ach-section" data-category="${category}">
                <div class="section-header"><h2>${escape(this.t(`cat_${category}`))}</h2><span class="section-header__count">${got} / ${all.length}</span></div>
                <div class="ach-grid">${all.map(def => this.cardHTML(def)).join('')}</div>
            </section>`;
        }).join('');
        // Every drawing of a badge numbers its clip paths anew.
        setMarkup(this.el.achSections, cards, cards.replace(/\bach\d+/g, 'ach'));
        this.applyFilter();
        this.renderStatus();
        if (this.dialog) this.renderDialog();
    }

    /** Shows the cards the filter keeps; a filter that keeps none says so. */
    applyFilter() {
        let shown = 0;
        this.el.achSections.querySelectorAll('.ach-section').forEach(section => {
            let inSection = 0;
            section.querySelectorAll('.ach-card').forEach(card => {
                const keep = this.matchesFilter(card.dataset.state);
                card.hidden = !keep;
                if (keep) inSection++;
            });
            section.hidden = inSection === 0;
            shown += inSection;
        });
        this.el.achEmpty.hidden = shown > 0;
        this.el.achEmptyText.textContent = shown > 0 ? '' : this.t(`empty_${this.filter}`);
    }

    setFilter(filter) {
        this.filter = filter;
        this.el.achFilters?.querySelectorAll('[data-filter]').forEach(item => {
            const active = item.dataset.filter === filter;
            item.setAttribute('aria-pressed', String(active));
        });
        this.applyFilter();
    }

    /** The loader while the owner's recompute runs, and a failed one with a retry. */
    renderStatus() {
        this.el.achLoader.hidden = !this.loading;
        this.el.achMessage.hidden = !this.failed;
        this.el.achMessageText.textContent = this.failed ? this.t('load_failed') : '';
    }

    /**
     * The frame looked at but not owned, or null: a preview the owner has since earned
     * (the trail finished, the rank reached) falls back to the chosen frame.
     */
    lockedPreview(rankLevel, catUnlocked) {
        const preview = this.preview;
        if (preview === CAT_FRAME) return catUnlocked ? null : CAT_FRAME;
        return preview > rankLevel ? preview : null;
    }

    /**
     * Frame preview with arrows: the owner pages through the cat's frame, no frame and
     * every rank's frame; the arrow past either end stays disabled. A rank not yet
     * reached is shown grey with the points still missing, and is never chosen.
     * Until the cat trail is done its place holds the silhouette that opens the den.
     */
    renderFramePicker(rankLevel) {
        const picker = this.isOwn;
        const unlocked = catFrameUnlocked(this.stored);
        const preview = picker ? this.lockedPreview(rankLevel, unlocked) : null;
        const peeking = preview === CAT_FRAME;
        const locked = preview !== null && !peeking;
        const shown = preview ?? frameLevel(rankLevel, this.profile?.rankFrameLevel, unlocked);
        if (peeking) {
            const step = String(trailSteps(this.stored));
            // Kept while it stands for the same step, so focus and the cat's pose survive a re-render.
            if (this.el.achRankFrame.querySelector('.cat-peek')?.dataset.step !== step) {
                this.peek?.dispose();
                this.el.achRankFrame.innerHTML = `<button type="button" class="cat-scene cat-peek" data-press="lively" data-step="${step}" aria-label="${escape(this.t('cat.open'))}"></button>`;
                const button = this.el.achRankFrame.firstElementChild;
                this.peek = new CatPeek(button, Number(step), button.closest('.ach-stat') || button);
            }
        } else {
            this.peek?.dispose();
            this.peek = null;
            // No frame: a crossed-out empty slot, so the choice reads as a choice and not as a blank.
            this.el.achRankFrame.innerHTML = shown ? renderAvatarFrame(shown, { label: false }) : NO_FRAME_MARK;
        }
        // The cat's silhouette and the empty slot stand on their own.
        if (this.el.achFramePhoto) this.el.achFramePhoto.hidden = peeking || !shown;
        this.el.achRankFrame.ariaHidden = String(!peeking);
        this.el.achRankFrame.classList.toggle('is-locked', locked);
        const choices = frameChoices();
        this.el.achFramePrev.hidden = this.el.achFrameNext.hidden = !picker;
        // A choice made over the kept copy would be lost to the profile on its way.
        this.el.achFramePrev.disabled = this.isKept || shown === choices[0];
        this.el.achFrameNext.disabled = this.isKept || shown === choices.at(-1);
        const name = shown === CAT_FRAME ? this.t('frame_cat') : this.t('rank_' + shown);
        const missing = locked ? rankThresholds()[shown - 1] - totalPoints(this.stored) : 0;
        this.el.achFrameName.textContent = !picker ? ''
            : peeking ? this.t(`cat.title_${trailSteps(this.stored)}`)
            : locked ? this.t('frame_locked', { name, left: this.points(Math.max(1, missing)) })
            : shown === 0 ? this.t('frame_none') : this.t('frame_name', { name });
    }

    stepFrame(delta) {
        if (!this.isOwn || !this.profile) return;
        const rankLevel = rankFor(totalPoints(this.stored)).level;
        const unlocked = catFrameUnlocked(this.stored);
        const choices = frameChoices();
        const chosen = frameLevel(rankLevel, this.profile.rankFrameLevel, unlocked);
        const next = choices[choices.indexOf(this.lockedPreview(rankLevel, unlocked) ?? chosen) + delta];
        if (next === undefined) return;
        const owned = next === CAT_FRAME ? unlocked : next <= rankLevel;
        this.preview = owned ? null : next;
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.el.achRankFrame.animate([{ opacity: 0, transform: `translateX(${delta * 16}px) scale(0.9)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
        }
        if (!owned || next === chosen) {
            this.renderFramePicker(rankLevel);
            return;
        }
        const previous = this.profile.rankFrameLevel ?? null;
        // Choosing the current rank clears the choice, so the frame follows future ranks.
        this.profile.rankFrameLevel = next === rankLevel ? null : next;
        this.renderFramePicker(rankLevel);
        this.onFrameChange?.(this.profile.rankFrameLevel, { previous });
    }

    /** The scene of the cat trail, opened from the silhouette or from the secret card. */
    async openDen() {
        const uid = this.loadedUid;
        if (!this.isOwn || catFrameUnlocked(this.stored)) return;
        const { CatDen } = await import('./CatDen.js');
        if (this.loadedUid !== uid || !this.isOwn) return;
        this.den ??= new CatDen({
            t: (key, params) => this.t(key, params),
            onPetted: save => this.finishTrail(save),
            onWear: () => this.wearCatFrame()
        });
        this.den.open(Math.min(trailSteps(this.stored), TRAIL_STEPS - 1), uid, {
            // The card or the silhouette that opened it may have been drawn anew meanwhile.
            restoreFocus: () => this.el.achRankFrame.querySelector('.cat-peek')
                || this.el.achSections.querySelector(`[data-id="${TRAIL_ID}"]`)
        });
    }

    /** @param {{writing?: () => void}} [save] - the den's save timeout counts from `writing()`. */
    async finishTrail(save) {
        const uid = this.loadedUid;
        // The recompute in flight must not answer after this write with what it read before it.
        await this.syncing?.catch(() => {});
        save?.writing?.();
        const { stored, points } = await this.service.completeTrail(uid, this.stored);
        if (this.loadedUid !== uid) return;
        this.stored = stored;
        this.profile.achievements = stored;
        if (this.results?.[TRAIL_ID]) Object.assign(this.results[TRAIL_ID], { value: TRAIL_STEPS, tier: 1, held: 1, next: null, progress: 1 });
        this.render();
        this.onSynced?.({ stored, points });
        // Closed before the cat could show it: say it in words.
        if (!this.den?.dialog) announceAchievements({ unlocked: [{ id: TRAIL_ID, tier: 1 }] }, { i18n: this.i18n });
    }

    wearCatFrame() {
        this.preview = null;
        const previous = this.profile.rankFrameLevel ?? null;
        this.profile.rankFrameLevel = CAT_FRAME;
        this.renderFramePicker(rankFor(totalPoints(this.stored)).level);
        this.onFrameChange?.(CAT_FRAME, { show: true, previous });
        // The reward goes on where everyone will see it.
        const frame = document.getElementById('profileRankFrame');
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        frame?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
        if (still) return;
        // The frame is centred on the photo by its offsets, so only scale and turn are animated.
        frame?.animate([
            { opacity: 0, transform: 'scale(1.6) rotate(-12deg)' },
            { opacity: 1, transform: 'scale(0.93) rotate(3deg)', offset: 0.55 },
            { opacity: 1, transform: 'scale(1.03) rotate(-1deg)', offset: 0.8 },
            { opacity: 1, transform: 'none' }
        ], { duration: 820, delay: 320, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' });
    }

    cardHTML(def) {
        const tier = this.tierOf(def.id);
        const state = this.stateOf(def);
        const secret = this.isSecret(def);
        const name = secret ? this.t('hidden_name') : this.item(def.id, 'name');
        const result = this.results?.[def.id];
        let progressText = '';
        let width = tier >= def.tiers.length ? 100 : 0;
        if (tier >= def.tiers.length) {
            progressText = this.t(def.oneOff ? 'obtained_short' : 'maxed');
        } else if (secret) {
            progressText = this.secretText(def);
        } else if (result && result.next !== null) {
            progressText = this.t('progress', { value: this.number(Math.min(result.value, result.next)), next: this.number(result.next) });
            width = Math.round(result.progress * 100);
        }
        const fresh = this.isNew(def);
        const chips = [
            fresh ? `<span class="ach-chip ach-chip--new">${escape(this.t('new'))}</span>` : '',
            tier > 0 && !def.oneOff ? `<span class="ach-chip">${escape(this.tierLabel(def, tier))}</span>` : '',
            tier > 0 ? this.shareChip(def.id, tier) : '',
            this.seasonChip(def)
        ].join('');
        // Once the cat has answered, its eyes shine through the locked badge.
        const trail = def.trail && secret && this.isOwn ? trailSteps(this.stored) : 0;
        const badge = renderBadge(def, Math.max(1, tier), { secret });
        return `<button type="button" class="ach-card ach-card--${state}${secret ? ' ach-card--secret' : ''}${fresh ? ' ach-card--new' : ''}" data-press="lively" data-id="${def.id}" data-state="${state}"${trail ? ` data-trail="${trail}"` : ''}>
            <span class="ach-card__badge${tier === 0 ? ' is-locked' : ''}">${badge}${trail ? '<span class="ach-card__eyes" aria-hidden="true"><i></i><i></i></span>' : ''}</span>
            <span class="ach-card__chips">${chips}</span>
            <span class="ach-card__name">${escape(name)}</span>
            <span class="ach-card__progress">${escape(progressText)}</span>
            <span class="ach-bar" aria-hidden="true"><span style="width:${width}%"></span></span>
        </button>`;
    }

    bindEvents() {
        this.el.achFilters?.addEventListener('click', event => {
            const button = event.target.closest('[data-filter]');
            if (button) this.setFilter(button.dataset.filter);
        });
        this.el.achSections?.addEventListener('click', event => {
            const card = event.target.closest('.ach-card');
            if (!card) return;
            if (card.dataset.id === TRAIL_ID && this.isOwn && this.tierOf(TRAIL_ID) === 0) this.openDen();
            else this.openDialog(card.dataset.id, card);
        });
        this.el.achRetry?.addEventListener('click', () => this.loadedUid && this.isOwn && this.runRecompute(this.loadedUid));
        this.el.achRankFrame?.addEventListener('click', event => event.target.closest('.cat-peek') && this.openDen());
        this.el.achFramePrev?.addEventListener('click', () => this.stepFrame(-1));
        this.el.achFrameNext?.addEventListener('click', () => this.stepFrame(1));
        this.el.achClose?.addEventListener('click', () => this.closeDialog());
        this.el.achPrev?.addEventListener('click', () => this.stepDialog(-1));
        this.el.achNext?.addEventListener('click', () => this.stepDialog(1));
        // Escape and a click outside close the native dialog (closedby="any"); either way lands here.
        this.el.achModal?.addEventListener('close', () => this.afterClose());
        this.el.achModal?.addEventListener('keydown', event => {
            if (event.key === 'ArrowLeft') this.stepDialog(-1);
            if (event.key === 'ArrowRight') this.stepDialog(1);
        });
    }

    openDialog(id, trigger) {
        const def = ACHIEVEMENTS_BY_ID[id];
        if (!def || !this.el.achModal) return;
        this.dialog = { def, index: Math.min(def.tiers.length, Math.max(1, this.tierOf(id))) };
        this.renderDialog();
        if (!this.el.achModal.open) this.el.achModal.showModal();
        this.el.achClose.focus();
        this.dialogTrigger = trigger;
    }

    closeDialog() {
        if (this.el.achModal?.open) this.el.achModal.close();
        else this.afterClose();
    }

    /** Focus goes back to the card, found again when the cards were drawn anew meanwhile. */
    afterClose() {
        const id = this.dialog?.def.id;
        this.dialog = null;
        const trigger = this.dialogTrigger?.isConnected ? this.dialogTrigger
            : id ? this.el.achSections.querySelector(`.ach-card[data-id="${id}"]`) : null;
        this.dialogTrigger = null;
        trigger?.focus?.({ preventScroll: true });
    }

    stepDialog(delta) {
        if (!this.dialog) return;
        const next = this.dialog.index + delta;
        if (next < 1 || next > this.dialog.def.tiers.length) return;
        this.dialog.index = next;
        this.renderDialog();
    }

    renderDialog() {
        const { def, index } = this.dialog;
        const reached = this.tierOf(def.id);
        const secret = this.isSecret(def);
        const earned = index <= reached;
        const date = this.stored[def.id]?.at?.[index];
        const name = secret ? this.t('hidden_name') : this.item(def.id, 'name');
        this.el.achDialogTags.innerHTML = [
            earned ? this.shareChip(def.id, index) : '',
            earned && date
                ? `<span class="ach-chip ach-chip--ok">${escape(this.t('obtained', { date: this.i18n.formatDate(date) }))}</span>`
                : `<span class="ach-chip">${escape(this.t('not_obtained'))}</span>`,
            this.seasonChip(def)
        ].join('');
        this.el.achDialogBadge.className = `ach-dialog__badge${earned ? '' : ' is-locked'}`;
        // A secret one is drawn as the common «?» medal and named only «Секретное».
        this.el.achDialogBadge.innerHTML = renderBadge(def, index, { title: name, secret });
        this.el.achDialogTitle.textContent = name;
        this.el.achDialogCondition.textContent = secret ? this.secretText(def) : this.item(def.id, 'condition', { n: this.number(def.tiers[index - 1]), ...this.seasonDates(def) });
        this.el.achDialogLevel.hidden = def.oneOff;
        this.el.achDialogLevel.textContent = this.tierLabel(def, index);
        this.el.achDialogText.textContent = secret ? '' : this.item(def.id, 'text');
        // Progress is known only on the owner's profile; other users see reached tiers.
        const value = this.results?.[def.id]?.value ?? null;
        const threshold = def.tiers[index - 1];
        if (earned) {
            this.el.achDialogProgress.textContent = this.t('progress', { value: this.number(threshold), next: this.number(threshold) });
            this.el.achDialogBar.style.width = '100%';
        } else if (value !== null && !secret) {
            this.el.achDialogProgress.textContent = this.t('progress', { value: this.number(Math.min(value, threshold)), next: this.number(threshold) });
            this.el.achDialogBar.style.width = `${Math.round(Math.min(1, value / threshold) * 100)}%`;
        } else {
            this.el.achDialogProgress.textContent = '';
            this.el.achDialogBar.style.width = '0%';
        }
        this.el.achPrev.disabled = index <= 1;
        this.el.achNext.disabled = index >= def.tiers.length;
        this.el.achPrev.hidden = this.el.achNext.hidden = def.tiers.length <= 1;
    }
}
