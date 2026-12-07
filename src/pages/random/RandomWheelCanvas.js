/**
 * HiDPI Canvas 2D renderer and physics engine for the Random page wheel.
 * Draws radial poster slices, adaptive titles, a machined Obsidian-Zinc bezel,
 * physical boundary pegs, and a spring-damped pointer with zero DOM churn.
 */

const TAU = Math.PI * 2;
const DEG_TO_RAD = Math.PI / 180;
const TOP_ANGLE_RAD = -Math.PI / 2;
const PENDING_SPEED_DEG_PER_SEC = 520;
const MIN_TICK_PEGS = 8;
const FLICK_WINDOW_MS = 110;
const FLICK_STOP_IDLE_MS = 80;
const FLICK_MIN_VELOCITY_DEG_PER_SEC = 140;
const FLICK_MIN_DRAG_DEG = 10;

function normalizeDeg(deg) {
    return ((deg % 360) + 360) % 360;
}

/** Cryptographically secure uniform float in [0, 1). */
export function secureRandom() {
    const cryptoApi = globalThis.crypto;
    if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
        const buf = new Uint32Array(1);
        cryptoApi.getRandomValues(buf);
        return buf[0] / 4294967296;
    }
    return Math.random();
}

/**
 * Compute proportional sector geometry in degrees clockwise from 12 o'clock.
 * Each slice has { index, item, weight, startDeg, endDeg, spanDeg, midDeg }.
 */
export function buildWheelSectors(candidates, weights = null) {
    const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [];
    const count = list.length;
    if (!count) return [];

    const resolvedWeights = list.map((_, idx) => {
        const raw = Array.isArray(weights) ? Number(weights[idx]) : 1;
        return Number.isFinite(raw) && raw > 0 ? raw : 1;
    });
    const totalWeight = resolvedWeights.reduce((sum, w) => sum + w, 0) || count;

    let cursor = 0;
    return list.map((item, index) => {
        const spanDeg = index === count - 1
            ? Math.max(0.0001, 360 - cursor)
            : (resolvedWeights[index] / totalWeight) * 360;
        const startDeg = cursor;
        const endDeg = cursor + spanDeg;
        cursor = endDeg;
        return {
            index,
            item,
            weight: resolvedWeights[index],
            startDeg,
            endDeg,
            spanDeg,
            midDeg: startDeg + spanDeg / 2
        };
    });
}

/**
 * Given a wheel rotation angle (deg clockwise), return the sector index
 * currently under the 12 o'clock pointer.
 */
export function getSectorIndexAtAngle(sectors, wheelAngleDeg) {
    if (!sectors.length) return -1;
    const pointerLocalDeg = normalizeDeg(-wheelAngleDeg);
    for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        if (pointerLocalDeg >= s.startDeg && pointerLocalDeg < s.endDeg) {
            return i;
        }
    }
    return sectors.length - 1;
}

/**
 * Compute target wheel rotation (deg) so the pointer lands inside winnerIdx
 * with a dramatic, edge-safe random offset.
 */
export function computeSpinTargetAngle(sectors, winnerIdx, startAngleDeg, durationSeconds, randomFn = secureRandom) {
    const sector = sectors[winnerIdx];
    if (!sector) return startAngleDeg;

    // 35% chance to land near the leading/trailing third for extra "will it cross?" tension,
    // while always staying safely inside [0.12, 0.88] of the sector.
    const r = randomFn();
    let sliceOffset;
    if (r < 0.175) {
        sliceOffset = 0.12 + randomFn() * 0.14;
    } else if (r < 0.35) {
        sliceOffset = 0.74 + randomFn() * 0.14;
    } else {
        sliceOffset = 0.26 + randomFn() * 0.48;
    }

    const landingLocalDeg = sector.startDeg + sliceOffset * sector.spanDeg;
    const targetMod = normalizeDeg(360 - landingLocalDeg);
    const currentMod = normalizeDeg(startAngleDeg);
    const forwardDeg = normalizeDeg(targetMod - currentMod);
    const fullTurns = Math.max(4, Math.round(durationSeconds * 1.15));
    return startAngleDeg + fullTurns * 360 + forwardDeg;
}

/**
 * Smooth C1 spin curve:
 * - From rest (initialSpeed = 0): brief energetic ramp-up then long suspenseful deceleration.
 * - From pending (initialSpeed > 0): immediate seamless deceleration without a speed jolt.
 * Returns { eased: [0..1], normalizedSpeed: [0..1] }.
 */
export function sampleSpinCurve(progress, { fromPending = false, durationSeconds = 6 } = {}) {
    const t = Math.max(0, Math.min(1, progress));
    if (t >= 1) return { eased: 1, normalizedSpeed: 0 };
    if (t <= 0) return { eased: 0, normalizedSpeed: fromPending ? 1 : 0 };

    // Keep the wheel visibly moving all the way into the final ~0.3s so the visual halt
    // and the winner sound coincide instead of stalling 2+ seconds early.
    const posPower = 2.5;
    const velPower = posPower - 1;
    if (fromPending) {
        const inv = 1 - t;
        const eased = 1 - Math.pow(inv, posPower);
        const normalizedSpeed = Math.pow(inv, velPower);
        return { eased, normalizedSpeed };
    }

    // Ramp-up over first ~5% (capped at 280ms) then power decay.
    const r = Math.min(0.06, 0.28 / Math.max(1, durationSeconds));
    const rampIntegral = (2 * r) / Math.PI;
    const decayIntegral = (1 - r) / posPower;
    const totalArea = rampIntegral + decayIntegral;

    if (t < r) {
        const area = (2 * r / Math.PI) * (1 - Math.cos((Math.PI * t) / (2 * r)));
        const speed = Math.sin((Math.PI * t) / (2 * r));
        return { eased: area / totalArea, normalizedSpeed: speed };
    }

    const u = (t - r) / (1 - r);
    const inv = 1 - u;
    const decayArea = decayIntegral * (1 - Math.pow(inv, posPower));
    const speed = Math.pow(inv, velPower);
    return {
        eased: (rampIntegral + decayArea) / totalArea,
        normalizedSpeed: speed
    };
}

