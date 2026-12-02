# Stick Fight: The Game 机制调研（用于浏览器复刻：本地双人，架构预留 4 人）

> 调研日期：2026-12-02。所有数据来自下文「来源」中实际打开过的页面。社区 wiki/攻略的数值彼此偶有出入（版本更迭），表中会并列标注；**标「未核实」的是推断或通用知识，未找到一手出处**。

---

## 0. 一句话概括
2–4 人、无单机/无 AI 的物理派对格斗：火柴人是**由力驱动的主动布娃娃**（沿用 TABS 的物理动画系统），每回合换一张小地图，武器周期性从天上掉落，**最后存活者赢一回合**，回合秒切，比赛默认无限进行、只累计胜场。

---

## 1. 核心循环与规则

| 项目 | 原作做法 | 来源 |
|---|---|---|
| 人数 | 2–4 人，本地/在线，可混合；**无单人模式、无 bot** | Steam 商店页；Landfall FAQ |
| 回合胜负 | 最后存活者胜（Last stick standing）。打空血或掉出地图都算死 | NWR 评测；Wikipedia |
| 死亡方式 | ①血量归零 ②掉出屏幕/虚空（即死）③环境：尖刺、尖刺球、激光即死；岩浆 35 伤害；爆炸桶 10–55；蛇咬 5/25 | Comprehensive Guide；Wikipedia |
| 血量 | 默认 100 HP，房主可改（社区提到 1 HP 模式、200、300 HP）；**屏幕不显示血条**（刻意制造紧张感）；可选「HP 自动回复」 | In Depth Guide；NWR 评测；Steam 讨论 |
| 部位伤害 | 爆头 ×2，脖子 ×1.5 | Comprehensive Guide |
| 徒手 | 拳/踢 22 伤害，100 HP 下约 5 下打死 | Comprehensive Guide；In Depth Guide |
| 投掷武器 | 任意武器投掷命中约 55 伤害；身体 2 下死，头 1 下死（100 HP） | Comprehensive Guide；In Depth Guide |
| 比赛结构 | **原作没有「先到 N 胜」**：地图一张接一张无限轮换，只显示累计胜场（可开关 Show Wins）。社区赛自定「先到 25」；有 mod 专门加「First To N」 | Steam 讨论(1840188800805409705)；In Depth Guide；Thunderstore First To N（搜索摘录）；sf-multiplayer README（搜索摘录） |
| 地图轮换 | 按顺序或「Random Order」随机；可按系列/单图开关；100 张官方图 + 创意工坊 | In Depth Guide；Steam 商店页 |
| 回合开始 | 开局有约 **3 秒倒计时**，玩家可提前规划路线 | Comprehensive Guide（Beginner Strategies） |
| 回合结束→下一回合 | 一回合仅几秒到几十秒，胜负一出立即切下一张图。**具体结束延迟秒数未找到出处**（建议复刻用 2–3 s 慢镜+胜者展示） | ysyk33 评测（搜索摘录）；NamuWiki（搜索摘录）；延迟值未核实 |
| 同归于尽 | 原作可能出现双方几乎同时死亡；社区服用 ping 判先后。复刻建议：同帧全灭判平局重开 | sf-multiplayer README（搜索摘录） |
| Boss 关 | 万圣节图中有南瓜，拿到者变 Boss（巨量血+特殊技能），其余人合力击杀 | Wikipedia；Comprehensive Guide |

**复刻建议（2P→4P）**：做成「先到 N 胜（默认 5，可选 3/10/无限）」更适合本地派对；胜者进下一图；平局不计分。

---

## 2. 操作与手感

### 2.1 原作按键（键鼠）
| 动作 | 默认键 | 说明 |
|---|---|---|
| 左右移动 | A/D 或 ←/→ | |
| 跳 | W / ↑（另有 Space/Q） | 有二段跳 + 蹬墙跳 |
| 下 | S / ↓ | **快速下落**；站立时按住可「锚定」不被传送带带走 |
| 攻击 | 鼠标左键 / C | 徒手=拳/踢，持枪=射击，持近战=挥砍；**朝鼠标方向** |
| 格挡 | 鼠标右键 / V | 朝鼠标方向举盾 |
| 投掷 | F / B | 把手上武器朝瞄准方向扔出 |
| 瞄准 | 鼠标（手柄用右摇杆） | 360° 自由瞄准 |

