import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { installIncrementalExport } from './incremental-export.cjs';
import { SyncCache, startCache, activateRelease } from './sync-cache.cjs';
import { completeExport } from './feishu-source.mjs';
import { normalizeExport } from './normalize-export.mjs';

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-incremental-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('publication commits a cache generation only on success and scopes it to the source and settings', t => {
  const root = temp(t);
  for (const name of ['package-lock.json', 'sync-cache.cjs', 'incremental-export.cjs',
    'feishu-source.mjs', 'spreadsheet-styles.mjs', 'feishu-code-preload.cjs']) {
    fs.copyFileSync(fileURLToPath(new URL(name, import.meta.url)), path.join(root, name));
  }
  const start = (force = false, styles = '1') => startCache(root, fs.mkdtempSync(path.join(root, 'run-')),
    root, { mode: 'space' }, force, { FEISHU_SPACE_ID: 's', FEISHU_SHEET_STYLES: styles });
  fs.writeFileSync(path.join(root, '.state.json'), JSON.stringify({ digest: 'pre-cache' }));
  const first = start();
  first.cache.put(['source'], 'good');
  first.commit('first', 4, '/release-a', true);
  const failed = start();
  assert.equal(failed.cache.get(['source']), 'good');
  failed.cache.put(['source'], 'unpublished');
  const retry = start();
  assert.equal(retry.cache.get(['source']), 'good');
  assert.equal(start(true).cache.get(['source']), undefined);
  assert.equal(start(false, '0').cache.get(['source']), undefined);
  const generations = () => fs.readdirSync(root).filter(name => name.startsWith('sync-cache-')).sort();
  const initial = generations();
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(to) === '.sync-cache.json') throw Error('manifest write failed');
    return rename(from, to);
  });
  assert.throws(() => failed.commit('failed', 5, '/release-b', true), /manifest write failed/);
  fault.mock.restore();
  assert.deepEqual(generations(), initial);
  assert.equal(start().state.digest, 'first');
  retry.commit('first', 4, '/release-a', false);
  const next = start();
  assert.equal(next.state.publishedAt, retry.state.publishedAt);
  const generation = path.join(root, next.state.cacheGeneration);
  const [entry] = fs.readdirSync(generation);
  fs.writeFileSync(path.join(generation, entry), 'partial bytes');
  assert.equal(next.cache.get(['source']), undefined);
});

test('document revision controls raw blocks and uploaded assets, while boards stay live', async t => {
  const dir = temp(t);
  const assets = path.join(dir, 'published');
  fs.mkdirSync(assets);
  let rev = 1;
  let changeDuringRead = false;
  let metadataAllowed = true;
  let reads = 0;
  let downloads = 0;
  let previous;
  async function sync(bodyOnly = false) {
    const cache = new SyncCache(fs.mkdtempSync(path.join(dir, 'stage-')), previous);
    const api = {
      async feishuFetch() {
        if (!metadataAllowed) throw Error('Metadata unavailable');
        return { document: { revision_id: rev } };
      },
      async feishuFetchWithIterator() {
        reads++;
        const data = [{ text: 'body-' + rev }, { table_cell: 'cell-' + rev }, { file: 'file-' + rev }];
        if (changeDuringRead) rev++;
        return data;
      },
      async feishuDownload(token, destination) {
        downloads++;
        fs.writeFileSync(destination + '.bin', token + rev);
        return destination + '.bin';
      },
    };
    const docs = { async fetchDocBody(doc) {
      const blocks = await api.feishuFetchWithIterator('GET', '/open-apis/docx/v1/documents/' + doc.obj_token + '/blocks',
        { document_revision_id: -1 });
      return { blocks, fileTokens: { photo: { type: 'image' }, attachment: { type: 'file' }, whiteboard: { type: 'board' } } };
    } };
    installIncrementalExport(api, docs, cache, assets);
    const { blocks, fileTokens } = await docs.fetchDocBody({ obj_token: 'doc' });
    if (!bodyOnly) {
      for (const [token, { type }] of Object.entries(fileTokens)) {
        const file = await api.feishuDownload(token, path.join(dir, token), type, false);
        fs.copyFileSync(file, path.join(assets, path.basename(file)));
      }
    }
    previous = cache.staging;
    return blocks;
  }
  const initial = await sync();
  assert.deepEqual([reads, downloads], [1, 3]);
  assert.deepEqual(await sync(), initial);
  assert.deepEqual([reads, downloads], [1, 4]);
  fs.writeFileSync(path.join(assets, 'attachment.bin'), 'corrupt');
  await sync();
  assert.deepEqual([reads, downloads], [1, 6]);
  rev++;
  assert.notDeepEqual(await sync(), initial);
  assert.deepEqual([reads, downloads], [2, 9]);
  rev++;
  changeDuringRead = true;
  await assert.rejects(sync(), /changed during export/);
  changeDuringRead = false;
  metadataAllowed = false;
  await sync(); await sync();
  assert.deepEqual([reads, downloads], [5, 15]);
});