/**
 * Brief backward wind-up (anticipation) when launching from rest, giving the wheel physical weight.
 * Returns degrees offset (<= 0), smoothly starting and ending at 0.
 */
export function computeAnticipationOffset(progress, { fromPending = false, durationSeconds = 6 } = {}) {
    if (fromPending || progress <= 0 || progress >= 1) return 0;
    const windowFrac = Math.min(0.055, 0.16 / Math.max(1, durationSeconds));
    if (progress >= windowFrac) return 0;
    const u = progress / windowFrac;
    return -6.5 * Math.sin(u * Math.PI);
}

/**
 * Compute angular release velocity (deg/s) from recent pointer drag samples.
 * Returns 0 if the user paused their hand before releasing (stopped the wheel).
 */
export function computeFlickVelocity(samples, nowMs) {
    if (!Array.isArray(samples) || samples.length < 2) return 0;
    const latest = samples[samples.length - 1];
    if (nowMs - latest.time > FLICK_STOP_IDLE_MS) return 0;
    const cutoff = nowMs - FLICK_WINDOW_MS;
    let oldest = samples[0];
    for (let i = samples.length - 1; i >= 0; i--) {
        if (samples[i].time >= cutoff) oldest = samples[i];
        else break;
    }
    const dtSec = (latest.time - oldest.time) / 1000;
    if (dtSec < 0.008) return 0;
    return (latest.angle - oldest.angle) / dtSec;
}

/**
 * Build peg angles (in degrees clockwise from 12 o'clock).
 * Every sector boundary gets a peg; when there are very few sectors,
 * evenly spaced intermediate pegs are added for visual rhythm and ticks.
 */
function buildPegAngles(sectors) {
    if (!sectors.length) return [];
    const pegs = [];
    const count = sectors.length;
    const subdivisions = count < MIN_TICK_PEGS ? Math.ceil(MIN_TICK_PEGS / count) : 1;

    for (let i = 0; i < count; i++) {
        const s = sectors[i];
        pegs.push({ deg: s.startDeg, major: true });
        for (let sub = 1; sub < subdivisions; sub++) {
            pegs.push({ deg: s.startDeg + (s.spanDeg * sub) / subdivisions, major: false });
        }
    }
    return pegs;
}

function readWheelPalette() {
    const isLight = typeof document !== 'undefined' && document.documentElement.classList.contains('light-theme');
    if (isLight) {
        return {
            isLight: true,
            bezelOuter: '#d4d4d8',
            bezelMid: '#f4f4f5',
            bezelInner: '#a1a1aa',
            bezelStroke: '#18181b',
            bezelTick: 'rgba(24, 24, 27, 0.28)',
            bezelTickMajor: 'rgba(24, 24, 27, 0.65)',
            sliceEven: '#e4e4e7',
            sliceOdd: '#f4f4f5',
            divider: 'rgba(24, 24, 27, 0.88)',
            dividerGlow: 'rgba(255, 255, 255, 0.55)',
            pegFill: '#18181b',
            pegHighlight: '#ffffff',
            pegShadow: 'rgba(9, 9, 11, 0.35)',
            text: '#ffffff',
            textStroke: 'rgba(9, 9, 11, 0.85)',
            fallbackText: '#18181b',
            dimOverlay: 'rgba(244, 244, 245, 0.48)',
            winnerStroke: '#09090b',
            winnerGlow: 'rgba(255, 255, 255, 0.14)',
            activeArc: '#09090b',
            hubShadow: 'rgba(9, 9, 11, 0.25)',
            pointerBody: '#18181b',
            pointerEdge: '#ffffff',
            pointerRidge: 'rgba(255, 255, 255, 0.22)',
            pointerPin: '#f4f4f5'
        };
    }
    return {
        isLight: false,
        bezelOuter: '#27272a',
        bezelMid: '#3f3f46',
        bezelInner: '#09090b',
        bezelStroke: '#e4e4e7',
        bezelTick: 'rgba(255, 255, 255, 0.2)',
        bezelTickMajor: 'rgba(255, 255, 255, 0.6)',
        sliceEven: '#18181b',
        sliceOdd: '#27272a',
        divider: 'rgba(250, 250, 250, 0.82)',
        dividerGlow: 'rgba(9, 9, 11, 0.65)',
        pegFill: '#f4f4f5',
        pegHighlight: '#ffffff',
        pegShadow: 'rgba(0, 0, 0, 0.72)',
        text: '#fafafa',
        textStroke: 'rgba(9, 9, 11, 0.92)',
        fallbackText: '#e4e4e7',
        dimOverlay: 'rgba(9, 9, 11, 0.48)',
        winnerStroke: '#ffffff',
        winnerGlow: 'rgba(255, 255, 255, 0.1)',
        activeArc: '#ffffff',
        hubShadow: 'rgba(0, 0, 0, 0.65)',
        pointerBody: '#fafafa',
        pointerEdge: '#09090b',
        pointerRidge: 'rgba(9, 9, 11, 0.18)',
        pointerPin: '#18181b'
    };
}

function truncateLabel(ctx, text, maxWidth) {
    if (!text) return '';
    if (ctx.measureText(text).width <= maxWidth) return text;
    let lo = 1;
    let hi = text.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) lo = mid;
        else hi = mid - 1;
    }
    return `${text.slice(0, lo)}…`;
}

