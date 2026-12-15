// Renders the source images in resources/ that `npx @capacitor/assets generate`
// turns into the iOS and Android app icons and splash screens.
// Needs Playwright: `npm i --no-save playwright` first.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const svg = fs.readFileSync(path.join(__dirname, 'app-icon.svg'), 'utf8');
const BG = '<rect width="512" height="512" fill="#1f2937"/>';
const out = path.join(__dirname, '..', 'resources');
// [file, pixels, artwork scale, keep background, artwork]
const files = [
    ['icon-only.png', 1024, 6.6, true, true],          // iOS icon, Android legacy icon
    ['icon-foreground.png', 1024, 4.6, false, true],   // Android adaptive icon: art only, inside the safe circle
    ['icon-background.png', 1024, 1, true, false],     // Android adaptive icon: flat colour
    ['splash.png', 2732, 2.4, true, true],
    ['splash-dark.png', 2732, 2.4, true, true]
];
(async () => {
    fs.mkdirSync(out, { recursive: true });
    const browser = await chromium.launch();
    for (const [file, size, scale, bg, art] of files) {
        let s = svg.replace('SCALE', scale);
        if (!bg) s = s.replace(BG, '');
        if (!art) s = s.replace(/<g[\s\S]*<\/g>/, '');
        const page = await browser.newPage({ viewport: { width: size, height: size } });
        await page.setContent('<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>' + s);
        await page.screenshot({ path: path.join(out, file), omitBackground: !bg });
        await page.close();
        console.log(file);
    }
    await browser.close();
})();
