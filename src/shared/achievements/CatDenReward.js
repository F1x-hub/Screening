/**
 * The reward at the end of the cat trail: the cat's frame around the viewer's photo.
 * While the cat is being petted its parts (CatFrameParts) are loaded and painted out
 * of sight; at the reveal the ring, ears and whiskers come first and the charms, the
 * lettering and the bow follow. Without motion, or without the parts, the whole
 * frame (AchievementBadge) shows at once.
 */
import { renderAvatarFrame } from './AchievementBadge.js';
import { SCENE } from './CatDenArt.js';
import { FRAME_PARTS, FRAME_UNITS, PHOTO_UNITS, framePartUrl } from './CatFrameParts.js';
import { CAT_FRAME } from './catTrail.js';

const POP = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
/** When the bow lands, the drawn right ear (it has no part under the bow) takes over from the mirrored left one. */
const BOW_DELAY = 1150;
const BOW_LANDS = 440;

/** Loads and decodes every part; false if any of them is missing. */
export function loadFrameParts() {
    return Promise.all(FRAME_PARTS.map(async part => {
        const image = new Image();
        image.src = framePartUrl(part.picture || part.name);
        await image.decode();
    })).then(() => true, () => false);
}

/** The profile's photo, or its initials, in the frame: in parts to be put together, or whole. */
export function buildReward(inParts) {
    const reward = document.createElement('div');
    reward.className = 'cat-den__reward is-waiting';
    const photo = document.createElement('div');
    photo.className = 'cat-den__photo';
    const source = document.getElementById('profilePhotoImg');
    if (source?.getAttribute('src') && source.style.display !== 'none') {
        const image = document.createElement('img');
        image.src = source.src;
        image.alt = '';
        photo.append(image);
    } else {
        photo.textContent = document.getElementById('profileInitials')?.textContent || '';
    }
    reward.append(photo);
    reward.insertAdjacentHTML('beforeend', inParts
        ? `<svg class="cat-den__frame" viewBox="0 0 ${FRAME_UNITS} ${FRAME_UNITS}" aria-hidden="true">${FRAME_PARTS.map(({ name, picture = name, mirrored, box: [x, y, width, height], root = '50% 50%' }) => {
            const image = `<image data-part="${name}" href="${framePartUrl(picture)}" x="${x}" y="${y}" width="${width}" height="${height}" style="transform-origin:${root}"/>`;
            return mirrored ? `<g transform="translate(${FRAME_UNITS} 0) scale(-1 1)">${image}</g>` : image;
        }).join('')}</svg><div class="cat-den__shine"></div>`
        : renderAvatarFrame(CAT_FRAME).replace('class="', 'class="cat-den__frame '));
    return reward;
}

/** Paints each part once in the pose it starts from, so the reveal costs no frame. */
export function warmUp(reward, clock) {
    const held = (element, frame) => {
        const animation = element.animate([frame, frame], { duration: 1000 });
        animation.pause();
        return animation;
    };
    const poses = [
        ...[...reward.querySelectorAll('image')].map(image => held(image, { opacity: 0.6, transform: 'scale(0.7) rotate(24deg)' })),
        held(reward.querySelector('.cat-den__photo'), { clipPath: 'circle(30% at 50% 50%)' }),
        held(reward, { transform: 'translateY(3px) rotate(1deg)' })
    ];
    clock.later(() => poses.forEach(animation => animation.cancel()), 600);
}

/** The middle of a part, in units of the scene's drawing. */
function partCenter(reward, stage, name) {
    const part = FRAME_PARTS.find(item => item.name === name);
    if (!part || !stage.clientWidth) return null;
    const unit = reward.clientWidth / PHOTO_UNITS * SCENE.width / stage.clientWidth;
    const [x, y, width, height] = part.box;
    const middle = FRAME_UNITS / 2;
    return { x: SCENE.width / 2 + (x + width / 2 - middle) * unit, y: SCENE.height / 2 + (y + height / 2 - middle) * unit };
}

