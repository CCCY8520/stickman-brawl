# 火柴人大乱斗：技术方案调研（浏览器 HTML5 版《Stick Fight: The Game》）

> 调研日期：2026-12-02。所有版本号、日期均为当日从官方页面或 npm registry 读取，文末列出实际打开过的来源。
> 目标：物理驱动的主动布娃娃（active ragdoll）火柴人；有枪、近战武器和道具；同一键盘本地双人（P1：WASD + J/K/L，P2：方向键 + 小键盘 1/2/3）；架构能扩展到 4 名本地玩家；暂不做联网。

---

## 0. 结论先行（TL;DR）

| 层 | 推荐 | 一句话理由 |
|---|---|---|
| 语言/构建 | **TypeScript + Vite** | 标准、零配置、`vite build` 产出静态 `dist/`，可直接上 GitHub Pages |
| 物理 | **Rapier2D**（`@dimforge/rapier2d-deterministic-compat`） | 关节马达**内置 PD 控制器**（`configureMotorPosition(target, stiffness, damping)`），正好用来做主动布娃娃；有 CCD；官方保证跨平台确定性（利于以后联网）；维护活跃（0.21.0，2026-09） |
| 物理备选 | **Planck.js**（Box2D 2.x 的 TS 重写） | 纯 TS、gzip 约 54 KB、无需 wasm；马达只有“速度 + 最大扭矩”，PD 要自己写，但写法很成熟 |
| 渲染 | **PixiJS v8**（或起步阶段直接 Canvas2D） | 只做渲染，不抢主循环和物理，和 Rapier 拼装最干净；火柴人本质是线条和圆，Canvas2D 原型也够用 |
| 主循环 | 自写固定步长（60 Hz 物理）+ 渲染插值 | Gaffer “Fix Your Timestep” 的标准做法；固定步长也是确定性的前提 |
| 输入 | 自写 InputManager：键盘用 `KeyboardEvent.code`，手柄用 Gamepad API 轮询；统一映射成每个玩家的“动作状态” | 4 人扩展只是多几个 `PlayerInputSource` |
| 音频 | **Howler.js**（或 `@pixi/sound`） | 默认走 Web Audio、自动解锁、支持 sprite，gzip 约 7 KB |
| 部署 | GitHub Pages + GitHub Actions（Vite 官方工作流） | `base: '/<repo>/'` 一行配置 |

不推荐：**Matter.js**（没有关节马达，没有 CCD，约束偏软，2024-06 之后就没再发版）、**Kaplay**（自带的简单物理没有关节，v4000 还在 alpha）、**phaser-box2d**（Box2D v3 的 JS 移植，但 npm 上最后一版是 2025-01 的 1.1.0，基于 v3.0，已停更近两年）。

**Box2D v3 本身**是解算器最好的选择（软步进解算器、旋转关节自带“弹簧 + 目标角度”），但 JS/wasm 包装目前比较零散（见 §1.4），建议列入观察，不作首选。

---

## 1. 2D 布娃娃物理引擎对比

### 1.1 总表

| 维度 | Matter.js | Planck.js | Box2D v3（wasm / JS 移植） | Rapier2D（wasm） |
|---|---|---|---|---|
| 最新版本 | 0.20.0（2024-06-24） | 1.5.1（2026-10） | Box2D 3.2.0；JS 包装见 §1.4 | 0.21.0（2026-09） |
| 实现 | 原创纯 JS | Box2D 2.x 的 TS 重写 | C → wasm（或手工移植成 JS） | Rust → wasm |
| 旋转关节 + 限位 | 只有 `Constraint`（距离/点约束），**没有原生角度限位** | ✅ RevoluteJoint，带 limit | ✅ 带 limit | ✅ RevoluteImpulseJoint，带 limit |
| 关节马达 | ❌ 没有 | ✅ 速度马达（`setMotorSpeed` + `setMaxMotorTorque`），PD 自己写 | ✅ 速度马达，**另有弹簧 + `targetAngle`**（3.1 起） | ✅ **内置 PD 马达**：`configureMotorPosition(targetPos, stiffness, damping)`、`setMotorMaxForce` |
| 链式刚体稳定性 | 约束偏软，容易抖 | 官方写明：质量比超过 10:1 时链会被拉长，堆叠也会不稳 | v3 的软步进解算器明显比 v2 稳（作者本人确认） | 两种关节：Impulse（常规约束）和 **Multibody（简化坐标，关节完全不会被拉开）** |
| CCD / 子弹 | ❌ 只能靠子步进或射线 | ✅ 默认对静态体做 CCD；`setBullet(true)` 后也对动态体做 | ✅ v3 重写了推测接触，并支持 bullet | ✅ 对静态体自动做 CCD；`setCcdEnabled(true)` 后也对动态体做；另有 soft-CCD |
| 确定性 | 不保证 | 同一 JS 运行时内可复现，**不保证跨平台** | 原生库做到了跨平台确定性（但不支持回滚） | JS/wasm 版官方称**跨平台确定性**；`-deterministic` 包明确保证 |
| 体积（实测 gzip -9） | `matter.min.js` 约 25 KB | `planck.min.js` 约 54 KB | 视包装而定，约 1.5–3.4 MB 解包 | `.wasm` 约 906 KB（原始 2.4 MB）；`-compat`（wasm 以 base64 内联）`rapier.mjs` 约 1.29 MB |
| 加载方式 | 同步 | 同步 | 异步初始化 wasm | 异步：`await RAPIER.init()` |
| 维护 | 发版很慢 | 活跃 | 原生库活跃，JS 包装零散 | 活跃（Dimforge） |

