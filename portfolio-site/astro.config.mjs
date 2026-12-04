import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://leomabuku.me',
  integrations: [sitemap({ filter: page => !/\/(?:studio|offline)(?:\/|$)|\/404(?:\/|\.html|$)/.test(new URL(page).pathname) })],
  vite: { optimizeDeps: { include: ['axe-core'] } },
  server: { host: '0.0.0.0', allowedHosts: ['terminal.local', '.e2b.app', '.vercel.app'] },
  output: 'static'
});
