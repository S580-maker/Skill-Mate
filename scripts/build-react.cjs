// Builds the pages migrated to React into dist/public, after scripts/build.cjs.
// Vite writes to a staging folder first; any file that would overwrite legacy
// output fails the build instead of silently replacing it.
const fs = require('node:fs/promises');
const path = require('node:path');
const { listReactPages } = require('./react-pages.cjs');

const root = path.resolve(__dirname, '..');
const staging = path.join(root, 'dist', '.vite-out');
const publicDir = path.join(root, 'dist', 'public');

// The admin page must never be public: the server sends it after checking the role.
const outputFor = file => file === 'admin.html' ? path.join(root, 'dist', 'api', '_lib', 'admin.html') : path.join(publicDir, file);

async function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path.join(directory, entry.name), relative));
    else files.push(relative);
  }
  return files;
}

// Writes each page's static markup into its empty containers (by id),
// so content shows before and without JavaScript (see src/pages/mount.tsx).
async function prerender(pages, createServer, logger) {
  const server = await createServer({
    configFile: path.join(root, 'vite.config.mts'), customLogger: logger,
    server: { middlewareMode: true, hmr: false }, appType: 'custom',
  });
  try {
    const { render } = await server.ssrLoadModule('/src/prerender.tsx');
    for (const page of pages) {
      const file = path.join(staging, page);
      let html = await fs.readFile(file, 'utf8');
      for (const [id, markup] of Object.entries(render(page))) {
        const empty = new RegExp(`(<([a-z]+)\\b[^>]*\\bid="${id}"[^>]*>)(</\\2>)`);
        if (!empty.test(html)) throw new Error(`${page} needs an empty element with id="${id}" to prerender into.`);
        // React emits <link rel="preload"> for images with fetchPriority="high". Pages
        // declare their preloads in <head>, so drop React's copy inside the container.
        const body = markup.replace(/<link rel="preload"[^>]*\/>/g, '');
        html = html.replace(empty, (_tag, open, _name, close) => open + body + close);
      }
      await fs.writeFile(file, html);
    }
  } finally {
    await server.close();
  }
}

async function buildReact() {
  const pages = listReactPages();
  if (!pages.length) {
    console.log('No React pages yet; Vite build skipped.');
    return;
  }
  await fs.access(publicDir).catch(() => { throw new Error('Run scripts/build.cjs before scripts/build-react.cjs'); });
  const { build, createLogger, createServer } = await import('vite');
  // React pages still load classic scripts (theme.js, the vendored Supabase SDK)
  // on purpose; Vite's notice that it leaves them unbundled is expected.
  const logger = createLogger('warn');
  const warn = logger.warn;
  logger.warn = (message, options) => { if (!message.includes('can\'t be bundled without type="module"')) warn(message, options); };
  await build({ configFile: path.join(root, 'vite.config.mts'), customLogger: logger });
  try {
    await prerender(pages, createServer, logger);
    const files = await listFiles(staging);
    for (const file of files) {
      const target = outputFor(file);
      const exists = await fs.access(target).then(() => true, () => false);
      if (exists) throw new Error(`React build would overwrite legacy output: ${file}`);
    }
    for (const file of files) {
      await fs.mkdir(path.dirname(outputFor(file)), { recursive: true });
      await fs.copyFile(path.join(staging, file), outputFor(file));
    }
    console.log(`Built ${pages.length} React page(s): ${pages.join(', ')}.`);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

buildReact().catch(error => { console.error(error.message); process.exitCode = 1; });