来源：Landfall FAQ；Steam 控制指南；In Depth Guide；Gameindustry.com 评测（手柄：左摇杆移动、右摇杆瞄准、LT 盾、RT 攻击、A 跳）。

> ⚠️ **复刻关键问题**：原作靠鼠标/右摇杆做 360° 瞄准，两人共用一个键盘时没有第二只鼠标。可选方案：
> 1. **8 方向瞄准**：攻击方向 = 当前方向键组合（含上/下），无方向时朝面朝方向（类似 Duck Game）；
> 2. 额外两键微调枪口角度（如 Q/E 旋转），连续瞄准；
> 3. Gamepad API 接手柄：右摇杆 360° 瞄准（为 3–4 人做准备）。
> 推荐 1 为默认、3 为扩展；输入层抽象成 `{moveX, jump, down, aimVec, attack, block, throw}`，键盘/手柄都映射到它，天然支持 4 人。

### 2.2 移动特性（社区技巧=物理系统的「涌现」，复刻要能自然出现）
- **出拳推进（Punch-boost）**：出拳会让身体朝出拳方向小幅位移；空中第一拳推进最大。→ 拳的反作用力施加在躯干上。
- **格挡+出拳跳（Block-Punch Jump）**：跳起后几乎同时按盾和拳，得到最高的徒手跳跃；盾本身也会影响动量。
- **投掷推进**：扔武器同样给自身一个朝投掷方向的冲量。
- **后坐力跳/飞**：霰弹、加特林朝下打可以「飞」；空中后坐力更明显，常把自己打出地图。
- **蹬墙弹/双墙攀爬**：贴墙跳可反向加速（社区称约 +75%），两墙间来回蹬可快速爬升。
- **快速下落/慢落**：按住下快速坠落（Slam）；空中连拳/连按上可减缓下落（Punch-glide）。
- **踩武器跳**：武器是物理实体，可以站在上面，落地即重置跳跃。
- **拾取微抖**：捡起武器时身体有轻微位移。
来源：gameplay.tips 进阶移动指南；Steam「Basic and advanced movement」指南；In Depth Guide；NWR 评测（二段跳、蹬墙跳）。

### 2.3 格挡（Block / Parry）
- 盾朝瞄准方向展开，**按住时盾逐渐缩小**，覆盖范围变小；松开约 3–5 秒恢复（有冷却，防止常驻举盾）。
- 时机格挡：近身攻击被挡时有特殊音效并**让攻击者短暂僵直**；格挡可**反弹子弹**（成就「Ricochet」=用反弹子弹击杀）。
- 近战武器也可格挡；剑可挡子弹但大概率被打飞脱手。
来源：Fandom Blocking 页；In Depth Guide（Defense）；Comprehensive Guide（Ricochet）；NWR 评测（block 有 cooldown）；Fandom Weapons（Sword）。

### 2.4 布娃娃 / 主动布娃娃原理（Landfall 官方描述）
Stick Fight 是 Wilhelm Nylund 用 **TABS 的物理系统**在 game jam 中做出的（Landfall 新闻稿）。TABS/Stick Fight 的角色不是关键帧动画，而是：
1. **每个肢体都是有质量的刚体**，由关节相连，重力会让它瘫倒；
2. **站立**：从头部向下打射线（长度≈身高），命中地面才给躯干和头施加向上的力（像提线木偶）；脚着地时，头离接触点越近施力越大，完全直立时施力减小（力-距离用动画曲线定义）；
3. **平衡**：比较两脚中点与质心，偏离时抬起一只脚往质心方向迈步；
4. **行走**：大腿按动画曲线来回施加扭矩，脚交替施加上/下力；腿脚设很低摩擦，方便迈步；
5. **持武器**：手与武器用关节锁定，武器有一个想保持的相对位置/角度（比如剑想在躯干前 50 cm 并朝上），用力把它拉过去——所以枪会晃、会被后坐力抬起；
6. **挥砍**：按动画曲线在武器「力点」先反向蓄力再正向猛推（自带起手提示）；
7. **组件化**：站立/平衡/步伐/旋转各是独立脚本；蛇用同一套移动但没有站立组件；
8. **小而快的子弹不用物理模拟**，而是每帧沿轨迹做线段检测（防穿透）；
9. **2D 约束技巧**：Stick Fight 跑在 Unity 3D 物理里锁 Z 轴，箱子会莫名滑开，最终用两个无摩擦隐形平面把所有物体夹在 1 m 厚的夹层中解决。
10. 物理动画导致**联网同步困难**（官方在论坛承认）。
来源：RPS《The unknowable chaos of physics in TABS》；Game Developer《How Landfall finds the fun in physics engines》；Landfall 新闻稿；Steam 讨论「Better syncing?」。