test('an unsuccessful cache commit restores the previously active release', t => {
  const root = temp(t);
  const old = path.join(root, 'old');
  const fresh = path.join(root, 'new');
  const current = path.join(root, 'current');
  fs.mkdirSync(old);
  fs.mkdirSync(fresh);
  try { fs.symlinkSync(old, current, 'dir'); }
  catch (error) {
    if (error.code !== 'EPERM') throw error;
    return t.skip('Creating directory symlinks requires OS permission.');
  }
  const failing = { commit() { throw Error('simulated state write failure'); } };
  assert.throws(() => activateRelease(current, fresh, failing, 'digest', 2), /simulated state/);
  assert.equal(fs.realpathSync(current), fs.realpathSync(old));
});

test('renames, moves, additions and deletions rebuild the directory even when article bodies are reused', async t => {
  const root = temp(t);
  let moved = false;
  const node = (key, title, children = false) => ({
    node_token: key, obj_token: key, obj_type: 'docx', title, has_child: children,
  });
  t.mock.method(globalThis, 'fetch', async input => {
    const u = new URL(input);
    if (u.pathname.endsWith('/internal')) return Response.json({ code: 0, tenant_access_token: 'test' });
    if (u.pathname.endsWith('/nodes')) {
      const parent = u.searchParams.get('parent_node_token');
      const roots = [node('first', moved ? '新分类' : '原分类', !moved), node('second', '其他', moved)];
      const children = moved ? [node('article', '指南'), node('added', '新增')] : [node('article', '指南'), node('old', '移除')];
      return Response.json({ code: 0, data: { items: parent ? children : roots } });
    }
    return Response.json({ code: 0, data: { space: { name: '知识库', description: moved ? '新简介' : '原简介' } } });
  });
  async function exportTree() {
    const run = fs.mkdtempSync(path.join(root, 'export-'));
    const docs = path.join(run, 'docs');
    const src = path.join(run, 'source');
    fs.mkdirSync(docs);
    for (const token of ['first', 'second', 'article', moved ? 'added' : 'old']) {
      fs.writeFileSync(path.join(docs, token + '.md'), '# 正文\n\n内容\n');
    }
    const counts = await completeExport(run, { mode: 'space' }, { FEISHU_SPACE_ID: 'space' });
    const { navigation } = normalizeExport(run, src);
    return { counts, navigation, src };
  }
  const before = await exportTree();
  assert.equal(before.navigation[0].items[0].link, '/articles/article.html');
  moved = true;
  const after = await exportTree();
  assert.equal(after.counts.spaceDescription, '新简介');
  assert.equal(after.navigation[0].text, '新分类');
  assert.equal(after.navigation[0].items, undefined);
  assert.deepEqual(after.navigation[1].items.map(item => item.link), ['/articles/article.html', '/articles/added.html']);
  const links = JSON.parse(fs.readFileSync(path.join(after.src, '.vitepress/feishu-links.json')));
  assert.equal(links.documents.old, undefined);
  assert.equal(fs.existsSync(path.join(after.src, 'articles/old.md')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(after.src, 'articles/second.md'), 'utf8'), /## 下级文档|\/articles\/added\.html/);
});
