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
    // 渲染层只运行在项目自带的 Electron（Chromium 现代内核）中，无需为旧浏览器降级语法。
    target: 'esnext',
  },
});
