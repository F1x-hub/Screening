(function exposeErrorPresentation(root) {
    // `primary`: 'retry' where time can change the answer, 'back' where it cannot.
    const DEFINITIONS = {
        OFFLINE: {
            title: 'errors.offline.title',
            message: 'errors.offline.message',
            primary: 'retry'
        },
        SERVER_UNAVAILABLE: {
            title: 'errors.server.title',
            message: 'errors.server.message',
            primary: 'retry'
        },
        KINOPOISK_DAILY_LIMIT: {
            title: 'errors.kinopoisk.daily_limit.title',
            message: 'errors.kinopoisk.daily_limit.message',
            primary: 'retry'
        },
        KINOPOISK_UNAVAILABLE: {
            title: 'errors.kinopoisk.unavailable.title',
            message: 'errors.kinopoisk.unavailable.message',
            primary: 'retry'
        },
        KINOPOISK_AUTH: {
            title: 'errors.kinopoisk.auth.title',
            message: 'errors.kinopoisk.auth.message',
            primary: 'back'
        },
        KINOPOISK_ACCESS_DENIED: {
            title: 'errors.kinopoisk.access.title',
            message: 'errors.kinopoisk.access.message',
            primary: 'back'
        },
        KINOPOISK_RATE_LIMITED: {
            title: 'errors.kinopoisk.rate_limit.title',
            message: 'errors.kinopoisk.rate_limit.message',
            primary: 'retry'
        },
        KINOPOISK_SERVER: {
            title: 'errors.kinopoisk.server.title',
            message: 'errors.kinopoisk.server.message',
            primary: 'retry'
        },
        KINOPOISK_NETWORK: {
            title: 'errors.kinopoisk.network.title',
            message: 'errors.kinopoisk.network.message',
            primary: 'retry'
        },
        // A finished search found no card: a retry would repeat the answer.
        KINOPOISK_NOT_FOUND: {
            title: 'errors.kinopoisk.not_found.title',
            message: 'errors.kinopoisk.not_found.message',
            primary: 'back'
        },
        TMDB_UNAVAILABLE: {
            title: 'errors.tmdb.unavailable.title',
            message: 'errors.tmdb.unavailable.message',
            primary: 'retry'
        },
        AUTH_REQUIRED: {
            title: 'errors.auth.required.title',
            message: 'errors.auth.required.message',
            primary: 'back'
        },
        MOVIE_NOT_FOUND: {
            title: 'errors.movie.not_found.title',
            message: 'errors.movie.not_found.message',
            primary: 'back'
        },
        INVALID_PERSON_KEY: {
            title: 'errors.person.invalid.title',
            message: 'errors.person.invalid.message',
            primary: 'back'
        },
        PERSON_NOT_FOUND: {
            title: 'errors.person.not_found.title',
            message: 'errors.person.not_found.message',
            primary: 'back'
        },
        PERSON_PROVIDER_ERROR: {
            title: 'errors.person.provider.title',
            message: 'errors.person.provider.message',
            primary: 'retry'
        },
        PROFILE_NOT_FOUND: {
            title: 'errors.profile.not_found.title',
            message: 'errors.profile.not_found.message',
            primary: 'back'
        },
        PLAYBACK_UNAVAILABLE: {
            title: 'errors.playback.unavailable.title',
            message: 'errors.playback.unavailable.message',
            primary: 'back'
        },
        USER_MESSAGE: {
            title: 'errors.generic.title',
            message: 'errors.generic.message',
            primary: 'back'
        },
        GENERIC_LOAD_ERROR: {
            title: 'errors.generic.title',
            message: 'errors.generic.message',
            primary: 'retry'
        },
        UNKNOWN_ERROR: {
            title: 'errors.generic.title',
            message: 'errors.generic.message',
            primary: 'back'
        }
    };

    function interpolate(value, params = {}) {
        return String(value || '').replace(/\{([\w.]+)\}/g, (match, key) => {
            const replacement = key.split('.').reduce((current, part) => current?.[part], params);
            return replacement == null ? match : String(replacement);
        });
    }

    function formatRemaining(ms, locale) {
        if (!Number.isFinite(ms) || ms <= 0) return '';
        const minutes = Math.max(1, Math.ceil(ms / 60000));
        const hours = minutes >= 60 ? Math.ceil(minutes / 60) : 0;
        // A number and its unit stay on one line.
        if (locale === 'ru') return hours ? `${hours}\u00a0ч` : `${minutes}\u00a0мин`;
        const count = hours || minutes;
        return `${count}\u00a0${hours ? 'hour' : 'minute'}${count === 1 ? '' : 's'}`;
    }

    function getTranslation(key, fallback) {
        const translated = root.i18n?.get?.(key);
        return translated && translated !== key ? translated : fallback;
    }

    /** The words of an error for the page, and what its button does: 'retry', 'back', or 'home' in a tab without a way back. */
    function getPresentation(error, { context = {} } = {}) {
        const normalized = root.errorNormalizer?.normalize?.(error, context) || error;
        const known = DEFINITIONS[normalized?.code] || DEFINITIONS.UNKNOWN_ERROR;
        const retry = known.primary === 'retry'
            && (normalized?.retryable !== false || normalized?.code === 'KINOPOISK_DAILY_LIMIT');
        const definition = retry && root.navigator?.onLine === false ? DEFINITIONS.OFFLINE : known;
        const primary = retry ? 'retry' : root.history?.length > 1 ? 'back' : 'home';
        const locale = root.i18n?.currentLocale || 'en';
        const remaining = formatRemaining(normalized?.params?.remainingMs, locale);
        const params = {
            ...(normalized?.params || {}),
            time: remaining
                ? interpolate(getTranslation('errors.wait', 'Try again in {time}.'), { time: remaining })
                : getTranslation('errors.later', 'Try again later.')
        };
        const messageFallback = normalized?.userMessage || getTranslation('errors.generic.message', 'Something went wrong.');

        return {
            error: normalized,
            title: interpolate(getTranslation(definition.title, 'Something went wrong'), params),
            message: normalized?.code === 'USER_MESSAGE'
                ? messageFallback
                : interpolate(getTranslation(definition.message, messageFallback), params),
            primary,
            primaryLabel: getTranslation(`errors.actions.${primary}`, { retry: 'Try again', back: 'Go back', home: 'Go to Home' }[primary]),
            detailsLabel: getTranslation('errors.details', 'Technical details'),
            technicalDetails: normalized?.cause?.message || normalized?.message || normalized?.code || 'UNKNOWN_ERROR'
        };
    }

    root.ErrorPresentation = { getPresentation, interpolate, formatRemaining };
})(typeof globalThis !== 'undefined' ? globalThis : window);
