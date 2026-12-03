import type { Action, KeyBinding } from '../core/input/types';

/** 特殊键的显示名（KeyboardEvent.code → 中文/符号）。 */
const SPECIAL: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Comma: '，',
  Period: '。',
  Slash: '/',
  Semicolon: '；',
  Quote: '’',
  Space: '空格',
  Enter: 'Enter',
  NumpadEnter: '小键盘 Enter',
  ShiftLeft: '左 Shift',
  ShiftRight: '右 Shift',
  ControlLeft: '左 Ctrl',
  ControlRight: '右 Ctrl',
  AltLeft: '左 Alt',
  AltRight: '右 Alt',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
};

export function keyLabel(code: string): string {
  if (code in SPECIAL) return SPECIAL[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `小键盘 ${code.slice(6)}`;
  return code;
}

export function actionKeys(binding: KeyBinding | undefined, action: Action): string[] {
  if (!binding) return [];
  return Object.entries(binding)
    .filter(([, act]) => act === action)
    .map(([code]) => keyLabel(code));
}

export function attackKeys(binding: KeyBinding | undefined): string[] {
  return actionKeys(binding, 'attack');
}

export interface ControlRow {
  label: string;
  keys: string[];
}

/** 标题页的操作说明：按动作归并一遍玩家键位。 */
export function controlRows(binding: KeyBinding | undefined): ControlRow[] {
  if (!binding) return [];
  return [
    { label: '移动', keys: [...actionKeys(binding, 'left'), ...actionKeys(binding, 'right')] },
    { label: '跳跃', keys: actionKeys(binding, 'up') },
    { label: '下蹲/下瞄', keys: actionKeys(binding, 'down') },
    { label: '攻击', keys: actionKeys(binding, 'attack') },
    { label: '格挡', keys: actionKeys(binding, 'block') },
    { label: '拾取/投掷', keys: actionKeys(binding, 'interact') },
  ].filter((row) => row.keys.length > 0);
}
