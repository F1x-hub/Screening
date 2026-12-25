const assert = require('assert');
const fs = require('fs');
const IconUtils = require('../src/shared/utils/IconUtils.js');
const Utils = require('../src/shared/utils/Utils.js');

for (const theme of ['dark', 'light']) {
    for (const size of [16, 48, 128]) {
        const icon = IconUtils.getIconPath(theme, size);
        assert.ok(fs.existsSync(`.${icon}`), `The toolbar's icon exists: ${icon}`);
    }
}

// An application icon is no stand-in for a film's poster or a person's photo.
for (const file of ['MovieCard', 'Navigation', 'RatingDialog', 'ReactionNotifications', 'BattleshipNotifier'].map(name => `src/shared/components/${name}.js`)
    .concat('src/shared/utils/Utils.js', 'src/popup/popup.js', ...['admin', 'movie-details', 'ratings', 'person-details'].map(name => `src/pages/${name}/${name}.js`))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /icons\/app\/icon\d+/, file);
}
assert.ok(fs.existsSync(`.${Utils.NO_POSTER}`), 'The stand-in for a poster exists');

// A missing or unsafe poster gives way to the stand-in, and one that did not load is not asked for again.
{
    const shown = poster => Utils.posterHtml(poster, 44, 'thumb').match(/src="([^"]*)"/)[1];
    const poster = 'https://a.test/poster.jpg';
    assert.deepEqual([undefined, 'javascript:alert(1)', poster].map(shown), [Utils.NO_POSTER, Utils.NO_POSTER, poster]);
    const image = { src: poster, getAttribute() { return this.src; } };
    Utils.handlePosterError(image);
    assert.deepEqual([image.src, shown(poster)], [Utils.NO_POSTER, Utils.NO_POSTER]);
}

console.log('Icon fallback contract tests passed');
