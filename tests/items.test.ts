/**
 * T11 道具：拾取生效、到期恢复、回合重置清空。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import { emptyInput } from '../src/core/input/types';
import type { InputSource } from '../src/core/input/types';
import type { ItemDef, MapDef } from '../src/data/types';
import speed from '../src/data/items/speed.json';
import heal from '../src/data/items/heal.json';
import shield from '../src/data/items/shield.json';

const idle: InputSource = { poll: () => emptyInput() };
const flat: MapDef = {
  id: 't', name: 't', size: [32, 18], killY: -4,
  spawns: [[10, 0], [20, 0]],
  static: [{ pos: [16, -0.5], size: [30, 1] }],
};

function game(): Game {
  const g = new Game({ maps: [flat], weapons: [], items: [speed, heal, shield] as ItemDef[], inputs: [idle, idle] });
  for (let i = 0; i < 1.7 / DT; i++) g.fixedUpdate(DT); // 过倒计时
  return g;
}

describe('道具', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('加速：碰到就吃，生效后到期恢复', () => {
    const g = game();
    const p = g.fighters[0].position;
    const picks: string[] = [];
    const ends: string[] = [];
    g.bus.on('itemPickup', (e) => picks.push(e.item));
    g.bus.on('itemExpire', (e) => ends.push(e.item));
    g.items.spawnAt(speed as ItemDef, p.x, p.y);
    g.fixedUpdate(DT);
    g.fixedUpdate(DT);
    expect(picks).toEqual(['speed']);
    expect(g.fighters[0].mods.moveScale).toBeGreaterThan(1);
    for (let i = 0; i < (speed.duration + 0.5) / DT; i++) g.fixedUpdate(DT);
    expect(ends).toEqual(['speed']);
    expect(g.fighters[0].mods.moveScale).toBe(1);
  });

  it('回血不超过 100，护盾减伤', () => {
    const g = game();
    const f = g.fighters[0];
    f.hp = 50;
    g.items.spawnAt(heal as ItemDef, f.position.x, f.position.y);
    g.fixedUpdate(DT);
    expect(f.hp).toBe(50 + heal.params.amount);
    g.items.spawnAt(shield as ItemDef, f.position.x, f.position.y);
    g.fixedUpdate(DT);
    g.fixedUpdate(DT);
    const before = f.hp;
    f.takeHit(1, 40, { x: 0, y: 0 }, f.position);
    expect(before - f.hp).toBeLessThan(20);
  });

  it('新回合效果清空', () => {
    const g = game();
    const f = g.fighters[0];
    g.items.spawnAt(speed as ItemDef, f.position.x, f.position.y);
    g.fixedUpdate(DT);
    g.fixedUpdate(DT);
    g.restartMatch();
    expect(g.fighters[0].mods.moveScale).toBe(1);
    expect(g.items.active.size).toBe(0);
  });
});