**复刻建议（浏览器）**：
- 2D 引擎用 Matter.js（或 Planck.js/Box2D 更稳），或像 ragdoll-rumble 一样自写 Verlet + 约束。
- 火柴人 ≈ 6–10 个刚体（头、躯干、上下臂、大小腿），旋转关节 + 角度限制。
- 「主动」部分：①躯干/头部向上悬挂力（地面射线命中时）②躯干角度 PD 伺服（保持直立）③移动=给躯干/髋水平力 + 程序化腿摆④手臂 PD 指向瞄准方向，武器焊在手上。
- **受击**：冲量施加到被击中的肢体；大冲量时临时降低伺服强度（=「软化/眩晕」若干百毫秒），产生被打飞的布娃娃感；死亡时关闭所有伺服=真布娃娃。
- 固定步长（60 Hz）+ 累加器；子弹用射线/线段检测而非刚体。
- 仅本地多人可完全避开原作最大槽点（同步）。

### 2.5 击退 / 僵直
- 每把武器有独立「Knockback」（击中对方的推力）和「Recoil」（对自己的反冲，方向分向上/向后/向前）。Laser、Deagle、Blink Dagger 击退极高；Laser 一发即可把人打出地图。
- **未找到「眩晕值/硬直条」类系统**的出处；可见的「僵直」只有：被成功格挡后的短暂定身、冰枪减速、胶水枪粘住、时间泡冻结。复刻建议用「受击冲量 → 临时降低平衡力」来自然产生踉跄（未核实原作是否如此实现）。
来源：Comprehensive Guide（每把武器 Knockback/Recoil 字段）；Fandom Weapons。

---

## 3. 武器

### 3.1 通用规则
| 规则 | 说明 | 来源 |
|---|---|---|
| 出现方式 | 回合中**周期性从屏幕上方掉落**（武器本体直接掉，不是箱子）；部分地图开局就摆好武器（西部、Laser8 光剑、Halloween 专属枪） | Wikipedia；In Depth Guide（"until a weapon falls from the sky"）；Comprehensive Guide |
| 频率 | 房主可调「Weapon Spawn」档位（社区赛用 High）；**具体秒数未找到**。每把武器有权重（抽签数），稀有武器如 RPG、God Pistol 掉率低 | In Depth Guide；Zilotron 讨论；Thunderstore Spawn Rate Changer（搜索摘录）；Comprehensive Guide |
| 落点 | 随机；社区观察「上一把落左边，下一把多落右边」 | In Depth Guide（Prediction）；Steam 讨论「Weapon spawning」 |
| 拾取 | 空手时**碰到即自动拾取**；可选「Auto Pickup」=持枪时碰到新枪也自动换（旧枪被往上弹出） | In Depth Guide；gameplay.tips |
| 投掷 | F 键朝瞄准方向扔出，造成约 55 伤害；扔出后有短暂**拾取冷却**；剑/矛会从墙面反弹 | Comprehensive Guide；In Depth Guide；Steam movement guide |
| 被打掉 | 拳/踢/子弹打中对方的枪可使其脱手 | Steam 控制指南；In Depth Guide（Weapon Disarm） |
| 弹药耗尽 | 除 God Pistol 外都有限弹，**打空即「坏掉」消失**（原作有 bug：扔出再捡回会回满弹药） | In Depth Guide（Reloading）；Comprehensive Guide |
| 武器是物理物体 | 持有时也有碰撞体，可挡子弹（当盾）、可被打飞、可站上去 | gameplay.tips |
| 快速连发 bug | 刚捡起时连点可无视后坐力精准连射（Quickdraw） | Comprehensive Guide |

