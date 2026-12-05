import { defineConfig, loadEnv, type UserConfig } from 'vite';

const csp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://api.openai.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const config: UserConfig = {
  base: './',
  plugins: [
    {
      name: 'production-csp',
      apply: 'build',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: csp },
            injectTo: 'head-prepend',
          },
        ];
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          'pdf-reader': ['pdfjs-dist'],
          'pdf-writer': ['pdf-lib'],
          'react-dom': ['react-dom/client'],
        },
      },
    },
  },
};

export default defineConfig(({ mode }) => {
  const { GRADING_API_TARGET: apiTarget } = loadEnv(mode, '.', 'GRADING_API_TARGET');
  const proxy = apiTarget ? { '/api': { target: apiTarget } } : undefined;
  return { ...config, server: { proxy }, preview: { proxy } };
});
