// Offline support for the website (the store apps carry their files with them
// and do not use this).
//
// Everything the game needs is saved on first visit. After that each file is
// fetched fresh when there is a connection — so a new release shows up on the
// next load — and served from the saved copy when there is not.
var CACHE = '5letters-v1';
var SHELL = [
    './',
    'config.js',
    'backend.js',
    'assets/app.css',
    'assets/fonts/playfair-display-latin-700-normal.woff2',
    'assets/icons/icon-192.png',
    'vendor/supabase.js',
    'lang/en.json',
    'lang/de.json',
    'lang/fr.json',
    'manifest.webmanifest',
    'favicon.svg'
];

self.addEventListener('install', function(event) {
    event.waitUntil(caches.open(CACHE).then(function(cache) { return cache.addAll(SHELL); })
        .then(function() { return self.skipWaiting(); }));
});

self.addEventListener('activate', function(event) {
    event.waitUntil(caches.keys().then(function(keys) {
        return Promise.all(keys.filter(function(k) { return k !== CACHE; }).map(function(k) { return caches.delete(k); }));
    }).then(function() { return self.clients.claim(); }));
});

self.addEventListener('fetch', function(event) {
    var req = event.request;
    var url = new URL(req.url);
    // Only our own files; the game server and dictionaries are left alone
    if (req.method !== 'GET' || url.origin !== self.location.origin) return;

    // An invite link (?game=CODE) is still just the home page
    var key = req.mode === 'navigate' ? './' : req;

    event.respondWith(
        fetch(req).then(function(res) {
            if (res && res.ok) {
                var copy = res.clone();
                caches.open(CACHE).then(function(cache) { cache.put(key, copy); });
            }
            return res;
        }).catch(function() {
            return caches.match(key).then(function(hit) { return hit || Response.error(); });
        })
    );
});
