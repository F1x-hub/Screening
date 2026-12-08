/**
 * The den: the scene where the cat trail is followed and finished. It shows how
 * far the cat has come out (catTrail.js), hints at the next step in its caption
 * and, at the last one, lets the viewer pet the cat. A stroke is a slow pass of the
 * hand over the head (StrokeMeter), or a press on the cat; hurrying startles it and
 * takes a stroke back.
 *
 * The cat itself is CatPuppet: here are only its poses and the order of events. A
 * story is a chain of waits on the opening's clock (CatDenClock): a press on the
 * scene, Enter or Space plays it to its end at once, closing the dialog drops it,
 * and without motion it has no length. The small things over the scene are
 * CatDenFx, the frame at the end CatDenReward. Everything one opening knows lives in
 * `state` and `clock`, both made anew by open().
 */
import { BOX, EAR_FOLD, FLOOR, HEAD, SCENE, renderCat, renderPaws } from './CatDenArt.js';
import { CatDenClock } from './CatDenClock.js';
import { CatDenFx, rehearsalMarkup } from './CatDenFx.js';
import { assemble, buildReward, loadFrameParts, warmUp } from './CatDenReward.js';
import { CALM, EARS, EYES, HIDDEN, REST, pair } from './CatPoses.js';
import { CatPuppet } from './CatPuppet.js';
import { arc, between, clamp, easeIn, easeInOut, easeOut } from './catMath.js';
import { TRAIL_STEPS } from './catTrail.js';
import { STROKES, STROKE_PAUSE_MS, StrokeMeter } from './StrokeMeter.js';

export { STROKES, StrokeMeter };

/** Where a hand is over the head, in units of the 640x400 drawing. */
const TOUCH = { x: HEAD.x, y: HEAD.y - 10, rx: 132, ry: 122 };
/** A press that travelled further than this, in CSS px, was a drag: the hand has counted it already. */
const TAP_SLOP = 8;
/** The last step gets this long until its write begins (a recompute may be in flight), and this long from then on. */
const READY_TIMEOUT_MS = 30000;
const SAVE_TIMEOUT_MS = 10000;
/** How far the cat jumps out of the arriving box's way, and where that box starts, off the scene. */
const ASIDE = -186;
const OFFSTAGE = 590;

const CLOSE_ICON = '<svg data-icon="CLOSE" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>';
const OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** The lines a step can say, so the caption can keep room for the longest. */
const LINES = [
    ['hint_0', 'hint_ear'],
    ['hint_1', 'hint_shy', 'hint_peek'],
    ['hint_2', 'hint_fast', 'hint_pet_1', 'hint_pet_2', 'hint_pet_3', 'save_failed', 'hint_slow', 'done_text']
];

/** Ids of one opening's title and hints: a den closing still holds its own for a moment. */
let openings = 0;

const seenKey = uid => `catDenSeen_${uid}`;

/** Steps this device has already seen played (or skipped) in the den. */
function seenSteps(uid, steps) {
    try {
        return Math.min(steps, Math.max(0, Number(localStorage.getItem(seenKey(uid))) || 0));
    } catch {
        return steps; // storage unavailable: nothing to replay
    }
}

function markSeen(uid, steps) {
    try {
        localStorage.setItem(seenKey(uid), String(steps));
    } catch { /* storage unavailable: the story plays again next time */ }
}

/** Everything one opening of the den knows. */
function freshState(steps, seen, uid) {
    return {
        uid,
        /** Steps passed; the last one only once it is stored. */
        steps,
        /** The step the scene shows. */
        shown: seen,
        /** story → watching (steps 0–1) or petting ⇄ startled → saving → reveal → done */
        mode: 'story',
        strokes: 0,
        /** Bumped to stop a running shy or calming sequence. */
        mood: 0,
        /** On step 1: '' | 'shut' (eyes shut against a hand) | 'calming'. */
        hiding: '',
        /** A hand rests on the head. */
        content: false,
        /** The pointer, in units of the drawing. */
        hand: null,
        tapTime: -Infinity,
        /** Where the last press on the scene began, to tell a tap from a drag. */
        down: null,
        bored: 0,
        earTimer: 0,
        shyTimer: 0,
        tapTimer: 0,
        reward: null,
        revealed: false,
        offered: false
    };
}

export class CatDen {
    /**
     * @param {Object} options
     * @param {(key: string, params?: Object) => string} options.t - texts under `achievements`
     * @param {(save: {writing: () => void}) => Promise<void>} options.onPetted - stores the last step and
     *   rejects when it could not; calls `save.writing()` as the write itself begins, so the time a
     *   recompute in flight takes does not count against it
     * @param {() => void} options.onWear
     */
    constructor({ t, onPetted, onWear }) {
        this.t = t;
        this.onPetted = onPetted;
        this.onWear = onWear;
    }

    /**
     * @param {number} steps - steps passed, below TRAIL_STEPS
     * @param {string} [uid] - whose den, for playing a newly passed step once
     * @param {{restoreFocus?: () => (Element|null)}} [options] - restoreFocus: where focus goes when
     *   the den closes and the element that opened it is no longer in the document
     */
    open(steps, uid = '', { restoreFocus } = {}) {
        if (this.dialog) return;
        const seen = seenSteps(uid, steps);
        this.state = freshState(steps, seen, uid);
        this.clock = new CatDenClock({ reduced: matchMedia('(prefers-reduced-motion: reduce)').matches });
        this.meter = new StrokeMeter();
        this.restoreFocus = restoreFocus;
        this.opener = document.activeElement;
        this.build(++openings);
        document.body.append(this.dialog);
        this.fx = new CatDenFx(this.fxLayer, this.stage, this.clock);
        this.puppet = new CatPuppet(this.stage, { still: this.clock.reduced });
        this.dialog.showModal();
        this.bind();
        const { state } = this;
        this.puppet.live(() => (state.mode === 'watching' && !state.hiding) || (state.mode === 'petting' && !state.content));
        this.run(async () => {
            await this.lights();
            await this.story();
        });
    }

