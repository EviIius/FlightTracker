import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/** The two pages: the live map and the Insights report. */
const pages = {
  main: fileURLToPath(new URL('./index.html', import.meta.url)),
  insights: fileURLToPath(new URL('./insights.html', import.meta.url)),
};

/**
 * Link previews (LinkedIn, Slack, iMessage) need absolute URLs, so the preview image is only
 * declared when the public URL is known at build time: SITE_URL=https://yourname.dev/flights
 */
function socialPreview(siteUrl = process.env.SITE_URL?.trim().replace(/\/$/, '')): Plugin {
  return {
    name: 'social-preview',
    transformIndexHtml: (_html, ctx) =>
      siteUrl
        ? [
            { tag: 'meta', attrs: { property: 'og:url', content: `${siteUrl}${ctx.path === '/index.html' ? '/' : ctx.path}` }, injectTo: 'head' },
            { tag: 'meta', attrs: { property: 'og:image', content: `${siteUrl}/social.png` }, injectTo: 'head' },
            { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' }, injectTo: 'head' },
            { tag: 'meta', attrs: { property: 'og:image:height', content: '630' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' }, injectTo: 'head' },
          ]
        : [],
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  // BASE_PATH lets the app live under a sub-path of a portfolio site, e.g. /flights/.
  base: process.env.BASE_PATH ?? '/',
  // The server bundle (vite build --ssr server/node.ts) must not copy the static data.
  publicDir: isSsrBuild ? false : 'public',
  plugins: [react(), socialPreview()],
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: true } },
  },
  preview: {
    proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: true } },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 1300,
    rolldownOptions: {
      ...(isSsrBuild ? {} : { input: pages }),
      output: {
        // Big, rarely-changing libraries get their own long-cached chunks.
        codeSplitting: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/](maplibre-gl|@maplibre)[\\/]/ },
            { name: 'deckgl', test: /node_modules[\\/](@deck\.gl|@luma\.gl|@math\.gl|@loaders\.gl|@probe\.gl)[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler|zustand|lucide-react)[\\/]/ },
          ],
        },
      },
    },
  },
}));
