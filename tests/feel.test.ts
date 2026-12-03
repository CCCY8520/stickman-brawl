/**
 * T13 手感：蹬墙跳、格挡耐久与破盾、倒地后起身。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import type { Action, InputSource, PlayerInput } from '../src/core/input/types';
import { emptyInput } from '../src/core/input/types';
import type { MapDef } from '../src/data/types';

class Scripted implements InputSource {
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
const idle: InputSource = { poll: () => emptyInput() };

const map = (extra: MapDef['static'] = []): MapDef => ({
  id: 't', name: 't', size: [32, 18], killY: -4,
  spawns: [[10, 0], [20, 0]],
  static: [{ pos: [16, -0.5], size: [30, 1] }, ...extra],
});

function run(g: Game, seconds: number) {
  for (let i = 0; i < seconds / DT; i++) g.fixedUpdate(DT);
}

describe('T13 手感', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('空中贴墙按跳 = 蹬墙跳', () => {
    // 墙在 x=12.2；P1 往右跑，跳起后贴墙再按跳
    const p1 = new Scripted((t) => {
      const a: Action[] = [];
      if (t > 1.6) a.push('right');
      if (t > 1.9 && t < 1.95) a.push('up');
      if (t > 2.15 && t < 2.2) a.push('up');
      if (t > 2.4 && t < 2.45) a.push('up');
      return a;
    });
    const g = new Game({ maps: [map([{ pos: [12.2, 3], size: [0.6, 6] }])], weapons: [], inputs: [p1, idle] });
    const jumps: boolean[] = [];
    g.bus.on('jump', (e) => jumps.push(!!e.wall));
    run(g, 3);
    expect(jumps.some((w) => w)).toBe(true);
  });

  it('一直格挡会耗尽耐久并破盾', () => {
    const p2 = new Scripted(() => ['left', 'block']);
    const g = new Game({ maps: [map()], weapons: [], inputs: [idle, p2] });
    let broke = 0;
    g.bus.on('guardBreak', () => broke++);
    run(g, 1.8);
    const f = g.fighters[1];
    expect(f.blocking).toBe(true);
    for (let i = 0; i < 8 && broke === 0; i++) {
      f.takeHit(0, 20, { x: 1, y: 0 }, { x: f.position.x - 0.5, y: f.position.y });
      run(g, 0.1);
    }
    expect(broke).toBe(1);
    expect(f.blocking).toBe(false);
  });

  it('大击退倒地，之后自己站起来', () => {
    const g = new Game({ maps: [map()], weapons: [], inputs: [idle, idle] });
    run(g, 1.8);
    const f = g.fighters[0];
    let downs = 0;
    g.bus.on('knockdown', () => downs++);
    f.takeHit(1, 5, { x: 11, y: 3 }, f.position);
    expect(downs).toBe(1);
    expect(f.downT).toBeGreaterThan(0);
    run(g, 3.5);
    expect(f.downT).toBe(0);
    expect(Math.abs(f.torso.rotation() % (Math.PI * 2))).toBeLessThan(0.5);
    expect(f.alive).toBe(true);
  });
});