### 1.2 Rapier2D（首选）——要点

- **关节马达就是 PD 控制器**：官方文档写明，马达“用 PD 控制器模拟”，`stiffness` 决定追目标位置的力度，`damping` 决定追目标速度的力度。我在 0.21.0 的 `impulse_joint.d.ts` 里核对过，`RevoluteImpulseJoint` 有 `configureMotorPosition`、`configureMotor`、`configureMotorModel` 和 `setMotorMaxForce`。所以每个关节一行代码就能“摆到目标角度”，并且有力矩上限，这正是主动布娃娃需要的（被打时会被冲开，打完再弹回来）。
- **Multibody 关节**：简化坐标，“关节完全不会被违反”，大型组合也稳定；限制是拓扑必须是树（人体骨架正好是树），而且增删关节较慢。建议：**身体骨架用 Multibody，抓取武器这类经常增删的连接用 Impulse joint**。
- **CCD**：快速动态体会自动对固定碰撞体做扫掠（子弹不会穿墙）；对其他动态体（打人）需要给子弹开 `setCcdEnabled(true)`。官方说明：两个都开了 CCD 的物体仍可能互相穿过。**实践建议：子弹用射线检测（`castRay`/`castShape`），只有慢速大投掷物用刚体 + CCD。** 这也是大多数射击游戏的做法，而且确定性更好。
- **确定性**：JS 文档写着“WASM 版跨平台确定”。但 npm README 说默认包只保证“同一台机器上确定”，跨平台要用 `@dimforge/rapier2d-deterministic`。**两处说法不一致，以 README 为准，直接用 deterministic 包**（性能稍差，但 4 人 × 约 10 段肢体完全够用）。另外有一个已知问题：在 `restoreSnapshot` 之后调用 `setRotation` 会破坏确定性（issue #797，搜索摘要，未逐条验证）。游戏逻辑本身也不能用 `Math.sin/cos` 这类不跨平台确定的函数去生成物理初始状态（官方原话）。
- **单位**：Rapier 按米调参。2D 游戏应设 `lengthUnit`（例如 100 像素 = 1 米），或者自己统一换算。
- **Vite 集成**：`-compat` 包把 wasm 以 base64 内联，免去 wasm 路径/MIME 的麻烦，代价是体积多约 40%。追求体积就用非 compat 包，并配 `vite-plugin-wasm`。

### 1.3 Planck.js（备选）——要点

- Box2D 2.x 的 TS 重写，API 地道，代码可读，TS 类型齐全；npm 每周下载约 25 万。
- 官方《Limitations》写明：①质量比超过 10:1 时链式关节会被拉长；②**CCD 不处理关节**，快速移动时关节会被拉开；③没有跨平台确定性。
- 马达只能设速度和最大扭矩，所以 PD 要自己写成“目标速度”：`motorSpeed = kp * angleError - kd * relAngVel`，再用 `maxMotorTorque` 限力。这是 Box2D 社区的经典写法，Planck 文档也明确说可以用马达做位置控制。
- 适合场景：不想处理 wasm 异步加载，或者想要很小的包体。

### 1.4 Box2D v3 的 web 版本（观察）

- Box2D 3.0（2024-08）引入软步进解算器、胶囊形状、重写的 CCD；**3.1 给旋转关节加了 `targetAngle`**（弹簧阻尼器会把关节拉向这个角度），3.2 的官方文档里能看到 `b2RevoluteJoint_SetTargetAngle`、`EnableSpring`、`SetSpringHertz`、`SetSpringDampingRatio`。这几乎就是现成的主动布娃娃关节。
- 原生库保证算法级、多线程和跨平台三层确定性，**但不支持回滚**（作者原话）。
- JS 生态现状：
  - `phaser-box2d`：手工移植成 JS，gzip 不到 70 KB，基于 v3.0（**没有 targetAngle**），npm 最新 1.1.0 发布于 2025-01-01，之后没有新版。
  - `Birch-san/box2d3-wasm`：据其 fork 的 README，上游**已不再维护**。
  - `@vworlds/box2d3-wasm`：上述项目的 fork，Box2D 3.2.0，有零分配 fast path，单线程，主要服务它自己的 ECS。它的 README 写“还没发布到 npm”，但 npm.io 上又显示有 7.0.0，**需要再核实**。
  - `box2d-v3-wasm`（Doormatty）：0.1.0，只发过一个版本。
- 结论：解算器最好，但包装不够稳。等有活跃且稳定的 3.2+ 包装（带 TS 类型和 npm 发布）时可以重新评估。物理层抽象做好之后，换引擎成本可控（见 §5）。

### 1.5 Matter.js（不推荐）