### 3.2 武器表
数值主要取自 Fandom Weapons 页（F）与 Steam Comprehensive Guide（C），二者版本不同，冲突时并列。射速括号为 wiki 给出的射击间隔（秒）。

| 武器 | 类别 | 伤害 | 弹药 | 射速 | 后坐/击退 | 特殊效果 |
|---|---|---|---|---|---|---|
| 拳/踢（Fists） | 徒手 | 22 (C) | ∞ | 中 | 向前推进 | 可打落对方武器 |
| Pistol 手枪 | 手枪 | 25 (F) / 32 (C) | 15 | 0.1 | 低 | 最弱，精度差 |
| Revolver 左轮 | 手枪 | 35 (F) / 44 (C) | 6 | 点多快打多快 | 后坐极大向上 | 慢点打才准 |
| Desert Eagle 沙鹰 | 手枪 | 70 (F) / 56 (C) | 15 | 0.1 | 击退很高 | 2 枪死，爆头 1 枪 |
| Uzi 微冲 | 手枪 | 14 (C) | 40 | 高（按住连发） | 低后坐、中击退 | 适合把人推下去 |
| God/Gold Pistol 金手枪 | 手枪 | 30–60 (C) | **∞** | 点多快打多快 | 低 | 子弹落点小爆炸；稀有；脱手即消失 |
| AK-47 | 步枪 | 23 | 30 | 0.12 自动 | 中后坐 | 5 枪死/爆头 3 |
| M16 | 步枪 | 15 (F) / 20 (C) | 90 (30×3 连发) | 三连发 | 低 | |
| M1 | 步枪 | 40 (F) / 35 (C) | 8 | 半自动 | 中 | 精准 |
| Sniper 狙击 | 步枪 | 75 | 5 | 0.7 | 中高 | **激光瞄准线**；爆头必杀 |
| Military Shotgun 军用霰弹 | 霰弹 | 每粒 5–6 | 10 | 中 | 中等后坐 | 5 粒窄散布 |
| Sawed-Off 短管霰弹 | 霰弹 | 45 (F) / 每粒 10–30 (C) | 10 | 0.7 | **全游戏最大后坐** | 5 粒宽散布；可当火箭跳 |
| Bouncer 弹跳枪 | 步枪 | 35 (F) / 45 (C) | 30 | 0.12 | 低 | 子弹反弹 ~6 次，易自杀 |
| Grenade Launcher 榴弹 | 爆炸 | 50–80 (按距离) | 5–6 | 中 | 中 | 抛物线、延时爆炸、范围伤害 |
| Thruster 推进器（烟花枪） | 爆炸 | 爆炸 7–15 | 20 | 高 | 低 | **粘在目标上持续推力**，粘多了把人推出地图，数秒后爆 |
| RPG 火箭筒 | 爆炸 | 70~秒杀 | 3 | 1.0 | 高 | 大范围、火箭跳、易炸到自己；稀有 |
| Snake Gun 蛇枪 | 蛇 | 蛇咬 5 | 6 | 高 | 高向上 | 发射追踪蛇，**蛇 HP = 玩家 HP**；会反咬射手 |
| Snake Shotgun | 蛇 | 5 | 10 | 低 | 同短管 | 一次 3 条蛇（±22.5°） |
| Snake Grenade Launcher | 蛇 | 5 | 5–6 | 中 | 低 | 落地爆出 4 条蛇（十字） |
| Snake Launcher | 蛇 | 巨蛇 25 | 3 | 1.0 | 高 | 巨型重蛇（2× 玩家 HP），可撞碎冰 |
| Snake Minigun | 蛇 | 5 | 40 | 很高 | 后坐大 | |
| Flying Snake Launcher | 蛇 | 25 | 3 | 1.0 | 高 | 带翅膀、基本无视重力的巨蛇 |
| Lava Spike Ball | 岩浆 | 尖刺 20–40 | 5 | 0.6 | 低 | 榴弹落地炸出 24–25 根尖刺 |
| Lava Beam | 岩浆 | 秒杀 (215) | 25 | 0.5 | 低 | 先出瞄准线，延迟后出光束，**穿墙** |
| Lava Stream | 岩浆 | 持续 ~60/s | 6–10 s 持续 | 连续 | 击退高 | 无限距离持续光束，不穿墙 |
| Lava Spray | 岩浆 | 5–20 | 40–45 | 0.07 | 击退高 | 抛物线液滴，短射程，易打落武器 |
| Lava Spike Gun | 岩浆 | 10–15 + 尖刺 | 25 | 0.05 | 低 | 命中面后反向弹出 3 根尖刺 |
| Sword 剑 | 近战 | 60 (F) / 68 (C) | 25 次 | 0.5 | 向前冲刺 | 挥砍带突进，可空中借力；可挡子弹；投掷强 |
| Spear 长矛 | 近战 | 20 | 25 次 | 0.5 | 击退高 | 攻击距离长，像标枪一样投掷；可当移动掩体 |
| Blink Dagger 闪烁匕首 | 近战 | 秒杀 (F) / 22–50 (C) | 25 次 | 0.2 | 击退极高 | 每次攻击**朝瞄准方向瞬移**，可穿墙 |
| Time Bubble 时间泡 | 其他 | 12.5 + 泡爆 200 | 5 | 0.5 | 无 | 慢速弹，命中处生成冻结泡，数秒后爆炸，伤害按被包住比例 |
| Laser（激光 AK） | 其他 | 10 | 60 | 0.05 | **击退极高** | 一发可把人打飞出图；推箱子/平台；脱手消失 |
| Ice Gun 冰枪 | 其他 | ~8 | 40 | 0.1 | 中 | 命中处结冰块，**减速** |
| Black Hole 黑洞 | 其他 | 接触即死 | 1 | — | 低 | 命中后不断膨胀吸人，约 1 分钟才停；射手也会被吸 |
| Glue Gun 胶水 | 其他 | 5 | 40 | 0.08 | 低 | 把人/武器粘在墙或地上 |
| Minigun 加特林 | 其他 | 5 (C) / 12 (F) | 200 | 0.03 | 后坐大 | 朝下打=喷气背包；极难控 |
| Flamethrower 火焰喷射 | 其他 | 灼烧 5/s × 6 s | 100 | 0.03 | 低 | 火团落地持续燃烧，粘人点燃 |
| Laser Sword 光剑 | 地图限定 | 秒杀/100 | 25 | 0.3 | 高 | 仅 Laser8，激光守护 |
| Pumpkin Launcher | 地图限定 | 0–35 | 15 | 0.3 | 击退很高 | 仅 Halloween10，南瓜在地形上反弹 |

