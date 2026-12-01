import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createMarkdownRenderer, disposeMdItInstance } from 'vitepress';
import { normalizeExport } from './normalize-export.mjs';
import { installFeishuLinks } from './template/.vitepress/feishu-links.mjs';
import { preserveCodeWhitespace } from './template/.vitepress/code-whitespace.mjs';
import { installCodeCopy } from './template/.vitepress/theme/code-copy.mjs';

const require = createRequire(import.meta.url);
const exporter = createRequire(require.resolve('feishu-pages'));
const { MarkdownRenderer, BlockType, CodeLanguage } = exporter('feishu-docx');
const { JSDOM } = exporter('jsdom');
require('./feishu-code-preload.cjs');
const exporterUtils = exporter('./utils');

function run(content, style = {}) {
  return { elements: [{ text_run: { content, text_element_style: style } }] };
}

function linkBlock(id, label, url) {
  return { block_id: id, block_type: BlockType.Text, text: run(label, { link: { url }, bold: true }) };
}

function codeBlock(id, content, language) {
  return { block_id: id, block_type: BlockType.Code, code: { ...run(content), style: { language } } };
}

function page(id, blocks) {
  const root = { block_id: id, block_type: BlockType.Page, page: run('SDK'), children: blocks.map(b => b.block_id) };
  return new MarkdownRenderer({ document: { document_id: id }, blocks: [root, ...blocks] }).parse();
}

test('exporter links reach the exact source heading; code and assets survive the same export', async t => {
  t.after(disposeMdItInstance);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-section-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const docs = path.join(dir, 'docs');
  fs.mkdirSync(path.join(docs, 'assets'), { recursive: true });
  const suffix = '?from=guide&next=https://example.org/a%2Fb#hidSecond';
  const url = 'https://demo.feishu.cn/wiki/targetNode' + suffix;
  const external = 'https://example.org/wiki/targetNode' + suffix;
  const literal = '[HID](' + url + ')\n<img src="photoToken">\n[附件](fileToken)';
  const original = page('guideObj', [
    linkBlock('a', 'HID 参数', url),
    linkBlock('b', 'Docx', 'https://demo.larksuite.com/docx/targetObj' + suffix),
    linkBlock('c', '外部链接', external),
    codeBlock('sample', literal, CodeLanguage.Markdown),
    { block_id: 'photo', block_type: BlockType.Image, image: { token: 'photoToken' } },
    { block_id: 'file', block_type: BlockType.File, file: { token: 'fileToken', name: '手册 [A&B] _V1.2.pdf' } },
  ]);
  // Same calls as the CLI: first Wiki nodes, then successfully downloaded files.
  let source = exporterUtils.replaceLinks(original, 'targetNode', '/articles/targetNode');
  source = exporterUtils.replaceLinks(source, 'photoToken', '/assets/photoToken.png');
  source = exporterUtils.replaceLinks(source, 'fileToken', '/assets/fileToken.pdf');
  fs.writeFileSync(path.join(docs, 'guide.md'), source);
  const headings = ['hidFirst', 'hidSecond'].map(id => ({
    block_id: id, block_type: BlockType.Heading3, heading3: run('HID 参数'),
  }));
  fs.writeFileSync(path.join(docs, 'targetNode.md'), page('targetObj', headings));
  for (const file of ['photoToken.png', 'fileToken.pdf', 'boardToken-board.png', 'readmeToken.md']) {
    fs.writeFileSync(path.join(docs, 'assets', file), 'fixture');
  }
  fs.writeFileSync(path.join(dir, 'docs.json'), JSON.stringify([
    { title: '指南', node_token: 'guide', obj_token: 'guideObj', filename: 'guide.md' },
    { title: '目标', node_token: 'targetNode', obj_token: 'targetObj', filename: 'targetNode.md' },
  ]));
  const output = path.join(dir, 'site');
  normalizeExport(dir, output);
  const index = JSON.parse(fs.readFileSync(path.join(output, '.vitepress', 'feishu-links.json'), 'utf8'));
  const md = await createMarkdownRenderer(output, {
    config(md) { preserveCodeWhitespace(md); installFeishuLinks(md, index); },
  }, '/');
  const render = markdown => new JSDOM(md.render(markdown, { cleanUrls: false })).window.document;
  const guide = render(fs.readFileSync(path.join(output, 'articles', 'guide.md'), 'utf8'));
  const target = render(fs.readFileSync(path.join(output, 'articles', 'targetNode.md'), 'utf8'));
  const links = [...guide.querySelectorAll('p a')].map(a => a.getAttribute('href'));
  const expected = '/articles/targetNode.html' + suffix;
  assert.deepEqual(links.slice(0, 3), [expected, expected, external]);
  assert.equal(target.getElementById('hidSecond')?.closest('h3'), target.querySelectorAll('h3')[1]);
  assert.deepEqual([...target.querySelectorAll('h3')].map(h => h.id), ['hid-参数', 'hid-参数-1']);
  assert.doesNotMatch(target.querySelector('h3 .header-anchor').getAttribute('aria-label'), /<span/);
  assert.equal(guide.querySelector('pre code').textContent, literal);
  assert.equal(guide.querySelector('img').getAttribute('src'), '/assets/photoToken.png');
  assert.ok(links.includes('/assets/fileToken.pdf'));
  const attachment = guide.querySelector('a[href="/assets/fileToken.pdf"]');
  assert.equal(attachment.download, '手册 [A&B] _V1.2.pdf');
  assert.equal(attachment.textContent, attachment.download);

  const mixed = render([
    '<table><tr><td><a href="' + url + '">参数</a><code>&lt;img src="photoToken"&gt;</code></td></tr></table>',
    '`[HID](' + url + ')` [库外](https://demo.feishu.cn/wiki/other#keep)',
    '<img src="boardToken"/>',
    '[源文件](readmeToken)',
  ].join('\n\n'));
  assert.equal(mixed.querySelector('td a').getAttribute('href'), expected);
  assert.equal(mixed.querySelector('td code').textContent, '<img src="photoToken">');
  assert.equal(mixed.querySelector('p code').textContent, '[HID](' + url + ')');
  assert.equal(mixed.querySelector('p a').getAttribute('href'), 'https://demo.feishu.cn/wiki/other#keep');
  assert.equal(mixed.querySelector('img').getAttribute('src'), '/assets/boardToken-board.png');
  assert.equal(mixed.querySelector('a[download]').getAttribute('href'), '/assets/readmeToken.md');
});