没有关节马达，也没有角度限位（GitHub issue #472 里有人列出 Matter 缺少 Box2D 的旋转、棱柱等关节），没有 CCD。快速物体只能靠子步进或射线。有人用它做过 Stick Fight 风格的 demo（`Aldenkun123/stick-fight-ragdoll`），但它只在 KO 时才切成 10 段刚体的布娃娃，平时角色并不是物理驱动的，正好说明 Matter 做主动布娃娃比较吃力。

---

## 2. 渲染 / 框架

| 方案 | 现状 | 和物理引擎的集成 | 对本项目的评价 |
|---|---|---|---|
| **纯 Canvas2D** | 浏览器原生 | 完全自己控制：每帧读刚体位姿，画线段和圆 | 火柴人就是线段加头部圆形，Canvas2D 足够。粒子很多或加滤镜（发光、屏幕震动、色差）时性能和表现力不如 WebGL。适合**第一周原型** |
| **PixiJS v8**（8.23.0） | 自动选 WebGPU，不支持时退回 WebGL；只是渲染器 | 不带物理，也不接管主循环，把它当“画布”用即可：自己的固定步长循环 → 插值 → 更新 Pixi 的 `Graphics`/`Sprite`。有 `pixi-filters` 和 `@pixi/sound` | **推荐**。职责清晰，换物理引擎不影响渲染 |
| **Phaser 4**（4.2.1，2026-07） | 4.0（2026-04-10）彻底重写了 WebGL 渲染器，“API 保持不变”；带场景、输入、音频、加载器和相机 | 内置物理是 Arcade/Matter（Phaser 3 的老配置；v4 发布说明没提物理变化，我没逐项核对）。接 Rapier 就得绕开它的物理系统，只用它的场景、渲染和输入 | 如果想要现成的场景管理、Tween、相机和加载器，可以选它；代价是包更大（npm 解包约 112 MB），框架约束更多，而且它的输入和主循环要和自写的固定步长协调 |
| **Kaplay** | 稳定版 3001.0.19（2025-06）；4000 线还是 alpha（2026-05 alpha.27.1） | 自带的 `area()`/`body()` 是简单碰撞，没有关节 | 适合 jam 和教学；做布娃娃要外挂物理并绕开它的 ECS，不划算 |

**集成模式（不管用哪个渲染器）**：物理世界是唯一的真实状态 → 每个固定步结束时，记录每个刚体的 `prev/curr` 位姿 → 渲染时用 `alpha = accumulator / dt` 插值（角度做最短弧插值）。渲染层只读数据，不改物理。

---

## 3. 2D 主动布娃娃技术

### 3.1 原作怎么做的（可参考的官方说法）

- Landfall 的新闻资料：Stick Fight 起初是 Wilhelm Nylund 的单人 game jam 项目，**“用了 TABS 的物理系统”**。
- Landfall 采访（Game Developer 2018）讲了 TABS 的物理动画系统，按组件拆分：
  - **站立处理器（standing handler）**：测头到地面的距离，在**躯干和头上施加向上的力**，力的大小由“离地距离 → 力”的曲线决定；
  - **平衡脚本**：给腿和脚施力，让双脚回到重心下方（比如双脚都在重心前面时，把一只脚往后挪）；
  - **步态**：按动画曲线给腿加扭矩，形成走路循环；
  - 文中还提到 Stick Fight 的做法和这套组件化系统类似。
- 另一篇分析（Jan Schneider，Medium）引用 Rock Paper Shotgun 的采访：从头部向下发一条长度约等于身高的射线，**射线打到地面才施加向上的“提线木偶”力**；离地越近，力越大。
- 结论：**Stick Fight 式的“软”手感，本质是“外力把人吊起来 + 关节弱 PD + 手臂跟着武器走”，不是精确的双足平衡。** 我们照这个思路做，不追求真实的双足控制。

### 3.2 推荐的火柴人骨架

```
head(圆)  ─ neck ─ torso(胶囊) ─ hip
                     ├─ upperArmL ─ lowerArmL(手：可抓武器)
                     ├─ upperArmR ─ lowerArmR
                     ├─ thighL ─ shinL
                     └─ thighR ─ shinR
```
约 10 段刚体，全部用胶囊或细矩形；同一个角色的肢体之间关闭碰撞（Rapier 用碰撞组；Box2D 用负的 groupIndex，Box2D 头文件注释里正好拿布娃娃举了这个例子）。

### 3.3 控制层（每个固定步执行）

1. **直立（Upright）**：
   - 方案 A（Landfall 式）：脚下射线检测到地面时，在 torso 和 head 上加向上的力 `F = curve(离地距离)`，再给 torso 加一个让它回正的扭矩：`τ = kp * angleErr - kd * angVel`；
   - 方案 B：用一个隐藏的“锚点”刚体（固定旋转），通过 Rapier 的 motor/位置关节或 Planck 的 MotorJoint，以有限力把 hip 拉向目标高度和朝向（GDevelop 论坛里有人这样做：躯干和一个固定旋转的辅助体之间加 motor joint）。
   - 最大力要有上限，被打中时就会被冲开，这就是“软”的来源。
2. **关节姿态（PD）**：每个关节有 `targetAngle`（由当前动作的姿态表给出）、`stiffness`、`damping` 和 `maxTorque`。
   - Rapier：`joint.configureMotorPosition(target, k, d); joint.setMotorMaxForce(maxT)`；
   - Planck：`joint.setMotorSpeed(clamp(kp*(target-angle) - kd*relSpeed))` 加上 `setMaxMotorTorque(maxT)`。
