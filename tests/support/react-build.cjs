// Pages migrated to React only run once built (their source HTML loads .tsx).
// Browser checks that serve the source tree get those pages, and their hashed
// /react-assets/ files, from dist/public instead. Run `npm run build` first.
const fs = require("node:fs");
const path = require("node:path");
const { listReactPages } = require("../../scripts/react-pages.cjs");

const root = path.resolve(__dirname, "..", "..");
const built = path.join(root, "dist", "public");
const reactPages = new Set(listReactPages());

function builtReactFile(name) {
  if (!reactPages.has(name) && !/^react-assets\/[\w.-]+$/.test(name)) return null;
  const file = name === "admin.html" ? path.join(root, "dist", "api", "_lib", name) : path.join(built, name);
  if (!fs.existsSync(file)) throw new Error(`${name} is a React build output. Run npm run build before this browser check.`);
  return file;
}

module.exports = { builtReactFile };
