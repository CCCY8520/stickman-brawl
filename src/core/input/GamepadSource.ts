import type { Action, InputSource, PlayerInput } from './types';
import { emptyInput } from './types';

/** 左摇杆死区：绝对值小于它视为未推动。 */
export const GAMEPAD_DEADZONE = 0.25;

/** standard mapping 的按钮 → 动作：A 跳、X 攻击、B 格挡、Y 拾取/投掷。 */
export const GAMEPAD_BUTTONS: readonly { button: number; action: Action; label: string }[] = [
  { button: 0, action: 'up', label: 'A 跳' },
  { button: 2, action: 'attack', label: 'X 攻击' },
  { button: 1, action: 'block', label: 'B 格挡' },
  { button: 3, action: 'interact', label: 'Y 拾取/投掷' },
];

/** standard mapping 的十字键。 */
export const GAMEPAD_DPAD: readonly { button: number; action: Action; label: string }[] = [
  { button: 12, action: 'up', label: '十字键 上' },
  { button: 13, action: 'down', label: '十字键 下' },
  { button: 14, action: 'left', label: '十字键 左' },
  { button: 15, action: 'right', label: '十字键 右' },
];

/** 读取指定槽位的手柄；未连接、无 Gamepad API 或浏览器拒绝访问时返回 null。 */
export function readGamepad(index: number): Gamepad | null {
  try {
    const pads = typeof navigator !== 'undefined' ? navigator.getGamepads?.() : null;
    const pad = pads?.[index] ?? null;
    return pad && pad.connected ? pad : null;
  } catch {
    return null;
  }
}

/** 按 standard mapping 把一只手柄的实时状态折算成动作集合（左摇杆 + 十字键 + A/B/X/Y）。 */
export function gamepadHeldActions(pad: Gamepad): Set<Action> {
  const held = new Set<Action>();
  const [ax = 0, ay = 0] = pad.axes;
  if (ax <= -GAMEPAD_DEADZONE) held.add('left');
  if (ax >= GAMEPAD_DEADZONE) held.add('right');
  if (ay <= -GAMEPAD_DEADZONE) held.add('up');
  if (ay >= GAMEPAD_DEADZONE) held.add('down');
  for (const c of GAMEPAD_BUTTONS) if (pad.buttons[c.button]?.pressed) held.add(c.action);
  for (const c of GAMEPAD_DPAD) if (pad.buttons[c.button]?.pressed) held.add(c.action);
  return held;
}

/** 一次性创建若干手柄输入源，便于 main.ts 追加 P3/P4：`...createGamepadInputs(2)`。 */
export function createGamepadInputs(count: number, startPad = 0): GamepadSource[] {
  return Array.from({ length: count }, (_, i) => new GamepadSource(startPad + i));
}

/**
 * 手柄输入源：每个固定步轮询 navigator.getGamepads()[padIndex]。
 * 使用 standard mapping；手柄断开时返回空输入（不会卡住上一个动作）。
 * 只读浏览器 API，不写 DOM，可以在 UI 的按键测试页里用 readGamepad() 另取实时状态。
 */
export class GamepadSource implements InputSource {
  private prev = new Set<Action>();

  constructor(public padIndex: number) {}

  get connected(): boolean {
    return readGamepad(this.padIndex) !== null;
  }

  poll(): PlayerInput {
    const pad = readGamepad(this.padIndex);
    if (!pad) {
      const input = emptyInput();
      this.prev = input.held;
      return input;
    }
    const held = gamepadHeldActions(pad);
    const pressed = new Set<Action>();
    const released = new Set<Action>();
    for (const a of held) if (!this.prev.has(a)) pressed.add(a);
    for (const a of this.prev) if (!held.has(a)) released.add(a);
    this.prev = held;
    return { held, pressed, released };
  }
}
