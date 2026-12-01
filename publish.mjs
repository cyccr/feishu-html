import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCache, activateRelease } from './sync-cache.cjs';
import { normalizeExport } from './normalize-export.mjs';
import { completeExport, resolvePublicationScope } from './feishu-source.mjs';
import { SITE_NAME, homepageDirectory, homepageMarkdown, hasHomepageTitle } from './template/.vitepress/share-metadata.mjs';

if (process.argv.includes('--preview')) {
  await import('./preview.mjs');
  process.exit(0);
}

const APP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PUBLISH_ROOT || '/var/www/feishu-docs';
if (!process.env.SITE_URL) throw new Error('Set SITE_URL to the public origin of your website.');
const SITE = new URL(process.env.SITE_URL);
if (!['http:', 'https:'].includes(SITE.protocol) || SITE.pathname !== '/' || SITE.username || SITE.password || SITE.search || SITE.hash) {
  throw new Error('SITE_URL must be an HTTP(S) origin without a subdirectory.');
}
const workRoot = path.join(APP, 'work');
fs.mkdirSync(workRoot, { recursive: true });
const work = fs.mkdtempSync(path.join(workRoot, 'run-'));
const source = path.join(work, 'source');
const articles = path.join(source, 'articles');
const exported = path.join(work, 'export');
// Only Sheet blocks emitted by this export may be expanded. A code example
// can contain the very same HTML comment used in an older export.
const sheetMarker = 'feishu-embedded-sheet-' + randomUUID();
const release = path.join(ROOT, 'releases', `release-${Date.now()}`);

function run(program, args, options = {}) {
  const result = spawnSync(program, args, {
    cwd: APP, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
    timeout: 12 * 60 * 1000, ...options,
  });
  if (path.basename(program) === 'feishu-pages') {
    // Forward only the adapter's counts. Other exporter messages can contain API responses.
    for (const line of (result.stderr || '').split(/\r?\n/)) {
      if (/^Feishu conversion: document=[A-Za-z0-9_-]+ type=[A-Za-z0-9]+ count=[1-9]\d*$/.test(line)) console.warn(line);
      if (/^Feishu sync: documents read=\d+ reused=\d+; media read=\d+ reused=\d+$/.test(line)) console.log(line);
    }
  }
  if (result.status !== 0 || result.error) {
    // Exporter output can contain API responses; do not write it to public files or logs.
    if (program.endsWith('vitepress')) {
      console.error((result.stderr || result.stdout || '').slice(-4000));
    }
    throw new Error(`${path.basename(program)} failed (exit ${result.status ?? 'timeout'}).`);
  }
  return result.stdout;
}

