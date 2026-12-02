# 并行任务书（给协作 Agent）

> 仓库：`CCCY8520/stickman-brawl`，主分支 `main`。先读 `README.md`、`docs/ARCHITECTURE.md`，再读 `docs/research-mechanics.md` 了解原作。
> 核心玩法代码（物理、火柴人、回合、武器系统）由主开发维护。下面的任务都在**独立目录**里，和核心代码基本不冲突，可以并行做。

## 通用规则（每个任务都适用）

1. **一个任务一个分支**：`task/T1-audio`、`task/T2-input` …，做完开 PR 到 `main`，PR 标题以任务号开头。
2. **只改「你拥有的文件」**。确实需要改核心文件（`src/game.ts`、`src/entities/**`、`src/physics/**`、`src/systems/RoundSystem.ts`、`src/core/loop.ts`、`src/core/events.ts`）时，不要直接改，在 PR 描述里写「需要核心改动：…」说明接口需求。例外：可以往 `src/core/events.ts` 的 `GameEvents` **追加**新事件类型。
3. 提交前必须通过 `npm run build`（含 `tsc` 严格模式）；能跑 `npm run sim` 的不要让它报错。
4. TypeScript 严格模式，不引入大型依赖；新增 npm 依赖要在 PR 里说明理由和体积。
5. 玩法相关随机数用 `game.rng`，不要用 `Math.random()`（纯视觉特效除外）。
6. 坐标单位是米，y 轴向上；屏幕换算用 `renderer.cam`（`cam.x() / cam.y() / cam.len()`）。
7. 注释和 UI 文案用中文，标识符用英文。

---

## T1 音效系统（程序化 WebAudio）

- **拥有文件**：`src/audio/**`
- **目标**：实现 `attachAudio(bus)`，订阅 `game.bus` 事件播放音效，**不使用音频文件**，全部用 WebAudio 合成（振荡器 + 噪声 + 包络 + 滤波）。
- **要做**：
  - 首次 `keydown` / `pointerdown` 时解锁 `AudioContext`。
  - 事件 → 音效：`jump`（短促上扬）、`punch`（挥空呼呼声）、`hit`（拳拳到肉，`blocked=true` 时换成清脆的格挡声，伤害越高越重）、`death`（低沉闷响）、`roundStart`（3-2-1 提示音）、`roundEnd`、`matchEnd`（胜利小旋律）、`fire`/`explosion`/`pickup`/`throw`（先做好，M2 才会触发）。
  - 立体声声像：按事件 x 坐标（0–32 米）左右平移。
  - 主音量 + 静音开关，`localStorage` 记住；导出 `setVolume(v)` 和 `toggleMute()`。
  - 同类音效限流（同一帧多次 hit 只播一次或叠加上限 4 个）。
- **验收**：`npm run dev` 里打一局，各事件都有声音、不爆音、不卡顿；静音设置刷新后仍然生效。

## T2 输入扩展：手柄 + 改键/按键测试页

- **拥有文件**：`src/core/input/GamepadSource.ts`、`src/core/input/bindings.ts`、`src/ui/input/**`（新建）
- **目标**：
  1. 实现 `GamepadSource`：每步轮询 `navigator.getGamepads()[padIndex]`，用 standard mapping；左摇杆（死区 0.25）和十字键映射到 left/right/up/down，A=up（跳），X=attack，B=block，Y=interact；手柄断开时返回空输入。
  2. **按键测试页**：DOM 覆盖层（按 `F1` 打开/关闭），实时显示每个玩家当前按住的动作和原始 `e.code`，用来测试键盘冲突（ghosting）。
  3. **改键页**：给每个玩家的每个动作点「重新绑定」，按下任意键记录 `e.code`；检测与其他玩家的冲突并提示；「恢复默认」；用已有的 `saveBindings` / `loadBindings` 存 `localStorage`。
  4. **输入法提示**：检测到 `e.isComposing` 或 `e.key === 'Process'` 时，屏幕顶部提示「请切换到英文输入法」。
