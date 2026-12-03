/**
 * 人机与组队：电脑能打完回合；组队模式按队计分、队友不互相伤害。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import { BotSource } from '../src/ai/BotSource';
import type { InputSource } from '../src/core/input/types';
import { emptyInput } from '../src/core/input/types';
import type { MapDef } from '../src/data/types';
import arena from '../src/data/maps/arena_01.json';

const idle: InputSource = { poll: () => emptyInput() };

function botGame(n: number, teams?: number[]): Game {
  const bots: BotSource[] = [];
  const inputs: InputSource[] = Array.from({ length: n }, (_, i) => ({ poll: () => bots[i].poll() }));
  const game = new Game({ maps: [arena as MapDef], weapons: [], inputs, seed: 5, winScore: 99, teams, spawnOrder: teams ? [0, 2, 1, 3] : undefined });
  for (let i = 0; i < n; i++) bots.push(new BotSource(game, i, 'hard', 9));
  return game;
}

describe('电脑与组队', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('两个电脑 40 秒内至少分出一回合胜负', () => {
    const game = botGame(2);
    let ends = 0;
    game.bus.on('roundEnd', () => ends++);
    for (let i = 0; i < 40 / DT && ends === 0; i++) game.fixedUpdate(DT);
    expect(ends).toBeGreaterThan(0);
  });

  it('2v2：按队计分，比分数组长度为 2', () => {
    const game = botGame(4, [0, 0, 1, 1]);
    expect(game.rounds.scores.length).toBe(2);
    expect(game.fighters.map((f) => f.team)).toEqual([0, 0, 1, 1]);
    let winner: number | null = -1;
    game.bus.on('roundEnd', (e) => (winner = e.winner));
    for (let i = 0; i < 60 / DT && winner === -1; i++) game.fixedUpdate(DT);
    expect([0, 1, null]).toContain(winner);
  });

  it('队友伤害关闭，自伤仍然生效', () => {
    const game = new Game({ maps: [arena as MapDef], weapons: [], inputs: [idle, idle, idle, idle], teams: [0, 0, 1, 1] });
    const [a, b, c] = game.fighters;
    b.takeHit(a.index, 30, { x: 0, y: 0 }, b.position);
    expect(b.hp).toBe(100);
    c.takeHit(a.index, 30, { x: 0, y: 0 }, c.position);
    expect(c.hp).toBeLessThan(100);
    a.takeHit(a.index, 30, { x: 0, y: 0 }, a.position, 'torso', 'explosion');
    expect(a.hp).toBeLessThan(100);
  });
});