test('only PDFs explicitly set to preview get a local lazy reader and separate open and download links', async t => {
  t.after(disposeMdItInstance);
  const groups = [
    ['inlinePdf', 2, '规格 [A&B] "{{芯片}}".PDF'],
    ['textPdf', 0, '文本.pdf'], ['cardPdf', 1, '卡片.pdf'],
    ['archive', 2, '固件.zip'], ['unknownMode', 99, '其他.pdf'],
    ['wrongMime', 2, '说明.pdf'], ['missing', 2, '缺少.pdf'],
  ];
  const blocks = groups.flatMap(([token, mode, name]) => [
    { block_id: 'v' + token, block_type: BlockType.View, view: { view_type: mode }, children: [token] },
    { block_id: token, parent_id: 'v' + token, block_type: BlockType.File, file: { token, name } },
  ]);
  const plain = { block_id: 'plain', block_type: BlockType.File, file: { token: 'plain', name: '独立附件.pdf' } };
  const renderer = new MarkdownRenderer({ document: { document_id: 'doc' }, blocks: [
    { block_id: 'doc', block_type: BlockType.Page, page: run('手册'), children: [...groups.map(([t]) => 'v' + t), 'plain'] },
    ...blocks, plain,
  ] });
  const markdown = renderer.parse();
  for (const [token] of groups) assert.equal(renderer.fileTokens[token].type, 'file');
  const assets = { inlinePdf: '/assets/inlinePdf.pdf', textPdf: '/assets/textPdf.pdf', cardPdf: '/assets/cardPdf.pdf',
    archive: '/assets/archive.zip', unknownMode: '/assets/unknownMode.pdf', wrongMime: '/assets/wrongMime.bin', plain: '/assets/plain.pdf' };
  const md = await createMarkdownRenderer(process.cwd(), { config(md) {
    installFeishuLinks(md, { documents: {}, assets });
  } }, '/');
  const doc = new JSDOM(md.render(markdown, { cleanUrls: false })).window.document;
  const readers = doc.querySelectorAll('iframe');
  assert.equal(readers.length, 1);
  assert.equal(readers[0].getAttribute('src'), null);
  const readerUrl = readers[0].getAttribute('data-pdfjs-src');
  const reader = new URL(readerUrl, 'https://docs.example.org');
  assert.equal(reader.origin, 'https://docs.example.org');
  assert.match(reader.pathname, /^\/pdfjs\/[^/]+\/web\/viewer\.html$/);
  assert.equal(reader.searchParams.get('file'), assets.inlinePdf);
  assert.equal(reader.hash, '#zoom=page-width');
  assert.equal(readers[0].getAttribute('loading'), 'lazy');
  assert.ok(readers[0].title.includes(groups[0][2]));
  const caption = readers[0].closest('figure').querySelector('figcaption');
  assert.equal(caption.querySelector('a[target="_blank"]').getAttribute('href'), readerUrl);
  assert.match(caption.querySelector('a[target="_blank"]').rel, /noopener/);
  assert.equal(caption.querySelector('a[download]').getAttribute('download'), groups[0][2]);
  for (const url of Object.values(assets)) assert.ok(doc.querySelector(`a[download][href="${url}"]`), url);
  assert.ok(doc.body.textContent.includes('缺少.pdf'));
  assert.equal(doc.querySelector('[data-feishu-pdf-preview]'), null);
  assert.equal(doc.querySelector('a[href="missing"]'), null);
  const literal = '<div data-feishu-pdf-preview="inlinePdf">example.pdf</div>';
  const nested = new JSDOM(md.render('<table><tr><td>' + literal + '</td></tr></table>')).window.document;
  assert.equal(nested.querySelector('td iframe')?.getAttribute('data-pdfjs-src'), readerUrl);
  const external = new JSDOM(md.render('<iframe src="https://example.org/embed"></iframe>')).window.document;
  assert.equal(external.querySelector('iframe')?.getAttribute('src'), 'https://example.org/embed');
  const code = new JSDOM(md.render('```html\n' + literal + '\n```')).window.document;
  assert.equal(code.querySelector('iframe'), null);
  assert.equal(code.querySelector('pre code').textContent, literal);
});

