import { beforeAll, expect, it } from 'vitest';
import { emptyInput } from '../src/core/input/types';
import { DT } from '../src/core/loop';
import type { MapDef } from '../src/data/types';
import { Game } from '../src/game';
import { initPhysics } from '../src/physics/rapier';

beforeAll(initPhysics);

function makeGame(rules: Partial<NonNullable<MapDef['weaponSpawns']>> = {}) {
  const map: MapDef = {
    id: 'test-drops', name: '掉落测试场', size: [32, 18], killY: -4,
    spawns: [[3, 1], [29, 1]], static: [{ pos: [16, -1], size: [32, 2] }],
    weaponSpawns: { area: [[16, 3], [16, 3]], ...rules },
  };
  return new Game({ maps: [map], weapons: [], inputs: [{ poll: emptyInput }, { poll: emptyInput }], seed: 42 });
}

it('固定种子运行一分钟，地面无人拾取时停在两把', () => {
  const game = makeGame();
  const times: number[] = [];
  let frame = 0;
  let peak = 0;
  game.bus.on('weaponSpawn', () => times.push(frame * DT));
  try {
    while (game.rounds.phase !== 'fight') game.fixedUpdate(DT);
    for (frame = 1; frame <= 3600; frame++) {
      game.fixedUpdate(DT);
      peak = Math.max(peak, game.weapons.weapons.filter((w) => w.holder < 0).length);
    }
    expect(times).toHaveLength(2);
    expect(times[0]).toBeGreaterThanOrEqual(3);
    expect(times[0]).toBeLessThanOrEqual(5);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(10);
    expect(times[1] - times[0]).toBeLessThanOrEqual(16 + DT);
    expect(peak).toBe(2);
  } finally { game.phys.world.free(); }
});

it('部分持有时减速、全部持有时暂停，清空地面后仍受回合上限约束', () => {
  const game = makeGame({ firstDrop: 1, interval: [2, 2], maxPerRound: 3 });
  const system = game.weapons;
  let count = 0;
  game.bus.on('weaponSpawn', () => count++);
  const tick = (dt: number) => system.update(dt, game.fighters, []);
  try {
    tick(0.75);
    expect(count).toBe(0);
    tick(0.25);
    expect(count).toBe(1);
    system.weapons[0].holder = 0;
    tick(2.25);
    expect(count).toBe(1);
    tick(0.75);
    expect(count).toBe(2);
    system.weapons[1].holder = 1;
    tick(30);
    system.weapons[1].holder = -1;
    tick(2.25);
    expect(count).toBe(2);
    tick(0.75);
    expect(count).toBe(3);
    for (const weapon of system.weapons) weapon.destroy();
    tick(30);
    expect(count).toBe(3);
    game.restartMatch();
    game.weapons.update(1, game.fighters, []);
    expect(count).toBe(4);
  } finally { game.phys.world.free(); }
});
