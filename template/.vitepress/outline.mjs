import { getHeaders as getThemeHeaders } from 'vitepress/dist/client/theme-default/composables/outline.js';

export { resolveTitle, useActiveAnchor } from 'vitepress/dist/client/theme-default/composables/outline.js';

export function getHeaders(range) {
  const headers = getThemeHeaders(range);
  const first = headers[0];
  // The exporter writes the page title first. Authored H1s carry a Feishu
  // block anchor, even when their text is identical to the page title.
  if (first?.level === 1 &&
      first.element.matches('.vp-doc > h1:first-child, .vp-doc > div > h1:first-child') &&
      !first.element.querySelector('.feishu-block-anchor')) {
    return [...first.children, ...headers.slice(1)];
  }
  return headers;
}
