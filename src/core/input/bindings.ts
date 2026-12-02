import type { KeyBinding } from './types';

/**
 * Default bindings (KeyboardEvent.code).
 * P1: WASD move/aim (W = jump), J attack, K block, L pick up / throw.
 * P2: Arrows move/aim (Up = jump), Numpad1 attack, Numpad2 block, Numpad3 pick up / throw.
 *     Laptop fallback for P2: Comma / Period / Slash.
 * P3/P4: gamepads (see GamepadSource, TODO).
 */
export const DEFAULT_BINDINGS: KeyBinding[] = [
  {
    KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down',
    KeyJ: 'attack', KeyK: 'block', KeyL: 'interact',
  },
  {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
    Numpad1: 'attack', Numpad2: 'block', Numpad3: 'interact',
    Comma: 'attack', Period: 'block', Slash: 'interact',
  },
];

const STORAGE_KEY = 'stickman-brawl.bindings.v1';

export function loadBindings(): KeyBinding[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as KeyBinding[];
  } catch {
    /* ignore */
  }
  return DEFAULT_BINDINGS.map((b) => ({ ...b }));
}

export function saveBindings(b: KeyBinding[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(b));
}
