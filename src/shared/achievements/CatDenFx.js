/**
 * Small things over the den's scene (CatDen): hearts and fur under the hand, the
 * purring, dust where something lands, rings of light and the confetti of the
 * reward. They are placed in units of the 640x400 drawing and fly in their own layer
 * above it; the cat itself only moves through CatPuppet. Without motion there are
 * none, and a skipped story finishes them at once (CatDenClock.play).
 */
import { HEAD, SCENE } from './CatDenArt.js';
import { between } from './catMath.js';

export const HEART = 'M12 21C5 15 2 11 2 7.500 2 4 5 2 7.500 2 9.500 2 11 3 12 5 13 3 14.500 2 16.500 2 19 2 22 4 22 7.500 22 11 19 15 12 21Z';
export const STAR = 'M12 1.500L15 8.500 22.500 9.200 16.800 14.200 18.500 21.500 12 17.600 5.500 21.500 7.200 14.200 1.500 9.200 9 8.500Z';
export const SPARK = 'M12 0C12.800 8 16 11.200 24 12 16 12.800 12.800 16 12 24 11.200 16 8 12.800 0 12 8 11.200 11.200 8 12 0Z';
const RING = '<path d="M1 50a49 49 0 1 0 98 0a49 49 0 1 0-98 0Z"/>';
const COLORS = ['#ff407c', '#ff8fb0', '#ffd0de', '#c3a2ec', '#ffc9a0', '#dcecfb'];
const OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
const SVG = 'http://www.w3.org/2000/svg';

/** Where a point of the drawing is, as left/top percentages of the scene. */
const place = (element, x, y) => {
    element.style.left = `${x / SCENE.width * 100}%`;
    element.style.top = `${y / SCENE.height * 100}%`;
};

/** One of every small thing, for the den's rehearsal (CatDen.rehearse) to paint once out of sight. */
export function rehearsalMarkup(purr) {
    const bit = shape => `<svg class="cat-den__bit" viewBox="0 0 24 24" style="left:40%;top:40%"><path d="${shape}"/></svg>`;
    return `${[HEART, STAR, SPARK].map(bit).join('')}<svg class="cat-den__ring" viewBox="0 0 100 100" style="left:50%;top:50%">${RING}</svg><span class="cat-den__sound">${purr}</span><div class="cat-den__shine" style="opacity:1"></div>`;
}

export class CatDenFx {
    /**
     * @param {HTMLElement} layer - .cat-den__fx over the scene
     * @param {HTMLElement} stage - the scene, for sizes
     * @param {import('./CatDenClock.js').CatDenClock} clock
     */
    constructor(layer, stage, clock) {
        this.layer = layer;
        this.stage = stage;
        this.clock = clock;
    }

    fly(element, x, y, frames, timing) {
        if (this.clock.reduced) return;
        place(element, x, y);
        this.layer.append(element);
        const animation = this.clock.play(element, frames, { fill: 'both', easing: OUT, ...timing });
        animation.finished.then(() => element.remove(), () => element.remove());
    }

    /** A shape flying over the scene. */
    bit(shape, x, y, color, frames, timing) {
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('class', 'cat-den__bit');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.innerHTML = `<path d="${shape}"/>`;
        svg.style.setProperty('--bit', color);
        this.fly(svg, x, y, frames, timing);
    }

    /** Hearts rising from under the hand; `tint` turns the colours from stroke to stroke. */
    hearts(x, y, count, tint) {
        for (let index = 0; index < count; index++) {
            const drift = between(-46, 46);
            const size = between(0.7, 1.15);
            this.bit(HEART, x + between(-14, 14), y, COLORS[(tint + index) % 3], [
                { opacity: 0, transform: 'translate(0, 4px) scale(0.2)' },
                { opacity: 1, transform: `translate(${drift * 0.3}px, -24px) scale(${size}) rotate(${-drift / 4}deg)`, offset: 0.22 },
                { opacity: 0.9, transform: `translate(${drift * 0.2}px, -62px) scale(${size * 0.96}) rotate(${drift / 4}deg)`, offset: 0.6 },
                { opacity: 0, transform: `translate(${drift}px, -108px) scale(${size * 0.7}) rotate(${drift / 2}deg)` }
            ], { duration: between(1300, 1700), delay: index * 120, easing: 'ease-out' });
        }
    }

