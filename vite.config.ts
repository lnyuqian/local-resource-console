import { defineConfig } from 'vite';

// 相对 base 便于 Electron 通过 file:// 加载打包后的页面。
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 4180,
    strictPort: true,
    watch: {
      ignored: ['**/*.tmpdir/**', '**/*.tmp', '**/release/**'],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
