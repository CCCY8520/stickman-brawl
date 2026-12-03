import { defineConfig } from 'vite';

// 联机要求双方是同一次构建：CI 用提交号，本地开发用启动时间
const buildId = (process.env.GITHUB_SHA ?? '').slice(0, 7) || `dev${Date.now().toString(36)}`;

// 本地预览与 Pages 部署使用同一个构建产物。
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/stickman-brawl/' : '/',
  server: { host: true },
  define: { __BUILD_ID__: JSON.stringify(buildId) },
}));
