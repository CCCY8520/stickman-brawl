# 架构

```
src/
  main.ts                  启动：init 物理 → 输入 → Game → 渲染器 → 音频/特效挂载 → 主循环
  game.ts                  纯模拟（无 DOM），可在 Node 里跑（scripts/sim.ts）
  core/
    loop.ts                60 Hz 固定步长 + 渲染 alpha
    events.ts              类型化事件总线 GameEvents（玩法 emit，音频/特效/UI 订阅）
    rng.ts                 带种子随机数，玩法里禁止 Math.random()
    input/                 Action / PlayerInput / InputSource；KeyboardState、KeyboardSource、GamepadSource、bindings
  physics/
    rapier.ts              唯一 import Rapier 的入口
    PhysicsWorld.ts        世界、碰撞体标签（collider → 所属对象）、地图构建
    groups.ts              碰撞组位定义
  entities/stickman/
    Fighter.ts             主动布娃娃：10 刚体 + 9 关节马达 + 提线力 + 直立 PD + 出拳/格挡/受击/死亡
    tuning.ts              所有手感参数
  systems/
    RoundSystem.ts         倒计时 → 战斗 → 回合结束 → 换图；先到 N 胜
    WeaponSystem.ts        （M2 待实现）武器掉落/拾取/射击/投掷
  data/
    types.ts               数据契约：MapDef / WeaponDef / ItemDef / HazardDef
    registry.ts            import.meta.glob 自动加载 data/{maps,weapons,items}/*.json
    maps/ weapons/ items/
  render/
    CanvasRenderer.ts      只读 Game 画面；overlays[] 供特效/调试挂额外绘制
    Camera.ts              世界(米, y 向上) ↔ 屏幕(px)；shakeX/shakeY 震屏偏移
  audio/Audio.ts           attachAudio(bus) —— 任务 T1
  fx/Effects.ts            attachEffects(bus, renderer) —— 任务 T4
  ui/                      菜单/暂停/结算/改键 —— 任务 T2、T6
```

## 约定

- 单位：米、秒，y 轴向上。默认 1 m ≈ 40 px。
- 玩法只读 `PlayerInput`（动作），不读原始按键；键位用 `KeyboardEvent.code`。
- 随机一律用 `game.rng`；不依赖 `Date.now()`；固定步长 —— 为将来联网/回放留确定性。
- 不要在 Rapier 查询回调（`intersectionsWithShape`、`castRay` 回调等）里修改刚体，先收集再处理，否则 wasm 报别名错误。
- 音频、特效、UI 只订阅 `game.bus` 事件或读 `game` 状态，不改模拟。
- 玩家数组从一开始按 4 人设计；P1–P4 颜色见 `PLAYER_COLORS`。

## 里程碑

- **M1（当前）** 站立/走/跳/二段跳/出拳/格挡/受击/死亡/掉出地图/回合制 ✅ 骨架
- **M2** WeaponSystem：武器从天而降、拾取/投掷/打落、hitscan、后坐力、弹药耗尽消失
- **M3** 多地图轮换、机关（尖刺/锯片/岩浆/爆炸桶）、单向平台
- **M4** 首批 12 把武器 + 道具，打击感
- **M5** 手柄 3–4 人、改键页、部署
