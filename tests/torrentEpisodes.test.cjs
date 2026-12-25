const assert = require('node:assert/strict');
const test = require('node:test');
const { describe, holds, count, family, findFile } = require('../src/pages/movie-details/TorrentEpisodes.js');

/** Titles as the trackers and Jackett write them: [title, seasons, episodes]. */
const TITLES = [
    // English releases.
    ['The.Last.of.Us.S01E03.1080p.WEB.h264-GROUP', [1, 1], [3, 3]],
    ['Show S01E01-E08 2160p WEB-DL', [1, 1], [1, 8]],
    ['Show S01E01-08 1080p', [1, 1], [1, 8]],
    ['Show S01E03E04 720p', [1, 1], [3, 4]],
    ['Show S01E03 - 1080p x265', [1, 1], [3, 3]],
    ['Show.S01E03-2022.WEB', [1, 1], [3, 3]],
    ['Show S01 E05 1080p', [1, 1], [5, 5]],
    ['Show [S01][E05]', [1, 1], [5, 5]],
    ['Show S01E01-S02E10 1080p', [1, 2], null],
    ['Show.S02.1080p.BluRay.x265', [2, 2], null],
    ['Show S01-S04 Complete 1080p', [1, 4], null],
    ['Show S1-4 1080p', [1, 4], null],
    ['Show Season 2 Complete 1080p', [2, 2], null],
    ['Show Seasons 1-4 1080p', [1, 4], null],
    ['Show 1x03 HDTV x264', [1, 1], [3, 3]],
    ['Show 1080p x264 5.1', null, null],
    ['Show 1920x1080 HEVC', null, null],
    // Rutracker through Jackett: Russian words replaced, or stripped away.
    ['Одни из нас / The Last of Us / S1E1-9 of 9 (Крэйг Мейзин) [2023, США, WEB-DL 1080p] MVO', [1, 1], [1, 9]],
    ['Show / S1E3 of 10 [2023]', [1, 1], [3, 3]],
    ['Show / S1E9 of 9 [2023]', [1, 1], [1, 9]],
    ['Show / S2 [2023, WEB-DL 1080p]', [2, 2], null],
    ['Show / S1-4E1-40 of 40 [2023]', [1, 4], null],
    ['Show / : 1 / : 1-3 [2021, WEB-DL]', [1, 1], [1, 3]],
    ['Show / : 2 / : 1-8 8 (2021)', [2, 2], [1, 8]],
    ['Show / : 1-4 / : 1-40 40 (2021)', [1, 4], null],
    // Russian titles left as they are.
    ['Название / Name / Сезон: 1 / Серии: 1-8 из 8 (Режиссёр) [2022, США, драма, WEB-DL 1080p]', [1, 1], [1, 8]],
    ['Название / Name / Сезоны: 1-4 / Серии: 1-40 из 40 [2008-2013]', [1, 4], null],
    ['Название (1 сезон: 1-8 серии из 8) / Name / 2022 / ДБ / WEB-DL (1080p)', [1, 1], [1, 8]],
    ['Название (2 сезон, 8 серий) / Name (2022) WEB-DLRip', [2, 2], [1, 8]],
    ['Название (сезон 1, серии 1-8 из 8) / Name (2022) WEB-DL [H.264/1080p]', [1, 1], [1, 8]],
    ['Название 1 сезон 3 серия 2022 WEBRip', [1, 1], [3, 3]],
    ['Название (1-3 сезоны) / Name (2019-2022) BDRip', [1, 3], null],
    ['Название / Name [S01] (2022) WEB-DL 1080p', [1, 1], null],
    ['Название / Name [01x01-08 из 08] (2022) WEBRip', [1, 1], [1, 8]],
    ['Название [03 из 12] (2022)', null, [3, 3]],
    // Anime.
    ['[SubsPlease] Frieren - 03 (1080p) [ABCD1234].mkv', null, [3, 3]],
    ['[SubsPlease] Show S2 - 03 (1080p)', [2, 2], [3, 3]],
    ['[Group] Show - 01-12 [BD 1080p]', null, [1, 12]],
    ['Show 2nd Season - 05 [1080p]', [2, 2], [5, 5]],
    ['Атака титанов / Shingeki no Kyojin [TV-2] [12 из 12] [2017]', [2, 2], [1, 12]],
    ['Фрирен / Sousou no Frieren [TV] [01-28 из 28] [2023]', null, [1, 28]],
    ['Show / E1-24 of 24 [2023]', null, [1, 24]],
    ['Название / Name (2022) WEB-DL 1080p', null, null]
];

test('a title tells its seasons and episodes', () => {
    for (const [title, seasons, episodes] of TITLES) assert.deepEqual(describe(title), { seasons, episodes }, title);
});

test('a release is kept only where the episode can be', () => {
    assert.equal(holds('Show S01E03 1080p', 1, 3), true);
    assert.equal(holds('Show S01E03 1080p', 1, 4), false);
    assert.equal(holds('Show S01E03 1080p', 2, 3), false);
    assert.equal(holds('Show S01 1080p', 1, 9), true, 'a whole season');
    assert.equal(holds('Show / S1E1-6 of 10', 1, 7), false, 'the season is not whole yet');
    assert.equal(holds('Show / S1-4E1-40 of 40', 3, 5), true);
    assert.equal(holds('Show (2022) WEB-DL 1080p', 1, 1), null, 'the title does not tell');
    assert.equal(holds('[Group] Show - 03 (1080p)', 1, 3), true, 'without a season it is the first one');
    assert.equal(holds('[Group] Show - 27 (1080p)', 2, 3), null, 'the count may go through the whole series');
});

