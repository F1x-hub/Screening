/**
 * «Новости»: the article read from the outlet's page in the browser (src/pages/news/newsArticle.js).
 * Only the article element is kept; widgets, captions and embedded posts are dropped; headings,
 * quotes and list items keep a mark; an outlet without a layout of its own is read by the
 * generic rule; pages are decoded by their charset; every outlet it reads is allowed in the
 * manifest.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const toUrl = file => path.join(root, file).replace(/\\/g, '/').replace(/^([A-Z]):/, 'file:///$1:');
const parse = html => new JSDOM(html).window.document;

(async () => {
    const { ARTICLE_SOURCES, articleSupported, extractArticle, fetchArticle, joinBlock, splitBlock } = await import(toUrl('src/pages/news/newsArticle.js'));

    const page = `<p>Outside the article.</p>
        <div class="a-content"><div class="pmc-paywall">
          <div class="social-share"><ul><li><a>Share on Facebook</a></li><li><a>Comments</a></li></ul></div>
          <p>If you purchase a product through a link on our website, Variety may receive an affiliate commission.</p>
          <p>The <a href="/x">first</a> paragraph, with a <em>link</em>.</p>
          <figure><img src="a.jpg"><figcaption>A caption</figcaption></figure>
          <div class="ad"><p>The second paragraph.</p></div>
          <blockquote class="twitter-tweet"><p>A tweet</p></blockquote>
          <blockquote><p>A quoted synopsis.</p></blockquote>
          <h2>A heading</h2>
          <ul><li><p>A list item long enough to be part of the article text itself.</p></li><li>Short</li></ul>
          <script>document.write("<p>script</p>")</script>
        </div></div><p>After the article.</p>`;
    assert.deepEqual(extractArticle(page, 'thr', parse), [
        'The first paragraph, with a link.',
        'The second paragraph.',
        '> A quoted synopsis.',
        '## A heading',
        '• A list item long enough to be part of the article text itself.',
    ]);
    assert.deepEqual(
        extractArticle('<div itemprop="articleBody">Первая строка «<a>Ван-Пис</a>».<br><br>Вторая строка.<div class="b-quote">Синопсис.</div></div>', 'shikimori', parse),
        ['Первая строка «Ван-Пис».', 'Вторая строка.', 'Синопсис.'],
        'Shikimori writes with <br>; its quoted synopsis is part of the article',
    );
    assert.deepEqual(extractArticle('<div class="news-html__content">Раз</div><p>реклама</p><div class="news-html__content">Два</div>', 'mirf', parse), ['Раз', 'Два']);
    assert.deepEqual(extractArticle('<div class="textart"><p>Новость.</p><p>Читайте также: другая</p></div>', 'kinonews', parse), ['Новость.']);
    assert.deepEqual(extractArticle(page, 'crunchyroll', parse), [], 'an outlet that gives programs no article gives nothing');

    // The marks of a block, for the page to draw a heading, a quote or a list and to translate the text alone.
    assert.deepEqual(splitBlock('## A heading'), { kind: 'heading', text: 'A heading' });
    assert.deepEqual(splitBlock('> A quote'), { kind: 'quote', text: 'A quote' });
    assert.deepEqual(splitBlock('• An item'), { kind: 'item', text: 'An item' });
    assert.equal(splitBlock('Plain text').text, 'Plain text');
    for (const block of ['## A heading', '> A quote', '• An item', 'Plain text']) {
        const { kind, text } = splitBlock(block);
        assert.equal(joinBlock(kind, text), block, `${block}: the mark survives a round trip`);
    }

    // An outlet without a layout of its own: the element that holds most of the page's paragraphs.
    const long = 'A paragraph of the article that is long enough to count as text of the story itself. '.repeat(3).trim();
    const unknown = `<nav><p>Menu</p></nav><main><div class="story"><p>${long}</p><p>Then: ${long}</p><h2>Trailing heading</h2></div><aside><p>Other news.</p></aside></main>`;
    assert.deepEqual(extractArticle(unknown, 'dtf', parse), [long, `Then: ${long}`], 'the generic rule keeps the story and drops a heading with nothing after it');
    assert.deepEqual(extractArticle('<main><p>Too short to be an article.</p></main>', 'dtf', parse), [], 'a page without an article gives nothing');

    assert.equal(articleSupported('kinonews'), true);
    assert.equal(articleSupported('dtf'), true);
    for (const id of ['crunchyroll', 'kinoteatr', 'kgportal', 'yt-netflix']) assert.equal(articleSupported(id), false, `${id} is not read`);
    assert.equal(articleSupported('variety', 'https://www.youtube.com/watch?v=abcdefghijk'), false, 'a video is not an article');

    const cp1251 = Buffer.concat([Buffer.from('<div class="textart"><p>'), Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), Buffer.from('</p></div>')]);
    const response = (body, type, ok = true) => ({ ok, status: ok ? 200 : 404, headers: { get: name => (name === 'content-type' ? type : null) }, arrayBuffer: async () => body });
    assert.deepEqual(await fetchArticle('https://www.kinonews.ru/news_1/', 'kinonews', { parse, fetchImpl: async () => response(cp1251, 'text/html; charset=windows-1251') }), ['Привет']);
    assert.deepEqual(await fetchArticle('https://www.kinonews.ru/news_1/', 'kinonews', { parse, fetchImpl: async () => response(cp1251, 'text/html', false) }), [], 'a failed page gives nothing');
    assert.deepEqual(await fetchArticle('https://www.kinonews.ru/news_1/', 'kinonews', { parse, fetchImpl: async () => { throw new Error('offline'); } }), [], 'never throws');
    assert.deepEqual(await fetchArticle('http://www.kinonews.ru/news_1/', 'kinonews', { parse, fetchImpl: async () => response(cp1251, 'text/html') }), [], 'https only');

    // Every outlet the page reads is allowed in the manifest (host permission, no CORS).
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    const { NEWS_SOURCES } = require(path.join(root, 'functions/newsSources.js'));
    for (const source of NEWS_SOURCES.filter(entry => articleSupported(entry.id))) {
        assert.ok(manifest.host_permissions.some(pattern => pattern.includes(source.domain)), `${source.domain} is in host_permissions`);
    }
    // What the collector reads from a page, the browser reads by a layout of its own, not by the generic rule.
    for (const source of NEWS_SOURCES.filter(entry => entry.pageText)) {
        assert.ok(ARTICLE_SOURCES.includes(source.id), `${source.id}: a layout in newsArticle.js`);
    }
    for (const id of ARTICLE_SOURCES) assert.ok(NEWS_SOURCES.some(source => source.id === id), `${id}: a layout of a known outlet`);
    console.log('News article tests passed: article element only, block marks, generic rule, charset, manifest hosts');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
