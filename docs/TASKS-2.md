# 第二批任务书（给协作 Agent）

> 第一批 T1–T7 已全部合并。这一批来自试玩反馈和对照 `docs/research-mechanics.md` 的差距检查。
> 通用规则沿用 `docs/TASKS.md`（一个任务一个分支、PR 标题以任务号开头、只改拥有的文件、中文注释和文案、玩法随机数用 `game.rng`）。
> **本批变化**：部分任务需要改核心文件，已在「拥有文件」里写明，只改写明的部分。两个任务拥有同一个文件时，按建议顺序做，后一个先 rebase 到最新 `main` 再开 PR。

每个 PR 必须通过：`npm run build`、`npm test`、`npm run lint`、`npm run sim:weapons`（全部 OK）、`npm run validate:maps`，并跑 `npm run fuzz 2` 无异常。

## 差距清单（为什么有这批任务）

| 调研报告要求 | 现状 | 对应任务 |
|---|---|---|
| 抢武器是核心，强武器稀有 | 每 4–9 秒掉一把，场上最多 4 把散落，整局一直掉，太频繁 | T8 |
| 12 把武器各有特色 | 子弹全是同一条黄线：蛇枪按直线子弹飞、激光 AK 和普通 hitscan 一样、没有弹道和外观差异；剑的「反弹子弹」只写在数据里，没实现 | T9 |
| 机关：岩浆、尖刺、锯片、爆炸桶、定时激光 | 4 张地图写了 `hazards`，但没有 HazardSystem，机关完全不生效 | T10 |
| 增益道具做差异化 | 6 个道具 JSON 已有，没有系统读取，游戏里不出现 | T11 |
| 标题、改键、手柄 3–4 人 | `mountUI`、改键页、输入法提示、手柄都写好了，但 `main.ts` 没接，游戏里看不到 | T12 |
| 二段跳 + 蹬墙跳、格挡盾缩小再恢复、被打倒后起身、出拳推自己 | 只有二段跳；格挡没有耐久；没有倒地/起身阶段；出拳没有反作用力 | T13 |
| 60 Hz 固定步长 + 渲染插值 | 渲染没插值（`CanvasRenderer` 里是 TODO），高刷屏会抖；`npm run sim` 在新 arena_01 上命中数为 0 | T14 |

建议顺序：**T8 → T9 → T12 → T10 → T11 → T14 → T13**。

---

## T8 武器掉落节奏

- **拥有文件**：新建 `src/systems/weapons/Spawner.ts`；`src/systems/WeaponSystem.ts` 里的 `updateSpawner` 和 `reset` 中与掉落计时相关的几行；`src/data/types.ts` 的 `weaponSpawns` 字段；`src/data/maps/*.json` 的 `weaponSpawns`；`scripts/validate-maps.ts`。
- **目标**：武器变成「稀缺资源」，一回合通常只掉 2–4 把。
- **要做**：
  1. 把掉落逻辑从 `WeaponSystem` 抽到 `Spawner`，`WeaponSystem` 只调用它。
  2. 新规则（数值都放进 `weaponSpawns`，给默认值）：
     - `firstDrop`：开局第一把，默认在 3–5 秒之间随机（字段改成区间 `[3, 5]`，兼容旧的单个数字）。
     - `interval`：之后的间隔，默认 `[10, 16]` 秒。
     - `maxLoose`：场上没人拿的武器最多 2 把（现在是 4）。
     - `maxPerRound`：每回合最多掉 5 把，默认 5。
     - **有人拿着枪时放慢**：所有存活玩家都有武器时，计时器暂停；只有部分人有武器时，间隔 ×1.5。
  3. 7 张地图的 `weaponSpawns` 改成新字段，`validate-maps` 增加字段检查。
  4. 在 `docs/weapons.md` 末尾写一节「掉落节奏」，说明数值和理由。
- **测试**：在 `tests/` 加一个 Vitest：固定种子跑 60 秒无人拾取的回合，断言掉落数 ≤ `maxPerRound`、同时散落 ≤ `maxLoose`、第一把在 `firstDrop` 区间内。
- **验收**：`npm run dev` 里一回合 30 秒内大约见到 2–3 把武器。

## T9 子弹和弹道多样化