function exportFeishu(outputDirectory, rootNodeToken, cache) {
  run(path.join(APP, 'node_modules', '.bin', 'feishu-pages'), [], {
    cwd: work,
    env: {
      ...process.env,
      OUTPUT_DIR: outputDirectory,
      CACHE_DIR: path.join(outputDirectory, '.cache'),
      TMPDIR: work, TMP: work, TEMP: work,
      FEISHU_SYNC_CACHE_STAGE: cache.staging,
      FEISHU_SYNC_CACHE_PREVIOUS: cache.previous || '',
      FEISHU_SYNC_PREVIOUS_ASSETS: path.join(ROOT, 'current', 'assets'),
      BASE_URL: '/articles/',
      URL_STYLE: 'original',
      FEISHU_SHEET_MARKER: sheetMarker,
      ROOT_NODE_TOKEN: rootNodeToken,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require=${JSON.stringify(path.join(APP, 'feishu-code-preload.cjs'))}`,
    },
  });
}

function filesBelow(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Symlinks are not allowed in exported content.');
    return entry.isDirectory() ? filesBelow(full) : [full];
  }).sort();
}

try {
  fs.mkdirSync(articles, { recursive: true });
  let docs = [];
  let navigation = [];
  let scope;
  let transaction;
  const force = process.argv.includes('--force-full') || process.env.FEISHU_FORCE_FULL === '1';
  let homeTitle = SITE_NAME;
  let homeDescription = '';
  {
    const required = ['FEISHU_APP_ID', 'FEISHU_APP_SECRET', 'FEISHU_SPACE_ID'];
    const missing = required.filter(key => !process.env[key]?.trim());
    if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')}`);
    scope = resolvePublicationScope(process.env);
    transaction = startCache(APP, work, ROOT, scope, force);
    console.log('Exporting the configured Feishu knowledge base.');
    exportFeishu(exported, scope.rootNodeToken, transaction.cache);
    if (scope.homeNodeToken) {
      const homeExport = path.join(work, 'home-export');
      exportFeishu(homeExport, scope.homeNodeToken, transaction.cache);
      fs.cpSync(path.join(homeExport, 'docs'), path.join(exported, 'docs'), { recursive: true });
    }
    const counts = await completeExport(exported, scope, { ...process.env, FEISHU_SHEET_MARKER: sheetMarker }, transaction.cache);
    homeTitle = counts.spaceName;
    homeDescription = counts.spaceDescription;
    console.log(`Prepared ${counts.documents} documents, ${counts.spreadsheets} spreadsheets and ${counts.files} files (${counts.pdfs} PDFs).`);
    ({ pages: docs, navigation } = normalizeExport(exported, source));
    // This generated input is hashed alongside the articles, so a rename alone rebuilds the site.
    fs.writeFileSync(path.join(source, '.vitepress', 'space-name.json'), JSON.stringify(counts.spaceName));
  }

  const content = homepageDirectory(navigation, scope.homeNodeToken);
  const homepage = homepageMarkdown(homeTitle, content, homeDescription);
  const hash = createHash('sha256').update(SITE.origin).update(homepage);
  for (const file of filesBelow(source)) {
    hash.update(path.relative(source, file)).update('\0').update(fs.readFileSync(file));
  }
  for (const file of filesBelow(path.join(APP, 'template'))) {
    hash.update(path.relative(APP, file)).update('\0').update(fs.readFileSync(file));
  }
  hash.update(fs.readFileSync(fileURLToPath(import.meta.url)));
  hash.update(fs.readFileSync(path.join(APP, 'normalize-export.mjs')));
  hash.update(fs.readFileSync(path.join(APP, 'feishu-source.mjs')));
  hash.update(fs.readFileSync(path.join(APP, 'spreadsheet-styles.mjs')));
  hash.update(fs.readFileSync(path.join(APP, 'feishu-code-preload.cjs')));
  hash.update(JSON.stringify({ scope, spaceId: process.env.FEISHU_SPACE_ID, siteName: SITE_NAME }));
  hash.update(JSON.stringify(navigation));
  const digest = hash.digest('hex');
  const state = transaction?.state;
  const current = path.join(ROOT, 'current');
  if (!force && state?.digest === digest && fs.existsSync(path.join(current, 'index.html')) &&
      state.release === fs.realpathSync(current)) {
    transaction.commit(digest, docs.length, state.release, false);
    console.log(`No content changes (${docs.length} documents).`);
  } else {
    fs.cpSync(path.join(APP, 'template'), source, { recursive: true });
    fs.writeFileSync(path.join(source, '.vitepress', 'sidebar.json'), JSON.stringify(navigation));
    fs.writeFileSync(path.join(source, 'index.md'), homepage);
    const publicDir = path.join(source, 'public');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.writeFileSync(path.join(publicDir, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE.origin}/sitemap.xml\n`);
    console.log(`Building ${docs.length} documents as static HTML.`);
    run(path.join(APP, 'node_modules', '.bin', 'vitepress'), ['build', source, '--outDir', release], {
      env: { ...process.env, SITE_URL: SITE.origin },
    });
    for (const name of ['index.html', '404.html', 'sitemap.xml', 'robots.txt']) {
      if (!fs.statSync(path.join(release, name)).isFile()) throw new Error(`Missing output: ${name}`);
    }
    const html = fs.readFileSync(path.join(release, 'index.html'), 'utf8');
    if (!html.includes('<main') || !hasHomepageTitle(html, homeTitle)) throw new Error('Static homepage title verification failed.');
    for (const doc of docs) {
      if (!fs.statSync(path.join(release, doc.link)).isFile()) throw new Error('Missing article HTML.');
    }
    activateRelease(current, release, transaction, digest, docs.length);
    console.log(`Published ${SITE.origin}/ (${docs.length} documents).`);
    // Only remove older release directories inside the dedicated release root.
    const releases = fs.readdirSync(path.join(ROOT, 'releases')).filter(name => /^release-\d+$/.test(name)).sort().reverse();
    for (const name of releases.slice(3)) {
      const target = path.join(ROOT, 'releases', name);
      if (target !== fs.realpathSync(path.join(ROOT, 'current'))) fs.rmSync(target, { recursive: true });
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
