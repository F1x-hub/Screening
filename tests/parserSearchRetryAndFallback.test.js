const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { BaseParserService } = require('../src/shared/services/parsers/BaseParserService');
const { ExFsAdapter } = require('../src/shared/services/player/adapters/ExFsAdapter');
const { RutubeAdapter } = require('../src/shared/services/player/adapters/RutubeAdapter');
const { SeasonvarAdapter } = require('../src/shared/services/player/adapters/SeasonvarAdapter');

const registrySource = fs.readFileSync(
    path.join(__dirname, '../src/shared/services/parsers/ParserRegistry.js'),
    'utf8'
);
const registryContext = { BaseParserService, window: {}, console };
registryContext.globalThis = registryContext;
vm.createContext(registryContext);
new vm.Script(registrySource).runInContext(registryContext);
const { ParserRegistry } = registryContext.window;

class ScriptedParser extends BaseParserService {
    constructor(id, respond) {
        super({ id, name: id, baseUrl: 'https://provider.test' });
        this.respond = respond;
        this.calls = [];
    }

    async search(title, year, options) {
        this.calls.push({ title, year, options });
        return this.respond(title, this.calls.length);
    }
}

(async () => {
    // 1. A failed search (the parser throws) is not cached, so a retry searches
    //    again; an honest miss (null) is kept only briefly (PARSER_SEARCH_MISS_TTL_MS).
    const quietError = console.error;
    console.error = () => {};
    const flaky = new ScriptedParser('flaky', (_title, attempt) => {
        if (attempt === 1) throw new Error('Search failed: 503');
        return { url: 'https://provider.test/film', title: 'Фильм' };
    });
    assert.equal(await flaky.cachedSearch('Фильм', 2020), null);
    console.error = quietError;
    const retried = await flaky.cachedSearch('Фильм', 2020);
    assert.equal(retried?.url, 'https://provider.test/film', 'retry after a failure must search again');
    await flaky.cachedSearch('Фильм', 2020);
    assert.equal(flaky.calls.length, 2, 'a found result is still cached');

    const missing = new ScriptedParser('missing', (_title, attempt) => (
        attempt === 1 ? null : { url: 'https://provider.test/later', title: 'Фильм' }
    ));
    assert.equal(await missing.cachedSearch('Фильм', 2020), null);
    assert.equal(await missing.cachedSearch('Фильм', 2020), null, 'an honest miss is not asked again at once');
    assert.equal(missing.calls.length, 1);
    missing.searchMissTTL = 0;
    assert.equal((await missing.cachedSearch('Фильм', 2020))?.url, 'https://provider.test/later', 'an expired miss is asked again');

    // 2. searchAll tries the fallback title only when the primary title misses.
    const originalOnly = new ScriptedParser('original', title => (
        title === 'Original Title' ? { url: 'https://provider.test/original', title } : null
    ));
    const primaryHit = new ScriptedParser('primary', title => ({ url: `https://provider.test/${title}`, title }));
    const registry = new ParserRegistry(['original', 'primary']);
    registry.register(originalOnly);
    registry.register(primaryHit);
    const results = await registry.searchAll('Русское название', 2020, { fallbackTitle: 'Original Title' });
    assert.equal(results.length, 2);
    assert.deepEqual(originalOnly.calls.map(call => call.title), ['Русское название', 'Original Title']);
    assert.deepEqual(primaryHit.calls.map(call => call.title), ['Русское название']);
    assert.equal(originalOnly.calls[0].options.fallbackTitle, undefined, 'fallbackTitle is not a parser option');

    // A movie without a Russian name searches by its original title only once.
    const noRussian = new ScriptedParser('noRussian', () => null);
    const soloRegistry = new ParserRegistry(['noRussian']);
    soloRegistry.register(noRussian);
    await soloRegistry.searchAll('Original Title', 2020, { fallbackTitle: 'Original Title' });
    assert.deepEqual(noRussian.calls.map(call => call.title), ['Original Title']);
    assert.equal(ParserRegistry.getSearchTitles(undefined, '  ', null).length, 0);

    // An access challenge applies to the session, not to a spelling of the
    // title. Do not repeat it under the original title before user recovery.
    const blocked = new ScriptedParser('blocked', () => { blocked.accessRequired = true; return null; });
    const blockedRegistry = new ParserRegistry(['blocked']);
    blockedRegistry.register(blocked);
    assert.equal((await blockedRegistry.searchAll('Фильм', 2024, { fallbackTitle: 'Original' })).length, 0);
    assert.deepEqual(blocked.calls.map(call => call.title), ['Фильм']);

    // 3. Adapters accept the single SearchResult that parser.search() returns
    //    and never pass the Kinopoisk ID as the release year.
    for (const AdapterClass of [ExFsAdapter, RutubeAdapter, SeasonvarAdapter]) {
        const searchCalls = [];
        const sourceCalls = [];
        const parser = {
            async search(title, year, options) {
                searchCalls.push({ title, year, options });
                return { url: 'https://provider.test/title.html', title };
            },
            async getVideoSources(target) {
                sourceCalls.push(target);
                return [];
            }
        };
        const adapter = new AdapterClass({ parserService: parser });
        adapter.parserService = parser;
        await assert.rejects(
            adapter.mount({ querySelector: () => null }, {
                title: 'Фильм',
                kinopoiskId: 326,
                mediaType: 'movie'
            }, {}),
            error => error.code === 'PROVIDER_LOAD_FAILED'
        );
        assert.equal(searchCalls.length, 1, `${AdapterClass.name} searches once`);
        assert.equal(searchCalls[0].year, null, `${AdapterClass.name} must not pass kinopoiskId as year`);
        assert.deepEqual(sourceCalls, ['https://provider.test/title.html'],
            `${AdapterClass.name} must load sources from the single search result`);
    }

    console.log('parserSearchRetryAndFallback tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
