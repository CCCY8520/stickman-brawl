import type { InputSource, PlayerInput } from './types';
import { emptyInput } from './types';

/**
 * TODO(agent-B / task T2): Gamepad API source for players 3/4.
 * Poll navigator.getGamepads()[index] every step, standard mapping,
 * left stick (deadzone 0.25) + d-pad -> left/right/up/down, A=up(jump), X=attack, B=block, Y=interact.
 */
export class GamepadSource implements InputSource {
  constructor(public padIndex: number) {}
  poll(): PlayerInput {
    return emptyInput();
  }
}
