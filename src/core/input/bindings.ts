import { ACTIONS, type Action, type KeyBinding } from './types';

/** 动作的中文显示名（UI 用）。 */
export const ACTION_LABELS: Record<Action, string> = {
  left: '左移',
  right: '右移',
  up: '跳跃 / 上瞄',
  down: '下蹲 / 下瞄',
  attack: '攻击',
  block: '格挡',
  interact: '拾取 / 投掷',
};

/**
 * 默认键位（KeyboardEvent.code）。
 * P1：WASD 移动/瞄准（W 跳），J 攻击，K 格挡，L 拾取/投掷。
 * P2：方向键移动/瞄准（↑ 跳），小键盘 1/2/3；笔记本回退键 , . /。
 * P3/P4：手柄（见 GamepadSource）。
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

/** 会话内缓存：loadBindings 每次返回同一数组与同一批键位对象，游戏与设置页共享，改键即时生效。 */
let cached: KeyBinding[] | null = null;

/** 深拷贝键位表（每名玩家一份独立对象，避免改键时互相串改）。 */
export function cloneBindings(bindings: KeyBinding[] = DEFAULT_BINDINGS): KeyBinding[] {
  return bindings.map((b) => ({ ...b }));
}

const KEY_NAMES: Record<string, string> = {
  Enter: '回车',
  Escape: 'Esc',
  Backspace: '退格',
  Tab: 'Tab',
  CapsLock: 'Caps Lock',
  ShiftLeft: '左 Shift',
  ShiftRight: '右 Shift',
  ControlLeft: '左 Ctrl',
  ControlRight: '右 Ctrl',
  AltLeft: '左 Alt',
  AltRight: '右 Alt',
  MetaLeft: '左 Win',
  MetaRight: '右 Win',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  PrintScreen: 'Print Screen',
  ScrollLock: 'Scroll Lock',
  Pause: 'Pause',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

/** 把 e.code 转成好读的中文/符号名（KeyJ → J，Numpad1 → 小键盘 1）。 */
export function formatKeyCode(code: string): string {
  const named = KEY_NAMES[code];
  if (named) return named;
  const numpad = /^Numpad(.+)$/.exec(code);
  if (numpad) return `小键盘 ${numpad[1]}`;
  const digit = /^Digit(.+)$/.exec(code);
  if (digit) return digit[1];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^F\d{1,2}$/.test(code)) return code;
  return code;
}

/** 某动作当前绑定的所有键码。 */
export function codesForAction(binding: KeyBinding, action: Action): string[] {
  return Object.entries(binding)
    .filter(([, a]) => a === action)
    .map(([code]) => code);
}

/** 缺少按键的动作（改键把某个动作的键让给别的动作后会缺）。 */
export function missingActions(binding: KeyBinding): Action[] {
  const used = new Set<Action>(Object.values(binding));
  return ACTIONS.filter((a) => !used.has(a));
}

/**
 * 把 `action` 重新绑定到 `code`：先移除该动作原有按键，再从其他动作手里拿走同键。
 * 一个键只对应一个动作；一个动作只保留这一个键（避免 UI 上出现隐式重复）。
 */
export function rebindAction(binding: KeyBinding, action: Action, code: string): void {
  for (const key of Object.keys(binding)) {
    if (binding[key] === action || key === code) delete binding[key];
  }
  binding[code] = action;
}

export interface BindingConflict {
  code: string;
  /** 玩家下标从 0 开始。 */
  uses: { player: number; action: Action }[];
}

/** 找出被多名玩家同时占用的键（会互相触发，也就是键盘 ghosting 之外的真冲突）。 */
export function findConflicts(bindings: KeyBinding[]): BindingConflict[] {
  const map = new Map<string, { player: number; action: Action }[]>();
  bindings.forEach((binding, player) => {
    if (!binding) return;
    for (const [code, action] of Object.entries(binding)) {
      let uses = map.get(code);
      if (!uses) map.set(code, (uses = []));
      uses.push({ player, action });
    }
  });
  const out: BindingConflict[] = [];
  for (const [code, uses] of map) if (uses.length > 1) out.push({ code, uses });
  return out;
}

function sanitizeBinding(raw: unknown, fallback: KeyBinding): KeyBinding {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...fallback };
  const out: KeyBinding = {};
  for (const [code, action] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) continue;
    out[code] = action as Action;
  }
  return Object.keys(out).length > 0 ? out : { ...fallback };
}

/**
 * 从 localStorage 读取键位；数据缺失/损坏时回退默认键位。
 * 首次调用后缓存同一数组（对象身份稳定），设置页直接原地改键即可被 KeyboardSource 看到。
 */
export function loadBindings(): KeyBinding[] {
  if (!cached) cached = readStoredBindings();
  return cached;
}

function readStoredBindings(): KeyBinding[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const count = Math.max(DEFAULT_BINDINGS.length, parsed.length);
        return Array.from({ length: count }, (_, i) =>
          sanitizeBinding(parsed[i], DEFAULT_BINDINGS[i] ?? ({} as KeyBinding)),
        );
      }
    }
  } catch {
    /* 本地存储不可用或内容损坏：使用默认键位 */
  }
  return cloneBindings(DEFAULT_BINDINGS);
}

/** 把 source 的键位原地写入 target，保持对象身份（KeyboardSource 持有 target 时立即生效）。 */
export function copyBindingInto(target: KeyBinding, source: KeyBinding): void {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, source);
}

/**
 * 写入 localStorage；若传入的不是缓存数组，先原地同步进缓存（保持对象身份），再持久化。
 * 隐私模式/配额不足时静默失败，本次会话内的修改仍然生效。
 */
export function saveBindings(bindings: KeyBinding[]): void {
  const target = loadBindings();
  if (bindings !== target) {
    const count = Math.max(target.length, bindings.length);
    for (let i = 0; i < count; i++) {
      const from = bindings[i];
      if (!from) continue;
      const to = target[i];
      if (to) copyBindingInto(to, from);
      else target[i] = { ...from };
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
  } catch {
    /* 无法持久化时只影响下次刷新 */
  }
}
