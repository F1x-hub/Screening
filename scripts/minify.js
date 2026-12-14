const fs = require('fs');
const path = require('path');
const { minify } = require('terser');

const distDir = path.join(__dirname, '..', 'dist');
// The Extension Hub client ships byte for byte as the hub release made it, so
// the archive can be checked against hub/hub.lock.json.
const untouched = new Set([path.join(distDir, 'hub')]);
let failures = 0;

async function processDirectory(dir) {
    if (!fs.existsSync(dir) || untouched.has(dir)) return;
    const files = fs.readdirSync(dir);

    for (const file of files) {
        const fullPath = path.join(dir, file);
        if (fs.statSync(fullPath).isDirectory()) {
            await processDirectory(fullPath);
        } else if (fullPath.endsWith('.js') && !fullPath.endsWith('.min.js')) {
            console.log(`Minifying: ${fullPath.replace(distDir, '')}`);
            const code = fs.readFileSync(fullPath, 'utf8');
            const mapFileName = `${file}.map`;
            
            try {
                const result = await minify(code, {
                    sourceMap: {
                        filename: file,
                        url: mapFileName
                    },
                    compress: {
                        dead_code: true,
                        drop_console: false, // Keep consoles for now, or true to remove
                        unused: true
                    }
                });

                if (result.code) {
                    fs.writeFileSync(fullPath, result.code, 'utf8');
                }
                if (result.map) {
                    fs.writeFileSync(fullPath + '.map', result.map, 'utf8');
                }
            } catch (e) {
                failures += 1;
                console.error(`Error minifying ${fullPath}:`, e);
            }
        }
    }
}

processDirectory(distDir).then(() => {
    if (failures > 0) {
        console.error(`Minification failed for ${failures} file(s).`);
        process.exitCode = 1;
        return;
    }
    console.log('Minification complete.');
}).catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
