import DefaultTheme from 'vitepress/theme';
import { h, onMounted } from 'vue';
import { onContentUpdated } from 'vitepress';
import { observePdfPreviews } from './pdf-previews.mjs';
import { installCodeCopy } from './code-copy.mjs';
import WidePageToggle from './WidePageToggle.vue';
import './style.css';
export default {
  extends: DefaultTheme,
  setup() {
    onContentUpdated(observePdfPreviews);
    onMounted(() => window.dispatchEvent(new Event('feishu:search-ready')));
  },
  Layout: () => h(DefaultTheme.Layout, null, {
    'nav-bar-content-after': () => h(WidePageToggle),
  }),
  enhanceApp() {
    if (!import.meta.env.SSR) installCodeCopy(document);
  },
};
