// Copies the files the app needs into dist/, which is what Capacitor packs
// into the iOS and Android apps. (The website is served straight from the
// repository and does not use dist/.)
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), dist = path.join(root, 'dist');
const items = ['index.html', 'config.js', 'backend.js', 'privacy.html', 'support.html', 'manifest.webmanifest',
    'favicon.svg', 'favicon-16x16.png', 'favicon-32x32.png', 'assets', 'vendor', 'lang'];
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);
for (const item of items) {
    const from = path.join(root, item);
    if (!fs.existsSync(from)) { console.error('missing: ' + item); process.exit(1); }
    fs.cpSync(from, path.join(dist, item), { recursive: true });
}
console.log('dist/ ready (' + items.length + ' items)');