已移除/未启用（文件中存在）：Laser Planter、旧 Shotgun、Riot Shield、Fan、Bow、Lava Whip、黄金系列等。
来源：Fandom Weapons；Steam Comprehensive Guide；Steam「Weapons」指南（Psymon²）。

**复刻首批建议（约 12 把，覆盖全部设计维度）**：手枪、左轮、AK、狙击（激光线）、短管霰弹（后坐飞行）、加特林、榴弹、RPG、蛇枪（AI 实体）、激光 AK（超高击退）、剑（突进+挡弹）、长矛（长距离+投掷）。第二批：弹跳枪、推进器、时间泡、黑洞、冰枪、胶水、闪烁匕首。

---

## 4. 道具 / 环境 / 地图机关

| 机关 | 效果 | 出现地图系列 |
|---|---|---|
| 虚空（出界） | 即死 | 全部 |
| 尖刺 / 尖刺球 | 即死（Boss 刺 35） | Castle 等 |
| 摆动尖刺球（链子可站） | 周期摆动即死；链子可当高台 | Castle10 |
| 滚动巨型尖刺球 | 横扫全图，需躲进缝隙或用后坐力飞过 | Castle15 |
| 岩浆 / 岩浆流 | 接触 35 伤害（4 下死） | Lava |
| 下沉/上涨的岩浆地面 | 地面逐渐变化逼迫移动 | Lava |
| 可破坏锁链 + 悬挂平台 | 打断锁链让平台坠落 | Lava、Castle |
| 爆炸桶 | 延时爆炸，按距离 10–55 | Western 等 |
| 蛇桶 | 藏蛇，蛇会主动追人 | Western |
| 可破坏冰块 | 受力碎裂，碎块伤人 | Winter/Ice |
| 可推动的大箱子堆 | 整张图由箱子叠成，可推倒/打塌 | Desert |
| 巨型激光 | 碰到即死；有的定时开关、有的随平台摆动 | Laser |
| 旋转/动量平台、铰链台阶 | 站在边缘会压动平台；可借力 | Factory |
| 上下移动方块/平台 | 可借力跳高 | Factory7、Factory9 |
| 传送带（treadmill）+ 带过来的障碍 | 把人推向虚空；按住下可锚定 | Factory11/12 |
| 收缩挤压墙 | 墙向内挤压 | Castle9 |
| 时隐时现平台 | 定时出现/消失 | Halloween |
| 灌木 / 树 | 可藏身、藏武器 | Woods |
| Boss 南瓜 | 拿到变 Boss（大量 HP+特技） | Halloween 2/5/8/11 |

