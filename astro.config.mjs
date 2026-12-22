// @ts-check
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://hilbar.llc',
  integrations: [sitemap({ filter: (page) => !page.includes('/thank-you') })],
});