    /**
     * News while the den is open: the trail has `steps` passed now. A new step plays
     * here, as it would on the next opening. The last one, stored by a try that answered
     * late, brings the reveal.
     * @returns {boolean} true when the den shows it, so nothing else needs to say it
     */
    advance(steps) {
        const { state, clock } = this;
        if (!this.dialog || clock.disposed) return false;
        const next = clamp(Math.floor(Number(steps) || 0), 0, TRAIL_STEPS);
        if (next >= TRAIL_STEPS) return this.saved(clock);
        if (next <= state.steps) return true;
        this.holdLines(state.steps + 1, next);
        state.steps = next;
        // A story still running plays the new step as well.
        if (state.mode !== 'watching') return true;
        this.quiet();
        this.setMode('story');
        this.run(() => this.catchUp());
        return true;
    }

    /* ── The dialog ─────────────────────────────────────────────────────── */

    build(serial) {
        const { state } = this;
        const id = `catDen${serial}`;
        const dialog = document.createElement('dialog');
        dialog.className = 'cat-den';
        dialog.setAttribute('closedby', 'any');
        dialog.setAttribute('aria-labelledby', `${id}Title`);
        dialog.setAttribute('aria-describedby', `${id}Hint`);
        dialog.innerHTML = `
            <button type="button" class="cat-den__close">${CLOSE_ICON}</button>
            <div class="cat-scene cat-den__stage" data-step="${state.shown}" data-mode="${state.mode}">${renderCat()}<div class="cat-den__fx" aria-hidden="true"></div></div>
            <div class="cat-den__panel">
                <div class="cat-den__paws" role="img">${renderPaws(TRAIL_STEPS)}</div>
                <h1 class="cat-den__title" id="${id}Title"></h1>
                <div class="cat-den__hints"><p class="cat-den__hint" id="${id}Hint" aria-live="polite"></p></div>
                <p id="${id}How" hidden></p>
                <div class="cat-den__actions" inert><div>
                    <button type="button" class="btn btn-primary" data-den="wear"></button>
                    <button type="button" class="btn btn-secondary" data-den="later"></button>
                </div></div>
            </div>`;
        const find = selector => dialog.querySelector(selector);
        this.dialog = dialog;
        this.stage = find('.cat-den__stage');
        this.svg = find('.cat-art');
        this.fxLayer = find('.cat-den__fx');
        this.paws = find('.cat-den__paws');
        this.title = find('.cat-den__title');
        this.hint = find('.cat-den__hint');
        this.howId = `${id}How`;
        find(`#${this.howId}`).textContent = this.t('cat.pet_how');
        this.actions = find('.cat-den__actions');
        this.closeButton = find('.cat-den__close');
        this.closeButton.setAttribute('aria-label', this.t('close'));
        find('[data-den="wear"]').textContent = this.t('cat.wear');
        find('[data-den="later"]').textContent = this.t('cat.later');
        this.holdLines(state.shown, state.steps);
        this.ink(state.shown);
        this.title.textContent = this.t(`cat.title_${state.shown}`);
        this.hint.textContent = this.t(`cat.hint_${state.shown}`);
        this.labelStage();
    }

    /** Unseen copies of every line steps `from`–`to` can say hold the caption's height. */
    holdLines(from, to) {
        for (const key of LINES.slice(from, to + 1).flat()) {
            const line = document.createElement('p');
            line.setAttribute('aria-hidden', 'true');
            line.textContent = this.t(`cat.${key}`);
            this.hint.parentElement.append(line);
        }
    }

    /** The mode is on the scene too: cat-den.css shows the hand by it. */
    setMode(mode) {
        this.state.mode = mode;
        this.stage.dataset.mode = mode;
        this.labelStage();
    }

    /**
     * The scene is one button from the start: Enter, Space or a press skips a story,
     * calls the silhouette on step 0, reaches out on step 1 and pets on step 2. Once the
     * frame is offered, the buttons under it take over.
     */
    labelStage() {
        const { stage, state } = this;
        const label = state.offered ? null
            : state.mode === 'story' || state.mode === 'reveal' ? 'cat.skip'
            : state.mode === 'watching' ? (state.shown === 0 ? 'cat.call' : 'cat.reach')
            : 'cat.pet';
        if (!label) {
            ['role', 'tabindex', 'aria-label', 'aria-describedby'].forEach(name => stage.removeAttribute(name));
            return;
        }
        stage.setAttribute('role', 'button');
        stage.setAttribute('tabindex', '0');
        stage.setAttribute('aria-label', this.t(label));
        if (label === 'cat.pet') stage.setAttribute('aria-describedby', this.howId);
        else stage.removeAttribute('aria-describedby');
    }

    /** The scene's light, caption and paw prints for a step. */
    show(step) {
        this.state.shown = step;
        this.stage.dataset.step = String(step);
        this.say(`cat.title_${step}`, `cat.hint_${step}`);
        this.ink(step, true);
    }

