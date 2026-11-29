/**
 * «Мини-игры» page: the catalogue and one screen per game (games.html#tetris).
 * GamesModal in page mode owns the games, their lifecycle, keys and overlays;
 * this file only starts it and keeps the site's bar in place.
 */
import { i18n } from '../../shared/i18n/I18n.js';
import { GamesModal } from '../../shared/components/GamesModal.js';

function ensureNavigation() {
    if (window.navigation && typeof window.navigation.setActivePage === 'function') {
        window.navigation.setActivePage('games');
        return;
    }
    if (typeof Navigation !== 'undefined') window.navigation = new Navigation('games');
}

async function start() {
    await i18n.init();
    i18n.translatePage();
    ensureNavigation();
    const games = new GamesModal({ mount: document.getElementById('gamesPage') });
    games.open();
    window.gamesPage = games;
    // Strings are read when the markup is built, so a language switch rebuilds it.
    i18n.onLocaleChange(() => {
        const current = games.activeGame;
        games.game?.stop?.();
        games.game = null;
        games.activeGame = null;
        games.createDOM();
        if (current) games.switchGame(current);
        else games.showGameMenu();
    });
}

start();
