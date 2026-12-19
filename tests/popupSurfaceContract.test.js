const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = path => fs.readFileSync(path, 'utf8');
const sharedStyles = read('src/shared/styles/components.css');
const popupStyles = read('src/shared/styles/popup.css');
const popupScript = read('src/popup/popup.js');
const searchStyles = read('src/shared/styles/search.css');
const profileStyles = read('src/shared/styles/profile.css');
const popupHtml = read('src/popup/popup.html');
const searchHtml = read('src/pages/search/search.html');

const popupDocumentBlock = popupStyles.match(/^\.popup-document\s*\{([^}]+)\}/m)?.[1] || '';
const popupPageBlock = popupStyles.match(/^\.popup-page\s*\{([^}]+)\}/m)?.[1] || '';
const sidePanelDocumentBlock = popupStyles.match(/^\.popup-document\.popup-document--sidepanel\s*\{([^}]+)\}/m)?.[1] || '';
const sidePanelPageBlock = popupStyles.match(/^\.popup-page\.popup-page--sidepanel\s*\{([^}]+)\}/m)?.[1] || '';

assert.match(popupHtml, /<html\b[^>]*class="popup-document"/, 'The initial document must establish popup dimensions before JavaScript starts');
for (const [name, block] of [['document', popupDocumentBlock], ['body', popupPageBlock]]) {
    assert.match(block, /min-width:\s*400px;/, `Action popup ${name} must request its intrinsic width`);
    assert.match(block, /min-height:\s*520px;/, `Action popup ${name} must request its intrinsic height`);
    assert.doesNotMatch(block, /(?:max-)?(?:width|height):[^;]*\b\d+(?:d|s|l)?v[wh];/, `Action popup ${name} cannot be capped by its initial viewport`);
}
for (const [name, block] of [['document', sidePanelDocumentBlock], ['body', sidePanelPageBlock]]) {
    assert.match(block, /min-width:\s*0;/, `Side panel ${name} must release the popup width minimum`);
    assert.match(block, /min-height:\s*0;/, `Side panel ${name} must release the popup height minimum`);
}
assert.match(popupScript, /document\.documentElement\.classList\.toggle\('popup-document--sidepanel', isSidePanel\)/, 'Document and body must agree on the surface mode');

assert.match(sharedStyles, /\.menu-item\s*\{/);
assert.match(sharedStyles, /\.menu-item:hover\s*\{/);
assert.match(sharedStyles, /\.menu-icon\s*\{/);
assert.match(sharedStyles, /\.tooltip-surface\s*\{/);
assert.match(sharedStyles, /\.popover-surface\s*\{/);

assert.match(popupScript, /class="tooltip-surface average-score-tooltip"/);
assert.match(popupStyles, /\.popup-page \.rating-menu-dropdown\s*\{/, 'the popup only places the menu; its rows are the shared ones');
assert.match(popupScript, /class="popover-surface rating-menu-dropdown"/);
assert.match(popupHtml, /href="\.\.\/shared\/styles\/components\.css"/);
assert.match(searchHtml, /href="\.\.\/\.\.\/shared\/styles\/components\.css"/);
assert.doesNotMatch(popupStyles, /@import\s+url\([^)]*common\.css\)/);
assert.doesNotMatch(popupStyles, /@import\s+url\([^)]*components\.css\)/);
assert.doesNotMatch(searchStyles, /@import\s+url\([^)]*common\.css\)/);
assert.doesNotMatch(searchStyles, /@import\s+url\([^)]*components\.css\)/);

for (const [name, styles] of [['Popup', popupStyles], ['Search', searchStyles]]) {
    assert.doesNotMatch(styles, /^\.menu-item\s*\{/m, `${name} must not own generic .menu-item`);
    assert.doesNotMatch(styles, /^\.menu-icon\s*\{/m, `${name} must not own generic .menu-icon`);
}

assert.doesNotMatch(popupStyles, /^\.dropdown-item\s*\{/m, 'Popup must not own generic .dropdown-item');
assert.doesNotMatch(popupStyles, /^\.dropdown-divider\s*\{/m, 'Popup must not own generic .dropdown-divider');
assert.doesNotMatch(profileStyles, /^\.menu-icon\s*\{/m, 'Profile must scope .menu-icon');

const tooltipBlock = popupStyles.match(/\.average-score-tooltip\s*\{([\s\S]*?)\}/)?.[1] || '';
for (const property of ['background', 'border', 'border-radius', 'box-shadow', 'backdrop-filter']) {
    assert.doesNotMatch(
        tooltipBlock,
        new RegExp(`(^|\\n)\\s*${property}\\s*:`),
        `Popup tooltip surface must inherit ${property} from shared owner`
    );
}

console.log('✅ Shared popup menu and tooltip surface contracts passed');