**能力型道具（Power-up）**：除 Boss 南瓜外**未发现**任何加速/护盾/回血类拾取物；原作的变数全部来自武器与地图机关。
来源：Fandom「Stick Fight: The Game」页（各地图系列）；Steam Comprehensive Guide（Your Enemies、Maps）；In Depth Guide（Environment）；Wikipedia。

**复刻首批地图建议（6–8 张即可起步）**：平地+两侧虚空；箱子堆（可推塌）；摆动尖刺球；传送带；可断锁链平台；冰面（可破坏）；激光开关；岩浆下沉。

---

## 5. 为什么好玩 / 设计经验 / 常见槽点

### 好玩的原因
1. **极短回合、零等待**：死了几秒后就是新一回合新地图，「很难生气」（NWR）；一局几秒到几十秒（ysyk33、Wikipedia「前 5 秒就可能死」）。
2. **上手 4 个键**（移动/跳/攻击/格挡+投掷），无教程也能玩，适合非玩家（Kotaku 评价、NWR、heypoorplayer）。
3. **物理带来的随机与喜剧**：手臂和武器跟着物理飘，后坐力让枪口乱跳，「瞄准不可预测反而更好笑」，新手也能赢（Save or Quit）。自杀式失误（后坐力把自己打下去、弹跳枪打自己）是笑点。
4. **武器是主角**：抢武器=抢主动权；「谁先拿到枪谁赢」是核心张力（TapTap 评论虽是吐槽，也说明了这点）。
5. **技巧上限**：出拳推进、格挡跳、蹬墙、投掷、Quickdraw 等让高手明显强于新手——「易学难精」（Steamyze 汇总）。
6. **爽快反馈**：音效、屏幕震动、火柴人颜色的「血」（ysyk33、Spieleratgeber NRW）；致敬 2000 年代 flash 火柴人动画的怀旧（Wikipedia）。
7. **隐藏血量**提升紧张感（NWR）。

### 常见批评
- 在线**延迟/不同步**严重（物理动画难同步，官方承认）——本地复刻天然规避。
- **没有单机/bot**，人少就玩不了（Nintendo Blast、Project N）。→ 复刻可考虑后期加简单 AI。
- 内容重复、长期无更新（Steamyze 汇总）。
- 「拿到枪就赢」、随机性压过技术，易挫败（TapTap、Spieleratgeber NRW）。→ 可调掉率、限制强武器权重、给徒手更多反制（格挡反弹）。
- 没有血条/低血预警，新手不知道自己还剩多少血（TapTap）。→ 复刻可做「可选显示」或受伤时火柴人变色/流血粒子。
- 老 bug：穿墙、回合不结束、捡不起武器（Steamyze）；拳打很难控制（NWR）。
- 每次退出后从第一张图开始（TapTap）。

