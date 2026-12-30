import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

// Shown on Status, so a screenshot tells which build a phone runs.
function buildId(): string {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'onbekend'; } })();
  return `${sha} (${new Date().toISOString().slice(0, 10)})`;
}

// `npm run preview` / `npm run dev` send the same security headers as Vercel, so the CSP is tested locally too.
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
const headers: Record<string, string> = {};
for (const h of vercel.headers) if (h.source === '/((?!proef-inbox).*)') for (const x of h.headers) headers[x.key] = x.value;

export default defineConfig({
  base: '/',
  define: { __BUILD__: JSON.stringify(buildId()) },
  preview: { headers },
  // Never inline assets as data: URLs; the CSP (font-src 'self') would block the inlined font.
  build: { assetsInlineLimit: 0 },
  plugins: [
    react(),
    // Generates /sw.js (Workbox) that precaches the whole built app shell, JS bundle and font included,
    // so the app starts offline. Only build output is precached; Drive content lives in IndexedDB and
    // there is deliberately no runtime caching rule, so nothing from Drive ever enters the Cache API.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script', // external /registerSW.js, allowed by the CSP (script-src 'self')
      manifest: false, // we keep public/manifest.webmanifest
      workbox: {
        cacheId: 'vault', // cache names start with "vault-", which logout and sw cleanup rely on
        globPatterns: ['**/*.{js,css,html,woff2,svg,png,webmanifest}'],
        globIgnores: ['icons/**', 'proef-*'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/privacy/, /^\/proef-/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        importScripts: ['sw-cleanup.js'],
      },
    }),
  ],
});