    /** Fur lifting under the hand, combed the way it moved. */
    ruffle(x, y, leftward) {
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('class', 'cat-den__ruffle');
        svg.setAttribute('viewBox', '0 0 34 20');
        svg.innerHTML = '<path d="M3 16C7 9 12 6 18 5M14 18C18 12 23 9 29 8M1 8C4 5 8 3 12 2"/>';
        const flip = leftward ? 'scaleX(-1) ' : '';
        this.fly(svg, x, Math.max(y, 132), [
            { opacity: 0, transform: `${flip}scale(0.7)` },
            { opacity: 0.75, transform: `${flip}translateX(4px) scale(1)`, offset: 0.3 },
            { opacity: 0, transform: `${flip}translateX(14px) scale(1.08)` }
        ], { duration: 620 });
    }

    /** The purr, said on one side of the head (`side` −1 or 1). */
    purr(text, side) {
        const sound = document.createElement('span');
        sound.className = 'cat-den__sound';
        sound.textContent = text;
        this.fly(sound, HEAD.x + side * 116 - 14, 150 + between(-12, 26), [
            { opacity: 0, transform: 'translate(0, 6px) rotate(0) scale(0.8)' },
            { opacity: 0.95, transform: `translate(${side * 10}px, -6px) rotate(${side * 6}deg) scale(1)`, offset: 0.25 },
            { opacity: 0, transform: `translate(${side * 34}px, -44px) rotate(${side * 14}deg) scale(1.12)` }
        ], { duration: 1500, easing: 'ease-out' });
    }

    /** Dust from under something that landed at (x, y); `side` sends it one way. */
    dust(x, y, count, side = 0) {
        for (let index = 0; index < count; index++) {
            const puff = document.createElement('div');
            puff.className = 'cat-den__puff';
            const way = side || (index % 2 ? 1 : -1);
            const size = between(0.5, 1);
            this.fly(puff, x + between(-14, 14), y - between(0, 6), [
                { opacity: 0, transform: `scale(${size * 0.4})` },
                { opacity: 0.8, transform: `translate(${way * between(10, 22)}px, ${-between(2, 8)}px) scale(${size})`, offset: 0.2 },
                { opacity: 0, transform: `translate(${way * between(34, 84)}px, ${-between(10, 34)}px) scale(${size * between(1.6, 2.4)})` }
            ], { duration: between(700, 1150), delay: index * 30 });
        }
    }

    /** A ring of light running out from the middle. */
    wave(delay) {
        const ring = document.createElementNS(SVG, 'svg');
        ring.setAttribute('class', 'cat-den__ring');
        ring.setAttribute('viewBox', '0 0 100 100');
        ring.innerHTML = RING;
        this.fly(ring, SCENE.width / 2, SCENE.height / 2, [{ opacity: 0.9, transform: 'scale(0.72)' }, { opacity: 0, transform: 'scale(1.9)' }], { duration: 900, delay });
    }

    /** Three sparks off a point. */
    sparkle(x, y) {
        for (let index = 0; index < 3; index++) {
            const angle = between(0, Math.PI * 2);
            this.bit(SPARK, x, y, '#fff', [
                { opacity: 0, transform: 'scale(0.1)' },
                { opacity: 1, transform: `translate(${Math.cos(angle) * 16}px, ${Math.sin(angle) * 16}px) scale(0.8) rotate(40deg)`, offset: 0.35 },
                { opacity: 0, transform: `translate(${Math.cos(angle) * 34}px, ${Math.sin(angle) * 34}px) scale(0.1) rotate(120deg)` }
            ], { duration: between(520, 760) });
        }
    }

    /** Hearts, stars and sparks thrown up from a point, falling as they fade. */
    burst(x, y, count) {
        const { width, height } = this.stage.getBoundingClientRect();
        const shapes = [HEART, STAR, HEART, SPARK];
        for (let index = 0; index < count; index++) {
            const angle = index * 2.399963;
            const reach = between(0.2, 0.5) * width;
            const dx = Math.cos(angle) * reach;
            const dy = Math.sin(angle) * reach * 0.58 - height * 0.06;
            const spin = between(-200, 200);
            const size = between(0.4, 1.2);
            this.bit(shapes[index % shapes.length], x, y, COLORS[index % COLORS.length], [
                { opacity: 0, transform: 'translate(0, 0) scale(0.1)' },
                { opacity: 1, transform: `translate(${dx * 0.82}px, ${dy * 0.82}px) scale(${size}) rotate(${spin * 0.5}deg)`, offset: 0.24 },
                { opacity: 1, transform: `translate(${dx}px, ${dy + height * 0.06}px) scale(${size}) rotate(${spin * 0.8}deg)`, offset: 0.6 },
                { opacity: 0, transform: `translate(${dx * 1.04}px, ${dy + height * 0.26}px) scale(${size * 0.7}) rotate(${spin}deg)` }
            ], { duration: between(1900, 3000), delay: between(0, 120), easing: 'cubic-bezier(0.15, 0.7, 0.35, 1)' });
        }
    }
}
