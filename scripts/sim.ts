/**
 * Headless simulation for tuning & regression checks (no browser needed).
 *   npm run sim
 * Scripts two players and prints torso height / angle / hp over time.
 */
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import type { Action, InputSource, PlayerInput } from '../src/core/input/types';
import arena from '../src/data/maps/arena_01.json';
import type { MapDef } from '../src/data/types';

class Scripted implements InputSource {
  private prev = new Set<Action>();
  constructor(private script: (t: number) => Action[]) {}
  t = 0;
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
// P1 walks to P2 and punches repeatedly; P2 idles, then later walks off the left edge.
const p1 = new Scripted((t) => (t < 2 ? [] : t < 3.4 ? ['right'] : t < 3.5 ? ['up'] : t > 4 && t < 9 && t % 0.4 < 0.1 ? ['attack'] : []));
const p2 = new Scripted((t) => (t > 6 && t < 7 ? ['block', 'left'] : t > 9 ? ['left'] : []));
// T5 把 arena_01 的出生点拉开了；这里把双方放近，让出拳脚本能打到
const map: MapDef = { ...(arena as MapDef), spawns: [[12, 2.5], [16.5, 2.5], [10, 3.7], [22, 3.7]], weaponSpawns: undefined };
const game = new Game({ maps: [map], weapons: [], inputs: [p1, p2], seed: 1 });
let hits = 0;
game.bus.on('hit', (e) => { hits++; console.log(`  hit p${e.attacker + 1}->p${e.victim + 1} dmg=${e.damage} blocked=${e.blocked} t=${game.time.toFixed(2)}`); });
game.bus.on('jump', (e) => console.log(`  jump p${e.player + 1} air=${e.air}`));
game.bus.on('death', (e) => console.log(`  death p${e.player + 1} ${e.cause}`));
for (let i = 0; i < 60 * 12; i++) {
  game.fixedUpdate(DT);
  if (i % 30 === 0) {
    const row = game.fighters
      .map((f) => {
        const p = f.position;
        return `P${f.index + 1} x=${p.x.toFixed(2)} y=${p.y.toFixed(2)} ang=${f.torso.rotation().toFixed(2)} hp=${f.hp} g=${f.grounded ? 1 : 0}`;
      })
      .join(' | ');
    console.log(`t=${game.time.toFixed(1)} ${game.rounds.phase.padEnd(9)} ${row}`);
  }
}
console.log('hits', hits, 'scores', game.rounds.scores);
if (hits === 0) {
  console.error('回归失败：出拳脚本一次都没打中');
  process.exit(1);
}
