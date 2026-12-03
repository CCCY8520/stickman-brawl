# 火柴人大乱斗 Stickman Brawl

浏览器版物理火柴人格斗（灵感来自 Steam《Stick Fight: The Game》）。同一台电脑 2–4 人对战（P3/P4 用手柄）、人机 1v1 / 2v2，以及局域网联机 2–4 人（见 docs/NETPLAY.md）。

## 运行

```bash
npm install
npm run dev        # 打开 http://localhost:5173
npm run build      # 类型检查 + 打包到 dist/
npm run sim        # 无浏览器的物理模拟（调参 / 回归检查）
```

## 在线游玩

启用 GitHub Pages 的 GitHub Actions 来源后，`main` 每次推送通过构建和测试就会发布到 [火柴人大乱斗](https://cccy8520.github.io/stickman-brawl/)。私有仓库需要支持 Pages 的套餐。如果使用 Cloudflare Pages，连接本仓库，选择 `main`，构建命令填 `npm run build -- --base=/`，输出目录填 `dist`。

## 操作

| | 移动/瞄准 | 跳（二段跳） | 攻击 | 格挡 | 捡/扔武器 |
|---|---|---|---|---|---|
| P1 | A D（W/S 上下瞄准） | W | J | K | L |
| P2 | ← →（↑/↓ 瞄准） | ↑ | 小键盘 1（或 `,`） | 小键盘 2（或 `.`） | 小键盘 3（或 `/`） |

P3/P4 规划用手柄。

## 技术栈

TypeScript + Vite · Rapier2D（确定性版，主动布娃娃）· Canvas2D 渲染（之后可换 PixiJS）· 60 Hz 固定步长。

详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、并行任务见 [docs/TASKS.md](docs/TASKS.md)，调研见 `docs/research-*.md`。