- **对外接口**：导出 `openInputSettings(game)`；`main.ts` 的挂载由主开发接入（在 PR 里写清楚怎么调用）。
- **验收**：插入手柄后能当 P3 移动、跳、出拳（主开发接入 P3 后验证）；改键后刷新页面仍然生效；测试页能看到同时按下的所有键。

## T3 武器与道具数据 + 武器美术

- **拥有文件**：`src/data/weapons/*.json`、`src/data/items/*.json`、`src/render/weaponArt.ts`（新建）、`docs/weapons.md`（新建）
- **目标**：按 `src/data/types.ts` 里的 `WeaponDef` / `ItemDef` 写出首批内容，并提供绘制函数。数值参考 `docs/research-mechanics.md` 第 3 节（原作 100 HP 体系）。
- **参考模板**：`src/systems/weapons/builtin.ts` 里已有 7 把内置武器（主开发调过、能用），JSON 里同 id 会覆盖内置的。可以先照它的数值量级来写。
- **首批 12 把武器**：pistol 手枪、revolver 左轮、ak AK、sniper 狙击、shotgun 短管霰弹、minigun 加特林、grenade 手雷、rpg 火箭筒、snake 蛇枪、laser_ak 激光 AK、sword 剑、spear 长矛。
  - 每把都要填：`weight`（稀有度）、`body` 尺寸、`grip`、`muzzle`、`ammo`、`fire`（或 `melee`）、`recoil`、`color`。
  - 强武器（狙击、RPG、激光 AK）权重要低。
- **6 个道具**：heal 回血、shield 护盾、speed 加速、lowGravity 低重力、bigFist 巨拳、jumpBoost 弹跳。
- **`weaponArt.ts`**：导出 `drawWeapon(ctx, cam, def, x, y, angle, flip)`，用 Canvas 路径画出每把武器的简洁剪影（火柴人画风，矩形和线条组合即可，枪口朝 +x）。
- **`docs/weapons.md`**：一张平衡表，列出 DPS、射程、后坐力和设计意图。
- **额外交付**：写一个 `scripts/preview-weapons.html`（或 Vite 页面 `weapons.html`），把所有武器画成一排供预览。
- **验收**：所有 JSON 能通过 `tsc` 类型检查（可以在 `scripts/validate-data.ts` 里 import 后断言类型）；预览页能看到 12 把武器。

## T4 打击感特效

- **拥有文件**：`src/fx/**`
- **目标**：实现 `attachEffects(bus, renderer)`。纯视觉，不影响模拟；粒子可以用 `Math.random()`。
- **要做**：
  - `hit`：火花加玩家颜色的「血」粒子，往受击方向喷，`blocked` 时改成白色火花。
  - 震屏：设置 `renderer.cam.shakeX` / `shakeY`，按伤害衰减（trauma² 模型）。
  - 受击闪白：受击者的颜色闪一帧（给 renderer 提一个需求，或用 overlay 叠一层）。
  - `jump` / 落地：脚下扬尘。
  - `death`：碎屑爆散，加 0.3 秒轻微慢动作视觉（只做画面上的标记，不改模拟时间）。
  - `explosion`：冲击波圆环 + 烟。
  - `roundEnd`：胜者周围星星特效。
  - 用 `renderer.overlays.push((ctx, cam, game) => …)` 绘制；粒子池化，同屏上限 600。
- **验收**：60 FPS 下特效流畅；关闭特效（导出 `setFxEnabled(false)`）后完全不画。

## T5 地图（至少 6 张）+ 地图校验

- **拥有文件**：`src/data/maps/*.json`（不要改 `arena_01.json`）、`scripts/validate-maps.ts`（新建）、`docs/maps.md`（新建）
- **目标**：按 `MapDef` 设计 6 张以上地图，风格参考原作：小而紧凑，一局 10–40 秒，有掉落死区。
- **地图要求**：
  - 尺寸大约 32×18 米。
  - 4 个出生点（脚的位置，站在平台上方 0.5 米内）。
  - `killY` 和 `killX` 设好；`weaponSpawns` 的掉落区间在顶部。
  - 至少 2 张带 `hazards`（尖刺、锯片路径、岩浆、爆炸桶）。机关逻辑是 M3 由主开发实现，现在只需要数据，渲染器会先忽略它们。
  - 至少 1 张带 `dynamic` 箱子堆。
  - 至少 1 张有斜面（`angle`）。
