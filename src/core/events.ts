/** Tiny typed event bus. Gameplay emits, audio/fx/ui listen. Core never imports audio/fx. */
export interface GameEvents {
  roundStart: { round: number };
  roundEnd: { winner: number | null; scores: number[] };
  matchEnd: { winner: number; scores: number[] };
  jump: { player: number; x: number; y: number; air: boolean };
  punch: { player: number; x: number; y: number };
  hit: { attacker: number; victim: number; x: number; y: number; damage: number; blocked: boolean };
  death: { player: number; x: number; y: number; cause: 'damage' | 'fall' | 'hazard' };
  fire: { player: number; weapon: string; x: number; y: number };
  pickup: { player: number; weapon: string };
  throw: { player: number; weapon: string };
  explosion: { x: number; y: number; radius: number };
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
