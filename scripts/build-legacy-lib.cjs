// Generates the classic-script copies of src/lib/*.ts that legacy pages load.
// Each output keeps its original file name, global and UMD shape, so pages,
// `require()` in Node tests and vm-based tests use the TypeScript source
// unchanged. Run after editing src/lib; `--check` fails if outputs are stale.
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
// root: the expression each original file used for its global object.
// global: the library global it exposes. run: instead of a global, a page
// script calls this export with root as soon as it loads.
const windowOrGlobal = 'typeof window === "undefined" ? globalThis : window';
const modules = [
  { name: 'api-client', global: 'skillflexApi', root: windowOrGlobal },
  { name: 'booking-policy', global: 'skillflexBookingPolicy', root: windowOrGlobal },
  { name: 'csv-utils', global: 'skillflexCsv', root: windowOrGlobal },
  { name: 'marketplace-utils', global: 'skillflexMarketplace', root: windowOrGlobal },
  { name: 'marketplace-growth-utils', global: 'skillflexGrowthUtils', root: windowOrGlobal },
  { name: 'service-form-utils', global: 'skillflexServiceUtils', root: 'globalThis' },
  { name: 'auth-utils', global: 'skillflexAuthUtils', root: 'globalThis' },
  { name: 'ghana-universities', global: 'SKILLFLEX_UNIVERSITY_DIRECTORY', root: windowOrGlobal },
  { name: 'theme', run: 'initializeTheme', root: windowOrGlobal },
  { name: 'supabase-client', run: 'installSupabaseClient', root: windowOrGlobal },
];
const byFile = new Map(modules.map(module => [path.join(root, 'src', 'lib', `${module.name}.ts`), module]));

// Learn each module's export names, so cross-module imports can be rewired.
async function readExports() {
  const result = await esbuild.build({
    entryPoints: [...byFile.keys()], bundle: false, format: 'esm', write: false, metafile: true, outdir: 'out', logLevel: 'silent',
  });
  const exports = new Map();
  for (const [output, meta] of Object.entries(result.metafile.outputs)) {
    if (meta.entryPoint) exports.set(path.resolve(root, meta.entryPoint), meta.exports);
  }
  return exports;
}

// A legacy file never bundles another library module. It calls the other
// module's global at call time, exactly as the original scripts did, so the
// page's script order and test stubs keep their meaning.
function globalImports(current, exports) {
  return {
    name: 'legacy-global-imports',
    setup(build) {
      build.onResolve({ filter: /^\.\// }, args => {
        const file = path.resolve(args.resolveDir, `${args.path}.ts`);
        const target = byFile.get(file);
        if (!target || target === current) return undefined;
        // Repo-relative path keeps the output identical on every machine.
        return { path: path.relative(root, file).replaceAll(path.sep, '/'), namespace: 'legacy-global' };
      });
      build.onLoad({ filter: /.*/, namespace: 'legacy-global' }, args => {
        const file = path.join(root, args.path);
        const target = byFile.get(file);
        if (!target.global) throw new Error(`${args.path} has no global, so other library modules cannot import it`);
        const lines = exports.get(file).map(name => `export const ${name} = (...args) => __skillflexRoot.${target.global}.${name}(...args);`);
        return { contents: lines.join('\n'), loader: 'js' };
      });
    },
  };
}

async function generate(module, exports) {
  const entry = path.join(root, 'src', 'lib', `${module.name}.ts`);
  const result = await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'iife', globalName: '__skillflexLib', write: false,
    target: 'es2022', charset: 'utf8', legalComments: 'none', logLevel: 'silent', plugins: [globalImports(module, exports)],
  });
  const code = result.outputFiles[0].text.trimEnd().split('\n').map(line => `  ${line}`).join('\n');
  const finish = module.run
    ? `  __skillflexLib.${module.run}(__skillflexRoot);`
    : `  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.${module.global} = api;`;
  return `/* Generated from src/lib/${module.name}.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
(function (__skillflexRoot) {
${code}
${finish}
})(${module.root});
`;
}

async function main() {
  const check = process.argv.includes('--check');
  const exports = await readExports();
  const stale = [];
  for (const module of modules) {
    const file = path.join(root, `${module.name}.js`);
    const code = await generate(module, exports);
    if (check) {
      const current = (await fs.readFile(file, 'utf8').catch(() => '')).replace(/\r\n/g, '\n');
      if (current !== code) stale.push(`${module.name}.js`);
    } else {
      await fs.writeFile(file, code);
    }
  }
  if (stale.length) throw new Error(`Generated files are out of date: ${stale.join(', ')}. Run npm run build:legacy-lib.`);
  console.log(check ? `${modules.length} generated legacy files are current.` : `Generated ${modules.length} legacy files from src/lib.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
