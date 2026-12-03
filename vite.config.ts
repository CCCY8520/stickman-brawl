import { defineConfig } from 'vite';

// 本地预览与 Pages 部署使用同一个构建产物。
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/stickman-brawl/' : '/',
  server: { host: true },
}));