- **`validate-maps.ts`**：检查出生点不在方块里、出生点下方 3 米内有地面、所有方块在合理范围内、id 唯一。在 `package.json` 加脚本 `"validate:maps"`（可以用 esbuild 打包后运行，参考 `sim` 脚本）。
- **`docs/maps.md`**：每张图一句设计意图，配一张 ASCII 草图。
- **验收**：`npm run validate:maps` 通过；`npm run dev` 里依次打几回合能看到新地图（地图按顺序轮换）。

## T6 界面：标题 / 选人 / 暂停 / 结算 / HUD 美化

- **拥有文件**：`src/ui/**`（`src/ui/input/**` 归 T2）、`src/ui/styles.css`
- **目标**：DOM 覆盖层 UI，叠在 canvas 上方，不画进 canvas。
- **要做**：
  - **标题页**：游戏名「火柴人大乱斗」，按 Enter 开始，有操作说明图示（P1 / P2 键位）。
  - **加入页**：每个玩家按自己的攻击键「加入」，显示 P1–P4 槽位和颜色（P3/P4 先显示「手柄（即将支持）」）；可以选胜利分数（3 / 5 / 10）。
  - **暂停**：Esc 暂停，设置 `game.paused = true`；菜单有继续、重开、改键（调用 T2 的 `openInputSettings`，没合并时按钮置灰）和音量。
  - **结算页**：`matchEnd` 事件后显示胜者、各玩家比分，选择再来一局或回到标题。
  - **HUD 美化**：可以在 PR 里提议替换 `CanvasRenderer.drawHud`，改成 DOM HUD（血条、比分、回合提示动画）。
- **对外接口**：导出 `mountUI(root: HTMLElement, game: Game, opts)`；`main.ts` 的接入在 PR 里写清楚。
- **验收**：只用键盘就能走完「标题 → 加入 → 对局 → 暂停 → 结算 → 再来」整条流程。

## T7 工程化：CI、部署、测试、规范

- **拥有文件**：`.github/**`、`vitest.config.ts`、`tests/**`、`.eslintrc*` / `eslint.config.*`、`.prettierrc`、`.editorconfig`，以及 `package.json` 的 `scripts` 和 `devDependencies` 字段
- **要做**：
  - **GitHub Actions CI**：PR 和 push 时跑 `npm ci`、`npm run build`、`npm test`。
  - **GitHub Pages 部署**：push 到 `main` 时自动部署 `dist/`（`vite.config.ts` 已设置 `base: '/stickman-brawl/'`），README 加上在线地址。注意：私有仓库的 Pages 需要付费计划，不支持的话在 PR 里说明，改用 Netlify / Vercel / Cloudflare Pages 方案。
  - **Vitest 单元测试**：`Rng`（同种子结果一致、`weighted` 分布）、`RoundSystem`（回合流转、先到 N 胜、平局）、`KeyboardSource`（pressed / released 边沿）、`EventBus`。
  - **无头物理回归测试**：参考 `scripts/sim.ts`，断言站立 3 秒后躯干角度 < 0.3 rad、高度稳定；出拳命中后对方 HP 下降；走出平台会死亡。
  - **ESLint + Prettier**：配置与现有代码风格一致（单引号、2 空格、行宽 120）。不要批量重排核心文件，只加配置和 `lint` 脚本。
- **验收**：PR 上 CI 变绿；`npm test` 全通过。

---

## 建议分配顺序

积分紧张时按这个顺序做，前面的任务对后续开发价值最高：**T7 → T3 → T5 → T4 → T1 → T6 → T2**。

## 主开发同时在做（不要碰）

- M2 `WeaponSystem`：武器掉落、拾取、投掷、射击、后坐力，会读取 T3 的 JSON。
- 布娃娃手感调参（`entities/stickman/**`）。
- M3 机关逻辑，会读取 T5 地图里的 `hazards`。