### 给复刻的设计要点
- 物理要「软」：伺服力有限，受击时短暂放松 → 有布娃娃感但仍可操控。
- 回合节奏：3 s 倒计时 → 战斗 → 胜者确定后 2–3 s 慢镜/展示 → 自动下一张图。
- 武器生成用**加权随机 + 间隔计时**，并保证开局 5–8 s 内就有第一把，避免长时间徒手。
- 武器打空消失（不要复刻「扔了捡回回满弹」bug）。
- 所有攻击给「施力者反作用力」，自然产生 punch-boost/recoil-jump 等涌现技巧。

---

## 6. 同类游戏与可参考的开源项目

### 6.1 同类游戏（用于借鉴，**以下为通用知识，未逐一打开来源核实**）
| 游戏 | 可借鉴点 |
|---|---|
| Gang Beasts（Boneloaf） | 3D 软体布娃娃，抓取+扔出场外为主要胜利方式，环境杀 |
| Duck Game（Landfall 合集里也有） | 一击即死、武器掉落、8 方向瞄准、回合极短——**键盘瞄准方案最值得参考** |
| ROUNDS（Landfall） | 1v1 回合制，败者选卡牌强化 |
| Supreme Duelist Stickman（手游） | 火柴人布娃娃 + 简化双按钮操作，适合本地同屏 |
| Human: Fall Flat | 主动布娃娃控制手感 |
| Totally Accurate Battle Simulator | 与 Stick Fight 同一套物理动画系统（见 §2.4） |
（Steam 商店页确认 Stick Fight 与 Duck Game、Move or Die、Ultimate Chicken Horse、INVERSUS 同捆为「Multiplayer Party Pack」。）

