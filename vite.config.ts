import { defineConfig } from 'vite';

// GitHub Pages serves the site under /stickman-brawl/
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/stickman-brawl/' : '/',
  server: { host: true },
}));
