import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The page's Content-Security-Policy (in index.html) is the built app's. The dev server needs two things more: its
 * live reload talks over a WebSocket on its own port, and React's live reload adds a small script to the page itself.
 * This adds those to the policy, only while `npm run dev` is serving the page.
 */
function devContentSecurityPolicy(): Plugin {
  return {
    name: 'bobgpt-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      const meta = /(http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/;
      if (!meta.test(html)) throw new Error('index.html has no Content-Security-Policy to adjust for the dev server.');
      return html.replace(meta, (_, before: string, policy: string, after: string) => {
        const loosened = policy
          .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          .replace(/connect-src ([^;]*)/, (_, sources: string) => {
            // The built policy already allows local WebSockets; only add what the dev server needs if it's missing.
            const present = new Set(sources.trim().split(/\s+/));
            const missing = ['ws://localhost:*', 'ws://127.0.0.1:*'].filter((source) => !present.has(source));
            return `connect-src ${sources}${missing.length ? ` ${missing.join(' ')}` : ''}`;
          });
        return before + loosened + after;
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devContentSecurityPolicy()],
  server: { port: 5173 },
  // The built app is served on the same address as the dev server, so saved chats (kept per address by the browser) are
  // the same in both. BOBGPT_PORT only exists so the launcher can be tested without disturbing a running dev server.
  preview: { port: Number(process.env.BOBGPT_PORT) || 5173, strictPort: true },
  resolve: {
    alias: {
      // The LM Studio SDK expects Node's `process`; give the browser a small stand-in.
      process: fileURLToPath(new URL('./src/process-shim.ts', import.meta.url)),
    },
  },
  build: {
    // Everything (including KaTeX and its fonts) is bundled locally, so the markdown chunk is larger than Vite's default
    // warning threshold. It's still served from the app itself, never fetched from a CDN.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        // Keep heavy vendor libraries in their own cacheable chunks so app updates don't re-download them.
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('@lmstudio/sdk')) return 'lmstudio';
          if (
            id.includes('react-markdown') ||
            id.includes('rehype-') ||
            id.includes('remark-') ||
            id.includes('katex') ||
            id.includes('highlight.js') ||
            id.includes('lowlight') ||
            id.includes('unified') ||
            id.includes('micromark') ||
            id.includes('mdast') ||
            id.includes('hast')
          ) {
            return 'markdown';
          }
          if (id.includes('react-dom') || /[\\/]react[\\/]/.test(id)) return 'react';
        },
      },
    },
  },
  test: {
    environment: 'jsdom', // a pretend browser, so localStorage, IndexedDB and React can be used
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
});