test('the catalogue tells a count through several seasons from an episode of one', () => {
    const layout = [{ seasonNumber: 1, episodeCount: 7 }, { seasonNumber: 2, episodeCount: 12 }];
    assert.equal(holds('Breaking Bad / S1E1-62 of 62', 2, 5, layout), null, 'Jackett cut «Сезон: 1-5»');
    assert.equal(holds('Breaking Bad / S1E1-7 of 7', 2, 5, layout), false);
    assert.equal(holds('Show / S2E13-24 of 24', 2, 1, layout), null, 'numbered from the first season on');
});

test('a season is measured by its episodes', () => {
    const layout = [{ seasonNumber: 1, episodeCount: 7 }, { seasonNumber: 2, episodeCount: 13 }];
    assert.equal(count('Show S01E03 1080p', layout), 1);
    assert.equal(count('Show / S1E1-6 of 7', layout), 6);
    assert.equal(count('Show S02 1080p', layout), 13);
    assert.equal(count('Show S01-S02 1080p', layout), 20);
    assert.equal(count('Show S03 1080p', layout), 0, 'the catalogue does not know the season');
    assert.equal(count('Show 1080p', layout), 0);
});

test("a group's releases of other episodes are recognised", () => {
    const same = (first, second) => assert.equal(family(first), family(second)) || assert.ok(family(first), first);
    same('Show.S01E03.Long.Time.1080p.WEB.h264-GRP', 'Show.S01E04.Please.Hold.1080p.WEB.h264-GRP');
    same('Show S01 1080p BluRay x265-GRP', 'Show S02 1080p BluRay x265-GRP');
    same('[SubsPlease] Show - 03 (1080p) [ABCD1234].mkv', '[SubsPlease] Show - 04 (1080p) [0123ABCD].mkv');
    same('Одни из нас / The Last of Us / S1E1-4 of 9 [2023, США, WEB-DL 1080p] MVO (LostFilm)',
        'Одни из нас / The Last of Us / S1E1-5 of 9 [2023, США, WEB-DL 1080p] MVO (LostFilm)');
    assert.notEqual(family('Show.S01E03.1080p.WEB.h264-GRP'), family('Show.S01E04.2160p.WEB.h264-GRP'), 'another picture');
    assert.notEqual(family('Show.S01E03.1080p.WEB.h264-GRP'), family('Show.S01E04.1080p.WEB.h264-OTHER'), 'another group');
    assert.equal(family('Show 1080p'), '', 'nothing to compare by');
});

test('the file of an episode is the one that names it, or is named like the chosen one', () => {
    const file = (name, episodeNumber = null, seasonNumber = episodeNumber == null ? null : 1) => ({ name, seasonNumber, episodeNumber });
    const wanted = { seasonNumber: 1, episodeNumber: 4 };
    const played = name => ({ played: { seasonNumber: 1, episodeNumber: 3, file: file(name) } });
    const named = [file('S01E03.mkv', 3), file('S01E04.mkv', 4), file('S02E04.mkv', 4, 2)];
    assert.equal(findFile(named, wanted)?.name, 'S01E04.mkv');
    assert.equal(findFile([...named, file('S01E04.extended.mkv', 4)], wanted), null, 'two of them: the viewer chooses');
    assert.equal(findFile(named.slice(0, 1), wanted, played('S01E03.mkv')), null, 'the release does not have it');
    const plain = ['01. Начало.mkv', '03. Долго.mkv', '04. Держись.mkv', '14. Конец.mkv'].map(name => file(name));
    assert.equal(findFile(plain, wanted, played('03. Долго.mkv'))?.name, '04. Держись.mkv');
    assert.equal(findFile(plain, wanted, played('05. Другое.mkv')), null, 'the chosen file did not carry its number');
    assert.equal(findFile(plain, wanted), null, 'nothing was chosen before');
    assert.equal(findFile(plain, { seasonNumber: 2, episodeNumber: 1 }, played('03. Долго.mkv')), null, 'another season');
    const folders = ['Сезон 1/03.mkv', 'Сезон 1/04.mkv', 'Сезон 2/04.mkv'].map(path => ({ ...file(path.slice(-6)), path }));
    assert.equal(findFile(folders, wanted, { played: { seasonNumber: 1, episodeNumber: 3, file: folders[0] } })?.path, 'Сезон 1/04.mkv');
    const only = [file('video.mkv')];
    assert.equal(findFile(only, wanted, { title: 'Show.S01E04.1080p.WEB' })?.name, 'video.mkv', 'the release is this very episode');
    assert.equal(findFile(only, wanted, { title: 'Show.S01.1080p.WEB' }), null);
    assert.equal(findFile(only, wanted, { title: 'Show.S01E05.1080p.WEB' }), null);
    assert.equal(findFile([...only, ...only], wanted, { title: 'Show.S01E04.1080p.WEB' }), null);
});

test('a special is looked for among releases that name specials', () => {
    assert.equal(holds('Show S00E01 1080p', 0, 1), true);
    assert.equal(holds('Show S00E02 1080p', 0, 1), false);
    assert.equal(holds('Show S01 + Specials 1080p', 0, 1), null);
    assert.equal(holds('Show S01 1080p', 0, 1), false);
    assert.equal(holds('Show OVA 1080p', 0, 1), null);
});
