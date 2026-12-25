import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const { loadI18n } = require('./helpers/i18n.cjs');

console.log('🧪 Running Random Movie Runtime Hardening Tests...\n');

// Mock browser / Chrome environment
class MockClassList {
    constructor() {
        this.classes = new Set();
    }
    add(...names) { names.forEach(n => this.classes.add(n)); }
    remove(...names) { names.forEach(n => this.classes.delete(n)); }
    contains(name) { return this.classes.has(name); }
}

class MockElement {
    constructor(tagName = 'div') {
        this.tagName = tagName.toUpperCase();
        this.dataset = {};
        this.classList = new MockClassList();
        this.style = {};
        this.children = [];
        this._text = '';
        this.innerHTML = '';
        this.src = '';
        this.attributes = {};
        this.listeners = {};
    }

    set textContent(val) {
        this._text = val;
        this.innerHTML = String(val);
    }
    get textContent() {
        return this._text;
    }

    addEventListener(event, callback) {
        if (!this.listeners[event]) this.listeners[event] = [];
        this.listeners[event].push(callback);
    }

    dispatchEvent(event) {
        const list = this.listeners[event.type || event] || [];
        list.forEach(cb => cb(event));
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    querySelector(selector) {
        if (selector === '.cmc-poster') {
            const img = new MockElement('img');
            img.className = 'cmc-poster';
            return img;
        }
        if (selector === '.cmc-watch-btn') {
            const btn = new MockElement('button');
            btn.className = 'cmc-watch-btn';
            return btn;
        }
        if (selector === '.cmc-header') {
            const hdr = new MockElement('div');
            hdr.className = 'cmc-header';
            return hdr;
        }
        return null;
    }

    querySelectorAll() {
        return [];
    }

    removeAttribute(attr) {
        delete this.attributes[attr];
    }
}

global.document = {
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => new MockElement('div')
};

global.window = {
    document: global.document,
    location: { href: '' },
    i18n: loadI18n()
};

global.chrome = {
    runtime: {
        getURL: (path) => `chrome-extension://mock-id/${path}`,
        onMessage: { addListener: () => {} }
    },
    storage: {
        local: {
            get: async () => ({}),
            set: async () => ({})
        }
    }
};

global.Image = class MockImage {
    constructor() {
        this._src = '';
        this.onload = null;
        this.onerror = null;
    }
    set src(val) {
        this._src = val;
    }
    get src() {
        return this._src;
    }
};

// Pages that show MovieCard load Utils.js first.
global.Utils = require('../src/shared/utils/Utils.js');

// Load MovieCard
const movieCardCode = fs.readFileSync(path.join(__dirname, '../src/shared/components/MovieCard.js'), 'utf8');
eval(movieCardCode);
const MovieCard = global.window.MovieCard;
global.MovieCard = MovieCard;

// -------------------------------------------------------------
// Test Suite
// -------------------------------------------------------------

// 0. Test Error State Layout Contract
console.log('--- 0. Testing error-state keeps its centered flex layout ---');
{
    const randomJs = fs.readFileSync(path.join(__dirname, '../src/pages/random/random.js'), 'utf8');
    // The page state layout is shared: components.css owns .error-state for every page.
    const componentsCss = fs.readFileSync(path.join(__dirname, '../src/shared/styles/components.css'), 'utf8');

    assert.match(
        randomJs,
        /this\.elements\.errorState\.style\.display\s*=\s*['"]flex['"]/,
        'Error state must be shown as flex so the icon remains centered'
    );
    assert.match(
        componentsCss,
        /\.empty-state,\s*\.error-state\s*\{[\s\S]*?display:\s*flex;\s*flex-direction:\s*column;/,
        'The shared error state must define a flex column layout'
    );
    console.log('  âœ… Error icon, message, and retry button share the centered layout');
}

// 1. Test MovieCard.createCompactDetail with year
console.log('--- 1. Testing MovieCard.createCompactDetail with year ---');
{
    const movie = {
        kinopoiskId: 301,
        name: 'Матрица',
        alternativeName: 'The Matrix',
        year: 1999,
        posterUrl: 'https://avatars.mds.yandex.net/test.jpg',
        kpRating: 8.5,
        imdbRating: 8.7,
        votes: { kp: 500000, imdb: 1800000 },
        genres: ['фантастика', 'боевик'],
        countries: ['США']
    };

    assert.doesNotThrow(() => {
        const card = MovieCard.createCompactDetail(movie);
        assert.ok(card, 'Card should be created');
        assert.ok(card.innerHTML.includes('Год производства'), 'Card should include year label');
        assert.ok(card.innerHTML.includes('1999'), 'Card should include year value');
        assert.ok(card.innerHTML.includes('Матрица'), 'Card should include movie name');
        assert.ok(card.innerHTML.includes('The Matrix'), 'Card should include alternative name');
        assert.strictEqual(card.dataset.movieId, '301', 'Dataset movieId should match');
    }, 'createCompactDetail with year should not throw');
    console.log('  ✅ createCompactDetail with year renders successfully');
}

// 2. Test MovieCard.createCompactDetail without year
console.log('\n--- 2. Testing MovieCard.createCompactDetail with null / missing year ---');
{
    const movieWithoutYear = {
        id: 9999,
        name: 'Без года',
        year: null,
        kpRating: 7.0
    };

    assert.doesNotThrow(() => {
        const card = MovieCard.createCompactDetail(movieWithoutYear);
        assert.ok(card, 'Card should be created');
        assert.ok(!card.innerHTML.includes('Год производства'), 'Card should omit year row when year is null');
        assert.strictEqual(card.dataset.movieId, '9999', 'Fallback ID should be used');
    }, 'createCompactDetail without year should not throw');
    console.log('  ✅ null / missing year omits year row without exception');
}

// 3. Test Numeric-String Ratings
console.log('\n--- 3. Testing Rating Type Hardening (Numeric Strings & Nulls) ---');
{
    const movieWithStringRatings = {
        kinopoiskId: 435,
        name: 'Зеленая миля',
        year: 1999,
        kpRating: '9.1',
        imdbRating: '8.6',
        votes: { kp: '900000', imdb: '1300000' }
    };

    assert.doesNotThrow(() => {
        const card = MovieCard.createCompactDetail(movieWithStringRatings);
        assert.ok(card.innerHTML.includes('9,1'), 'Should format string kpRating 9.1');
        assert.ok(card.innerHTML.includes('8,6'), 'Should format string imdbRating 8.6');
    }, 'String ratings should be safely parsed without .toFixed error');

    const movieWithInvalidRatings = {
        kinopoiskId: 436,
        name: 'Неизвестный',
        kpRating: 'invalid_rating',
        imdbRating: null
    };

    assert.doesNotThrow(() => {
        const card = MovieCard.createCompactDetail(movieWithInvalidRatings);
        assert.ok(!card.innerHTML.includes('cmc-rating-kp'), 'Invalid rating should not render badge');
    }, 'Invalid / null ratings should degrade safely');
    console.log('  ✅ String, null, and NaN ratings handled safely without .toFixed crashes');
}

// 4. Test Missing Optional Fields & Sanitization
console.log('\n--- 4. Testing Missing Optional Metadata & CSP Safety ---');
{
    const sparseMovie = {
        kinopoiskId: 777,
        name: null,
        alternativeName: null,
        description: null,
        genres: null,
        countries: null,
        duration: null,
        ageRating: null,
        budget: null,
        fees: null,
        premiere: null
    };

    const card = MovieCard.createCompactDetail(sparseMovie);
    assert.ok(card.innerHTML.includes('Неизвестный фильм'), 'Should fall back to default title');
    assert.ok(!card.innerHTML.includes('onerror="Utils.handlePosterError(this)"'), 'Inline onerror must be absent for CSP compliance');
    assert.ok(!card.innerHTML.includes('undefined'), 'HTML should not contain literal undefined');
    assert.ok(!card.innerHTML.includes('null'), 'HTML should not contain literal null');
    console.log('  ✅ Missing optional metadata renders cleanly and without inline onerror');
}

await import('./randomAuditV2.test.js');

console.log('\n🎉 ALL Random Movie Runtime Hardening Tests Passed Successfully!');