export class RandomWheelCanvas {
    constructor(canvas, { getPosterUrls = null, onTick = null, onActiveSectorChange = null, onHoverSector = null, onRequestSpin = null } = {}) {
        this.canvas = canvas;
        this.ctx = canvas?.getContext?.('2d') || null;
        this.getPosterUrls = typeof getPosterUrls === 'function' ? getPosterUrls : () => [];
        this.onTick = onTick;
        this.onActiveSectorChange = onActiveSectorChange;
        this.onHoverSector = onHoverSector;
        this.onRequestSpin = onRequestSpin;

        this.sectors = [];
        this.pegs = [];
        this.angleDeg = 0;
        this.angularVelocity = 0;
        this.winnerIdx = -1;
        this._winnerReveal = 1;
        this._winnerRafId = 0;
        this.activeIdx = -1;
        this.hoveredIdx = -1;
        this.hasWeightedSectors = false;
        this.isPending = false;
        this.isSpinning = false;
        this._interactive = false;
        this._dragState = null;
        this._flickLaunched = false;

        // Pointer spring-damper state (in degrees, negative = deflected counter-clockwise)
        this.pointerDeg = 0;
        this.pointerVel = 0;
        this._lastPegIndex = -1;

        // Offscreen cached wheel disc
        this._discCanvas = null;
        this._discDirty = true;
        this._discSize = 0;
        this._posterCache = new Map();
        this._posterGeneration = 0;
        this._pendingRafId = 0;
        this._lastPendingTime = 0;
        this._size = 520;
        this._dpr = 1;
        this._palette = readWheelPalette();
        this._themeObserver = null;
        this._pointerHandlers = null;

        this._bindThemeObserver();
        this._bindPointerInteraction();
    }

