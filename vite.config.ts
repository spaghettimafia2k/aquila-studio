import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Content-Security-Policy for the built app only (the dev server needs inline
// scripts for React Refresh / HMR). GitHub Pages cannot send headers, so it ships
// as a <meta>; frame-ancestors / report-uri are not honoured in a meta CSP.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  'frame-src https://www.youtube-nocookie.com',
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function cspMeta(): Plugin {
  return {
    name: 'aquila-csp-meta',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`;
        // Right after <meta charset> so it applies before any other resource.
        const out = html.replace(/(<meta charset="[^"]*"\s*\/?>)/i, `$1\n    ${meta}`);
        if (out === html) throw new Error('aquila-csp-meta: <meta charset> not found in index.html');
        return out;
      },
    },
  };
}

// BASE_PATH is set by the GitHub Pages workflow (e.g. "/aquila-studio/").
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  build: {
    // Never inline assets as data: URIs (fonts must satisfy font-src 'self').
    assetsInlineLimit: 0,
  },
  plugins: [
    react(),
    cspMeta(),
    VitePWA({
      // 'prompt': a new deploy waits until the user clicks Reload in <UpdateToast/>,
      // so open sessions keep working instead of losing old hashed worklet chunks.
      registerType: 'prompt',
      // Registration happens in src/pwa/UpdateToast.tsx via virtual:pwa-register/react;
      // nothing (inline or external) is injected into index.html.
      injectRegister: false,
      // public/ icons are already matched by globPatterns; avoid duplicate precache entries.
      includeManifestIcons: false,
      manifest: {
        name: 'Aquila Studio',
        short_name: 'Aquila',
        description: 'Browser music studio: import a beat, record vocals, export WAV.',
        theme_color: '#3b8eea',
        background_color: '#3b8eea',
        display: 'standalone',
        orientation: 'any',
        // Relative so the app works under a GitHub Pages subpath.
        start_url: './',
        scope: './',
        categories: ['music', 'entertainment', 'productivity'],
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        // App shell + all bundled JS (incl. AudioWorklet `?worker&url` chunks) + wasm,
        // self-hosted woff2 fonts and icons.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,wasm,woff,woff2}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
      devOptions: { enabled: false },
    }),
  ],
});
