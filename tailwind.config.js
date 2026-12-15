// The site has no build step on the server: `npm run build:css` writes
// assets/app.css, which is committed. Re-run it after adding Tailwind classes.
module.exports = {
    content: ['./index.html', './privacy.html', './support.html'],
    theme: { extend: {} }
};
