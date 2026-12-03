/**
 * T9 弹道：纯函数（反射、线段相交、蛇形偏移、预热）+ 无头场景（狙击穿透、格挡反弹、左轮碰墙反弹）。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import type { Action, InputSource, PlayerInput } from '../src/core/input/types';
import type { GameEvents } from '../src/core/events';
import type { MapDef, WeaponDef } from '../src/data/types';
import { reflect, segmentHit, snakeOffset, spunCooldown } from '../src/systems/weapons/projectiles';
import sniper from '../src/data/weapons/sniper.json';
import pistol from '../src/data/weapons/pistol.json';
import revolver from '../src/data/weapons/revolver.json';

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

describe('弹道纯函数', () => {
  it('镜面反射', () => {
    const r = reflect({ x: 1, y: -1 }, { x: 0, y: 1 });
    expect(r.x).toBeCloseTo(1);
    expect(r.y).toBeCloseTo(1);
  });
  it('线段相交', () => {
    expect(segmentHit({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: -1 }, { x: 0, y: 2 })).toBeCloseTo(0.5);
    expect(segmentHit({ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: -1 }, { x: 0, y: 2 })).toBeNull();
  });
  it('蛇形偏移与预热', () => {
    expect(snakeOffset(0, 0.5, 2)).toBeCloseTo(0);
    expect(snakeOffset(0.125, 0.5, 2)).toBeCloseTo(0.5);
    expect(spunCooldown(0.05, 1)).toBeCloseTo(0.05);
    expect(spunCooldown(0.05, 0.5)).toBeCloseTo(0.1);
  });
});

/** 平地，玩家站成一排；可选在右侧放一堵墙 */
function lineMap(xs: number[], wallX?: number): MapDef {
  const stat: MapDef['static'] = [{ pos: [16, -0.5], size: [30, 1] }];
  if (wallX !== undefined) stat.push({ pos: [wallX, 3], size: [0.6, 6] });
  return { id: 't', name: 't', size: [32, 18], killY: -4, spawns: xs.map((x) => [x, 0] as [number, number]), static: stat };
}

function run(map: MapDef, def: WeaponDef, scripts: ((t: number) => Action[])[], seconds = 4) {
  const inputs = scripts.map((s) => new ScriptedInput(s));
  const game = new Game({ maps: [map], weapons: [def], inputs, seed: 1 });
  const hits: GameEvents['hit'][] = [];
  game.bus.on('hit', (e) => hits.push(e));
  let spawned = false;
  for (let i = 0; i < seconds / DT; i++) {
    if (!spawned && game.rounds.phase === 'fight') {
      const p = game.fighters[0].position;
      game.weapons.spawn(def.id, p.x + 0.3, p.y);
      spawned = true;
    }
    game.fixedUpdate(DT);
  }
  return { game, hits };
}

const fireOnce = (t: number): Action[] => (t > 2.2 && t < 2.3 ? ['attack'] : []);

describe('弹道场景', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('狙击穿透：一枪打中两个人', () => {
    const { hits } = run(lineMap([10, 13, 15]), sniper as WeaponDef, [fireOnce, () => [], () => []]);
    const victims = new Set(hits.filter((h) => h.attacker === 0 && h.source === 'bullet' && h.damage > 0).map((h) => h.victim));
    expect(victims.has(1)).toBe(true);
    expect(victims.has(2)).toBe(true);
  });

  it('正面格挡把子弹弹回去', () => {
    // P2 在 P1 右边、面朝左并一直格挡
    const { hits } = run(lineMap([10, 14]), pistol as WeaponDef, [fireOnce, (t) => (t < 1.8 ? ['left'] : ['block'])]);
    const blocked = hits.find((h) => h.victim === 1 && h.blocked && h.damage === 0);
    expect(blocked).toBeTruthy();
  });

  it('左轮子弹碰墙反弹后能打中开枪者', () => {
    const { hits } = run(lineMap([10], 12.5), revolver as WeaponDef, [fireOnce]);
    expect(hits.some((h) => h.victim === 0 && h.source === 'bullet')).toBe(true);
  });
});
