import type { Action, InputSource, KeyBinding, PlayerInput } from './types';
import type { KeyboardState } from './KeyboardState';

export class KeyboardSource implements InputSource {
  private prev = new Set<Action>();

  constructor(private kb: KeyboardState, public binding: KeyBinding) {
    kb.capture(Object.keys(binding));
  }

  poll(): PlayerInput {
    const held = new Set<Action>();
    for (const [code, action] of Object.entries(this.binding)) {
      if (this.kb.down.has(code)) held.add(action);
    }
    const pressed = new Set<Action>();
    const released = new Set<Action>();
    for (const a of held) if (!this.prev.has(a)) pressed.add(a);
    for (const a of this.prev) if (!held.has(a)) released.add(a);
    this.prev = held;
    return { held, pressed, released };
  }
}