    /** Changes the caption; what it said fades behind what it says. */
    say(titleKey, hintKey) {
        for (const [element, key] of [[this.title, titleKey], [this.hint, hintKey]]) {
            const text = key && this.t(key);
            if (!text || element.textContent === text) continue;
            element.textContent = text;
            if (this.clock.reduced) continue;
            element.animate([{ opacity: 0.1, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: OUT });
        }
    }

    /** Paw prints: `passed` steps are inked, and a part of the next one. */
    ink(passed, fresh = false) {
        [...this.paws.children].forEach((paw, index) => {
            paw.classList.toggle('is-passed', index < Math.floor(passed));
            paw.style.setProperty('--ink', String(clamp(passed - index, 0, 1)));
        });
        this.paws.setAttribute('aria-label', this.t('cat.paws', { n: Math.floor(passed), m: TRAIL_STEPS }));
        const paw = fresh && this.paws.children[Math.floor(passed) - 1];
        if (paw && !this.clock.reduced) {
            paw.animate([
                { transform: 'scale(1.9) rotate(-14deg)', opacity: 0.2 },
                { transform: 'scale(0.86) rotate(3deg)', opacity: 1, offset: 0.55 },
                { transform: 'none', opacity: 1 }
            ], { duration: 520, easing: OUT });
        }
    }

    bind() {
        this.abort = new AbortController();
        const { signal } = this.abort;
        const on = (target, type, handler) => target.addEventListener(type, handler, { signal });
        on(this.closeButton, 'click', () => this.dialog.close());
        on(this.dialog, 'close', () => this.dispose());
        on(this.dialog, 'pointermove', event => this.look(event));
        on(this.dialog, 'pointerleave', () => this.lookAway());
        on(this.stage, 'pointerdown', event => { this.state.down = { x: event.clientX, y: event.clientY }; });
        on(this.stage, 'pointermove', event => this.hover(event));
        on(this.stage, 'pointerleave', () => this.leave());
        on(this.stage, 'pointerup', event => event.pointerType !== 'mouse' && this.leave());
        on(this.stage, 'pointercancel', () => this.leave());
        on(this.stage, 'click', event => this.press(event));
        on(this.stage, 'keydown', event => this.key(event));
        on(this.actions, 'click', event => {
            const action = event.target.closest('[data-den]')?.dataset.den;
            if (!action) return;
            if (action === 'wear') this.onWear();
            this.dialog.close();
        });
    }

    dispose() {
        const { dialog } = this;
        if (!dialog) return;
        this.clock.dispose();
        this.puppet.dispose();
        this.abort.abort();
        this.dialog = null;
        this.returnFocus();
        // Left in place until its exit transition ends.
        setTimeout(() => dialog.remove(), 400);
    }

    /**
     * Closing gives focus back to what opened the den. When that was drawn anew while
     * the den was open (the card after the last step, say), focus would fall to the
     * page: then it goes where `restoreFocus` says, without scrolling the page.
     */
    returnFocus() {
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return;
        const target = this.opener?.isConnected ? this.opener : this.restoreFocus?.();
        target?.focus?.({ preventScroll: true });
    }

    /* ── Time ───────────────────────────────────────────────────────────── */

    run(story) {
        const { clock } = this;
        story().catch(error => {
            if (!clock.disposed && error?.name !== 'AbortError') console.warn('[CatDen] The scene stopped:', error);
        });
    }

    /** Plays the rest of the running story at once. */
    skip() {
        this.clock.skip(this.fxLayer);
    }

    /* ── The story ──────────────────────────────────────────────────────── */

    /**
     * A drawing seen for the first time costs the graphics card a second of slow
     * frames. So the dialog opens on a dark stage, everything the scene will need is
     * drawn behind that dark, and the light comes on once frames are quick again.
     */
    async lights() {
        const { clock } = this;
        if (!clock.reduced) {
            await clock.pause(260);
            clock.check();
            this.stage.classList.add('is-set');
            const rehearsal = this.rehearse();
            const start = performance.now();
            for (let last = start, quick = 0, more = true; quick < 5 && last - start < 2400;) {
                if (more) more = rehearsal.next();
                const now = await new Promise(requestAnimationFrame);
                clock.check();
                quick = !more && now - last < 45 ? quick + 1 : 0;
                last = now;
            }
            rehearsal.end();
        }
        this.stage.classList.add('is-set', 'is-lit');
    }

    /** Every pose and every small thing once, a pose a frame, next to unseen. */
    rehearse() {
        const boxed = this.state.steps === TRAIL_STEPS - 1;
        const scene = document.createElement('div');
        scene.className = 'cat-scene cat-den__rehearsal';
        scene.dataset.step = boxed ? '2' : '1';
        scene.setAttribute('aria-hidden', 'true');
        scene.innerHTML = renderCat() + `<div class="cat-den__puff" style="left:50%;top:80%"></div>${boxed ? rehearsalMarkup(this.t('cat.purr')) : ''}`;
        this.stage.append(scene);
        const puppet = new CatPuppet(scene, { still: true });
        const lids = [{ ...pair('lid', 0), glow: 0.8, torch: 0.6 }, { ...pair('lid', 0.35) }, { ...pair('lid', 0.8) }, { ...pair('lid', 1) }, { tense: 1 }, { ...pair('lid', 0.5), happy: 1, tense: 0 },
            { ...pair('lid', 1) }, { ...pair('lid', 0), happy: 0, wide: 1, pupil: 1 }, { ...pair('flat', 1), headR: 5, figR: 3, figSY: 0.9 }];
        const box = { ...REST[2], lidL: 0.3 };
        const poses = [...lids.map(pose => ['sit', pose]), ...(boxed ? [
            ['front', { ...box, figX: -180 }], ['leap', { figY: -120, figSY: 0.8 }], ['box', { ...box, drop: EARS }], ['box', { drop: EYES, flapL: 20, flapR: -12, boxR: 3, boxSY: 0.92 }],
            ['box', { ...box, ...pair('paw', 0.5), tailPuff: 1, tailLift: 1 }], ['box', { ...REST[2], ...pair('lid', 1), happy: 1, smile: 1 }], ['face', { bloom: 0.9, bloomS: 1, fade: 1, tail: 0.4, headSY: 1.16 }], ['face', { boxIn: 0.5, boxY: 90, boxR: -4, bloom: 1, bloomS: 1.3, ...pair('paw', 0) }], ['face', { boxIn: 0, fade: 0.5 }]
        ] : [])];
        let index = 0;
        return {
            next: () => {
                const [mode, pose] = poses[index++];
                puppet.setMode(mode);
                puppet.jump(pose);
                return index < poses.length;
            },
            end: () => {
                puppet.dispose();
                scene.remove();
            }
        };
    }

    async story() {
        const { state } = this;
        await this.enter(state.shown, state.shown < state.steps);
        await this.catchUp();
    }

    /** Plays every step passed since the one shown; then the cat answers the hand. */
    async catchUp() {
        const { state, clock } = this;
        while (state.shown < state.steps) {
            await clock.wait(650);
            await (state.shown === 0 ? this.wakeUp() : this.boxArrives());
        }
        clock.skipping = false;
        this.settle();
    }

    /** How the viewer finds the cat: as it was left, if something is about to happen. */
    async enter(step, waiting) {
        const { puppet, clock } = this;
        if (step < 2) {
            puppet.jump(waiting ? REST[step] : { ...REST[step], ...pair('lid', 1), glow: 0 });
            await clock.wait(700);
            if (step === 1 && !waiting) await this.openEyes();
            else puppet.flick('R');
            return;
        }
        puppet.setMode('box');
        puppet.jump({ ...REST[2], ...pair('paw', 0), drop: HIDDEN });
        await clock.wait(750);
        await this.emerge();
    }

    /** The scene has caught up: it is seen, and from here on the cat answers the hand. */
    settle() {
        const { state, clock } = this;
        if (clock.disposed) return;
        markSeen(state.uid, state.steps);
        if (state.steps < TRAIL_STEPS - 1) {
            this.setMode('watching');
            return;
        }
        this.setMode('petting');
        this.loadParts();
        // Ready for a hand, and for the keyboard: unless focus was taken somewhere on purpose.
        const focused = document.activeElement;
        if (!this.dialog.contains(focused) || focused === this.closeButton) this.stage.focus({ preventScroll: true });
    }

    async openEyes() {
        const { puppet, clock } = this;
        puppet.to({ ...pair('ear', 5), headY: -3, ...pair('lid', 0.72), glow: 0.35 });
        await clock.wait(420);
        puppet.to({ ...pair('lid', 0), wide: 0.35, glow: 1, pupil: 0.85 });
        await clock.wait(520);
        puppet.to({ ...REST[1] });
        await clock.wait(260);
        puppet.blink();
        await clock.wait(320);
    }

    /** Step 1: called by its own word, the cat opens its eyes. */
    async wakeUp() {
        const { puppet, clock } = this;
        puppet.flick('L', 420);
        puppet.to({ ...pair('ear', 9), headY: -7, headR: 2 });
        await clock.wait(260);
        puppet.flick('R', 420);
        await clock.wait(520);
        this.show(1);
        puppet.to({ ...pair('lid', 0.8), glow: 0.4 });
        await clock.wait(460);
        puppet.to({ ...pair('lid', 0.97), glow: 0.15 });
        await clock.wait(260);
        puppet.to({ ...pair('lid', 0), wide: 0.6, glow: 1, pupil: 1 });
        await clock.wait(620);
        puppet.to({ ...REST[1], headR: 0 });
        await clock.wait(420);
        puppet.blink();
        await clock.wait(170);
        puppet.blink();
        await clock.wait(400);
    }

    /** Step 2: a box slides in, and no cat can stay out of it. */
    async boxArrives() {
        const { puppet, clock, fx } = this;
        // Something scrapes along the floor, off to the right.
        puppet.lookAt({ x: SCENE.width + 40, y: 320 }).to({ earL: 5, earR: -9, headR: 4, headX: 5, pupil: 0.5 }).flick('R', 300);
        await clock.wait(620);
        puppet.jump({ ...REST[2], ...pair('paw', 0), ...pair('lid', 0), boxX: OFFSTAGE, drop: 0, glow: 0.85, figX: 0, headR: 4, headX: 5 });
        const slide = clock.tween(760, k => puppet.jump({ boxX: OFFSTAGE * (1 - easeOut(k)), boxR: 2.4 * (1 - k) }));
        await clock.wait(150);
        // Out of the way!
        puppet.setMode('front');
        puppet.to({ wide: 1, pupil: 0.08, ...pair('flat', 0.85), tailPuff: 0.9, tailLift: 0.5, headR: -4, headX: -6, whisk: 8 });
        await clock.tween(430, k => puppet.jump({ figX: ASIDE * easeInOut(k), figY: -arc(k) * 58, figR: -arc(k) * 6, figSX: 1 - arc(k) * 0.05, figSY: 1 + arc(k) * 0.07 }));
        puppet.kick({ figSY: -2.6, figSX: 1.8 });
        fx.dust(HEAD.x + ASIDE, FLOOR, 5);
        await slide;
        puppet.kick({ boxR: 24, flapL: 110, flapR: -80 });
        fx.dust(BOX.right, FLOOR, 5, 1);
        await clock.wait(220);
        // The projector comes on.
        this.stage.dataset.step = '2';
        puppet.to({ glow: 0, wide: 0.2, ...pair('flat', 0.2), tailPuff: 0.2 });
        puppet.blink();
        await clock.wait(420);
        // A box. Sniff it.
        puppet.lookAt({ x: HEAD.x, y: 280 }).to({ wide: 0, pupil: 0.6, ...pair('flat', 0), earL: 6, earR: 12, tailPuff: 0, tailLift: 0.25, headX: 12, headY: 6, headR: 9, whisk: -5 });
        await clock.wait(420);
        for (let sniff = 0; sniff < 3; sniff++) {
            puppet.to({ headX: 22, headY: 13, whisk: -9 });
            await clock.wait(115);
            puppet.to({ headX: 15, headY: 8, whisk: -4 });
            await clock.wait(135);
        }
        // The hunter's wiggle.
        puppet.to({ pupil: 1, headX: 4, headY: 34, headR: 3, figSY: 0.9, figSX: 1.06, ...pair('flat', 0.3), tailLift: 0.9, tailAmp: 1.6 });
        await clock.wait(280);
        await clock.tween(640, k => puppet.jump({ figR: Math.sin(k * Math.PI * 8) * 2.8 }));
        // The leap: up over the rim, then down into the box.
        puppet.to({ headY: -6, headX: 6, headR: -6, ...pair('flat', 0.5) });
        let inside = false;
        await clock.tween(620, k => {
            if (!inside && k > 0.5) {
                inside = true;
                puppet.setMode('leap');
            }
            const across = easeInOut(clamp(k / 0.62, 0, 1));
            const height = k < 0.5 ? -152 * easeOut(k / 0.5) : -152 + 390 * easeIn((k - 0.5) / 0.5);
            // Stretched on the way up, gathered over the rim.
            const gathered = easeInOut(clamp((k - 0.12) / 0.4, 0, 1));
            puppet.jump({ figX: ASIDE * (1 - across), figY: height, figR: k < 0.5 ? -9 * arc(k * 2) : 8 * arc(k), figSX: 0.92 - 0.1 * gathered, figSY: 1.1 - 0.28 * gathered });
        });
        puppet.setMode('box');
        puppet.lookAt(null).jump({ ...CALM, smile: 0.35, pupil: 0.8, drop: HIDDEN });
        puppet.kick({ boxSY: -3.2, boxSX: 2, boxR: 26, flapL: 380, flapR: 320, camY: 130, tailLift: 6 });
        fx.dust(BOX.footLeft, FLOOR, 7, -1);
        fx.dust(BOX.footRight, FLOOR, 7, 1);
        this.show(2);
        await clock.wait(700);
        puppet.kick({ boxR: 46 });
        await clock.wait(260);
        puppet.kick({ boxR: -54 });
        await clock.wait(460);
        await this.emerge(true);
    }

    /** Out of the box: ears, then eyes over the rim, then the rest. */
    async emerge(first = false) {
        const { puppet, clock } = this;
        const slow = first ? 0.9 : 0.62;
        puppet.to({ drop: EARS });
        await clock.wait(460 * slow);
        puppet.flick('L', 320);
        await clock.wait(240 * slow);
        puppet.flick('R', 320);
        await clock.wait(380 * slow);
        puppet.to({ drop: EYES, wide: 0.3, pupil: 0.85 });
        await clock.wait(560 * slow);
        puppet.to({ glanceX: -8 });
        await clock.wait(440 * slow);
        puppet.to({ glanceX: 8 });
        await clock.wait(440 * slow);
        puppet.to({ glanceX: 0 }).blink();
        await clock.wait(360 * slow);
        puppet.to({ ...REST[2], pawL: 1, pawR: 0 }).kick({ flapL: 40, boxR: -14 });
        await clock.wait(150);
        puppet.to({ pawR: 1 }).kick({ flapR: 40, boxR: 16 });
        await clock.wait(420);
    }

    /* ── The hand ───────────────────────────────────────────────────────── */

    /** Pointer position in the drawing. */
    point(event) {
        const matrix = this.svg.getScreenCTM();
        return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null;
    }

    /** 1 at the edge of the head, less inside, more outside. */
    reach({ x, y }) {
        return Math.hypot((x - TOUCH.x) / TOUCH.rx, (y - TOUCH.y) / TOUCH.ry);
    }

    look(event) {
        const point = this.point(event);
        if (!point) return;
        const { puppet, state, clock } = this;
        state.hand = point;
        puppet.to({ torchX: point.x, torchY: point.y, torch: [1, 0.55, 0][Number(this.stage.dataset.step)] });
        if (state.mode !== 'watching' && state.mode !== 'petting') return;
        clock.cancel(state.bored);
        state.bored = clock.later(() => !state.hiding && !state.content && puppet.lookAt(null), 2600);
        if (state.hiding || state.content) return;
        const dx = clamp((point.x - HEAD.x) / 280, -1, 1);
        const dy = clamp((point.y - HEAD.y) / 220, -1, 1);
        puppet.lookAt(point).to({ earL: dx * 9, earR: -dx * 9, headX: dx * 6, headY: dy * 3, headR: dx * 3 });
        if (state.shown === 1) this.approach(point);
    }

    lookAway() {
        const { state } = this;
        this.puppet.to({ torch: 0 });
        if (state.mode !== 'watching' && state.mode !== 'petting') return;
        if (!state.hiding) this.puppet.lookAt(null).to({ ...pair('ear', 0), headX: 0, headY: 0, headR: 0 });
    }

    hover(event) {
        const point = this.point(event);
        if (!point) return;
        const { state } = this;
        const reach = this.reach(point);
        if (state.mode === 'watching' && state.shown === 1) {
            if (state.hiding !== 'shut' && reach <= 1) this.hide(point);
            else if (state.hiding === 'shut' && reach > 1.14) this.calmDown();
        }
        if (state.mode !== 'petting') return;
        if (reach > 1) {
            this.leave();
            return;
        }
        this.enjoy(point);
        // Every position the browser gathered since the last frame, so speed is measured honestly.
        const samples = event.getCoalescedEvents?.() || [];
        for (const sample of samples.length ? samples : [event]) {
            const at = this.point(sample);
            if (!at) continue;
            const result = this.meter.move(at.x, sample.timeStamp);
            if (result === 'startle') return void this.startle();
            if (result === 'stroke') this.stroke(at.x, at.y);
            if (state.mode !== 'petting') return;
        }
    }

    leave() {
        const { state } = this;
        this.meter.lift();
        if (state.hiding === 'shut' && !state.shyTimer) this.calmDown();
        if (!state.content) return;
        state.content = false;
        this.stage.classList.remove('is-content');
        if (state.mode !== 'petting') return;
        // A cat that has been petted long enough keeps its eyes half closed.
        const eased = state.strokes >= 5 ? 0.34 : 0;
        this.puppet.to({ ...pair('lid', eased), ...pair('flat', 0), happy: eased ? 0.7 : 0, pupil: 0.42, headX: 0, headY: 0, headR: 0, purr: 0, knead: 0, tailAmp: 1, tailLift: 0.2 });
    }

    /** A click or a tap on the scene; a screen reader's click too. */
    press(event) {
        const { state } = this;
        const { down } = state;
        state.down = null;
        const pointed = event.detail > 0;
        // A press that dragged over the head was a stroke of the hand, counted as it moved.
        if (pointed && state.mode === 'petting' && down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > TAP_SLOP) return;
        const point = pointed ? this.point(event) : null;
        this.activate(point && this.reach(point) <= 1 ? point : null);
    }

    key(event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (event.repeat) return;
        this.activate(null);
    }

    /** What a press, Enter or Space does: a press is the keyboard's (and a screen reader's) hand. */
    activate(point) {
        const { state } = this;
        if (state.mode === 'story' || state.mode === 'reveal') {
            this.skip();
            return;
        }
        if (state.mode === 'petting') this.tap(point);
        else if (state.mode === 'watching') {
            if (state.shown === 0) this.earFlick();
            else this.shy(point);
        }
    }

    /* ── Step 0: a silhouette ───────────────────────────────────────────── */

    /** Called, it answers with one ear, and no more. */
    earFlick() {
        const { state, clock, puppet } = this;
        const side = (state.hand?.x ?? HEAD.x) < HEAD.x ? -1 : 1;
        puppet.flick(side < 0 ? 'L' : 'R', 520).to({ headR: side * 9, headX: side * 5 });
        this.say(null, 'cat.hint_ear');
        clock.cancel(state.earTimer);
        state.earTimer = clock.later(() => {
            puppet.to({ headR: 0, headX: 0 });
            this.say(null, 'cat.hint_0');
        }, 1900);
    }

    /* ── Step 1: not yet ────────────────────────────────────────────────── */

    /** The nearer the hand, the warier the cat. */
    approach(point) {
        const near = clamp((2.2 - this.reach(point)) / 1.2, 0, 1);
        this.puppet.to({ ...pair('flat', near * 0.5), ...pair('lid', near * 0.26), pupil: 0.24 + near * 0.6, headY: near * 7, headSX: 1 - near * 0.015, headSY: 1 - near * 0.02, whisk: near * 4 });
    }

    /** A press reaches out to it: the eyes shut, and open again once nothing more happens. */
    shy(point) {
        const { state, clock } = this;
        if (state.hiding === 'shut') return;
        this.hide(point ?? TOUCH);
        state.shyTimer = clock.later(() => {
            state.shyTimer = 0;
            if (state.hiding === 'shut') this.calmDown();
        }, 2600);
    }

    hide(point) {
        const { state, clock } = this;
        const mood = ++state.mood;
        const away = point.x < HEAD.x ? 1 : -1;
        state.hiding = 'shut';
        this.stage.classList.add('is-shy');
        this.say(null, 'cat.hint_shy');
        this.squeeze(away);
        this.puppet.kick({ headY: 150, figSY: -0.7 });
        this.run(async () => {
            for (;;) {
                await clock.pause(between(1500, 2300));
                if (mood !== state.mood) return;
                // One eye, only to check whether the hand is still there.
                const side = (state.hand?.x ?? HEAD.x) < HEAD.x ? 'L' : 'R';
                this.say(null, 'cat.hint_peek');
                this.puppet.lookAt(state.hand || point).to({ [`lid${side}`]: 0.4, tense: 0.2, pupil: 0.3, [`flat${side}`]: 0.6, glow: 0.8 });
                await clock.pause(820);
                if (mood !== state.mood) return;
                this.say(null, 'cat.hint_shy');
                this.squeeze(away);
                this.puppet.kick({ headY: 70 });
            }
        });
    }

    squeeze(away) {
        this.puppet.to({ ...pair('lid', 1), ...pair('flat', 1), ...pair('ear', -3), tense: 1, wide: 0, glow: 0.2, headX: away * 9, headY: 19, headR: away * 4, headSX: 0.97, headSY: 0.94,
            figSX: 1.014, figSY: 0.965, whisk: 10, tailPuff: 0.4, tailLift: 0, mouth: 0 });
    }

    /** The hand is gone: one eye, then the other. */
    calmDown() {
        const { state, clock } = this;
        const mood = ++state.mood;
        state.hiding = 'calming';
        clock.cancel(state.shyTimer);
        state.shyTimer = 0;
        this.run(async () => {
            const { puppet } = this;
            await clock.pause(520);
            if (mood !== state.mood) return;
            const [first, second] = (state.hand?.x ?? 0) < HEAD.x ? ['L', 'R'] : ['R', 'L'];
            if (state.hand) puppet.lookAt(state.hand);
            puppet.to({ [`lid${first}`]: 0.4, tense: 0.2, pupil: 0.3, [`flat${first}`]: 0.4, headY: 10, glow: 0.8 });
            await clock.pause(520);
            if (mood !== state.mood) return;
            puppet.to({ [`lid${second}`]: 0.4, [`flat${second}`]: 0.4, tense: 0, headY: 5 });
            await clock.pause(380);
            if (mood !== state.mood) return;
            state.hiding = '';
            this.stage.classList.remove('is-shy');
            this.say(null, 'cat.hint_1');
            puppet.to(REST[1]);
            await clock.pause(260);
            if (mood === state.mood) puppet.blink();
        });
    }

    /** Stops what the cat was doing on its own step, before it moves on to the next one. */
    quiet() {
        const { state, clock } = this;
        state.mood++;
        state.hiding = '';
        this.stage.classList.remove('is-shy');
        for (const timer of ['earTimer', 'shyTimer']) {
            clock.cancel(state[timer]);
            state[timer] = 0;
        }
    }

    /* ── Step 2: petting ────────────────────────────────────────────────── */

    /** The head leans into the hand, and the ear under it folds. */
    enjoy(point) {
        const { puppet, state } = this;
        if (!state.content) {
            state.content = true;
            this.stage.classList.add('is-content');
        }
        const nx = clamp((point.x - TOUCH.x) / TOUCH.rx, -1, 1);
        const ny = clamp((point.y - TOUCH.y) / TOUCH.ry, -1, 1);
        const fold = x => clamp(1 - Math.hypot(point.x - x, point.y - (HEAD.y + EAR_FOLD.y)) / 74, 0, 1) * 0.85;
        const lid = [0.3, 0.55, 0.8][state.strokes] ?? 1;
        const trust = state.strokes / STROKES;
        puppet.lookAt(point).to({
            flatL: 0.12 + fold(HEAD.x - EAR_FOLD.x), flatR: 0.12 + fold(HEAD.x + EAR_FOLD.x), earL: 0, earR: 0,
            ...pair('lid', lid), happy: 1, tense: 0, wide: 0, smile: 0.45 + trust * 0.55, pupil: 0.5,
            headX: nx * 10, headY: 3 - Math.min(0, ny) * 5, headR: nx * 7,
            purr: clamp((state.strokes - 2) / 5, 0, 1), knead: state.strokes >= 4 ? 1 : 0, tailAmp: 1.2, tailLift: 0.3 + trust * 0.6
        });
    }

    /** A press counts as a stroke, unless presses come quicker than strokes may. */
    tap(point) {
        const { state, clock } = this;
        const now = performance.now();
        const hurried = now - state.tapTime < STROKE_PAUSE_MS;
        state.tapTime = now;
        if (hurried) {
            this.startle();
            return;
        }
        const at = point ?? { x: HEAD.x + (state.strokes % 2 ? 46 : -46), y: HEAD.y - 70 };
        this.enjoy(at);
        this.stroke(at.x, at.y);
        clock.cancel(state.tapTimer);
        state.tapTimer = clock.later(() => this.leave(), 1100);
    }

    warm() {
        const { strokes } = this.state;
        this.stage.style.setProperty('--warm', (strokes / STROKES).toFixed(3));
        this.stage.dataset.strokes = String(strokes);
        this.ink(TRAIL_STEPS - 1 + Math.min(0.96, strokes / STROKES));
    }

    stroke(x, y) {
        const { state, fx } = this;
        state.strokes++;
        this.warm();
        this.puppet.kick({ headY: 46, headSY: -0.5, headSX: 0.3 });
        fx.ruffle(x, y, this.meter.direction < 0);
        fx.hearts(x, y, state.strokes >= 6 ? 2 : 1, state.strokes);
        if (state.strokes >= 4) fx.purr(this.t('cat.purr'), state.strokes % 2 ? 1 : -1);
        const mood = [[1, 'cat.hint_pet_1'], [4, 'cat.hint_pet_2'], [7, 'cat.hint_pet_3']].findLast(([from]) => state.strokes >= from);
        if (state.strokes === mood[0] || this.hint.textContent === this.t('cat.hint_fast')) this.say(null, mood[1]);
        if (state.strokes >= STROKES) this.finish();
    }

    /** Into the box, and after a while back out, eyes first. */
    startle() {
        const { state, clock, puppet } = this;
        if (state.mode !== 'petting') return;
        this.setMode('startled');
        state.content = false;
        this.meter.lift();
        clock.cancel(state.tapTimer);
        state.strokes = Math.max(0, state.strokes - 1);
        this.warm();
        this.stage.classList.remove('is-content');
        this.stage.classList.add('is-startled');
        this.say(null, 'cat.hint_fast');
        // Each beat goes on only while the cat is still startled: a reveal may have begun meanwhile.
        const beat = async ms => {
            await clock.pause(ms);
            if (state.mode !== 'startled') throw new DOMException('Not startled any more', 'AbortError');
        };
        this.run(async () => {
            puppet.lookAt(state.hand || null).to({ ...pair('lid', 0), happy: 0, wide: 1, pupil: 0.05, ...pair('flat', 1), headX: 0, headR: 0, headY: -9, whisk: 9, smile: 0, purr: 0, knead: 0, tailPuff: 1, tailLift: 1, tailAmp: 0.3 });
            await beat(130);
            puppet.to({ drop: 128, headY: 0, ...pair('paw', 0) }).kick({ boxR: 50, boxSY: -1.3, flapL: 170, flapR: 150, camX: 46 });
            await beat(900);
            puppet.to({ drop: EYES, wide: 0.6, pupil: 0.25, ...pair('flat', 0.7), tailPuff: 0.4 });
            await beat(460);
            puppet.to({ glanceX: -7, look: 0 });
            await beat(340);
            puppet.to({ glanceX: 7 });
            await beat(340);
            puppet.to({ glanceX: 0, wide: 0, ...pair('flat', 0.2) }).blink();
            await beat(280);
            puppet.to({ ...REST[2], pawR: 0 });
            await beat(140);
            puppet.to({ pawR: 1 });
            this.stage.classList.remove('is-startled');
            this.setMode('petting');
        });
    }

    async finish() {
        const { state, clock } = this;
        this.setMode('saving');
        clock.cancel(state.tapTimer);
        this.puppet.to({ ...pair('lid', 1), happy: 1, smile: 1, purr: 1, knead: 1, headX: 0, headY: 2, headR: 0, ...pair('flat', 0.15) });
        // The cat has made up its mind: a moment of purring before it shows.
        const moment = clock.pause(clock.reduced ? 0 : 900);
        let timer = 0;
        let expire;
        const deadline = new Promise((resolve, reject) => { expire = reject; });
        const arm = ms => {
            clock.cancel(timer);
            timer = clock.later(() => expire(new Error('The cat trail was not saved in time')), ms);
        };
        arm(READY_TIMEOUT_MS);
        const saving = Promise.resolve().then(() => this.onPetted({ writing: () => arm(SAVE_TIMEOUT_MS) }));
        try {
            await Promise.race([saving, deadline]);
        } catch (error) {
            clock.cancel(timer);
            if (clock.disposed || state.revealed) return;
            console.warn('[CatDen] Could not save the last step:', error);
            // A write that only took too long may still land: then the cat shows itself after all.
            saving.then(() => this.saved(clock), () => {});
            state.strokes = STROKES - 3;
            this.warm();
            this.setMode('petting');
            state.content = true;
            this.leave();
            this.say(null, 'cat.save_failed');
            return;
        }
        clock.cancel(timer);
        await moment;
        this.saved(clock);
    }

    /** The last step is stored: the cat shows what it has decided, once. */
    saved(clock) {
        const { state } = this;
        if (clock !== this.clock || clock.disposed || state.revealed || !['petting', 'startled', 'saving'].includes(state.mode)) return false;
        state.revealed = true;
        this.run(() => this.reveal());
        return true;
    }

    /* ── The reveal ─────────────────────────────────────────────────────── */

    /** The frame, made ready while the cat is being petted. */
    async loadParts() {
        const { clock, state } = this;
        const loaded = await loadFrameParts();
        if (clock.disposed || state.reward) return;
        // Put together and painted out of sight now, so the turn itself costs nothing.
        const reward = this.addReward(loaded && !clock.reduced);
        if (!clock.reduced) warmUp(reward, clock);
    }

    addReward(inParts) {
        const reward = buildReward(inParts);
        this.fxLayer.append(reward);
        this.state.reward = reward;
        return reward;
    }

    /** The cat says it trusts you and turns into the frame around your photo. */
    async reveal() {
        const { puppet, clock, state, fx } = this;
        this.setMode('reveal');
        clock.skipping = false;
        state.content = false;
        clock.cancel(state.tapTimer);
        this.dialog.classList.add('is-revealed');
        this.stage.classList.remove('is-content', 'is-startled');
        // A save that answered late may find the strokes taken back: the cat is warm all the same.
        state.strokes = STROKES;
        this.warm();
        this.ink(TRAIL_STEPS, true);
        this.say(null, 'cat.hint_slow');
        // A slow blink is how a cat says it.
        puppet.lookAt(null).to({ ...pair('lid', 0), ...pair('flat', 0), ...pair('paw', 1), drop: 0, happy: 0.45, pupil: 0.8, wide: 0, smile: 0.85, purr: 0.25, knead: 0, tailAmp: 0.8 });
        await clock.wait(760);
        puppet.blink({ slow: true, hold: 240 });
        await clock.wait(1750);
        // Out of the box, which drops away.
        puppet.to({ ...pair('paw', 0), headSX: 1.04, headSY: 0.92, headY: 10, ...pair('ear', 4), happy: 0, tail: 0 });
        await clock.wait(210);
        puppet.setMode('face');
        puppet.to({ headSX: 1.06, headSY: 1.16, headY: 2, ...pair('flat', 0.3), pupil: 1, wide: 0.3, bloom: 0.8, bloomS: 0.8 });
        await clock.tween(480, k => puppet.jump({ boxY: 230 * easeIn(k), boxR: -6 * k, boxIn: 1 - clamp((k - 0.5) / 0.5, 0, 1) }));
        puppet.to({ bloom: 1, bloomS: 1.3 });
        await clock.wait(190);
        const reward = state.reward ?? this.addReward(false);
        reward.classList.remove('is-waiting');
        const assembled = clock.reduced ? null : assemble(reward, { clock, fx, puppet, stage: this.stage });
        this.say('cat.done_title', 'cat.done_text');
        this.offer();
        fx.wave(0);
        fx.wave(170);
        await clock.tween(180, k => puppet.jump({ fade: 1 - k }));
        puppet.to({ bloom: 0.16, bloomS: 1.25 });
        await assembled;
        this.setMode('done');
        clock.skipping = false;
    }

    /** The buttons, and the focus with them. */
    offer() {
        this.state.offered = true;
        this.labelStage();
        this.actions.inert = false;
        this.actions.querySelector('button').focus({ preventScroll: true });
    }
}
