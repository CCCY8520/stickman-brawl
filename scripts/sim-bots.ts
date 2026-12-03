/**
 * 电脑对战回归：每张地图跑 bot 对 bot（1v1 普通 vs 困难，2v2），统计回合数、胜负、死因、开火数。
 * 用法：npm run sim:bots [秒数]
 */
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import { BotSource, type BotLevel } from '../src/ai/BotSource';
import { mergeWeaponDefs } from '../src/systems/weapons/builtin';
import type { ItemDef, MapDef, WeaponDef } from '../src/data/types';
import type { InputSource } from '../src/core/input/types';
import { readFileSync, readdirSync } from 'node:fs';

const load = <T>(dir: string): T[] => {
  const url = new URL(`../src/data/${dir}/`, import.meta.url);
  return readdirSync(url).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, url), 'utf8')) as T);
};
await initPhysics();
const maps = load<MapDef>('maps');
const weapons = mergeWeaponDefs(load<WeaponDef>('weapons'));
const items = load<ItemDef>('items');
const seconds = Number(process.argv[2] ?? 90);
let problems = 0;

function run(map: MapDef, levels: BotLevel[], teams?: number[]) {
  const bots: BotSource[] = [];
  const inputs: InputSource[] = levels.map((_, i) => ({ poll: () => bots[i].poll() }));
  const game: Game = new Game({ maps: [map], weapons, items, inputs, seed: 11, winScore: 99, teams, spawnOrder: teams ? [0, 2, 1, 3] : undefined });
  levels.forEach((lv, i) => bots.push(new BotSource(game, i, lv, 3)));
  const lastHit = new Map<number, number>();
  let selfFall = 0;
  let pickups = 0;
  let itemPicks = 0;
  game.bus.on('itemPickup', () => itemPicks++);
  game.bus.on('hit', (e) => e.damage > 0 && lastHit.set(e.victim, game.time));
  game.bus.on('pickup', () => pickups++);
  game.bus.on('death', (e) => {
    if (e.cause === 'fall' && game.time - (lastHit.get(e.player) ?? -99) > 3 && game.rounds.phase === 'fight') selfFall++;
  });
  const deaths: Record<string, number> = {};
  let rounds = 0;
  let fires = 0;
  let hits = 0;
  game.bus.on('death', (e) => (deaths[e.cause] = (deaths[e.cause] ?? 0) + 1));
  game.bus.on('roundEnd', () => rounds++);
  game.bus.on('fire', () => fires++);
  game.bus.on('hit', (e) => e.damage > 0 && hits++);
  for (let i = 0; i < seconds / DT; i++) game.fixedUpdate(DT);
  return { rounds, scores: game.rounds.scores, deaths, fires, hits, selfFall, pickups, itemPicks };
}

for (const map of maps) {
  const a = run(map, ['normal', 'hard']);
  const b = run(map, ['normal', 'normal', 'hard', 'hard'], [0, 0, 1, 1]);
  const bad = a.rounds < 2 || a.hits === 0 || a.selfFall > a.rounds / 2;
  if (bad) problems++;
  console.log(
    `${bad ? 'WARN' : 'OK  '} ${map.id.padEnd(16)} 1v1 回合${a.rounds} 比分${a.scores.join(':')} 命中${a.hits} 开火${a.fires} 捡枪${a.pickups} 道具${a.itemPicks} 自己掉下${a.selfFall} 死因${JSON.stringify(a.deaths)} | 2v2 回合${b.rounds} 比分${b.scores.join(':')} 死因${JSON.stringify(b.deaths)} 自己掉下${b.selfFall}`,
  );
}
process.exit(problems > 2 ? 1 : 0);
