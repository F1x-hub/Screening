/**
 * HomeMatchPicker - asks which Kinopoisk title a TMDB card is when the search could
 * not decide alone (several titles share the name, or the names differ).
 *
 *   const choice = await HomeMatchPicker.choose({
 *       title: 'Надежда',
 *       year: 2026,
 *       loadCandidates: () => htmlSearch.searchMovieCandidates('Надежда')
 *   });
 *
 * Resolves with the chosen search result, or null when the person closes the
 * dialog, presses «Нет нужного», or there is nothing to choose from. Focus stays in
 * the dialog and returns where it was. Styles: movie-details.css (`.home-match-*`).
 */
(function (root) {
    const MAX_CANDIDATES = 12;

    function t(key, fallback, params = {}) {
        let value = fallback;
        try {
            const translated = root.i18n?.get?.(`movie_details.match_picker.${key}`);
            if (translated && translated !== `movie_details.match_picker.${key}`) value = translated;
        } catch {
            // The fallback stays.
        }
        return Object.entries(params).reduce((text, [name, replacement]) => text.replaceAll(`{${name}}`, String(replacement)), value);
    }

    function normalize(value) {
        return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    /**
     * The titles worth showing, closest first: a matching name before the rest,
     * then the nearest year.
     * @param {Array<Object>} candidates
     * @param {{title?: string, originalTitle?: string, year?: number}} wanted
     */
    function orderCandidates(candidates, { title = '', originalTitle = '', year = null } = {}) {
        const names = [title, originalTitle].map(normalize).filter(Boolean);
        const targetYear = Number(year) || 0;
        return (Array.isArray(candidates) ? candidates : [])
            .filter(item => Number(item?.id) > 0)
            .map((item, index) => {
                const sameName = [item.title, item.originalTitle].map(normalize).some(name => names.includes(name));
                const yearGap = targetYear && Number(item.year) ? Math.abs(Number(item.year) - targetYear) : 99;
                return { item, index, sameName, yearGap };
            })
            .sort((a, b) => Number(b.sameName) - Number(a.sameName) || a.yearGap - b.yearGap || a.index - b.index)
            .slice(0, MAX_CANDIDATES)
            .map(entry => entry.item);
    }

    function formatRuntime(minutes) {
        const value = Number(minutes) || 0;
        if (value <= 0) return '';
        const hours = Math.floor(value / 60);
        const rest = value % 60;
        if (!hours) return t('minutes', '{m} мин', { m: rest });
        return rest ? t('hours_minutes', '{h} ч {m} мин', { h: hours, m: rest }) : t('hours', '{h} ч', { h: hours });
    }

    /** Kinopoisk's posters by ID, served for every title without the search page. */
    function posterFallbacks(id) {
        const kinopoiskId = Number(id);
        if (!Number.isSafeInteger(kinopoiskId) || kinopoiskId <= 0) return [];
        return [
            `https://st.kp.yandex.net/images/film_iphone/iphone360_${kinopoiskId}.jpg`,
            `https://st.kp.yandex.net/images/film_big/${kinopoiskId}.jpg`
        ];
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function renderCandidate(item) {
        const button = element('button', 'home-match-option');
        button.type = 'button';
        button.dataset.kinopoiskId = String(item.id);

        const poster = element('span', 'home-match-option__poster');
        // The search page's own picture first, then Kinopoisk's posters by ID.
        const sources = [item.posterUrl, ...posterFallbacks(item.id)].filter((value, index, all) => value && all.indexOf(value) === index);
        if (sources.length) {
            const image = document.createElement('img');
            image.alt = '';
            image.decoding = 'async';
            image.referrerPolicy = 'no-referrer';
            let next = 0;
            const tryNext = () => {
                if (next >= sources.length) {
                    image.remove();
                    return;
                }
                image.src = sources[next++];
            };
            image.addEventListener('error', tryNext);
            tryNext();
            poster.appendChild(image);
        }
        button.appendChild(poster);

        const text = element('span', 'home-match-option__text');
        text.appendChild(element('span', 'home-match-option__title', item.title || item.originalTitle || `#${item.id}`));
        const subtitle = [
            item.originalTitle && item.originalTitle !== item.title ? item.originalTitle : '',
            item.year ? String(item.year) : '',
            item.type === 'series' ? t('series', 'сериал') : ''
        ].filter(Boolean).join(', ');
        if (subtitle) text.appendChild(element('span', 'home-match-option__meta', subtitle));
        const facts = [(item.countries || []).join(', '), formatRuntime(item.runtimeMinutes)].filter(Boolean).join(' • ');
        if (facts) text.appendChild(element('span', 'home-match-option__meta', facts));
        if (item.director) text.appendChild(element('span', 'home-match-option__meta', t('director', 'Режиссёр: {name}', { name: item.director })));
        button.appendChild(text);

        if (Number(item.kpRating) > 0) {
            button.appendChild(element('span', 'home-match-option__rating', Number(item.kpRating).toFixed(1)));
        }
        return button;
    }

    /**
     * @param {{title?: string, originalTitle?: string, year?: number, loadCandidates: Function}} options
     * @returns {Promise<Object|null>}
     */
    function choose({ title = '', originalTitle = '', year = null, loadCandidates } = {}) {
        if (typeof document === 'undefined' || !document.body || typeof loadCandidates !== 'function') {
            return Promise.resolve(null);
        }
        const returnFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const overlay = element('div', 'modal-overlay home-match-overlay');
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'homeMatchTitle');
        overlay.setAttribute('aria-describedby', 'homeMatchMessage');

        const dialog = element('div', 'modal home-match-dialog');
        const header = element('div', 'home-match-dialog__header');
        const heading = element('h2', 'home-match-dialog__title', t('title', 'Какой это фильм?'));
        heading.id = 'homeMatchTitle';
        const message = element('p', 'home-match-dialog__message', t('message',
            'На Кинопоиске нет точного совпадения для «{title}». Выберите нужный фильм — расширение запомнит выбор.',
            { title: title || originalTitle }));
        message.id = 'homeMatchMessage';
        header.append(heading, message);

        const list = element('div', 'home-match-dialog__list');
        list.setAttribute('aria-busy', 'true');
        const loader = element('div', 'app-loader app-loader--inline app-loader--compact');
        loader.setAttribute('role', 'status');
        const indicator = element('div', 'app-loader__indicator');
        indicator.setAttribute('aria-hidden', 'true');
        loader.append(indicator, element('span', 'app-loader__label', t('loading', 'Ищем на Кинопоиске…')));
        list.appendChild(loader);

        const footer = element('div', 'home-match-dialog__footer');
        const none = element('button', 'btn btn-secondary', t('none', 'Нет нужного'));
        none.type = 'button';
        footer.appendChild(none);

        dialog.append(header, list, footer);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);
        document.body.classList.add('app-error-dialog-open');

        return new Promise(resolve => {
            let settled = false;
            const settle = value => {
                if (settled) return;
                settled = true;
                overlay.remove();
                document.body.classList.remove('app-error-dialog-open');
                if (returnFocusTo?.isConnected) returnFocusTo.focus?.();
                resolve(value);
            };

            const focusable = () => Array.from(overlay.querySelectorAll('button:not([disabled])'));
            overlay.addEventListener('keydown', event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    settle(null);
                } else if (event.key === 'Tab') {
                    const items = focusable();
                    if (!items.length) return;
                    const first = items[0];
                    const last = items[items.length - 1];
                    if (event.shiftKey && document.activeElement === first) {
                        event.preventDefault();
                        last.focus();
                    } else if (!event.shiftKey && document.activeElement === last) {
                        event.preventDefault();
                        first.focus();
                    }
                }
            });
            overlay.addEventListener('mousedown', event => {
                if (event.target === overlay) settle(null);
            });
            none.addEventListener('click', () => settle(null));
            none.focus();

            let candidates = [];
            Promise.resolve()
                .then(loadCandidates)
                .catch(error => {
                    console.warn('[HomeMatchPicker] Candidate search failed:', error?.message || error);
                    return null;
                })
                .then(found => {
                    if (settled) return;
                    candidates = orderCandidates(found, { title, originalTitle, year });
                    if (candidates.length === 0) {
                        settle(null);
                        return;
                    }
                    list.replaceChildren(...candidates.map(renderCandidate));
                    list.removeAttribute('aria-busy');
                    list.querySelector('.home-match-option')?.focus();
                });

            list.addEventListener('click', event => {
                const button = event.target.closest?.('.home-match-option');
                if (!button) return;
                const choice = candidates.find(item => String(item.id) === button.dataset.kinopoiskId);
                if (choice) settle(choice);
            });
        });
    }

    const HomeMatchPicker = { choose, orderCandidates, formatRuntime, posterFallbacks };
    root.HomeMatchPicker = HomeMatchPicker;
    if (typeof module !== 'undefined' && module.exports) module.exports = HomeMatchPicker;
})(typeof globalThis !== 'undefined' ? globalThis : window);