3. **移动**：不要直接设位置。给 hip/torso 加水平力或设目标速度（限幅），落地才给全额。同时腿按左右交替的姿态表摆动（类似 TABS 用动画曲线给腿加扭矩）。
4. **出拳 / 挥砍**：按“姿态关键帧”驱动。出拳 = 在 N 帧内把肩、肘的 targetAngle 从“蓄力”切到“伸直”，并**临时调高 stiffness 和 maxTorque**；命中由拳头或武器刚体的接触事件加相对速度判定（伤害 ∝ 冲量）。打完再降回去。
5. **拿武器**：手和武器之间用 Fixed/Revolute impulse joint 连接，武器质量参与模拟。瞄准方向直接驱动手臂的 targetAngle。开枪时给武器刚体加反向冲量（后坐力），Stick Fight 里霰弹枪能把自己轰飞就是这么来的。
6. **倒地和起身**：受击累计伤害或冲量超过阈值，就进入 `Knocked` 状态，把直立力和 PD 刚度降到接近 0（变成纯布娃娃），持续 t 秒。之后**分阶段恢复**：先把双腿 PD 拉回“蹲”的姿态，再按曲线逐渐打开直立力（Medium 文章观察到 Human: Fall Flat 是先抬胯再抬胸）。死亡就永久关闭。
7. **手感调参**：PD 增益都写在数据文件里；给 torso 设线性和角阻尼；地面摩擦稍高；限制最大角速度，防止布娃娃旋转爆炸。

### 3.4 参考资料（教程 / 开源）

- Unity 2D 主动布娃娃（思路通用）：`craftyclawboom/Stickman-Ragdoll-Tutorial`（MIT，配套 YouTube 视频讲平衡、跑、跳），以及 YouTube “UNITY 2D ACTIVE RAGDOLL TUTORIAL – RUN/JUMP/GRAB/SWING”（搜索摘要）。
- 通用原理：tront.xyz《Active Ragdolls》（“幽灵骨架 + PD 跟随 + 竖直扭矩”）；Jan Schneider《Balancing Of Active Ragdolls in Games》（Octodad 用头上的气球力，TABS 用射线加上提力，还有从内部平衡的做法）。
- 反面案例：gamedev.SE #212343，有人在 Unity 里做 Stick Fight 布娃娃，觉得“僵硬、发飘”。他的代码只在倾斜超过 45° 时才纠正，还给四肢加随机力，可以对照着避坑。

---

## 4. 键盘输入的坑

### 4.1 键盘冲突（ghosting / rollover）

- **原理**（Microsoft Applied Sciences）：大多数键盘是行列矩阵，某些三键组合无法区分，键盘就**拒绝上报最后一个键**。很多标着“防鬼键”的键盘也只保证部分键组。微软举的例子是 **A + W + G** 这类“斜走 + 开火”组合会丢键。另外，标准 USB 键盘协议最多同时报 **6 个普通键 + 修饰键**。
- **哪些组合容易冲突**取决于具体键盘的矩阵布线，**没有通用名单**。经验规律是：同一小块区域内多键同按（比如 WASD 加附近的 F/G/Q/E）最容易出事，两名玩家各在键盘左右两侧时冲突最少。这也是 WASD 对方向键成为惯例的原因（dev.to 文章）。Unity 论坛有人实测：按住 W + A + ↑ 时，← 能被识别，→ 不能。
- **对本项目键位的判断**：
  - P1 = WASD（左手）+ J/K/L（右手，在主键区右侧）。WASD 和 J/K/L 在主键区左右两端，冲突概率不高；但 **W + A/D + 一个动作键 + P2 同时按** 时，同时按下的普通键可能达到 5–7 个，接近或超过 6KRO 上限。
  - P2 = 方向键 + 小键盘 1/2/3。方向键和小键盘在独立区域，和主键区冲突概率低。**笔记本大多没有小键盘**，必须提供备用键位（例如 P2 的动作键用 `,` `.` `/`，或者允许改键）。
  - **4 人共用一个键盘基本不可行**（远超 6KRO，而且很难找到四块互不冲突的区域）。玩家 3、4 应该**默认用手柄**，或者接第二块键盘（Stack Exchange 上有人最后就是用两块键盘、每块两人解决的）。
- **对策**：①做一个“按键测试 / 改键”页面，显示当前按住的键，让玩家自己验证组合；②全部键位可改并存到 localStorage；③尽量避免把“必须同时按住”的动作放在同一块区域；④默认键位尽量不让 P1 同时按下超过 3 个键。

### 4.2 `KeyboardEvent.code` 和 `key`

- **游戏输入一律用 `e.code`**（物理键位，例如 `KeyW`、`ArrowUp`、`Numpad1`），不受 AZERTY/QWERTZ 布局和 Shift 影响。`e.key` 是字符，随布局变化。`keyCode` 已废弃（dev.to；MDN code 值表）。
- **UI 上显示键名**时，可以用 `navigator.keyboard.getLayoutMap()` 把 code 转成当前布局的字符（部分浏览器支持，按渐进增强处理；未在本次来源中核实）。
- 用 `e.repeat` 过滤自动重复，或者自己维护按住集合来检测“刚按下”（dev.to 推荐后者）。

