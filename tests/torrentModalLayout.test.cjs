const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// Render the production markup and styles without network/authentication dependencies.
const root = path.resolve(__dirname, '..');
const filename = path.join(root, 'src/pages/movie-details/movie-details.html');
// Network access is blocked below, so nested @imports (tokens, theme) must be inlined too.
function inlineStylesheet(file, seen = new Set()) {
    if (seen.has(file)) return '';
    seen.add(file);
    return fs.readFileSync(file, 'utf8').replace(
        /@import\s+(?:url\()?['"]([^'"]+)['"]\)?\s*;/g,
        (statement, href) => (/^https?:/.test(href) ? '' : inlineStylesheet(path.resolve(path.dirname(file), href), seen))
    );
}
const inlined = new Set();
const html = fs.readFileSync(filename, 'utf8')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*href="([^"]+)"[^>]*>/gi, (tag, href) => {
        if (!href.endsWith('.css')) return '';
        return `<style>${inlineStylesheet(path.resolve(path.dirname(filename), href), inlined)}</style>`;
    });
const captureDir = process.env.TORRENT_CAPTURE_DIR || os.tmpdir();
// The film page hands repaintRows() to its method groups.
const repaint = fs.readFileSync(path.join(root, 'src/shared/utils/repaint.js'), 'utf8').replace(/^export /gm, '');

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.route('**/*', route => route.abort());
        for (const theme of ['dark-theme', 'light-theme']) {
            for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080], [390, 844], [910, 512]]) {
                await page.setViewportSize({ width, height });
                await page.setContent(html);
                await page.addScriptTag({ path: path.join(root, 'src/shared/utils/Utils.js') });
                await page.addScriptTag({ path: path.join(root, 'src/shared/services/player/PlayerLocale.js') });
                await page.addScriptTag({ path: path.join(root, 'src/pages/movie-details/TorrentSourcePanel.js') });
                await page.addScriptTag({ content: repaint });
                await page.addScriptTag({ path: path.join(root, 'src/shared/components/SortControl.js') });
                await page.addScriptTag({ path: path.join(root, 'src/shared/components/FilterControls.js') });
                await page.evaluate(themeName => {
                    document.documentElement.classList.add(themeName);
                    document.body.className = `${themeName} player-modal-open`;
                    const modal = document.querySelector('#videoPlayerModal');
                    modal.style.display = 'flex';
                    document.querySelector('#sourceButtonsContainer').innerHTML = '<button class="source-btn">Торрент</button>';
                    const panelElement = document.querySelector('#torrentSourcePanel');
                    panelElement.hidden = false;
                    window.FilterChoice?.enhanceSingleGroup(
                        panelElement.querySelector('.torrent-source-controls__filters'),
                        { selector: '[data-quality-filter]', label: 'Фильтр качества' }
                    );
                    panelElement.querySelectorAll('.torrent-source-controls__sort select').forEach(select => window.SortControl?.enhance(select));
                    const panel = Object.create(window.MovieDetailsTorrentPanelMethods.prototype);
                    panel.elements = {
                        torrentSourcePanel: panelElement,
                        torrentSourceStatus: document.querySelector('#torrentSourceStatus'),
                        torrentSourceControls: document.querySelector('#torrentSourceControls'),
                        torrentSourceList: document.querySelector('#torrentSourceList'),
                        torrentSourceSkeleton: document.querySelector('#torrentSourceSkeleton'),
                        torrentSourcesPane: document.querySelector('#torrentSourcesPane'),
                        torrentTabSources: document.querySelector('#torrentTabSources'),
                        torrentTabDownloads: document.querySelector('#torrentTabDownloads'),
                        torrentDownloadLibrary: document.querySelector('#torrentDownloadLibrary'),
                        torrentDownloadList: document.querySelector('#torrentDownloadList'),
                        torrentPlayerHint: document.querySelector('#torrentPlayerHint')
                    };
                    panel.repaintRows = window.repaintRows;
                    panel.torrentQualityFilter = 'all';
                    panel.torrentLanguageFilter = 'all';
                    panel.torrentSort = 'recommended';
                    panel.torrentSearchState = { status: 'completed', found: 30 };
                    panel.getMatchingTorrentDownloads = () => [];
                    panel.torrentSources = Array.from({ length: 30 }, (_, i) => ({
                        sourceId: `source-${i}`,
                        title: `Karigurashi no Arrietty / The Borrower Arrietty / The Secret World of Arrietty [Movie] [RUS(int), JAP, ENG+Sub] [2010, Blu-ray] [${i}]`,
                        quality: i % 3 ? '1080p' : '4K 2160p',
                        provider: 'rutracker',
                        seeders: 30 - i,
                        leechers: 2,
                        sizeBytes: (32 - i) * 1024 ** 3
                    }));
                    // «Кинозал»: every release is the second screen, behind the three cards.
                    panel.torrentPanelView = 'all';
                    panel.renderTorrentSources(panel.torrentSources);
                    window.torrentLayoutPanel = panel;
                }, theme);
                await page.waitForTimeout(350);
                const geometry = await page.evaluate(() => {
                    const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
                    const list = document.querySelector('#torrentSourceList');
                    return {
                        modal: rect('#videoPlayerModal .video-modal'),
                        panel: rect('#torrentSourcePanel'),
                        video: rect('#videoContainer'),
                        workspace: rect('#playerWorkspace'),
                        listScrolls: list.scrollHeight > list.clientHeight,
                        listHeight: list.clientHeight,
                        cards: list.querySelectorAll('.torrent-source-card').length,
                        bodyOverflow: document.querySelector('#videoPlayerModal .video-body').scrollWidth
                            > document.querySelector('#videoPlayerModal .video-body').clientWidth,
                        rowOverflow: [...list.querySelectorAll('.torrent-source-card')].some(card => card.scrollWidth > card.clientWidth + 1)
                    };
                });
                const context = `${theme} ${width}x${height}: ${JSON.stringify(geometry)}`;
                assert.equal(geometry.cards, 30, `every release is listed ${context}`);
                assert.ok(geometry.workspace.left >= 0 && geometry.workspace.right <= width + 1, `workspace exceeds viewport width ${context}`);
                assert.equal(geometry.bodyOverflow, false, `player body overflows ${context}`);
                assert.equal(geometry.rowOverflow, false, `release row overflows ${context}`);
                assert.ok(geometry.listScrolls, `the list must scroll itself ${context}`);
                assert.ok(geometry.listHeight >= 120, `the list has room for releases ${context}`);
                // «Кинозал»: the releases open over the picture; a small window gives them the screen.
                const fits = (inner, outer, slack = 2) => inner.left >= outer.left - slack && inner.right <= outer.right + slack
                    && inner.top >= outer.top - slack && inner.bottom <= outer.bottom + slack;
                const viewport = { left: 0, top: 0, right: width, bottom: height };
                if (width >= 900 && height > 640) {
                    assert.ok(fits(geometry.panel, geometry.video) && fits(geometry.video, geometry.panel), `the releases cover the picture exactly ${context}`);
                    assert.ok(geometry.modal.top >= 0 && geometry.modal.bottom <= height + 1, `player exceeds viewport ${context}`);
                } else {
                    assert.ok(fits(geometry.panel, viewport), `the releases fit the small window ${context}`);
                }
                assert.ok(fits(geometry.video, viewport), `video is clipped ${context}`);
                if (width === 1440) {
                    const shot = name => path.join(captureDir, `torrent-${name}-${theme}.png`);
                    await page.screenshot({ path: shot('list') });
                    await page.locator('#torrentSourcePanel').screenshot({ path: shot('panel') });
                }
                if (width === 390) {
                    await page.screenshot({ path: path.join(captureDir, `torrent-narrow-${theme}.png`) });
                }
                // The first screen: three cards side by side, or one under another in a narrow one.
                const picks = await page.evaluate(() => {
                    window.torrentLayoutPanel.setTorrentPanelView('picks');
                    const element = document.querySelector('#torrentSourcePanel');
                    const box = element.getBoundingClientRect();
                    const cards = [...document.querySelectorAll('#torrentSourceList .torrent-pick')];
                    return {
                        view: element.dataset.view,
                        cards: cards.length,
                        overflow: cards.some(card => card.scrollWidth > card.clientWidth + 1),
                        outside: cards.some(card => {
                            const rect = card.getBoundingClientRect();
                            return rect.left < box.left - 1 || rect.right > box.right + 1;
                        }),
                        hello: getComputedStyle(element.querySelector('.torrent-hello')).display,
                        tabs: getComputedStyle(element.querySelector('.torrent-panel-tabs')).display
                    };
                });
                const picksContext = `${theme} ${width}x${height}: ${JSON.stringify(picks)}`;
                assert.equal(picks.view, 'picks', picksContext);
                assert.equal(picks.cards, 3, `three cards ${picksContext}`);
                assert.equal(picks.overflow || picks.outside, false, `the cards fit ${picksContext}`);
                assert.equal(picks.hello, 'grid', `the greeting heads the cards ${picksContext}`);
                assert.equal(picks.tabs, 'none', `the tabs belong to every release ${picksContext}`);
                if (width === 1440 || width === 390) {
                    await page.screenshot({ path: path.join(captureDir, `torrent-picks-${theme}-${width}.png`) });
                }
                await page.evaluate(() => window.torrentLayoutPanel.setTorrentPanelView('all'));
                await page.evaluate(() => {
                    window.torrentLayoutPanel.showTorrentFileSelection('fixture', [1, 2, 3].map(episode => ({
                        fileId: String(episode), name: `Series.S01E0${episode}.2160p.WEB-DL.MultiAudio.mkv`,
                        seasonNumber: 1, episodeNumber: episode, sizeBytes: 4 * 1024 ** 3
                    })), { mediaType: 'tv', seasonNumber: 1, episodeNumber: 2 });
                });
                const picker = await page.evaluate(() => ({
                    pickerVisible: document.querySelector('#torrentFilePicker').getBoundingClientRect().height > 0,
                    listHidden: document.querySelector('#torrentSourcesPane').getBoundingClientRect().height === 0
                }));
                assert.ok(picker.pickerVisible && picker.listHidden, `file choice replaces the list ${theme} ${width}x${height}`);
                if (width === 1440) {
                    await page.locator('#torrentSourcePanel').screenshot({ path: path.join(captureDir, `torrent-files-${theme}.png`) });
                }
                // A Blu-ray copy: same-named .m2ts parts, the film on screen and another part starting.
                const disc = await page.evaluate(() => {
                    const panel = window.torrentLayoutPanel;
                    const gb = 1024 ** 3;
                    const read = () => ({
                        files: [...document.querySelectorAll('#torrentFilePicker [data-torrent-file-id]')].map(button => {
                            const badge = button.querySelector('.torrent-file-picker__badge');
                            return { id: button.dataset.torrentFileId, badge: badge.hidden ? '' : badge.textContent,
                                current: button.classList.contains('is-current'),
                                overflow: button.scrollWidth > button.clientWidth + 1 };
                        }),
                        hint: document.querySelector('[data-torrent-files-hint]').textContent
                    });
                    panel.showTorrentFileSelection('disc', [
                        { fileId: 'extras', name: '00004.m2ts', sizeBytes: 10 * gb },
                        { fileId: 'menu', name: '00005.m2ts', sizeBytes: 2.5 * gb },
                        { fileId: 'main', name: '00005.m2ts', sizeBytes: 39 * gb },
                        { fileId: 'trailer', name: '00015.m2ts', sizeBytes: 2 * gb }
                    ], { mediaType: 'movie' }, 'main');
                    const initial = read();
                    panel.torrentPlaybackSession = { sessionId: 'live' };
                    panel.torrentPlaybackSourceArgs = { sourceId: 'disc', fileId: 'main', sessionId: 'live' };
                    panel.torrentStartingFileId = 'extras';
                    panel.syncTorrentFilePicker();
                    const active = read();
                    panel.torrentPlaybackSession = null;
                    panel.torrentStartingFileId = null;
                    return { initial, ...active };
                });
                const discContext = `${theme} ${width}x${height}: ${JSON.stringify(disc)}`;
                assert.deepEqual(disc.initial.files.map(file => file.badge), ['Рекомендуем', '', '', ''], `the suggested file is marked ${discContext}`);
                assert.match(disc.initial.hint, /Blu-ray/, `a disc release explains its parts ${discContext}`);
                assert.deepEqual(disc.files.map(file => file.id), ['main', 'extras', 'menu', 'trailer'], `the film leads the list ${discContext}`);
                assert.deepEqual(disc.files.map(file => file.badge), ['Сейчас играет', 'Запускаем…', '', ''], `file states are labelled ${discContext}`);
                assert.deepEqual(disc.files.map(file => file.current), [true, true, false, false], `active files are highlighted ${discContext}`);
                assert.ok(disc.files.every(file => !file.overflow), `a file row overflows ${discContext}`);
                assert.match(disc.hint, /^Запускаем «00004\.m2ts»/, `the hint names the starting file ${discContext}`);
                if (width === 1440 || width === 390) {
                    await page.locator('#torrentSourcePanel').screenshot({ path: path.join(captureDir, `torrent-disc-files-${theme}-${width}.png`) });
                }
                // A newer MediaPlayer describes each clip from the disc: length, dubs, subtitles and folder.
                const described = await page.evaluate(() => {
                    const panel = window.torrentLayoutPanel;
                    const gb = 1024 ** 3;
                    const audio = languages => languages.map(language => ({ language, codec: 'dts' }));
                    panel.showTorrentFileSelection('disc', [
                        { fileId: 'extras', name: '00004.m2ts', path: 'Spirited Away Disc 2/BDMV/STREAM/00004.m2ts', sizeBytes: 10 * gb,
                            durationSeconds: 3260, audioTracks: audio(['jpn', 'rus']), subtitleLanguages: ['rus'] },
                        { fileId: 'logo', name: '00005.m2ts', path: 'Spirited Away Disc 2/BDMV/STREAM/00005.m2ts', sizeBytes: 0.04 * gb,
                            durationSeconds: 40, audioTracks: audio([null]), subtitleLanguages: [] },
                        { fileId: 'main', name: '00005.m2ts', path: 'Spirited Away Disc 1/BDMV/STREAM/00005.m2ts', sizeBytes: 39 * gb,
                            durationSeconds: 7472, audioTracks: audio(['jpn', 'rus', 'rus', 'rus', 'eng', 'ukr']), subtitleLanguages: ['rus', 'rus', 'eng'] }
                    ], { mediaType: 'movie' }, 'main');
                    return [...document.querySelectorAll('#torrentFilePicker [data-torrent-file-id]')].map(button => ({
                        id: button.dataset.torrentFileId,
                        meta: button.querySelector('.torrent-file-picker__meta').textContent,
                        tracks: button.querySelector('.torrent-file-picker__tracks')?.textContent || '',
                        folder: button.querySelector('.torrent-file-picker__folder')?.textContent || '',
                        overflow: button.scrollWidth > button.clientWidth + 1
                    }));
                });
                const describedContext = `${theme} ${width}x${height}: ${JSON.stringify(described)}`;
                assert.deepEqual(described.map(file => file.id), ['main', 'extras', 'logo'], `the film leads, then by length ${describedContext}`);
                assert.equal(described[0].meta, 'Фильм целиком · 2 ч 4 мин · 39 ГБ', describedContext);
                assert.equal(described[0].tracks, 'Озвучка: японский, русский ×3, английский, украинский · Субтитры: русский ×2, английский', describedContext);
                assert.equal(described[0].folder, 'Папка: Spirited Away Disc 1', describedContext);
                assert.equal(described[1].meta, 'Доп. материал · 54 мин · 10 ГБ', describedContext);
                assert.equal(described[2].meta.startsWith('Короткий ролик · 40 с'), true, describedContext);
                assert.equal(described[2].tracks, 'Озвучка: язык не указан', describedContext);
                assert.ok(described.every(file => !file.overflow), `a described row overflows ${describedContext}`);
                if (width === 1440 || width === 390) {
                    await page.locator('#torrentSourcePanel').screenshot({ path: path.join(captureDir, `torrent-described-files-${theme}-${width}.png`) });
                }
                await page.evaluate(() => { document.querySelector('#torrentSourcePanel').hidden = true; });
                await page.waitForTimeout(320);
                const closed = await page.evaluate(() => ({
                    modalWidth: document.querySelector('#videoPlayerModal .video-modal').getBoundingClientRect().width,
                    // «Кинозал»: the dialog is the 16:9 picture with no header or toolbar above it.
                    expected: Math.min(window.innerWidth - 44, (window.innerHeight - 44) * 16 / 9)
                }));
                // The picture keeps its size whether the releases are open or not.
                {
                    assert.ok(Math.abs(closed.modalWidth - closed.expected) <= 2, `closing returns the full player width ${JSON.stringify(closed)}`);
                }
                console.log(`PASS ${theme} ${width}x${height}`);
            }
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
