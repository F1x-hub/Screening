const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const html = read('src', 'pages', 'admin', 'admin.html');
const script = read('src', 'pages', 'admin', 'admin.js');
const styles = read('src', 'shared', 'styles', 'admin.css');

assert.match(html, /identity-workspace/);
assert.match(html, /startIdentityWorkflowBtn/);
// One queue for Home (TMDB → Kinopoisk) and ratings (Kinopoisk → IMDb): no sub-tabs.
assert.doesNotMatch(html, /data-identity-subtab|admin-subtab|subtab-kp-to-imdb/);
assert.match(html, /data-filter="home"/);
assert.match(html, /data-filter="ratings"/);
assert.match(html, /id="identityAiAutoRun"/);
assert.match(html, /quickManualMappingPreview/);
assert.match(html, /Проверить кандидата/);
assert.match(html, /publishManualMappingsBtn/);

assert.match(script, /renderIdentityWorkspaceSummary\(counts\)/);
assert.match(script, /IdentityAiJudgeService\.buildQueueTasks\(this\.unmappedQueueData, this\.pendingImdbItems\)/);
assert.match(script, /this\.renderRatingsIdentityTask\?\.\(item, panel\)/);
assert.doesNotMatch(script, /switchIdentitySubtab|renderImdbFallbacksList/);
assert.match(script, /await this\.verifyQuickManualMapping\(/);
assert.match(script, /isCompatibleType\(mediaType, kpType, kpMovie\)/);
assert.match(script, /Подтверждение заблокировано/);
assert.match(script, /publishLocalManualMappings\(\)/);

assert.match(styles, /\.identity-workspace/);
assert.match(styles, /\.identity-ai-verdict/);
assert.match(styles, /\.identity-verification-card/);
assert.match(styles, /@media \(max-width: 640px\)/);

console.log('Admin identity workspace contract passed');