test('readers start near the viewport and pending frames are replaced on navigation', async t => {
  const { observePdfPreviews } = await import('./template/.vitepress/theme/pdf-previews.mjs');
  const dom = new JSDOM('<main><div class="vp-doc"><iframe data-pdfjs-src="/one"></iframe><iframe data-pdfjs-src="/two"></iframe></div></main><aside><iframe data-pdfjs-src="/other"></iframe></aside>');
  const doc = dom.window.document;
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  t.after(() => {
    for (const [key, value] of [['window', oldWindow], ['document', oldDocument]]) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
    dom.window.close();
  });
  const observers = [];
  dom.window.IntersectionObserver = class {
    constructor(notify) { this.notify = notify; this.frames = new Set(); observers.push(this); }
    observe(frame) { this.frames.add(frame); }
    unobserve(frame) { this.frames.delete(frame); }
    disconnect() { this.frames.clear(); }
  };
  const [first, second, unrelated] = doc.querySelectorAll('iframe');
  observePdfPreviews();
  const initial = observers[0];
  assert.deepEqual([...initial.frames], [first, second]);
  initial.notify([{ target: second, isIntersecting: false }, { target: first, isIntersecting: true }], initial);
  assert.equal(first.getAttribute('src'), '/one');
  assert.equal(second.getAttribute('src'), null);
  observePdfPreviews();
  assert.equal(initial.frames.size, 0);
  assert.deepEqual([...observers[1].frames], [second]);
  dom.window.IntersectionObserver = undefined;
  observePdfPreviews();
  assert.equal(second.getAttribute('src'), '/two');
  assert.equal(unrelated.getAttribute('src'), null);
});

