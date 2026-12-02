/** Random-input soak test: 4 minutes of game time, random weapons, must not throw. `npm run fuzz` */
import { initPhysics } from '../src/physics/rapier';
import { Game } from '../src/game';
import { DT } from '../src/core/loop';
import { ACTIONS, type Action, type InputSource, type PlayerInput } from '../src/core/input/types';
import { Rng } from '../src/core/rng';
import arena from '../src/data/maps/arena_01.json';
import type { MapDef } from '../src/data/types';

class Monkey implements InputSource {
  private prev = new Set<Action>();
  private held = new Set<Action>();
  constructor(private rng: Rng) {}
  poll(): PlayerInput {
    for (const a of ACTIONS) if (this.rng.next() < 0.04) this.held.has(a) ? this.held.delete(a) : this.held.add(a);
    const held = new Set(this.held);
    const pressed = new Set([...held].filter((a) => !this.prev.has(a)));
    const released = new Set([...this.prev].filter((a) => !held.has(a)));
    this.prev = held;
    return { held, pressed, released };
  }
}

await initPhysics();
const players = Number((globalThis as any).process.argv[2] ?? 2);
const rng = new Rng(42);
const map: MapDef = { ...(arena as MapDef), weaponSpawns: { interval: [1, 2], firstDrop: 0.5, area: [[8, 12], [24, 12]] } };
const game = new Game({ maps: [map], weapons: [], inputs: Array.from({ length: players }, () => new Monkey(rng)), seed: 3, winScore: 99 });
const counts: Record<string, number> = {};
for (const ev of ['pickup', 'fire', 'throw', 'melee', 'explosion', 'hit', 'death', 'roundEnd', 'weaponDrop'] as const) {
  game.bus.on(ev, () => (counts[ev] = (counts[ev] ?? 0) + 1));
}
const t0 = Date.now();
for (let i = 0; i < 60 * 240; i++) game.fixedUpdate(DT);
const ms = Date.now() - t0;
console.log(`players=${players} 240s sim in ${ms}ms (${((ms / (60 * 240)) * 1000).toFixed(0)}µs/step)`, counts, 'scores', game.rounds.scores);
