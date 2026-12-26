import {
    changeMascot, isMascotKey, mascotOn, mascotOptions, resetMascot, switchMascot
} from '../../shared/mascot/mascotOptions.js';

/**
 * Popcorn, the mascot: the switch, his size, the calm mode, the sounds and a live example. What is chosen is
 * kept by mascotOptions.js; he himself hears of it on every open page (src/shared/mascot/Mascot.js).
 */
export function bindMascotPane() {
    const toggle = document.getElementById('mascotEnabledToggle');
    const calm = document.getElementById('mascotCalmToggle');
    const sound = document.getElementById('mascotSoundToggle');
    const size = document.getElementById('mascotSize');
    const sizes = [...size.querySelectorAll('input')];
    const scene = document.getElementById('mascotScene');
    let example = null;

    function show() {
        const options = mascotOptions();
        toggle.checked = mascotOn();
        calm.checked = options.calm;
        sound.checked = options.sound;
        sizes.forEach(radio => { radio.checked = Number(radio.value) === options.size; });
        example?.set(options);
    }

    toggle.addEventListener('change', () => switchMascot(toggle.checked));
    calm.addEventListener('change', () => changeMascot({ calm: calm.checked }));
    sound.addEventListener('change', () => changeMascot({ sound: sound.checked }));
    size.addEventListener('change', event => changeMascot({ size: Number(event.target.value) }));
    document.addEventListener('mascot:signal', event => { if (event.detail?.type === 'settings') show(); });
    window.addEventListener('storage', event => { if (isMascotKey(event.key)) show(); });
    show();

    // His pictures are loaded when the example comes into view.
    new IntersectionObserver((entries, observer) => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        observer.disconnect();
        import('../../shared/mascot/mascotPreview.js')
            .then(({ createExample }) => { example = createExample(scene, mascotOptions()); })
            .catch(error => console.warn('Settings: the example of the mascot is unavailable', error));
    }).observe(scene);

    return { reset: resetMascot };
}
