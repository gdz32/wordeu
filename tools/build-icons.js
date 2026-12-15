// Renders tools/app-icon.svg to the PNG icons the web app and stores need.
// Needs Playwright (any recent version): `npm i --no-save playwright` first.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const svg = fs.readFileSync(path.join(__dirname, 'app-icon.svg'), 'utf8');
const out = path.join(__dirname, '..', 'assets', 'icons');
// [file, pixels, artwork scale]. Maskable icons get cropped to a circle by
// Android, so their artwork is smaller.
const icons = [['icon-192.png', 192, 6.6], ['icon-512.png', 512, 6.6], ['icon-maskable-512.png', 512, 5.2],
    ['apple-touch-icon.png', 180, 6.6], ['icon-1024.png', 1024, 6.6]];
(async () => {
    const browser = await chromium.launch();
    for (const [file, size, scale] of icons) {
        const page = await browser.newPage({ viewport: { width: size, height: size } });
        await page.setContent('<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style>' + svg.replace('SCALE', scale));
        await page.screenshot({ path: path.join(out, file), omitBackground: false });
        await page.close();
        console.log(file);
    }
    await browser.close();
})();