- **拥有文件**：新建 `src/systems/weapons/projectiles.ts`（弹道行为）；`src/systems/WeaponSystem.ts` 里的 `shoot`、`hitscan`、`updateProjectiles` 及新增的私有方法；`src/data/types.ts` 的 `WeaponDef.fire` 字段（只追加）；`src/data/weapons/*.json`；`src/render/CanvasRenderer.ts` 中画曳光和弹丸的那一段（`tracers` / `projectiles` 循环）；`docs/weapons.md`。
- **依赖**：T8 合并后再开始（同一个文件）。
- **目标**：每把枪打出去看得出、玩得出不同。
- **要做**（在 `fire` 里追加可选字段，旧 JSON 不填也能跑）：
  1. **外观**：`tracer: { color, width, ttl }`、`muzzleFlash: number`（大小）。手枪细黄线，AK 橙色，狙击粗白线且停留更久，加特林细而密，激光 AK 青色。
  2. **真实弹丸**（`projectile: 'bullet'`）：可选 `gravity`（下坠，m/s²）、`bounces`（碰墙反弹次数）、`pierce`（穿透人数）。至少让左轮或霰弹其中一把用上反弹，狙击用上穿透 1 人。弹丸要画成短线段（沿速度方向），不是圆点。
  3. **蛇枪**（`'snake'`）：弹丸沿前进方向做正弦摆动（`waveAmp`、`waveFreq`），碰墙消失，画成绿色小段的拖尾。
  4. **激光**（`'laser'`）：瞬间射线，可穿透 `pierce` 个人，碰墙按镜面反弹 `bounces` 次，光束保留 `ttl` 秒并逐渐变细。
  5. **加特林**：`spinUp`（秒），按住攻击先预热，预热期间射速从 0 涨到满；松开后减速。
  6. **霰弹**：现在弹丸角度是平均分布，改成在扩散角内随机，并让每颗弹丸射程有 ±20% 随机。
  7. **剑反弹子弹**：`melee.reflectsBullets` 为真且正在挥砍时，剑的碰撞体碰到敌方弹丸或射线，把它反弹回去并改为挥剑者所有。
  8. **格挡挡子弹**：`Fighter.blocking` 且子弹从正面来时，弹丸反弹（不改核心，只在 `WeaponSystem` 里判断 `victim.blocking`，复用 Fighter 已有的正面判断方式）。
- **测试**：`scripts/sim-weapons.ts` 已覆盖全部 JSON 武器，保证 12/12 仍然 OK；新增 Vitest 覆盖反弹（弹丸撞墙后速度方向翻转）和穿透（一条射线打中两个人）。
- **验收**：录一段 GIF 或截图放进 PR，12 把枪的子弹能一眼区分。

## T10 机关系统

- **拥有文件**：新建 `src/systems/HazardSystem.ts`、`src/render/hazardArt.ts`；`src/game.ts` 里**只加**创建、`reset`、`update` 三行调用；`src/render/CanvasRenderer.ts` **只加**一行调用 `drawHazards`；地图 JSON 的 `hazards`。
- **目标**：让 `HazardDef` 里已有的 5 种机关全部生效。
- **要做**：
  - `spikes`：静态传感器，碰到即死（`damage: 999`）或按伤害处理，伤害来源 `'hazard'`。
  - `lava`：传感器，每 0.5 秒 35 伤害，同时给向上的冲量（被烫得跳起来）。
  - `saw`：圆形运动学刚体，沿 `path` 往返，`speed` 米/秒，碰到造成伤害和强击退，画成旋转的锯片。
  - `laser`：定时开关（开 2 秒、关 2 秒，可在 JSON 用 `params` 覆盖），开之前 0.5 秒闪烁预警；开启时射线命中即伤害。
  - `barrel`：动态刚体，被子弹或爆炸打中后 0.3 秒爆炸，复用 `WeaponSystem` 的爆炸（在 PR 里写清楚需要它导出哪个方法，主开发负责导出）。
  - 机关伤害统一走 `Fighter.takeHit(..., 'hazard')`，死亡事件 `cause: 'hazard'`（音效 T1 已支持）。
  - 碰撞用 `phys.tagOf` 标记 `kind: 'hazard'`，不要在 Rapier 回调里改刚体（先收集再处理）。
- **验收**：`lava_forge`、`saw_mill`、`sky_temple`、`spike_yard` 四张图的机关都能杀人；`npm run fuzz 2` 无异常。

## T11 道具系统

