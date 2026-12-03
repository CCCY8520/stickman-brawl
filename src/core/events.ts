/** Tiny typed event bus. Gameplay emits, audio/fx/ui listen. Core never imports audio/fx. */
export interface GameEvents {
  roundStart: { round: number };
  roundEnd: { winner: number | null; scores: number[] };
  matchEnd: { winner: number; scores: number[] };
  jump: { player: number; x: number; y: number; air: boolean; wall?: boolean };
  guardBreak: { player: number; x: number; y: number };
  knockdown: { player: number; x: number; y: number };
  punch: { player: number; x: number; y: number };
  hit: {
    attacker: number;
    victim: number;
    x: number;
    y: number;
    damage: number;
    blocked: boolean;
    part?: string;
    source?: 'punch' | 'bullet' | 'melee' | 'thrown' | 'explosion' | 'hazard';
  };
  death: { player: number; x: number; y: number; cause: 'damage' | 'fall' | 'hazard' };
  fire: { player: number; weapon: string; x: number; y: number };
  pickup: { player: number; weapon: string };
  itemPickup: { player: number; item: string; x: number; y: number };
  itemExpire: { player: number; item: string };
  itemSpawn: { item: string; x: number; y: number };
  throw: { player: number; weapon: string };
  explosion: { x: number; y: number; radius: number };
  weaponSpawn: { weapon: string; x: number; y: number };
  weaponDrop: { player: number; weapon: string; reason: 'knocked' | 'death' | 'empty' };
  melee: { player: number; weapon: string; x: number; y: number };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<any>>>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    this.handlers.get(type)?.forEach((fn) => fn(payload));
  }
}