### 6.2 开源 Web 实现（实际打开过的仓库）
| 仓库 | 技术 | 值得参考的部分 |
|---|---|---|
| [ctkrug/ragdoll-rumble](https://github.com/ctkrug/ragdoll-rumble)（MIT） | TS + Canvas，**自写 Verlet + 距离/角度约束**，固定步长 | 布娃娃稳定性（碰撞在约束迭代内解决，防止能量爆炸）；打击感（震屏、闪白、顿帧）；单键盘双人 |
| [LakshmiNarayanan2003/grabshift](https://github.com/LakshmiNarayanan2003/grabshift)（MIT） | TS + Vite + **Phaser 3 + Matter.js**，60 Hz 固定步长 | 10 刚体 9 关节人形、软角度伺服 + 地面悬挂力站立（与 TABS 思路一致）、Round/Input/Bot/Effects 系统拆分、确定性测试——**架构最值得抄** |
| [Aldenkun123/stick-fight-ragdoll](https://github.com/Aldenkun123/stick-fight-ragdoll)（MIT） | **Matter.js** + 纯 Canvas，无构建 | 概念最接近 Stick Fight：武器从天而降、出界/打空血、先到 5 胜、后坐力用 `applyForce`；但只在 KO 时才变布娃娃（非全程主动布娃娃） |

仅见于搜索摘录、**未打开**的其他仓库：deepgram/stick-fighter（程序化骨骼动画博客）、Mr-Ahmadi/Stick-Combat、Waleee7/ragdoll-riot（12 个布娃娃 60 fps）、morbeo/stick2、LemonIO-007/stick-fight-online。

### 6.3 主动布娃娃教程（搜索摘录，未打开）
- Unity 论坛「Stick Fight movement system」「Active Ragdoll 2d」：做法均为刚体+铰链+角度限制，再用力/扭矩驱动。
- Game Developer《8 Tips For Animating Active Ragdolls》：出拳时**临时增大拳头质量几帧**，让身体跟着「探身」——简单有效的打击感技巧。

---

## 7. 浏览器复刻的建议架构（基于以上研究的推论）
```
Game
 ├─ InputSystem      键盘(2套)/Gamepad(最多4) → PlayerInput{moveX, jump, down, aim, attack, block, throw}
 ├─ PhysicsWorld     Matter.js/Planck，60Hz 固定步长，碰撞分组(玩家i/武器/子弹/地形)
 ├─ Fighter[0..3]    布娃娃(8~10刚体) + 主动控制器(站立力/平衡伺服/手臂瞄准伺服) + HP + 持有武器
 ├─ WeaponSystem     武器定义表(JSON：伤害/弹药/间隔/后坐/击退/散布/弹种/特效)，掉落计时+加权随机
 ├─ ProjectileSystem 射线/线段检测子弹、物理弹(榴弹/火箭)、反弹、爆炸
 ├─ HazardSystem     即死区/伤害区/可破坏物/移动平台(地图数据驱动)
 ├─ RoundSystem      倒计时→战斗→胜负判定(存活数≤1)→慢镜→换图；比分先到N
 ├─ MapLoader        JSON 地图(地形、出生点×4、机关、预置武器)
 └─ Effects/Audio    震屏、顿帧、粒子(玩家颜色血)、WebAudio
```
玩家数组与出生点从一开始就按 4 人设计，2 人只是 `players.length = 2`。

---

## 来源（实际打开）
- Steam 商店页：https://store.steampowered.com/app/674940/Stick_Fight_The_Game/
- Fandom Weapons：https://stickfightgame.fandom.com/wiki/Weapons
- Fandom 游戏总览（地图系列）：https://stickfightgame.fandom.com/wiki/Stick_Fight:_The_Game
- Fandom Blocking：https://stickfightgame.fandom.com/wiki/Blocking
- Steam 指南「Weapons」(Psymon²)：https://steamcommunity.com/sharedfiles/filedetails?id=1153249149
- Steam 指南「Stick Fight: A Comprehensive Guide」：https://steamcommunity.com/sharedfiles/filedetails/?id=1500250345
- Steam 指南「Basic and advanced movement and combat methods」：https://steamcommunity.com/sharedfiles/filedetails?id=1257747898
- Steam 指南「In Depth Guide to Stick Fight」：https://steamcommunity.com/sharedfiles/filedetails?id=2821046017
- gameplay.tips 进阶移动：https://gameplay.tips/guides/1800-stick-fight-the-game.html
- Rock Paper Shotgun（Nylund 讲 TABS/Stick Fight 物理）：https://www.rockpapershotgun.com/the-unknowable-chaos-of-physics-in-totally-accurate-battle-simulator
- Game Developer（Landfall 物理动画）：https://www.gamedeveloper.com/design/how-landfall-games-finds-the-fun-in-physics-engines
- Wikipedia：https://en.wikipedia.org/wiki/Stick_Fight:_The_Game
- GitHub ragdoll-rumble：https://github.com/ctkrug/ragdoll-rumble
- GitHub grabshift：https://github.com/LakshmiNarayanan2003/grabshift
- GitHub stick-fight-ragdoll：https://github.com/Aldenkun123/stick-fight-ragdoll

仅搜索摘录（未打开，引用处已标注）：Landfall FAQ https://landfall.se/stickfightfaq ；Landfall 新闻稿 https://landfall.se/stick-fight-press-kit ；NWR 评测 http://www.nintendoworldreport.com/review/56733/stick-fight-the-game-switch-review ；Steam 讨论（无限回合）https://steamcommunity.com/app/674940/discussions/0/1840188800805409705/ ；Steam 讨论（锦标赛规则）https://steamcommunity.com/app/674940/discussions/0/1635291505016305611/ ；Steam 讨论（同步）https://steamcommunity.com/app/674940/discussions/0/1519260397794415974/ ；Save or Quit 评测；Steamyze 评论汇总；TapTap 评论；ysyk33 评测；Thunderstore mods；sf-multiplayer README；Gameindustry.com 评测。

## 未能确认的点
- 武器掉落的确切间隔秒数、各档位数值；
- 回合结束到下一张图的确切延迟；
- 原作是否存在显式「眩晕/硬直」数值（只找到格挡后定身、减速/粘住/冻结类状态）；
- 部分武器数值在两份社区资料中不一致（已并列标注）；
- 未找到 GDC 演讲或 YouTube 开发者访谈专门讲 Stick Fight（最接近的一手资料是 RPS 与 Game Developer 对 Nylund 的采访）。
