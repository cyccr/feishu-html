import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { completeExport, resolvePublicationScope } from './feishu-source.mjs';
import { normalizeExport } from './normalize-export.mjs';

test('missing scope cannot accidentally expand a selected subtree to the whole knowledge base', () => {
  assert.throws(() => resolvePublicationScope({}), /ROOT_NODE_TOKEN/);
  assert.deepEqual(resolvePublicationScope({ ROOT_NODE_TOKEN: 'chosen-node' }), { mode: 'subtree', rootNodeToken: 'chosen-node' });
});

test('explicit whole-space publication overrides a stale previous root and rejects unknown modes', () => {
  assert.deepEqual(resolvePublicationScope({ PUBLISH_SCOPE: 'space', ROOT_NODE_TOKEN: 'old-empty-page' }), { mode: 'space', rootNodeToken: '' });
  assert.throws(() => resolvePublicationScope({ PUBLISH_SCOPE: 'all' }), /PUBLISH_SCOPE/);
});

test('a separate space homepage is explicit and cannot change subtree publication', () => {
  assert.deepEqual(resolvePublicationScope({ PUBLISH_SCOPE: 'space', SPACE_HOME_NODE_TOKEN: ' home ' }), {
    mode: 'space', rootNodeToken: '', homeNodeToken: 'home',
  });
  assert.deepEqual(resolvePublicationScope({ ROOT_NODE_TOKEN: 'selected', SPACE_HOME_NODE_TOKEN: 'home' }), {
    mode: 'subtree', rootNodeToken: 'selected',
  });
});

function spaceFixture(t, homeSpace = 'space', metadata = { name: 'SDK 知识库' }, articleFields = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-space-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const exported = path.join(root, 'export');
  fs.mkdirSync(path.join(exported, 'docs'), { recursive: true });
  for (const name of ['home', 'category', 'article']) {
    fs.writeFileSync(path.join(exported, 'docs', name + '.md'), `# ${name}\n\n${name} content`);
  }
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/tenant_access_token/internal')) {
      return Response.json({ code: 0, tenant_access_token: 'test-token' });
    }
    let data;
    if (url.pathname === '/open-apis/wiki/v2/spaces/space') {
      data = { space: metadata };
    } else if (url.pathname.endsWith('/get_node')) {
      data = { node: { node_token: 'home', title: '知识库首页', obj_type: 'docx', space_id: homeSpace, has_child: false } };
    } else {
      const category = { node_token: 'category', title: '分类', obj_type: 'docx', has_child: true };
      const article = { node_token: 'article', title: '下级文章', obj_type: 'docx', has_child: false, ...articleFields };
      data = { items: url.searchParams.get('parent_node_token') === 'category' ? [article] : [category] };
    }
    return Response.json({ code: 0, data });
  });
  return { root, exported, environment: { FEISHU_SPACE_ID: 'space', SITE_URL: 'https://example.com' } };
}