    _bindThemeObserver() {
        if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
        this._themeObserver = new MutationObserver(() => {
            const next = readWheelPalette();
            if (next.isLight !== this._palette.isLight) {
                this._palette = next;
                this._discDirty = true;
                this.render();
            }
        });
        this._themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class']
        });
    }

    setInteractive(enabled) {
        this._interactive = Boolean(enabled);
        if (!this._interactive) {
            this._clearHover();
            this._dragState = null;
        }
        this.canvas?.classList?.toggle('is-interactive', this._interactive);
        this.canvas?.classList?.toggle('is-dragging', false);
    }

    consumeFlickLaunch() {
        const value = this._flickLaunched;
        this._flickLaunched = false;
        return value;
    }

    _bindPointerInteraction() {
        if (!this.canvas || typeof this.canvas.addEventListener !== 'function') return;

        const getPolar = (event) => {
            const rect = this.canvas.getBoundingClientRect?.();
            if (!rect || rect.width <= 0) return null;
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const dx = event.clientX - cx;
            const dy = event.clientY - cy;
            const r = Math.hypot(dx, dy);
            const size = rect.width;
            const outerR = size * 0.468;
            const discR = outerR - Math.max(8, size * 0.022);
            const hubR = size * 0.125;
            const degFromTop = normalizeDeg(Math.atan2(dy, dx) / DEG_TO_RAD + 90);
            return { r, discR, hubR, degFromTop };
        };

        const onPointerMove = (event) => {
            if (!this._interactive || this.isSpinning || !this.sectors.length) return;
            const polar = getPolar(event);
            if (!polar) return;

            if (this._dragState) {
                const rawDelta = polar.degFromTop - this._dragState.lastDeg;
                const delta = ((rawDelta + 540) % 360) - 180;
                this._dragState.lastDeg = polar.degFromTop;
                this._dragState.totalDeg += Math.abs(delta);
                this._dragState.movedPx = Math.max(
                    this._dragState.movedPx,
                    Math.hypot(event.clientX - this._dragState.startX, event.clientY - this._dragState.startY)
                );
                const now = performance.now();
                const dt = Math.max(0.004, (now - this._dragState.lastTime) / 1000);
                this._dragState.lastTime = now;
                const nextAngle = this.angleDeg + delta;
                // Lift the previous winner spotlight once the user actively turns the wheel by hand.
                if (this.winnerIdx >= 0 && this._dragState.totalDeg >= 2) {
                    this._stopWinnerReveal();
                    this.winnerIdx = -1;
                }
                this._dragState.samples.push({ time: now, angle: nextAngle });
                while (this._dragState.samples.length > 12 || (this._dragState.samples.length > 2 && now - this._dragState.samples[0].time > FLICK_WINDOW_MS * 1.5)) {
                    this._dragState.samples.shift();
                }
                this.setAngle(nextAngle, dt, delta / dt);
                return;
            }

            if (polar.r >= polar.hubR && polar.r <= polar.discR) {
                if (this.winnerIdx >= 0) return;
                const localDeg = normalizeDeg(polar.degFromTop - this.angleDeg);
                let idx = this.sectors.length - 1;
                for (let i = 0; i < this.sectors.length; i++) {
                    if (localDeg >= this.sectors[i].startDeg && localDeg < this.sectors[i].endDeg) {
                        idx = i;
                        break;
                    }
                }
                if (idx !== this.hoveredIdx) {
                    this.hoveredIdx = idx;
                    const s = this.sectors[idx];
                    const chancePercent = this.hasWeightedSectors ? ((s.spanDeg / 360) * 100).toFixed(1) : null;
                    this.onHoverSector?.(s.item, chancePercent);
                    this.render();
                }
            } else {
                this._clearHover();
            }
        };

        const onPointerDown = (event) => {
            if (event.button !== 0 || !this._interactive || this.isSpinning || !this.sectors.length) return;
            const polar = getPolar(event);
            if (!polar || polar.r < polar.hubR || polar.r > polar.discR) return;
            this._clearHover();
            const now = performance.now();
            this._dragState = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                lastDeg: polar.degFromTop,
                totalDeg: 0,
                movedPx: 0,
                lastTime: now,
                samples: [{ time: now, angle: this.angleDeg }]
            };
            this.canvas.setPointerCapture?.(event.pointerId);
            this.canvas.classList?.add('is-dragging');
        };

        const finishDrag = (event, cancelled = false) => {
            const drag = this._dragState;
            if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
            this._dragState = null;
            this.canvas.releasePointerCapture?.(drag.pointerId);
            this.canvas.classList?.remove('is-dragging');
            if (cancelled || !this._interactive || this.isSpinning) return;

            const now = performance.now();
            const velocity = computeFlickVelocity(drag.samples, now);
            const isClick = drag.movedPx < 6 && drag.totalDeg < 3;
            const isFlick = Math.abs(velocity) >= FLICK_MIN_VELOCITY_DEG_PER_SEC && drag.totalDeg >= FLICK_MIN_DRAG_DEG;

            if (isFlick) {
                // Continue seamlessly forward on inertia when flicked clockwise, skipping backward wind-up.
                this._flickLaunched = velocity > 0;
                this.onRequestSpin?.();
            } else if (isClick) {
                this._flickLaunched = false;
                this.onRequestSpin?.();
            } else {
                // User held/stopped the wheel with their hand before releasing: stay at rest.
                this._flickLaunched = false;
                this.angularVelocity = 0;
                this.pointerDeg = 0;
                this.pointerVel = 0;
                this.render();
            }
        };

        const onPointerUp = (event) => finishDrag(event, false);
        const onPointerCancel = (event) => finishDrag(event, true);
        const onPointerLeave = () => {
            if (!this._dragState) this._clearHover();
        };

        this.canvas.addEventListener('pointermove', onPointerMove);
        this.canvas.addEventListener('pointerdown', onPointerDown);
        this.canvas.addEventListener('pointerup', onPointerUp);
        this.canvas.addEventListener('pointercancel', onPointerCancel);
        this.canvas.addEventListener('pointerleave', onPointerLeave);
        this._pointerHandlers = { onPointerMove, onPointerDown, onPointerUp, onPointerCancel, onPointerLeave };
    }

    _clearHover() {
        if (this.hoveredIdx === -1) return;
        this.hoveredIdx = -1;
        this.onHoverSector?.(null, null);
        this.render();
    }

    setCandidates(candidates, weights = null) {
        const nextSectors = buildWheelSectors(candidates, weights);
        this.hasWeightedSectors = Array.isArray(weights) && weights.some((w) => Math.abs(Number(w) - Number(weights[0])) > 1e-4);
        const signature = nextSectors
            .map((s) => `${s.item.kpId ?? s.item.id ?? s.index}:${s.item.title || ''}:${s.weight.toFixed(3)}`)
            .join('|');

        // Avoid tearing down and flickering posters when pending transitions to spin with the same list.
        if (signature === this._candidatesSignature && this.sectors.length === nextSectors.length) {
            this.sectors = nextSectors;
            return;
        }

        this._candidatesSignature = signature;
        this.sectors = nextSectors;
        this.pegs = buildPegAngles(nextSectors);
        this.winnerIdx = -1;
        this.activeIdx = getSectorIndexAtAngle(this.sectors, this.angleDeg);
        this._lastPegIndex = this._findPegIndex(this.angleDeg);
        this._discDirty = true;
        this._loadPosters();
        this.render();
    }

    _loadPosters() {
        const gen = ++this._posterGeneration;
        if (typeof Image === 'undefined') return;

        for (const sector of this.sectors) {
            const urls = this.getPosterUrls(sector.item);
            if (!urls.length) continue;
            const key = urls[0];
            if (this._posterCache.has(key)) continue;

            const entry = { img: null, loaded: false, failed: false };
            this._posterCache.set(key, entry);

            let idx = 0;
            const tryNext = () => {
                if (gen !== this._posterGeneration) return;
                if (idx >= urls.length) {
                    entry.failed = true;
                    return;
                }
                const img = new Image();
                img.decoding = 'async';
                img.onload = () => {
                    if (gen !== this._posterGeneration) return;
                    entry.img = img;
                    entry.loaded = true;
                    this._discDirty = true;
                    this.render();
                };
                img.onerror = () => {
                    tryNext();
                };
                img.src = urls[idx++];
            };
            tryNext();
        }
    }

    reset(angleDeg = 0) {
        this.stopPending();
        this._stopWinnerReveal();
        this.angleDeg = angleDeg;
        this.angularVelocity = 0;
        this.winnerIdx = -1;
        this._winnerReveal = 1;
        this.hoveredIdx = -1;
        this.isSpinning = false;
        this.pointerDeg = 0;
        this.pointerVel = 0;
        this.activeIdx = getSectorIndexAtAngle(this.sectors, this.angleDeg);
        this._lastPegIndex = this._findPegIndex(this.angleDeg);
        this.render();
    }

    startPending(reducedMotion = false) {
        this.stopPending();
        this.winnerIdx = -1;
        this.isPending = true;
        this.isSpinning = true;
        this.angularVelocity = reducedMotion ? 0 : PENDING_SPEED_DEG_PER_SEC;
        this._lastPegIndex = this._findPegIndex(this.angleDeg);

        if (reducedMotion || typeof requestAnimationFrame !== 'function') {
            this.render();
            return;
        }

        this._lastPendingTime = performance.now();
        const tick = (now) => {
            if (!this.isPending) return;
            const dt = Math.min(0.05, Math.max(0.001, (now - this._lastPendingTime) / 1000));
            this._lastPendingTime = now;
            this.setAngle(this.angleDeg + PENDING_SPEED_DEG_PER_SEC * dt, dt, PENDING_SPEED_DEG_PER_SEC);
            this._pendingRafId = requestAnimationFrame(tick);
        };
        this._pendingRafId = requestAnimationFrame(tick);
    }

    stopPending() {
        this.isPending = false;
        if (this._pendingRafId && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this._pendingRafId);
        }
        this._pendingRafId = 0;
    }

    beginSpin() {
        this._stopWinnerReveal();
        this.winnerIdx = -1;
        this._winnerReveal = 0;
        this.hoveredIdx = -1;
        this.setInteractive(false);
        this.isSpinning = true;
        this._lastPegIndex = this._findPegIndex(this.angleDeg);
        this.render();
    }

    _stopWinnerReveal() {
        if (this._winnerRafId && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this._winnerRafId);
        }
        this._winnerRafId = 0;
    }

    setWinner(winnerIdx, { instant = false } = {}) {
        this._stopWinnerReveal();
        this.winnerIdx = winnerIdx;
        this.isSpinning = false;
        this.angularVelocity = 0;
        this.pointerDeg = 0;
        this.pointerVel = 0;
        this.activeIdx = winnerIdx;

        // Only animate the reveal glow in a real browser with a 2D context.
        if (instant || !this.ctx || typeof requestAnimationFrame !== 'function') {
            this._winnerReveal = 1;
            this.render();
            return;
        }

        const start = performance.now();
        const duration = 420;
        this._winnerReveal = 0;
        const stepReveal = (now) => {
            if (this.winnerIdx !== winnerIdx) return;
            const p = Math.min(1, (now - start) / duration);
            this._winnerReveal = p;
            this.render();
            if (p < 1) {
                this._winnerRafId = requestAnimationFrame(stepReveal);
            } else {
                this._winnerRafId = 0;
            }
        };
        this.render();
        this._winnerRafId = requestAnimationFrame(stepReveal);
    }

    /**
     * Advance wheel angle, detect peg crossings, update pointer spring physics,
     * notify ticker, and repaint.
     */
    setAngle(nextAngleDeg, dtSec = 1 / 60, speedDegPerSec = 0) {
        const prevAngle = this.angleDeg;
        this.angleDeg = nextAngleDeg;
        this.angularVelocity = speedDegPerSec;

        // Detect peg crossing(s) and geometric peg contact on slow approach
        const pegCount = this.pegs.length;
        if (pegCount > 0 && Math.abs(nextAngleDeg - prevAngle) > 0.001) {
            const pegIdx = this._findPegIndex(nextAngleDeg);
            if (pegIdx !== this._lastPegIndex && this._lastPegIndex !== -1) {
                const kick = Math.min(36, 12 + Math.abs(speedDegPerSec) * 0.032);
                const dir = nextAngleDeg >= prevAngle ? -1 : 1;
                this.pointerDeg = dir < 0 ? Math.min(this.pointerDeg, -kick) : Math.max(this.pointerDeg, kick);
                this.pointerVel = dir * kick * 6;
                const intensity = Math.min(1, 0.35 + Math.abs(speedDegPerSec) / 700);
                this.onTick?.(intensity);
            }
            this._lastPegIndex = pegIdx;

            // On slow forward crawl, physically bend the pointer tip against an approaching peg.
            if (speedDegPerSec > 0 && speedDegPerSec < 180) {
                const local = normalizeDeg(-nextAngleDeg);
                const nextPeg = this.pegs[(pegIdx + 1) % pegCount];
                const distToPeg = normalizeDeg(local - nextPeg.deg);
                if (distToPeg > 355.5) {
                    const contactRatio = (distToPeg - 355.5) / 4.5;
                    const contactDeg = -18 * contactRatio;
                    if (contactDeg < this.pointerDeg) {
                        this.pointerDeg = contactDeg;
                        this.pointerVel = 0;
                    }
                }
            }
        }

        // Update spring-damper pointer physics
        const dt = Math.min(0.04, Math.max(0.001, dtSec));
        const stiffness = 420;
        const damping = 22;
        const accel = -stiffness * this.pointerDeg - damping * this.pointerVel;
        this.pointerVel += accel * dt;
        this.pointerDeg += this.pointerVel * dt;
        if (Math.abs(this.pointerDeg) < 0.08 && Math.abs(this.pointerVel) < 0.5) {
            this.pointerDeg = 0;
            this.pointerVel = 0;
        }

        // Update active sector under pointer
        const nextActive = getSectorIndexAtAngle(this.sectors, this.angleDeg);
        if (nextActive !== this.activeIdx) {
            this.activeIdx = nextActive;
            if (nextActive >= 0 && this.sectors[nextActive]) {
                this.onActiveSectorChange?.(this.sectors[nextActive].item, nextActive);
            }
        }

        this.render();
    }

    _findPegIndex(angleDeg) {
        if (!this.pegs.length) return -1;
        const local = normalizeDeg(-angleDeg);
        let idx = this.pegs.length - 1;
        for (let i = 0; i < this.pegs.length; i++) {
            if (local >= this.pegs[i].deg) idx = i;
            else break;
        }
        return idx;
    }

    _syncSize() {
        if (!this.canvas || !this.ctx) return false;
        const rect = this.canvas.getBoundingClientRect?.();
        const cssSize = rect && rect.width > 40 ? Math.round(rect.width) : 520;
        const dpr = Math.min(2.5, Math.max(1, globalThis.devicePixelRatio || 1));
        const pxSize = Math.round(cssSize * dpr);

        if (this.canvas.width !== pxSize || this.canvas.height !== pxSize) {
            this.canvas.width = pxSize;
            this.canvas.height = pxSize;
            this._size = cssSize;
            this._dpr = dpr;
            this._discDirty = true;
        }
        return true;
    }

    _ensureDiscCache() {
        const pxSize = this.canvas.width;
        if (!this._discCanvas && typeof document !== 'undefined') {
            this._discCanvas = document.createElement('canvas');
        }
        if (!this._discCanvas) return null;
        if (this._discCanvas.width !== pxSize || this._discCanvas.height !== pxSize) {
            this._discCanvas.width = pxSize;
            this._discCanvas.height = pxSize;
            this._discDirty = true;
        }
        if (!this._discDirty) return this._discCanvas;

        const dctx = this._discCanvas.getContext('2d');
        if (!dctx) return null;

        const dpr = this._dpr;
        const size = this._size;
        const cx = size / 2;
        const cy = size / 2;
        const outerR = size * 0.468;
        const discR = outerR - Math.max(8, size * 0.022);
        const hubR = size * 0.125;
        const palette = this._palette;

        dctx.save();
        dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        dctx.clearRect(0, 0, size, size);

        const count = this.sectors.length;

        // Draw each sector clipped cleanly
        for (let i = 0; i < count; i++) {
            const s = this.sectors[i];
            const startRad = TOP_ANGLE_RAD + s.startDeg * DEG_TO_RAD;
            const endRad = TOP_ANGLE_RAD + s.endDeg * DEG_TO_RAD;
            const midRad = TOP_ANGLE_RAD + s.midDeg * DEG_TO_RAD;

            dctx.save();
            dctx.beginPath();
            if (count === 1) {
                dctx.arc(cx, cy, discR, 0, TAU);
            } else {
                dctx.moveTo(cx, cy);
                dctx.arc(cx, cy, discR, startRad, endRad);
                dctx.closePath();
            }
            dctx.clip();

            // Base alternating surface fill
            dctx.fillStyle = i % 2 === 0 ? palette.sliceEven : palette.sliceOdd;
            dctx.fillRect(cx - discR, cy - discR, discR * 2, discR * 2);

            // Radially oriented movie poster
            const urls = this.getPosterUrls(s.item);
            const cached = urls.length ? this._posterCache.get(urls[0]) : null;
            if (cached?.loaded && cached.img && cached.img.naturalWidth > 0) {
                this._drawSectorPoster(dctx, cached.img, cx, cy, discR, hubR, midRad, s.spanDeg, count);
            }

            // Subtle radial depth vignette so hub & outer edge frame the poster without muddying it
            const grad = dctx.createRadialGradient(cx, cy, hubR * 0.9, cx, cy, discR);
            grad.addColorStop(0, 'rgba(9, 9, 11, 0.34)');
            grad.addColorStop(0.24, 'rgba(9, 9, 11, 0)');
            grad.addColorStop(0.84, 'rgba(9, 9, 11, 0.06)');
            grad.addColorStop(1, 'rgba(9, 9, 11, 0.36)');
            dctx.fillStyle = grad;
            dctx.fillRect(cx - discR, cy - discR, discR * 2, discR * 2);

            // Show title label only when a sector has no poster, so poster art stays uncluttered.
            if (!cached?.loaded) {
                this._drawSectorLabel(dctx, s, cx, cy, discR, hubR, midRad, palette);
            }

            dctx.restore();
        }

        // Crisp sector dividers
        if (count > 1) {
            for (let i = 0; i < count; i++) {
                const rad = TOP_ANGLE_RAD + this.sectors[i].startDeg * DEG_TO_RAD;
                const cos = Math.cos(rad);
                const sin = Math.sin(rad);
                const x1 = cx + hubR * cos;
                const y1 = cy + hubR * sin;
                const x2 = cx + discR * cos;
                const y2 = cy + discR * sin;

                // Subtle dark backing stroke for contrast over bright posters
                dctx.beginPath();
                dctx.moveTo(x1, y1);
                dctx.lineTo(x2, y2);
                dctx.strokeStyle = palette.dividerGlow;
                dctx.lineWidth = 3.2;
                dctx.stroke();

                dctx.beginPath();
                dctx.moveTo(x1, y1);
                dctx.lineTo(x2, y2);
                dctx.strokeStyle = palette.divider;
                dctx.lineWidth = 1.6;
                dctx.stroke();
            }
        }

        // Inner recessed shadow around the outer rim of the disc
        dctx.save();
        dctx.beginPath();
        dctx.arc(cx, cy, discR, 0, TAU);
        dctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
        dctx.lineWidth = 8;
        dctx.stroke();
        dctx.restore();

        // Physical pegs seated on the rim
        const pegR = Math.max(3, size * 0.0095);
        const pegRingR = discR - pegR * 0.4;
        for (const peg of this.pegs) {
            const rad = TOP_ANGLE_RAD + peg.deg * DEG_TO_RAD;
            const px = cx + pegRingR * Math.cos(rad);
            const py = cy + pegRingR * Math.sin(rad);
            const r = peg.major ? pegR : pegR * 0.72;

            dctx.beginPath();
            dctx.arc(px, py + 1.2, r + 0.6, 0, TAU);
            dctx.fillStyle = palette.pegShadow;
            dctx.fill();

            const pegGrad = dctx.createRadialGradient(px - r * 0.35, py - r * 0.35, r * 0.15, px, py, r);
            pegGrad.addColorStop(0, palette.pegHighlight);
            pegGrad.addColorStop(0.65, palette.pegFill);
            pegGrad.addColorStop(1, palette.bezelInner);
            dctx.beginPath();
            dctx.arc(px, py, r, 0, TAU);
            dctx.fillStyle = pegGrad;
            dctx.fill();
        }

        dctx.restore();
        this._discDirty = false;
        return this._discCanvas;
    }

    _drawSectorPoster(ctx, img, cx, cy, discR, hubR, midRad, spanDeg, count) {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        if (!iw || !ih) return;

        ctx.save();
        ctx.translate(cx, cy);

        if (count === 1) {
            const scale = Math.max((discR * 2) / iw, (discR * 2) / ih);
            const w = iw * scale;
            const h = ih * scale;
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            ctx.restore();
            return;
        }

        // Rotate so the sector bisector points straight up (-Y), then draw poster upright along the wedge.
        ctx.rotate(midRad + Math.PI / 2);

        const spanRad = spanDeg * DEG_TO_RAD;
        const chordAtOuter = 2 * discR * Math.sin(Math.min(Math.PI / 2, spanRad / 2));
        const targetH = discR - hubR * 0.65;
        const targetW = Math.max(chordAtOuter * 1.06, targetH * 0.68);
        const scale = Math.max(targetW / iw, targetH / ih);
        const drawW = iw * scale;
        const drawH = ih * scale;
        // Bias framing toward the upper third of the poster so faces & hero art sit cleanly in narrow wedges.
        const centerY = -(hubR * 0.72 + targetH * 0.52) + drawH * 0.08;

        ctx.drawImage(img, -drawW / 2, centerY - drawH / 2, drawW, drawH);
        ctx.restore();
    }

    _drawSectorLabel(ctx, sector, cx, cy, discR, hubR, midRad, palette) {
        const spanDeg = sector.spanDeg;
        if (spanDeg < 7) return;

        const title = (sector.item.title || '').trim() || String(sector.index + 1).padStart(2, '0');
        const fontSize = Math.round(Math.max(10, Math.min(14, spanDeg * 0.4)));
        const maxTextWidth = (discR - hubR) * 0.72;
        if (maxTextWidth < 28) return;

        ctx.save();
        ctx.translate(cx, cy);
        // Flip labels on the left half so text is never upside-down.
        const onLeftHalf = Math.cos(midRad) < 0;
        ctx.rotate(onLeftHalf ? midRad + Math.PI : midRad);
        ctx.font = `700 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
        ctx.textAlign = onLeftHalf ? 'left' : 'right';
        ctx.textBaseline = 'middle';

        const text = truncateLabel(ctx, title, maxTextWidth);
        const offset = discR - Math.max(18, discR * 0.1);
        ctx.fillStyle = palette.fallbackText;
        ctx.fillText(text, onLeftHalf ? -offset : offset, 0);

        ctx.restore();
    }

    render() {
        if (!this._syncSize()) return;
        const ctx = this.ctx;
        const dpr = this._dpr;
        const size = this._size;
        const cx = size / 2;
        const cy = size / 2;
        const outerR = size * 0.468;
        const rimWidth = Math.max(8, size * 0.022);
        const discR = outerR - rimWidth;
        const hubR = size * 0.125;
        const palette = this._palette;

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size, size);

        // 1. Machined outer bezel ring (stationary)
        this._drawBezel(ctx, cx, cy, outerR, discR, palette);

        // 2. Rotating wheel disc (cached offscreen canvas)
        const disc = this._ensureDiscCache();
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(this.angleDeg * DEG_TO_RAD);
        if (disc) {
            ctx.drawImage(disc, -size / 2, -size / 2, size, size);
        }

        // 3. Winner spotlight, hover highlight, or active spinning arc
        if (this.winnerIdx >= 0 && this.sectors[this.winnerIdx]) {
            this._drawWinnerHighlight(ctx, discR, hubR, palette);
        } else if (this.hoveredIdx >= 0 && this.sectors[this.hoveredIdx] && !this.isSpinning) {
            const hovered = this.sectors[this.hoveredIdx];
            const startRad = TOP_ANGLE_RAD + hovered.startDeg * DEG_TO_RAD;
            const endRad = TOP_ANGLE_RAD + hovered.endDeg * DEG_TO_RAD;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(hubR * Math.cos(startRad), hubR * Math.sin(startRad));
            ctx.lineTo((discR - 1.5) * Math.cos(startRad), (discR - 1.5) * Math.sin(startRad));
            ctx.arc(0, 0, discR - 1.5, startRad, endRad);
            ctx.lineTo(hubR * Math.cos(endRad), hubR * Math.sin(endRad));
            ctx.arc(0, 0, hubR, endRad, startRad, true);
            ctx.closePath();
            ctx.fillStyle = palette.isLight ? 'rgba(24, 24, 27, 0.08)' : 'rgba(255, 255, 255, 0.1)';
            ctx.fill();
            ctx.strokeStyle = palette.activeArc;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
        } else if (this.activeIdx >= 0 && this.sectors[this.activeIdx] && this.sectors.length > 1) {
            // Subtle active arc highlight under pointer while spinning/idle
            const active = this.sectors[this.activeIdx];
            const startRad = TOP_ANGLE_RAD + active.startDeg * DEG_TO_RAD;
            const endRad = TOP_ANGLE_RAD + active.endDeg * DEG_TO_RAD;
            ctx.beginPath();
            ctx.arc(0, 0, discR - 2, startRad, endRad);
            ctx.strokeStyle = palette.activeArc;
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        ctx.restore();

        // 4. Subtle top-left glass specular sheen over the disc
        const sheen = ctx.createLinearGradient(cx - discR, cy - discR, cx + discR * 0.6, cy + discR * 0.6);
        sheen.addColorStop(0, palette.isLight ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.07)');
        sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(1, 'rgba(0, 0, 0, 0.12)');
        ctx.beginPath();
        ctx.arc(cx, cy, discR, 0, TAU);
        ctx.fillStyle = sheen;
        ctx.fill();

        // 5. Center hub shadow ring (sits right under the tactile HTML center button)
        ctx.beginPath();
        ctx.arc(cx, cy, hubR + 3, 0, TAU);
        ctx.strokeStyle = palette.hubShadow;
        ctx.lineWidth = 6;
        ctx.stroke();

        // 6. Mechanical spring-loaded pointer at 12 o'clock
        this._drawPointer(ctx, cx, cy - outerR, size, palette);

        ctx.restore();
    }

    _drawBezel(ctx, cx, cy, outerR, discR, palette) {
        // Outer soft drop shadow
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, 0, TAU);
        ctx.shadowColor = palette.isLight ? 'rgba(9, 9, 11, 0.18)' : 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 22;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = palette.bezelInner;
        ctx.fill();
        ctx.restore();

        // Metallic gradient bezel ring
        const bezelGrad = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
        bezelGrad.addColorStop(0, palette.bezelMid);
        bezelGrad.addColorStop(0.5, palette.bezelOuter);
        bezelGrad.addColorStop(1, palette.bezelInner);

        ctx.beginPath();
        ctx.arc(cx, cy, outerR, 0, TAU);
        ctx.arc(cx, cy, discR, 0, TAU, true);
        ctx.fillStyle = bezelGrad;
        ctx.fill('evenodd');

        // Crisp outer rim stroke
        ctx.beginPath();
        ctx.arc(cx, cy, outerR - 0.75, 0, TAU);
        ctx.strokeStyle = palette.bezelStroke;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Subtle inner rim highlight
        ctx.beginPath();
        ctx.arc(cx, cy, discR + 0.75, 0, TAU);
        ctx.strokeStyle = palette.isLight ? 'rgba(24, 24, 27, 0.18)' : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
    }

    _drawWinnerHighlight(ctx, discR, hubR, palette) {
        const winner = this.sectors[this.winnerIdx];
        const count = this.sectors.length;
        const startRad = TOP_ANGLE_RAD + winner.startDeg * DEG_TO_RAD;
        const endRad = TOP_ANGLE_RAD + winner.endDeg * DEG_TO_RAD;
        const reveal = Math.max(0, Math.min(1, this._winnerReveal));
        const easedReveal = 1 - Math.pow(1 - reveal, 3);
        const pulse = Math.sin(reveal * Math.PI);

        if (count > 1) {
            // Smoothly dim every slice except the winner
            ctx.save();
            ctx.globalAlpha = easedReveal;
            ctx.beginPath();
            ctx.arc(0, 0, discR, 0, TAU);
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, discR, startRad, endRad);
            ctx.closePath();
            ctx.fillStyle = palette.dimOverlay;
            ctx.fill('evenodd');
            ctx.restore();
        }

        // Luminous monochrome pulse + crisp outline around the winning wedge
        ctx.save();
        ctx.beginPath();
        if (count === 1) {
            ctx.arc(0, 0, discR - 2, 0, TAU);
        } else {
            ctx.moveTo(hubR * Math.cos(startRad), hubR * Math.sin(startRad));
            ctx.lineTo((discR - 1.5) * Math.cos(startRad), (discR - 1.5) * Math.sin(startRad));
            ctx.arc(0, 0, discR - 1.5, startRad, endRad);
            ctx.lineTo(hubR * Math.cos(endRad), hubR * Math.sin(endRad));
            ctx.arc(0, 0, hubR, endRad, startRad, true);
            ctx.closePath();
        }
        ctx.fillStyle = palette.isLight
            ? `rgba(255, 255, 255, ${(0.12 * easedReveal + 0.28 * pulse).toFixed(3)})`
            : `rgba(255, 255, 255, ${(0.08 * easedReveal + 0.28 * pulse).toFixed(3)})`;
        ctx.fill();
        ctx.globalAlpha = easedReveal;
        ctx.strokeStyle = palette.winnerStroke;
        ctx.lineWidth = 2.6 + pulse * 1.4;
        ctx.stroke();
        ctx.restore();
    }

    _drawPointer(ctx, pivotX, topY, size, palette) {
        const pointerW = Math.max(20, size * 0.048);
        const pointerH = Math.max(30, size * 0.074);
        const pivotY = topY + pointerH * 0.12;

        ctx.save();
        ctx.translate(pivotX, pivotY);
        ctx.rotate(this.pointerDeg * DEG_TO_RAD);

        // Drop shadow
        ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 3;

        // Sharp faceted roulette indicator
        ctx.beginPath();
        ctx.moveTo(0, pointerH * 0.92);
        ctx.lineTo(-pointerW * 0.52, -pointerH * 0.14);
        ctx.lineTo(0, -pointerH * 0.02);
        ctx.lineTo(pointerW * 0.52, -pointerH * 0.14);
        ctx.closePath();
        ctx.fillStyle = palette.pointerBody;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = palette.pointerEdge;
        ctx.lineWidth = 1.8;
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Center ridge for 3D facet depth
        ctx.beginPath();
        ctx.moveTo(0, pointerH * 0.84);
        ctx.lineTo(0, -pointerH * 0.02);
        ctx.strokeStyle = palette.pointerRidge;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        ctx.restore();
    }

    destroy() {
        this.stopPending();
        this._stopWinnerReveal();
        this._posterGeneration++;
        this._themeObserver?.disconnect();
        this._themeObserver = null;
        if (this.canvas && this._pointerHandlers) {
            const { onPointerMove, onPointerDown, onPointerUp, onPointerCancel, onPointerLeave } = this._pointerHandlers;
            this.canvas.removeEventListener('pointermove', onPointerMove);
            this.canvas.removeEventListener('pointerdown', onPointerDown);
            this.canvas.removeEventListener('pointerup', onPointerUp);
            this.canvas.removeEventListener('pointercancel', onPointerCancel);
            this.canvas.removeEventListener('pointerleave', onPointerLeave);
            this._pointerHandlers = null;
        }
    }
}
