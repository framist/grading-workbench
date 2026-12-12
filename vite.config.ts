import { defineConfig, loadEnv, type UserConfig } from 'vite';

const publishedTutorials = 'https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v2/';

const csp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://api.openai.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
];

const config: UserConfig = {
  base: './',
  esbuild: { jsx: 'automatic' },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          'pdf-reader': ['pdfjs-dist/legacy/build/pdf.mjs'],
          'pdf-writer': ['pdf-lib'],
          'react-dom': ['react-dom/client'],
        },
      },
    },
  },
};

export default defineConfig(({ mode }) => {
  const { GRADING_API_TARGET: apiTarget, VITE_GRADING_TUTORIAL_BASE_URL } = loadEnv(
    mode, '.', ['GRADING_API_TARGET', 'VITE_GRADING_TUTORIAL_BASE_URL'],
  );
  const proxy = apiTarget ? { '/api': { target: apiTarget } } : undefined;
  const tutorialBase = VITE_GRADING_TUTORIAL_BASE_URL?.trim() ?? publishedTutorials;
  const tutorial = tutorialBase ? new URL(tutorialBase) : null;
  if (tutorial && (tutorial.protocol !== 'https:' || tutorial.username || tutorial.password || tutorial.search || tutorial.hash)) {
    throw new Error('VITE_GRADING_TUTORIAL_BASE_URL must be a public HTTPS directory URL.');
  }
  if (tutorial && !tutorial.pathname.endsWith('/')) tutorial.pathname += '/';
  const published = tutorial?.href === publishedTutorials;
  const posters = published ? [publishedTutorials + 'desktop-cover.png', publishedTutorials + 'mobile-cover.png'] : [];
  const mediaPolicy = [["img-src 'self' data: blob:", ...posters].join(' ')];
  if (tutorial) mediaPolicy.push("media-src 'self' " + tutorial.origin);
  return {
    ...config,
    define: {
      'import.meta.env.VITE_GRADING_TUTORIAL_BASE_URL': JSON.stringify(tutorial?.href ?? ''),
      'import.meta.env.GRADING_PUBLISHED_TUTORIALS': JSON.stringify(published),
    },
    plugins: [{
      name: 'production-csp',
      apply: 'build',
      transformIndexHtml() {
        return [{
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: [...csp, ...mediaPolicy].join('; ') },
          injectTo: 'head-prepend',
        }];
      },
    }],
    server: { proxy },
    preview: { proxy },
  };
});
