// Writes the SQL that loads the word lists in lang/*.json into the database.
// Usage: node tools/build-word-migration.js > supabase/migrations/NNNN_words.sql
// Only words the game can use (five different letters) are included, in the
// same order as the app sees them, so the app's offline fallback picks the
// same daily word as the server.
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'lang');
const unique = w => new Set(w).size === w.length;
const out = [];
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const lang = path.basename(file, '.json');
    const words = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).words
        .filter(w => w.length === 5 && unique(w));
    const seen = new Set();
    const rows = [];
    words.forEach((w, i) => {
        // keep positions exactly as the app has them, even past a duplicate
        if (seen.has(w)) return;
        seen.add(w);
        rows.push(`('${lang}',${i},'${w.replace(/'/g, "''")}')`);
    });
    out.push(`-- ${lang}: ${rows.length} words`);
    for (let i = 0; i < rows.length; i += 12) {
        out.push('insert into public.words (lang, pos, word) values ' + rows.slice(i, i + 12).join(',') +
            ' on conflict do nothing;');
    }
}
process.stdout.write(out.join('\n') + '\n');