### 4.3 小键盘与 NumLock

- **NumLock 关闭时**（Windows/Linux），小键盘数字键会变成导航键：`Numpad1` 的 `e.key` 变成 `"End"`，`Numpad2` 变成 `"ArrowDown"`，`Numpad3` 变成 `"PageDown"`，`Numpad0` 变成 `"Insert"`，`Numpad5` 变成 `"Clear"`，但 **`e.code` 仍然是 `Numpad1/2/3`**（devicetests.com；VS Code issue 记录 Windows 上 `code: Numpad1, key: End`）。
  - 因此**按 `code` 绑定就不受 NumLock 影响**。如果误用 `key`，NumLock 关闭时 P2 的 Numpad2 会被当成 ArrowDown，和 P2 自己的方向键“下”混在一起。
  - NumLock 关闭时，`End`/`PageDown` 这些导航键有**滚动页面**的默认行为，所以 `Numpad*` 也要放进 `preventDefault` 白名单。
  - 可以用 `e.getModifierState('NumLock')` 检测并提示玩家（用 code 绑定的话不是必需）。
- **Windows 的 Shift + 小键盘怪癖**：NumLock 开启时按住 Shift 再按小键盘数字，Windows 会伪造一次 Shift 抬起再按下的事件，相当于临时关闭 NumLock（unixpapa《JavaScript Madness》；Stack Overflow）。**所以不要把 Shift 分配给任何会和小键盘同时按的玩家。** 本项目 P1 不用 Shift，没有问题。
- Mac 键盘的小键盘位置是 Clear 键，`code` 为 `NumLock`，而且小键盘总是输出数字。

### 4.4 阻止方向键 / 空格滚动页面，以及焦点

- 在 `keydown` 里只对**白名单中的游戏键**调用 `preventDefault()`（方向键、空格、`Numpad*`、`/` 等）。不要全局拦截，否则 Ctrl+R、Tab 都会失效（dev.to）。
- 独立游戏页直接在 `window` 上监听即可。嵌入别的页面时，让 canvas `tabindex="0"` 并在点击时 `focus()`。
- **失焦清空状态**：`window.blur` 或 `visibilitychange` 时，把所有按住的键置为释放，否则切出页面再回来会有“卡住的键”。同时自动暂停（Stick-Combat 就这么做）。
- 中文用户注意（经验提示，本次没有找到权威来源）：如果开着中文输入法，按键可能被输入法截走（`e.key === 'Process'` / `keyCode 229` / `isComposing`）。建议检测到后提示“请切换到英文输入”。

### 4.5 Gamepad API（玩家 3、4）

- 浏览器支持面广（MDN 标注 Baseline，自 2017-03）。连接时触发 `gamepadconnected`；**页面加载前就插好的手柄**，要等用户按键或推摇杆后才会触发事件。
- **每帧调用 `navigator.getGamepads()` 轮询**，按 `index` 取最新对象，不要长期持有事件里的旧引用（MDN 明确建议）。
- Firefox 只在用户在页面上和手柄有过交互后才暴露手柄（防指纹）。`mapping === 'standard'` 时按标准布局读取（A=0、B=1、X=2、Y=3、LB=4、RB=5、LT=6、RT=7，D-pad 是 12–15；按 W3C 标准布局，本次只核对了 MDN 的说明，没逐个按钮核实）。
- 拔掉再插回可能复用旧的 index，所以玩家槽位要支持“按任意键加入”的绑定流程，不要写死 index。
- 摇杆要做死区（例如 0.2）。

### 4.6 建议的输入架构

```ts
type Action = 'left'|'right'|'up'|'down'|'attack'|'jump'|'pickup'; // J/K/L 的含义可在数据中定义
interface PlayerInput { held: Set<Action>; pressed: Set<Action>; released: Set<Action>; aim?: {x:number,y:number} }
interface InputSource { poll(): PlayerInput }           // 每个固定步开头调用
class KeyboardSource implements InputSource { constructor(binding: Record<string /*e.code*/, Action>) {} }
class GamepadSource  implements InputSource { constructor(padIndex: number, map: GamepadMap) {} }
// PlayerSlot[0..3] 各持有一个 InputSource；游戏逻辑只读 PlayerInput，也方便将来 AI/回放/联网
```
键盘事件只往一个全局按住集合里写；`poll()` 在固定步开头把它转成 held/pressed/released，保证每个物理步看到的输入一致（这也是以后做确定性联网的前提）。

---

## 5. 工程结构、主循环、数据驱动、地图、音频、部署

### 5.1 目录结构（TS + Vite）