/**
 * Ring, ears and whiskers are the cat's own; the rest is put on one by one. A skipped
 * reveal plays every part to its end at once (CatDenClock.play), so the right ear never
 * shows without its bow.
 * @param {HTMLElement} reward - from buildReward, in the scene
 * @param {{clock: import('./CatDenClock.js').CatDenClock, fx: import('./CatDenFx.js').CatDenFx, puppet: import('./CatPuppet.js').CatPuppet, stage: HTMLElement}} scene
 */
export async function assemble(reward, { clock, fx, puppet, stage }) {
    const part = name => reward.querySelector(`[data-part="${name}"]`);
    const play = (element, frames, timing) => clock.play(element, frames, timing);
    play(reward.querySelector('.cat-den__photo'), [{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(72% at 50% 50%)' }], { duration: 620, easing: OUT });
    if (!part('ring')) {
        play(reward.querySelector('.cat-den__frame'), [{ opacity: 0 }, { opacity: 1 }], { duration: 320 });
        fx.burst(SCENE.width / 2, SCENE.height / 2, 34);
        return;
    }
    const pop = (name, delay, from, duration = 620) => play(part(name), [{ ...from }, { opacity: 1, transform: 'none' }], { duration, delay, easing: POP, fill: 'backwards' });
    for (const name of ['ear-left', 'ear-mirror', 'ring']) play(part(name), [{ opacity: 0, transform: 'scale(1.12)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: OUT, fill: 'backwards' });
    part('ear-right').style.visibility = 'hidden';
    pop('whiskers-left', 120, { opacity: 0, transform: 'scaleX(0.1)' }, 460);
    pop('whiskers-right', 120, { opacity: 0, transform: 'scaleX(0.1)' }, 460);
    const charm = { opacity: 0, transform: 'scale(0) rotate(-70deg)' };
    ['flowers', 'stars', 'heart-big', 'heart-small', 'heart-ear', 'beads'].forEach((name, index) => {
        const delay = 420 + index * 110;
        pop(name, delay, charm);
        clock.later(() => {
            const at = partCenter(reward, stage, name);
            if (at) fx.sparkle(at.x, at.y);
        }, delay + 120);
    });
    play(part('letters'), [{ clipPath: 'inset(-10% 100% -10% 0)', opacity: 0.4 }, { clipPath: 'inset(-10% 0 -10% 0)', opacity: 1 }], { duration: 900, delay: 1750, easing: 'ease-in-out', fill: 'backwards' });
    // The bow comes down last and ties the whole thing.
    play(part('bow'), [
        { opacity: 0, transform: 'translate(10px, -70px) rotate(38deg) scale(1.35)', easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
        { opacity: 1, transform: 'translate(0, 0) rotate(-4deg) scale(1.02, 0.86)', offset: 0.52, easing: OUT },
        { opacity: 1, transform: 'rotate(3deg) scale(0.95, 1.07)', offset: 0.7 },
        { opacity: 1, transform: 'rotate(-1deg) scale(1.02, 0.98)', offset: 0.86 },
        { opacity: 1, transform: 'none' }
    ], { duration: 860, delay: BOW_DELAY, fill: 'backwards' });
    await clock.wait(BOW_DELAY + BOW_LANDS);
    part('ear-right').style.visibility = '';
    part('ear-mirror').style.visibility = 'hidden';
    play(reward, [{ transform: 'none' }, { transform: 'translateY(5px) rotate(1.6deg)' }, { transform: 'translateY(-2px) rotate(-0.8deg)' }, { transform: 'none' }], { duration: 420, easing: OUT });
    puppet.kick({ camY: 110 });
    fx.wave(0);
    fx.burst(352, 160, 38);
    await clock.wait(700);
    play(reward.querySelector('.cat-den__shine'), [{ opacity: 0, transform: 'rotate(-60deg)' }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.75 }, { opacity: 0, transform: 'rotate(330deg)' }], { duration: 1300, easing: 'ease-in-out' });
    await clock.wait(1300);
    reward.classList.add('is-afloat');
}
