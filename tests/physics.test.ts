/**
 * T7 无头物理回归（参考 scripts/sim.ts 的驱动方式，但完全不依赖浏览器）。
 * 三个真实场景：
 *  1. 站立 3 秒：躯干角度 < 0.3 rad，高度不漂移；
 *  2. 真实出拳：P1 在 P2 面前出拳，命中事件与 HP 下降；
 *  3. 走出平台：P1 一直向右走，越过平台边缘后坠落并判定为 fall 死亡。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import type { Action, InputSource, PlayerInput } from '../src/core/input/types';
import type { GameEvents } from '../src/core/events';
import type { MapDef } from '../src/data/types';

/** 脚本化输入：每步根据当前时间返回“按住”的动作，并自行计算 pressed/released 边沿。 */
class ScriptedInput implements InputSource {
  t = 0;
  private prev = new Set<Action>();

  constructor(private script: (t: number) => Action[]) {}

  poll(): PlayerInput {
    const held = new Set(this.script(this.t));
    this.t += DT;
    const pressed = new Set([...held].filter((a) => !this.prev.has(a)));
    const released = new Set([...this.prev].filter((a) => !held.has(a)));
    this.prev = held;
    return { held, pressed, released };
  }
}

/** 测试地图：默认一块 20m 宽、顶面在 y=0 的平地，出生点都在左侧（Fighter 以 x<16 判定朝右）。 */
function flatMap(overrides: Partial<MapDef> = {}): MapDef {
  return {
    id: 'test-flat',
    name: '测试平地',
    size: [32, 18],
    killY: -4,
    spawns: [
      [10, 0],
      [11, 0],
      [12, 0],
      [13, 0],
    ],
    static: [{ pos: [10, -0.5], size: [20, 1] }],
    ...overrides,
  };
}

function makeGame(map: MapDef, scripts: ((t: number) => Action[])[]): Game {
  return new Game({
    maps: [map],
    weapons: [],
    inputs: scripts.map((script) => new ScriptedInput(script)),
    seed: 7,
  });
}

/** 按固定步长推进 seconds 秒；each 用于在每步后采样。 */
function advance(game: Game, seconds: number, each?: (step: number) => void): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    game.fixedUpdate(DT);
    each?.(i);
  }
}

beforeAll(async () => {
  // Rapier wasm 只初始化一次（模块内部已缓存 Promise）。
  await initPhysics();
}, 30_000);

describe('T7 无头物理回归', () => {
  it('站立三秒后躯干保持直立且高度稳定', () => {
    const game = makeGame(flatMap(), [() => [], () => []]);

    // 前 2 秒包含 1.5s 倒计时与开战初期的沉降。
    advance(game, 2);
    const torso = game.fighters[0].torso;

    let maxAngle = 0;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    advance(game, 1, () => {
      maxAngle = Math.max(maxAngle, Math.abs(torso.rotation()));
      const y = torso.translation().y;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });

    // 角度：始终远小于 0.3 rad（没有倾倒）。
    expect(maxAngle).toBeLessThan(0.3);
    // 高度：最后一秒内躯干竖直漂移小于 12cm（没有下陷/被弹簧弹飞）。
    expect(maxY - minY).toBeLessThan(0.12);
    // 绝对高度落在站立姿态的合理区间（髋部 rideHeight 0.92 + 躯干半长 0.3 附近）。
    const avgY = (minY + maxY) / 2;
    expect(avgY).toBeGreaterThan(1.0);
    expect(avgY).toBeLessThan(1.5);
    expect(game.fighters[0].grounded).toBe(true);
  });

  it('真实出拳命中后对手掉血', () => {
    const hits: GameEvents['hit'][] = [];
    // 两名玩家相距 0.6m：倒计时结束后反复出拳（间隔 0.4s，远大于 0.34s 的拳击周期）。
    const game = makeGame(
      flatMap({
        spawns: [
          [10, 0],
          [10.6, 0],
          [12, 0],
          [13, 0],
        ],
      }),
      [(t) => (t >= 1.8 && t % 0.4 < 0.06 ? ['attack'] : []), () => []],
    );
    game.bus.on('hit', (e) => hits.push(e));

    advance(game, 2.6);

    expect(hits.length).toBeGreaterThan(0);
    const first = hits[0];
    expect(first.attacker).toBe(0);
    expect(first.victim).toBe(1);
    expect(first.damage).toBeGreaterThan(0);

    // HP 只由命中伤害扣减，且确实低于满血。
    const totalDamage = hits.reduce((sum, h) => sum + h.damage, 0);
    expect(game.fighters[1].hp).toBe(100 - totalDamage);
    expect(game.fighters[1].hp).toBeLessThan(100);
  });

  it('走出平台边缘会坠落死亡', () => {
    const deaths: GameEvents['death'][] = [];
    // 4m 宽的小平台（x 8..12），P1 在中间出生后一直向右走。
    const game = makeGame(
      flatMap({
        spawns: [
          [10, 0],
          [9, 0],
          [10.5, 0],
          [11, 0],
        ],
        static: [{ pos: [10, -0.5], size: [4, 1] }],
        killY: -3,
      }),
      [(t) => (t >= 1.7 ? ['right'] : []), () => []],
    );
    game.bus.on('death', (e) => deaths.push(e));

    // 最多 5 秒，死亡事件一出现就停止（之后回合系统会重载地图）。
    for (let i = 0; i < 300 && deaths.length === 0; i++) game.fixedUpdate(DT);

    expect(deaths.length).toBe(1);
    expect(deaths[0].player).toBe(0);
    expect(deaths[0].cause).toBe('fall');
    expect(game.fighters[0].alive).toBe(false);
  });
});