- **拥有文件**：新建 `src/systems/ItemSystem.ts`、`src/render/itemArt.ts`；`src/game.ts` 只加三行调用；`src/render/CanvasRenderer.ts` 只加一行；`src/data/items/*.json`；`src/entities/stickman/Fighter.ts` **只加** `mods` 字段和它在移动、跳跃、重力、出拳、受伤处的乘数（PR 里单独列出这些改动）。
- **依赖**：T8（复用 `Spawner` 的掉落方式）。
- **目标**：6 个道具在游戏里出现、可拾取、有效果、有倒计时。
- **要做**：
  - 道具从天上掉（独立计时，每回合最多 2 个，间隔比武器更长），碰到就吃掉。
  - 效果通过 `fighter.mods` 实现：`{ moveScale, jumpScale, gravityScale, punchScale, damageTaken, shieldHp }`，默认都是 1（`shieldHp` 为 0），到期恢复，回合开始重置。
  - `heal` 回 40 血（不超过 100）；`shield` 抵挡 50 点伤害；`speed`、`lowGravity`、`bigFist`、`jumpBoost` 按 JSON 的 `params` 和 `duration`。
  - 画面：道具是一个发光小方块加图标字（如「盾」「速」）；生效期间玩家身上有对应颜色光圈和剩余时间环。
  - 在 `core/events.ts` 追加 `itemPickup` / `itemExpire` 事件。
- **验收**：每个道具效果肉眼可见；回合结束所有效果清空。

## T12 入口接线：UI、改键、手柄 3–4 人

- **拥有文件**：`src/main.ts`、`index.html`、`src/ui/**`（小修）。
- **目标**：把 T2、T6 已经写好的东西接进游戏。
- **要做**：
  1. 启动进入 T6 的标题画面 → 玩家加入界面 → 开局；ESC 暂停；结算界面替换现在的「按 Enter 重开」。
  2. 设置里能打开 T2 的改键页和按键测试页（F1 也能开）；`imeHint` 挂上。
  3. 玩家加入界面里，手柄按 A 加入成为 P3/P4：动态创建 `GamepadSource`，`Game` 的玩家数随加入人数变化（2–4 人）。如果 `Game` 不支持中途改人数，在开局时按加入人数新建 `Game`。
  4. 音量和静音接到 T1 的 `setVolume` / `toggleMute`。
  5. 失焦自动暂停（键盘状态已会清空，这里补上暂停界面）。
- **验收**：只用键盘能完成「标题 → 2 人对战 → 结算 → 再来一局」；插两个手柄能 4 人开局。

## T13 火柴人手感补全（核心，主开发审核）

- **拥有文件**：`src/entities/stickman/Fighter.ts`、`src/entities/stickman/tuning.ts`。
- **注意**：这是核心文件，PR 必须附 `npm run sim`、`sim:weapons`、`fuzz 4` 的输出，改动的调参项在 PR 里列成表。
- **要做**：
  1. **蹬墙跳**：空中贴墙（左右短射线检测）按跳，向墙外斜上方起跳，刷新一次空中跳。
  2. **格挡耐久**：格挡有 `blockHp`（满 100），按住每秒消耗、被挡住的伤害也消耗；盾的画面半径随耐久缩小；松开 0.6 秒后开始恢复，约 4 秒回满；耐久归零时破盾，短暂硬直。
  3. **倒地与起身**：受到大击退（阈值放 tuning）时进入「倒地」：关掉站立力和大部分 PD，1 秒后分两段把 PD 拉回来再站起。
  4. **出拳反作用力**：出拳给自己躯干一个向前的小冲量，空中连续出拳能稍微前移。
  5. 保留 T11 加的 `mods` 乘数，不要删。
- **验收**：录屏展示蹬墙爬升、破盾、倒地起身。

## T14 渲染插值与测试修复

- **拥有文件**：`src/render/CanvasRenderer.ts`（插值相关）、`src/core/loop.ts`、`scripts/sim.ts`、`.github/workflows/ci.yml`。
- **要做**：
  1. 渲染插值：每个固定步记录刚体上一帧位置和角度，渲染时按 `alpha` 插值（火柴人各段、武器、弹丸）。
  2. `scripts/sim.ts`：T5 改了 `arena_01` 后命中数变成 0，调整脚本里的走位让双方能打到，并在命中为 0 时让脚本退出码为 1，加进 CI。
  3. CI 的 `pages` 任务：仓库是私有的且没开 Pages，每次推送都会失败。改成仓库开启 Pages 后才运行（用仓库变量 `PAGES_ENABLED == 'true'` 做条件），避免 main 一直是红的。
- **验收**：144 Hz 屏幕上移动不抖；CI 全绿。