test('a space homepage with has_child false still publishes the complete directory and descendants', async t => {
  const { root, exported, environment } = spaceFixture(t);
  const counts = await completeExport(exported, { mode: 'space', rootNodeToken: '', homeNodeToken: 'home' }, environment);
  assert.equal(counts.documents, 3);
  assert.equal(counts.spaceName, 'SDK 知识库');
  assert.equal(counts.spaceDescription, '');
  const tree = JSON.parse(fs.readFileSync(path.join(exported, 'docs.json'), 'utf8'));
  assert.equal(tree[0].node_token, 'home');
  assert.equal(tree[0].children[0].node_token, 'category');
  assert.equal(tree[0].children[0].children[0].node_token, 'article');
  assert.doesNotMatch(fs.readFileSync(path.join(exported, 'docs', 'home.md'), 'utf8'), /## 下级文档|\/articles\/category\.html/);
  const result = normalizeExport(exported, path.join(root, 'source'));
  assert.deepEqual(result.pages.map(page => page.link), ['/articles/home.html', '/articles/category.html', '/articles/article.html']);
});

test('a homepage from a different space cannot be added to a whole-space export', async t => {
  const { exported, environment } = spaceFixture(t, 'another-space');
  await assert.rejects(completeExport(exported, { mode: 'space', rootNodeToken: '', homeNodeToken: 'home' }, environment), /homepage belongs to a different knowledge base/);
  assert.equal(fs.existsSync(path.join(exported, 'docs.json')), false);
});

test('authored subpage lists use the latest directory data, stay in place and appear once', async t => {
  const require = createRequire(import.meta.url);
  const exp = createRequire(require.resolve('feishu-pages'));
  const { MarkdownRenderer } = exp('feishu-docx/dist/markdown_renderer');
  const { JSDOM } = exp('jsdom');
  require('./feishu-code-preload.cjs');
  const marker = 'feishu-embedded-sheet-test-run';
  const previous = process.env.FEISHU_SHEET_MARKER;
  process.env.FEISHU_SHEET_MARKER = marker;
  t.after(() => {
    if (previous === undefined) delete process.env.FEISHU_SHEET_MARKER;
    else process.env.FEISHU_SHEET_MARKER = previous;
  });
  const renderList = ref => new MarkdownRenderer({ document: {}, blocks: [] }).parseBlock({
    block_type: 51, sub_page_list: { wiki_token: ref },
  }, 0);
  const slot = renderList('category');
  const example = '<!-- feishu-embedded-sheet-subpages:category -->';
  const articleFields = { title: '指南 & <芯片> {{x}}', obj_edit_time: '1795175336' };
  const { exported, environment } = spaceFixture(t, 'space', undefined, articleFields);
  const file = path.join(exported, 'docs/category.md');
  const original = '# 分类\n\n前文\n\n' + slot + '后文\n\n' + slot + '\n```html\n' + example + '\n```\n';
  const { createMarkdownRenderer, disposeMdItInstance } = await import('vitepress');
  t.after(disposeMdItInstance);
  const md = await createMarkdownRenderer(process.cwd(), {}, '/');
  async function publish(auto) {
    fs.writeFileSync(file, original);
    await completeExport(exported, { mode: 'space' }, { ...environment, FEISHU_SHEET_MARKER: marker, FEISHU_AUTO_CHILD_LINKS: auto });
    const markdown = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(markdown, /## 下级文档/);
    return new JSDOM(md.render(require('gray-matter')(markdown).content, {})).window.document;
  }
  const doc = await publish('1');
  assert.equal(doc.querySelectorAll('table.feishu-subpages').length, 1);
  const table = doc.querySelector('table.feishu-subpages');
  assert.deepEqual([...table.querySelectorAll('th')].map(el => el.textContent), ['名称']);
  assert.equal(table.previousElementSibling.textContent, '前文');
  assert.equal(table.nextElementSibling.textContent, '后文');
  assert.equal(table.querySelector('a').getAttribute('href'), '/articles/article.html');
  assert.equal(table.querySelector('a').textContent, articleFields.title);
  assert.equal(table.querySelector('tbody tr').cells.length, 1);
  assert.equal(table.querySelector('time'), null);
  assert.match(doc.querySelector('pre').textContent, /feishu-embedded-sheet-subpages:category/);
  articleFields.title = '更新后的名称';
  articleFields.obj_edit_time = '';
  const updated = await publish('0');
  assert.equal(updated.querySelector('tbody a').textContent, articleFields.title);
  assert.equal(updated.querySelector('tbody tr').cells.length, 1);
});

test('a subtree list cannot include out-of-scope pages and an empty reference defaults to its own page', async t => {
  const { exported, environment } = spaceFixture(t);
  const f = path.join(exported, 'docs/home.md');
  fs.writeFileSync(f, '# 首页\n\n<!-- feishu-embedded-sheet-subpages:category -->\n\n<!-- feishu-embedded-sheet-subpages: -->\n');
  await completeExport(exported, { mode: 'subtree', rootNodeToken: 'home' }, environment);
  const page = fs.readFileSync(f, 'utf8');
  assert.doesNotMatch(page, /\/articles\/|feishu-embedded-sheet-subpages/);
  assert.equal(page.match(/暂无可显示的子页面/g)?.length, 2);
});

test('a subtree picks up a space rename with an unchanged homepage', async t => {
  const metadata = { name: 'SDK 旧库名' };
  const { exported, environment } = spaceFixture(t, 'space', metadata);
  const scope = { mode: 'subtree', rootNodeToken: 'home' };
  assert.equal((await completeExport(exported, scope, environment)).spaceName, metadata.name);
  const article = fs.readFileSync(path.join(exported, 'docs', 'home.md'), 'utf8');
  metadata.description = '  SDK 开发资料  ';
  assert.equal((await completeExport(exported, scope, environment)).spaceDescription, 'SDK 开发资料');
  metadata.name = '研发 & <SDK>';
  assert.equal((await completeExport(exported, scope, environment)).spaceName, metadata.name);
  assert.equal(fs.readFileSync(path.join(exported, 'docs', 'home.md'), 'utf8'), article);
});

test('an empty knowledge space name aborts the export', async t => {
  const { exported, environment } = spaceFixture(t, 'space', { name: '  ' });
  await assert.rejects(completeExport(exported, { mode: 'space' }, environment), /Missing Feishu knowledge space name/);
  assert.equal(fs.existsSync(path.join(exported, 'docs.json')), false);
});
