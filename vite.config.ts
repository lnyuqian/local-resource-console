import { defineConfig } from 'vite';

// 相对 base 便于 Electron 通过 file:// 加载打包后的页面。
export default defineConfig({
  base: './',
  server: {
    watch: {
      ignored: ['**/*.tmpdir/**', '**/*.tmp', '**/release/**'],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
