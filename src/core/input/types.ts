/** Logical actions. Gameplay only ever reads these, never raw keys. */
export type Action = 'left' | 'right' | 'up' | 'down' | 'attack' | 'block' | 'interact';
export const ACTIONS: readonly Action[] = ['left', 'right', 'up', 'down', 'attack', 'block', 'interact'];

/** Per-player input snapshot for ONE fixed step. */
export interface PlayerInput {
  held: Set<Action>;
  pressed: Set<Action>; // went down this step
  released: Set<Action>; // went up this step
}

export function emptyInput(): PlayerInput {
  return { held: new Set(), pressed: new Set(), released: new Set() };
}

/** Anything that can drive a player: keyboard binding, gamepad, AI, replay, network. */
export interface InputSource {
  /** Called once at the start of every fixed step. */
  poll(): PlayerInput;
}

/** e.code -> action (physical keys, layout/NumLock independent) */
export type KeyBinding = Record<string, Action>;
