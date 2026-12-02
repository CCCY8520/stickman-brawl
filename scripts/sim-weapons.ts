/**
 * Headless weapon checks: for each built-in weapon, P1 gets it at its feet and attacks P2.
 *   npm run sim:weapons
 */
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import type { Action, InputSource, PlayerInput } from '../src/core/input/types';
import arena from '../src/data/maps/arena_01.json';
import { mergeWeaponDefs } from '../src/systems/weapons/builtin';
import type { MapDef, WeaponDef } from '../src/data/types';
import { readFileSync, readdirSync } from 'node:fs';

// same set the game uses: built-ins overridden/extended by src/data/weapons/*.json
const dir = new URL('../src/data/weapons/', import.meta.url);
const jsonDefs: WeaponDef[] = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const ALL = mergeWeaponDefs(jsonDefs);

class Scripted implements InputSource {
  private prev = new Set<Action>();
  t = 0;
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

await initPhysics();
const map: MapDef = { ...(arena as MapDef), spawns: [[12, 2.5], [16.5, 2.5], [10, 7.3], [22, 7.3]], weaponSpawns: undefined };
let failures = 0;

for (const def of ALL) {
  const melee = def.kind === 'melee';
  // P1: (melee) walk right until close, then attack in pulses; also throw at the end
  const p1 = new Scripted((t) => {
    const a: Action[] = [];
    if (melee && t > 1.7 && t < 2.6) a.push('right');
    if (t > 2.0 && t < 5 && t % 0.5 < 0.25) a.push('attack');
    if (def.fire?.mode === 'auto' && t > 2 && t < 3.5) a.push('attack');
    return a;
  });
  const p2 = new Scripted(() => []);
  const game = new Game({ maps: [map], weapons: jsonDefs, inputs: [p1, p2], seed: 7 });
  const log: string[] = [];
  game.bus.on('pickup', (e) => log.push(`pickup p${e.player + 1}`));
  game.bus.on('fire', () => log.push('fire'));
  game.bus.on('melee', () => log.push('swing'));
  game.bus.on('throw', () => log.push('throw'));
  game.bus.on('explosion', () => log.push('BOOM'));
  game.bus.on('hit', (e) => log.push(`hit p${e.victim + 1} -${e.damage} (${e.source},${e.part})`));
  game.bus.on('death', (e) => log.push(`death p${e.player + 1}`));
  game.bus.on('weaponDrop', (e) => log.push(`drop ${e.reason}`));
  let spawned = false;
  for (let i = 0; i < 60 * 6; i++) {
    if (!spawned && game.rounds.phase === 'fight') {
      const p = game.fighters[0].position;
      game.weapons.spawn(def.id, p.x + 0.3, p.y);
      spawned = true;
    }
    game.fixedUpdate(DT);
  }
  const f1 = game.fighters[0];
  const f2 = game.fighters[1];
  const compact = log.reduce<string[]>((acc, l) => {
    const last = acc[acc.length - 1];
    const m = last?.match(/^(.*) ×(\d+)$/);
    if (last === l) acc[acc.length - 1] = `${l} ×2`;
    else if (m && m[1] === l) acc[acc.length - 1] = `${l} ×${+m[2] + 1}`;
    else acc.push(l);
    return acc;
  }, []);
  const ok = log.some((l) => l.startsWith('pickup')) && log.some((l) => l.startsWith('hit p2'));
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${def.id.padEnd(8)} p1hp=${f1.hp} p2hp=${f2.hp} p1ang=${f1.torso.rotation().toFixed(2)} | ${compact.join(', ')}`);
}
process.exit(failures ? 1 : 0);