```
src/
  main.ts                 启动：await initPhysics() → 加载数据 → new Game()
  core/
    loop.ts               固定步长循环 + 插值
    input/                InputManager, KeyboardSource, GamepadSource, bindings.ts
    audio.ts              Howler 封装（SFX 池、音量、解锁）
    rng.ts                可设种子的 PRNG（mulberry32 之类），全部随机都从这里取
    events.ts             简单事件总线
  physics/
    PhysicsWorld.ts       唯一直接 import Rapier 的地方（适配层，换 Planck/Box2D v3 只改这里）
    collisionGroups.ts
  entities/
    Stickman/             Ragdoll.ts（建体+关节）, Controller.ts（直立/PD/移动）, Poses.ts, states.ts
    Weapon.ts, Projectile.ts, Pickup.ts
  systems/                Combat.ts（伤害/冲量判定）, Spawner.ts（武器掉落）, Round.ts（回合/胜负）
  scenes/                 Menu, Lobby（按键加入/改键/键位测试）, Match, Results
  render/                 Renderer.ts（Pixi 或 Canvas2D 实现同一接口）, Camera.ts（自动框住所有玩家）, Fx.ts
  data/
    weapons/*.json, items/*.json, poses/*.json, tuning.json
    maps/*.json
public/                   音频、贴图
```
依赖方向是单向的：`core`/`physics` 不认识游戏；`entities`/`systems` 依赖它们；`scenes` 负责组装（这个分层和开源项目 Stick-Combat 的结构一致）。

### 5.2 固定步长循环（Gaffer “Fix Your Timestep”）

```ts
const DT = 1/60; let acc = 0, last = performance.now();
function frame(now: number) {
  let ft = (now - last) / 1000; last = now;
  if (ft > 0.25) ft = 0.25;                 // 防“死亡螺旋”（原文同款上限）
  acc += ft;
  while (acc >= DT) {
    input.pollAll();                        // 每步一次
    game.fixedUpdate(DT);                   // 控制器施力 → world.step()
    acc -= DT;
  }
  renderer.render(acc / DT);                // 用 prev/curr 插值
  requestAnimationFrame(frame);
}
```
- 物理步长永远固定（建议 60 Hz，必要时 120 Hz）。可变步长会让手感随帧率变化，严重时弹簧会爆、物体会穿墙（原文）。
- 页面隐藏时暂停循环；恢复时把 `last` 重置，避免一次塞进大量积压的时间。

### 5.3 数据驱动的武器 / 道具配置（示例）

```jsonc
// data/weapons/shotgun.json
{
  "id": "shotgun", "kind": "gun",
  "body": { "shape": "box", "w": 0.9, "h": 0.15, "density": 1.2 },
  "grip": [0.1, 0], "muzzle": [0.85, 0],
  "fire": { "mode": "semi", "cooldown": 0.8, "pellets": 6, "spreadDeg": 18,
            "projectile": "hitscan", "range": 12, "damage": 12, "knockback": 6 },
  "recoil": { "impulse": 9, "torque": 2 },  // 作用在武器刚体上，会带着人飞
  "ammo": 3, "sfx": { "fire": "shotgun_fire" }
}
// data/weapons/bat.json
{ "id": "bat", "kind": "melee", "body": {...}, "damageScale": 0.6, "minImpactSpeed": 3 }
```
- 近战伤害 = f(接触时的相对速度，或冲量) × `damageScale`，完全由物理决定，这正是 Stick Fight 的味道。
- 道具（护盾、炸弹、减重、加速等）用 `{ "effect": "...", "duration": ..., "params": {...} }`，由 `Pickup.ts` 注册的效果处理器执行。
- 姿态表 `poses/*.json`：`{ "idle": { "neck": 0, "shoulderL": -0.3, ... }, "punchWindup": {...}, "punch": {...} }`，加上各关节的 stiffness 和 maxTorque。

### 5.4 地图格式

自定义 JSON 最简单，以后也可以从 Tiled（`.tmj` 的 object layer）导出转换：
```jsonc
{
  "id": "arena_01", "size": [32, 18], "units": "m", "gravity": [0, -20],
  "killZone": { "y": -10, "xMin": -5, "xMax": 37 },
  "spawns": [[6,10],[26,10],[12,14],[20,14]],      // 支持 4 人
  "static": [ { "type": "box", "pos": [16,1], "size": [24,1], "friction": 0.8 },
              { "type": "polyline", "points": [[4,6],[10,6]], "oneWay": true } ],
  "dynamic": [ { "type": "box", "pos": [16,8], "size": [1,1], "density": 0.5 } ],
  "hazards": [ { "type": "saw", "pos": [16,4], "radius": 0.8, "kinematicPath": [[10,4],[22,4]], "speed": 3 } ],
  "weaponSpawns": { "interval": [4,8], "pool": ["pistol","shotgun","bat"], "area": [[2,17],[30,17]] }
}
```
单向平台：Rapier 用 `PhysicsHooks`/接触修改；Planck 在 `pre-solve` 里根据法线禁用接触。

### 5.5 音频

- **Howler.js**（2.2.4，MIT，gzip 约 7 KB）：默认 Web Audio，不支持时退回 HTML5 Audio，支持 sprite、多实例同时播放、立体声声像（可按角色 x 位置做左右声像），会在首次用户交互时自动解锁音频上下文，闲置 30 秒自动挂起。格式建议 **webm 为主、mp3 兜底**（官方建议）。
- 用 PixiJS 的话也可以用 `@pixi/sound`（同样基于 WebAudio，支持 sprite）。
- 程序化音效（打击、爆炸）可以直接用 WebAudio 合成。ragdoll-rumble 和 Stick-Combat 都完全用 WebAudio 合成，没有音频资源文件。

