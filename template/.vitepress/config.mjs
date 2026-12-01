import { defineConfig } from 'vitepress';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createShareHead, ICON_VERSION, SITE_NAME } from './share-metadata.mjs';
import { preserveCodeWhitespace } from './code-whitespace.mjs';
import { installFeishuLinks } from './feishu-links.mjs';
import { docsMiniSearch } from './search-tokens.mjs';
import { writePdfJsViewer } from './pdfjs-viewer.mjs';

const docs = JSON.parse(fs.readFileSync(new URL('./sidebar.json', import.meta.url), 'utf8'));
const links = JSON.parse(fs.readFileSync(new URL('./feishu-links.json', import.meta.url), 'utf8'));
const origin = new URL(process.env.SITE_URL || 'http://localhost:4173').origin;

function escapeLabel(text) {
  return text.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

const spaceNameFile = new URL('./space-name.json', import.meta.url);
const navTitle = fs.existsSync(spaceNameFile)
  ? JSON.parse(fs.readFileSync(spaceNameFile, 'utf8'))
  : SITE_NAME; // Offline preview

function sidebarItems(items) {
  return items.map(item => {
    const label = escapeLabel(String(item.text || ''));
    const entry = { ...item, text: `<span class="sidebar-label" title="${label}">${label}</span>` };
    if (item.items?.length) {
      entry.items = sidebarItems(item.items);
      entry.collapsed = true;
    }
    return entry;
  });
}

// Keep the knowledge base homepage beside its categories in the navigation.
let navigation = docs;
if (docs.length === 1 && docs[0].items?.length) {
  const { items, ...homepage } = docs[0];
  navigation = [homepage, ...items];
}

export default defineConfig({
  lang: 'zh-CN',
  title: SITE_NAME,
  description: '公开指南、使用说明与常见问题。',
  cleanUrls: false,
  async buildEnd({ outDir }) {
    if (Object.values(links.assets).some(url => /\.pdf$/i.test(url))) await writePdfJsViewer(outDir);
  },
  vite: {
    resolve: {
      alias: { '../composables/outline': fileURLToPath(new URL('./outline.mjs', import.meta.url)) },
    },
  },
  markdown: {
    config(md) {
      preserveCodeWhitespace(md);
      installFeishuLinks(md, links);
    },
  },
  lastUpdated: false,
  sitemap: { hostname: origin },
  head: [
    ...(docs.length ? [['script', { id: 'feishu-search-entry' }, fs.readFileSync(new URL('./search-entry.js', import.meta.url), 'utf8')]] : []),
    ['meta', { name: 'theme-color', content: '#1456f0' }],
    ['link', { rel: 'icon', type: 'image/x-icon', href: `/favicon.ico?v=${ICON_VERSION}` }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '32x32', href: `/favicon-32.png?v=${ICON_VERSION}` }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: `/apple-touch-icon.png?v=${ICON_VERSION}` }],
  ],
  transformPageData({ relativePath, frontmatter }) {
    // VitePress parses frontmatter titles as Markdown. A Wiki name is plain text.
    if (relativePath === 'index.md' && frontmatter.titleTemplate === false) {
      return { title: frontmatter.title };
    }
  },
  transformHead({ pageData }) {
    return createShareHead(pageData, origin);
  },
  themeConfig: {
    siteTitle: escapeLabel(navTitle),
    nav: [{ text: '首页', link: '/' }],
    sidebar: navigation.length ? [{ items: sidebarItems(navigation) }] : [],
    search: docs.length ? {
      provider: 'local',
      options: {
        detailedView: true,
        miniSearch: docsMiniSearch,
        translations: { button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' } },
      },
    } : undefined,
    outline: { label: '本页目录', level: [1, 3] },
    docFooter: { prev: '上一篇', next: '下一篇' },
    returnToTopLabel: '返回顶部',
    sidebarMenuLabel: '目录',
    darkModeSwitchLabel: '外观',
    footer: { message: '知识，随时可读。' },
  },
});
