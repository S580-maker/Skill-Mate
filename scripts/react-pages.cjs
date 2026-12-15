// A root HTML page belongs to Vite once it loads a module entry from /src/.
// The page itself is the single source of truth, so the legacy build and Vite
// can never both claim the same file.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const reactEntry = /<script\b[^>]*\btype="module"[^>]*\bsrc="\/src\//;

function isReactPage(html) {
  return reactEntry.test(html);
}

function listReactPages() {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.html'))
    .map(entry => entry.name)
    .filter(name => isReactPage(fs.readFileSync(path.join(root, name), 'utf8')))
    .sort();
}

module.exports = { isReactPage, listReactPages };