### 5.6 部署（GitHub Pages）

- `vite.config.ts`：部署到 `https://<user>.github.io/<repo>/` 时，设 `base: '/<repo>/'`。
- 仓库 **Settings → Pages → Source 选 GitHub Actions**，然后用 Vite 官方示例的 `.github/workflows/deploy.yml`（checkout → setup-node → `npm ci` → `npm run build` → configure-pages → upload-pages-artifact(`./dist`) → deploy-pages）。
- wasm：GitHub Pages 能正确返回 `application/wasm`（未在本次来源中核实）。最稳的做法是先用 Rapier 的 `-compat` 包（wasm 内联），等优化体积时再拆出 wasm。

### 5.7 为“以后联网”留的口子（现在就该做）

1. 固定步长，输入按步采样；2. 所有随机数走带种子的 PRNG；3. 物理用 Rapier 的 deterministic 包，且实体创建顺序固定；4. 游戏逻辑不依赖 `Date.now()` 或渲染帧；5. `world.takeSnapshot()` 可用于存档、回放和回滚（Rapier 的确定性是以快照哈希来定义的）。

---

## 6. 可参考的开源项目

| 项目 | 技术 | 值得看什么 | 备注 |
|---|---|---|---|
| [ctkrug/ragdoll-rumble](https://github.com/ctkrug/ragdoll-rumble) | TS + Canvas2D + Vite + Vitest，**自写 Verlet 物理** | 同键盘双人布娃娃对战；固定步长累加器；碰撞在约束松弛循环里解决，防止能量爆炸；同一个种子能精确复现一局；物理核心有单元测试 | MIT；140 次提交；代码规范，结构最接近我们的目标栈 |
| [Mr-Ahmadi/Stick-Combat](https://github.com/Mr-Ahmadi/Stick-Combat) | 纯 ES 模块 + Canvas + WebAudio | **小键盘按键方案**（P2 用 Num1/2/3 做轻击、重击、必杀，和本项目几乎一样）；键盘和手柄统一映射成命名动作；目录分层；失焦自动暂停 | 不是刚体布娃娃（自写角色物理）；部署在 GitHub Pages |
| [Aldenkun123/stick-fight-ragdoll](https://github.com/Aldenkun123/stick-fight-ragdoll) | Matter.js + Canvas | 直接模仿 Stick Fight：武器从天上掉、后坐力、KO 后切成 10 段刚体 | 只有 1 次提交；平时角色不是主动布娃娃，正好说明 Matter 的局限 |
| [Waleee7/ragdoll-riot](https://github.com/Waleee7/ragdoll-riot) | 纯 JS + Verlet + WebAudio | 自称 12 个布娃娃同屏 60 fps | 只看过 GitHub 信息，没深入 |
| [craftyclawboom/Stickman-Ragdoll-Tutorial](https://github.com/craftyclawboom/Stickman-Ragdoll-Tutorial) | Unity 2D | 主动布娃娃的平衡、跑、跳脚本（思路可移植） | MIT，配套视频 |

我没有找到**完整复刻 Stick Fight、又用 Rapier/Box2D 做主动布娃娃的成熟 web 开源项目**，所以这一块需要自己实现。上表里的项目可以分别参考输入、循环、结构和手感反馈（屏幕震动、顿帧、闪光）。

---

## 7. 最终推荐栈与理由

**TypeScript + Vite + Rapier2D（deterministic-compat）+ PixiJS v8（原型期可以先用 Canvas2D）+ Howler.js + 自写固定步长循环、输入层和数据驱动配置，部署到 GitHub Pages。**

理由：
1. **主动布娃娃的核心是“有上限的 PD 关节马达 + 外力直立”**。Rapier 的关节马达本身就是 PD 控制器，可以设刚度、阻尼和最大力，还有 Multibody 关节保证骨架不被拉开。在现有 JS 引擎里，它和需求最贴合，自研的部分最少。
2. **子弹和快速投掷物**：Rapier 对静态几何有自动 CCD，对动态体可以按物体开 CCD，再配合射线做 hitscan，基本不会穿模。
3. **以后联网**：Rapier 是唯一在 JS/wasm 层**官方承诺跨平台确定性**并提供世界快照的选项。Planck 和 Matter 都不保证跨平台。
4. **维护状态**：Rapier（2026-09）和 Planck（2026-10）都活跃；Matter 自 2024-06 没再发版；Box2D v3 的 web 包装零散或停更。
5. **代价和对策**：Rapier 约 0.9 MB gzip 的 wasm，要异步初始化。对一个桌面端本地对战游戏来说可以接受，加载时显示进度条即可。如果体积或 wasm 成为硬约束，**`PhysicsWorld` 适配层**能让我们换成 Planck.js（PD 改成自己用速度马达实现，其余代码不动）。
6. **渲染选 PixiJS 而不是 Phaser**：我们需要自己掌控循环和物理，Pixi 只负责画，边界最干净。Phaser 4 的场景和加载器很方便，但它的物理、输入和循环要和我们的设计对齐，反而多出摩擦。

**建议的第一个里程碑**（验证风险最高的部分）：一张平地加两个火柴人，只做直立 + 走 + 跳 + 出拳 + 被打倒再起身，调到“软而可控”的手感。然后加一把带后坐力的手枪和 hitscan，再加小键盘和手柄的输入测试页。

---

## 8. 来源（本次实际打开的页面）

物理引擎
- Rapier JS 确定性：https://rapier.rs/docs/user_guides/javascript/determinism
- Rapier JS 关节与马达（PD）：https://rapier.rs/docs/user_guides/javascript/joints
- Rapier 关节约束 / Multibody：https://rapier.rs/docs/user_guides/javascript/joint_constraints
- Rapier 刚体 / CCD：https://rapier.rs/docs/user_guides/javascript/rigid_bodies
- Rapier npm（0.21.0 元数据）：https://registry.npmjs.org/@dimforge/rapier2d-compat/latest （包变体和确定性说明见 https://www.npmjs.com/package/@dimforge/rapier2d ，取自搜索摘要，与 rapier.rs 文档对照）
- Planck.js 局限 / 确定性：https://piqnt.com/planck.js/docs/limitations.html
- Planck npm（1.5.1）：https://registry.npmjs.org/planck/latest
- Matter.js 仓库：https://github.com/liabru/matter-js
- Box2D 旋转关节 API（3.2，targetAngle/spring）：https://box2d.org/documentation/group__revolute__joint.html
- Box2D 确定性博文：https://box2d.org/posts/2024/08/determinism/
- phaser-box2d 仓库：https://github.com/phaserjs/phaser-box2d ；npm 元数据：https://registry.npmjs.org/phaser-box2d/latest
- @vworlds/box2d3-wasm（说明上游已不维护）：https://npm.io/package/@vworlds/box2d3-wasm
- 体积：本地 `npm pack` 后实测 gzip -9（matter.min.js、planck.min.js、rapier `.wasm` 和 `-compat` 的 `rapier.mjs`）；API 签名在 `@dimforge/rapier2d@0.21.0` 的 `dynamics/impulse_joint.d.ts` 和 `planck@1.5.1` 的 `dist/planck.d.ts` 中核对

渲染 / 框架
- Phaser v4.0.0 发布说明：https://github.com/phaserjs/phaser/releases/tag/v4.0.0
- PixiJS 官网（v8.23.0，WebGPU/WebGL）：https://pixijs.com/
- Kaplay 状态：版本来自 npm registry（3001.0.19 / next 4000.0.0-alpha.27.1）

主动布娃娃
- Landfall 物理动画采访（TABS / Stick Fight）：https://www.gamedeveloper.com/design/how-landfall-games-finds-the-fun-in-physics-engines
- Stick Fight 新闻资料（“用了 TABS 物理系统”）：https://landfall.se/stick-fight-press-kit
- Active ragdoll 平衡分析：https://medium.com/@jacasch/balancing-of-active-ragdolls-in-games-367f146b25fb
- Active ragdoll PD 概念：https://tront.xyz/tutorials/active-ragdolls/
- 反面案例：https://gamedev.stackexchange.com/questions/212343/stickfight-the-game-ragdoll-physics

输入
- 键盘冲突原理（Microsoft）：https://www.microsoft.com/applied-sciences/projects/anti-ghosting
- 双人同键盘实践：https://dev.to/imagebear/the-hidden-complexity-of-two-player-browser-games-a-practical-guide-to-keyboard-input-4gea
- KeyboardEvent.code 值表（MDN）：https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_code_values
- 小键盘与 NumLock：https://devicetests.com/keycode/numpad
- Gamepad API（MDN）：https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API
- （以下仅为搜索摘要，未打开全文：Windows Shift + 小键盘怪癖 https://unixpapa.com/js/key.html ；4 人同键盘讨论 https://gamedev.stackexchange.com/questions/124670 ；Unity 论坛 WASD + 方向键冲突实测 https://discussions.unity.com/t/local-multiplayer-single-keyboard-how-to-separate-wasd-p1-and-arrow-keys-p2/1731113 ；Rapier 确定性 issue https://github.com/dimforge/rapier/issues/797 ；Matter 缺少关节类型 issue https://github.com/liabru/matter-js/issues/472 ）

工程
- 固定步长：https://gafferongames.com/post/fix_your_timestep/
- Vite 静态部署 / GitHub Pages：https://vite.dev/guide/static-deploy
- Howler.js：https://github.com/goldfire/howler.js

开源参考
- https://github.com/ctkrug/ragdoll-rumble
- https://github.com/Mr-Ahmadi/Stick-Combat
- https://github.com/Aldenkun123/stick-fight-ragdoll

## 9. 未能确认 / 需要后续验证的点

- Rapier 默认包是否真的跨平台确定：官方 JS 文档和 npm README 说法不一致，本报告按保守做法选 deterministic 包。
- Phaser 4 内置物理系统的具体变化，没有逐项核对。
- `@vworlds/box2d3-wasm` 是否已正式发布到 npm（README 说没有，npm.io 显示 7.0.0）。
- 具体哪些按键组合会冲突取决于硬件，无法给出通用名单，需要用键位测试页在目标键盘上实测。
- 中文输入法截获按键的具体表现，以及 `navigator.keyboard.getLayoutMap()` 的浏览器支持情况，本次没有找到权威来源。