test('page outlines promote the title’s children and retain authored H1 groups and anchor IDs', async t => {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: false, appType: 'custom', logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    ssr: { noExternal: ['vitepress'] },
  });
  t.after(() => vite.close());
  const { getHeaders } = await vite.ssrLoadModule('/template/.vitepress/outline.mjs');
  const { document } = new JSDOM('<div class="VPDoc"><main><div class="vp-doc"><div></div></div></main></div></div>').window;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor);
    else delete globalThis.document;
    document.defaultView.close();
  });
  const body = document.querySelector('.vp-doc > div');
  const outline = { level: [1, 3] };
  body.innerHTML = '<h1 id="page">示例</h1><h2 id="intro">简介</h2><h3 id="start">准备</h3>' +
    '<h1 id="group">示例<span class="feishu-block-anchor" id="source1"></span></h1>' +
    '<h2 id="debug">打印</h2><h3 id="chip">芯片</h3><h4 id="deep">详情</h4><h3 id=""></h3>';
  const headers = getHeaders(outline);
  assert.deepEqual(headers.map(h => h.link), ['#intro', '#group']);
  assert.deepEqual(headers[0].children.map(h => h.link), ['#start']);
  assert.equal(headers[1].title, '示例');
  const debug = headers[1].children[0];
  assert.equal(debug.link, '#debug');
  assert.deepEqual(debug.children.map(h => h.link), ['#chip']);
  assert.deepEqual(debug.children[0].children, []);
  assert.ok(document.getElementById('page'));
  assert.ok(document.getElementById('source1'));
  body.firstElementChild.remove();
  assert.deepEqual(getHeaders(outline).map(h => h.link), ['#intro', '#group']);
  body.innerHTML = '<h1 id="authored">第一节<span class="feishu-block-anchor" id="block"></span></h1>';
  assert.deepEqual(getHeaders(outline).map(h => h.link), ['#authored']);
  body.innerHTML = '<h1 id="page">仅标题</h1>';
  assert.deepEqual(getHeaders(outline), []);
});

test('clicking Copy keeps literal Shell, C/C++, Makefile and Markdown source', async t => {
  const slash = String.fromCharCode(92);
  const examples = [
    [CodeLanguage.Bash, '  $ printf ok ' + slash + '\n>   tail  \n\n'],
    [CodeLanguage.C, '#define ADD(x) ' + slash + '\n\t((x) + 1)'],
    [CodeLanguage.CPlusPlus, '#define TWICE(x) ' + slash + '\n    ((x) * 2)'],
    [CodeLanguage.Makefile, 'build:\n\tcc main.c -o main'],
    [CodeLanguage.C, 'int enabled = 1; // [!code ++]\n'],
    [CodeLanguage.Markdown, '```\n[HID](https://demo.feishu.cn/wiki/targetNode#hidSecond)\n```'],
  ];
  const md = await createMarkdownRenderer(process.cwd(), { config: preserveCodeWhitespace }, '/');
  const blocks = examples.map(([language, source], i) => codeBlock('c' + i, source, language));
  const dom = new JSDOM(md.render(page('samples', blocks), {}));
  t.after(() => dom.window.close());
  const { document, navigator } = dom.window;
  const clipboard = [];
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => clipboard.push(value) } });
  installCodeCopy(document);
  let defaultClicks = 0;
  dom.window.addEventListener('click', () => defaultClicks++);
  for (const [i, button] of [...document.querySelectorAll('button.copy')].entries()) {
    assert.equal(button.parentElement.querySelector('pre code').textContent, examples[i][1]);
    button.click();
    await Promise.resolve();
    assert.ok(button.classList.contains('copied'));
  }
  assert.deepEqual(clipboard, examples.map(([, source]) => source));
  assert.equal(defaultClicks, 0);
});
