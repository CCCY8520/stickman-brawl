import type { Game } from '../../game';
import type { Action } from '../../core/input/types';
import type { KeyboardState } from '../../core/input/KeyboardState';
import { ACTIONS } from '../../core/input/types';
import {
  GAMEPAD_BUTTONS,
  GAMEPAD_DEADZONE,
  GAMEPAD_DPAD,
  gamepadHeldActions,
} from '../../core/input/GamepadSource';
import {
  ACTION_LABELS,
  DEFAULT_BINDINGS,
  cloneBindings,
  copyBindingInto,
  findConflicts,
  formatKeyCode,
  loadBindings,
  missingActions,
  rebindAction,
  saveBindings,
} from '../../core/input/bindings';
import { mountImeHint } from './imeHint';
import './inputSettings.css';

/*
 * T2 输入扩展：按 F1 打开的 DOM 覆盖层。
 * - 按键测试：自行采集窗口按键与手柄，实时显示原始 e.code、每名玩家当前按住的动作、手柄状态（查冲突/ghosting）。
 * - 改键：每名键盘玩家每个动作点「重新绑定」后按键即记录 e.code；直接原地修改 loadBindings 缓存的共享键位对象，
 *   游戏的 KeyboardSource 立即可见，并存入 localStorage。
 * 不修改模拟，也不访问 Game/KeyboardSource 私有字段：只读 game.paused 与 game.fighters 配色。
 */

type Child = Node | string;

interface ElOpts {
  class?: string;
  text?: string;
  attrs?: Record<string, string>;
  on?: Record<string, (e: Event) => void>;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: ElOpts = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts.class) node.className = opts.class;
  if (opts.attrs) for (const [name, value] of Object.entries(opts.attrs)) node.setAttribute(name, value);
  if (opts.on) for (const [type, fn] of Object.entries(opts.on)) node.addEventListener(type, fn);
  if (opts.text !== undefined) node.append(opts.text);
  for (const c of children) node.append(c);
  return node;
}


interface Panel {
  isOpen(): boolean;
  show(tab: 'test' | 'bind'): void;
  hide(): void;
  setTab(tab: 'test' | 'bind'): void;
  setPanelPaused(on: boolean): void;
  dispose(): void;
}

let activeGame: Game | null = null;
let panel: Panel | null = null;
let globalsInstalled = false;
let imeDispose: (() => void) | null = null;

/** 改键后把新键补进游戏捕获集的方式；由 mount/open 的可选参数提供，不读 KeyboardSource 私有字段。 */
let captureHandler: ((codes: Iterable<string>) => void) | null = null;
let clearGameInput: (() => void) | undefined;
let onPanelClose: (() => void) | undefined;

/** 全局原始按键状态（KeyboardEvent.code → 按下顺序），测试页与改键共用。 */
const downCodes = new Set<string>();
const downOrder: string[] = [];

function clearKeys(): void {
  downCodes.clear();
  downOrder.length = 0;
}

function onGlobalKeyDown(e: KeyboardEvent): void {
  const ime = e.isComposing || e.key === 'Process';
  if (!ime && !e.repeat && !downCodes.has(e.code)) {
    downCodes.add(e.code);
    downOrder.push(e.code);
  }
  if (e.code !== 'F1' || ime || e.repeat) return;
  if (panel?.isOpen()) return; // 面板自己处理关闭
  e.preventDefault();
  e.stopImmediatePropagation();
  openInputSettings(activeGame ?? undefined);
}

function onGlobalKeyUp(e: KeyboardEvent): void {
  downCodes.delete(e.code);
  const i = downOrder.indexOf(e.code);
  if (i >= 0) downOrder.splice(i, 1);
}

function onVisibilityChange(): void {
  if (document.hidden) clearKeys();
}

function ensureGlobals(game: Game): void {
  activeGame = game;
  if (globalsInstalled) return;
  globalsInstalled = true;
  window.addEventListener('keydown', onGlobalKeyDown, true);
  window.addEventListener('keyup', onGlobalKeyUp, true);
  window.addEventListener('blur', clearKeys);
  document.addEventListener('visibilitychange', onVisibilityChange);
  imeDispose = mountImeHint();
}

function disposeGlobals(): void {
  if (!globalsInstalled) return;
  globalsInstalled = false;
  window.removeEventListener('keydown', onGlobalKeyDown, true);
  window.removeEventListener('keyup', onGlobalKeyUp, true);
  window.removeEventListener('blur', clearKeys);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  imeDispose?.();
  imeDispose = null;
  clearKeys();
}

function readAllPads(): Gamepad[] {
  try {
    const pads = typeof navigator !== 'undefined' ? navigator.getGamepads?.() : null;
    return pads ? Array.from(pads).filter((p): p is Gamepad => !!p && p.connected) : [];
  } catch {
    return [];
  }
}

function createPanel(game: Game): Panel {
  // loadBindings 缓存同一批键位对象：设置页原地修改，游戏里的 KeyboardSource 立即生效。
  const bindings = loadBindings();
  const keyboardPlayers = bindings.map((_, i) => i);

  let tab: 'test' | 'bind' = 'test';
  let visible = false;
  let capturing: { player: number; action: Action } | null = null;
  let prevPaused = false;
  let previousFocus: HTMLElement | null = null;
  let raf = 0;
  let flashTimer = 0;

  // ---- 骨架 ----
  const root = h('div', { class: 'sbi-root', attrs: { 'data-role': 'input-settings' } });
  const backdrop = h('div', { class: 'sbi-backdrop' });
  const panelEl = h('div', { class: 'sbi-panel', attrs: { role: 'dialog', 'aria-label': '输入设置' } });

  const tabTest = h('button', { class: 'sbi-tab is-active', text: '按键测试' });
  const tabBind = h('button', { class: 'sbi-tab', text: '改键' });
  const pauseBox = h('input', { attrs: { type: 'checkbox' } });
  pauseBox.checked = true;
  const closeBtn = h('button', {
    class: 'sbi-close',
    text: '×',
    attrs: { title: '关闭（F1 / Esc）', 'aria-label': '关闭' },
  });
  const header = h(
    'header',
    { class: 'sbi-header' },
    h('div', { class: 'sbi-title' }, h('h2', { text: '输入设置' }), h('span', { class: 'sbi-sub', text: '手柄 · 改键 · 按键测试' })),
    h('nav', { class: 'sbi-tabs' }, tabTest, tabBind),
    h('label', { class: 'sbi-pause' }, pauseBox, '打开时暂停游戏'),
    closeBtn,
  );

  const rawBox = h('div', { class: 'sbi-chips' });
  const playersBox = h('div', { class: 'sbi-players' });
  const padsBox = h('div', { class: 'sbi-pads' });
  const testPane = h(
    'section',
    { class: 'sbi-pane', attrs: { 'data-pane': 'test' } },
    h('p', { class: 'sbi-tip' }, '按住任意按键，这里会实时显示原始 ', h('code', { text: 'e.code' }), '。同时按多个键可以检查键盘冲突（ghosting）。'),
    h('div', { class: 'sbi-block' }, h('h3', { text: '当前按下的按键' }), rawBox),
    h('div', { class: 'sbi-block' }, h('h3', { text: '玩家' }), playersBox),
    h(
      'div',
      { class: 'sbi-block' },
      h('h3', { text: '手柄' }),
      padsBox,
      h('p', { class: 'sbi-note', text: `P3/P4 接入手柄后（new GamepadSource(0) / (1)）这里会显示实时状态。左摇杆死区 ${GAMEPAD_DEADZONE}，standard mapping。` }),
    ),
  );

  const bindBox = h('div', { class: 'sbi-bind' });
  const conflictBox = h('div', { class: 'sbi-conflicts' });
  const resetButton = h('button', { class: 'sbi-reset', text: '恢复默认' });
  const bindPane = h(
    'section',
    { class: 'sbi-pane', attrs: { 'data-pane': 'bind' } },
    h('p', { class: 'sbi-tip' }, '点「重新绑定」后按下任意键即可记录（Esc 取消，F1 不可绑定）。修改立即生效，并保存在本机 localStorage。'),
    bindBox,
    conflictBox,
    h(
      'div',
      { class: 'sbi-actions' },
      resetButton,
      h('span', { class: 'sbi-note', text: '同一按键被多名玩家占用时会列在上方（游戏里表现为按键互相触发）。' }),
    ),
  );
  bindPane.hidden = true;

  const flashBox = h('div', { class: 'sbi-flash', attrs: { role: 'status', 'aria-live': 'polite' } });
  const footer = h('footer', { class: 'sbi-footer' }, h('span', { text: 'F1 打开 / 关闭 · Esc 关闭' }), flashBox);
  const body = h('div', { class: 'sbi-body' }, testPane, bindPane);
  panelEl.append(header, body, footer);
  root.append(backdrop, panelEl);
  document.body.append(root);

  function flash(message: string, kind: 'ok' | 'warn' = 'ok'): void {
    flashBox.textContent = message;
    flashBox.className = `sbi-flash is-visible is-${kind}`;
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => {
      flashBox.className = 'sbi-flash';
    }, 3000);
  }

  function resetAll(): void {
    const defaults = cloneBindings(DEFAULT_BINDINGS);
    for (const player of keyboardPlayers) copyBindingInto(bindings[player], defaults[player] ?? {});
    capturing = null;
    saveBindings(bindings);
    renderBind();
    flash('已恢复默认键位');
  }

  function renderBind(): void {
    bindBox.replaceChildren();
    for (const player of keyboardPlayers) {
      const binding = bindings[player];
      const color = game.fighters[player]?.color ?? '#8b93a7';
      const tbody = h('tbody');
      for (const action of ACTIONS) {
        const codes = Object.entries(binding)
          .filter(([, a]) => a === action)
          .map(([code]) => code);
        const keys = h('span', { class: 'sbi-chips' });
        if (codes.length === 0) keys.append(h('span', { class: 'sbi-warn', text: '未绑定' }));
        else
          for (const code of codes)
            keys.append(h('span', { class: 'sbi-chip', attrs: { title: code } }, h('code', { text: formatKeyCode(code) })));
        const isCapturing = capturing?.player === player && capturing.action === action;
        const button = h('button', {
          class: `sbi-rebind${isCapturing ? ' is-capturing' : ''}`,
          text: isCapturing ? '请按键…（Esc 取消）' : '重新绑定',
        });
        button.addEventListener('click', () => {
          capturing = { player, action };
          renderBind();
        });
        const tr = h('tr');
        tr.append(h('td', { text: ACTION_LABELS[action] }), h('td', {}, keys), h('td', {}, button));
        tbody.append(tr);
      }
      const table = h(
        'table',
        { class: 'sbi-table' },
        h('thead', {}, h('tr', {}, h('th', { text: '动作' }), h('th', { text: '当前按键' }), h('th', { text: '操作' }))),
        tbody,
      );
      const card = h(
        'div',
        { class: 'sbi-player-bind' },
        h(
          'div',
          { class: 'sbi-player-head' },
          h('span', { class: 'sbi-dot', attrs: { style: `background:${color}` } }),
          h('strong', { text: `P${player + 1}` }),
          h('span', { class: 'sbi-note', text: '键盘' }),
        ),
        table,
      );
      const missing = missingActions(binding);
      if (missing.length > 0)
        card.append(h('p', { class: 'sbi-warn', text: `缺少按键：${missing.map((a) => ACTION_LABELS[a]).join('、')}` }));
      bindBox.append(card);
    }

    bindBox.append(
      h(
        'div',
        { class: 'sbi-player-bind sbi-fixed' },
        h('div', { class: 'sbi-player-head' }, h('strong', { text: '手柄玩家' }), h('span', { class: 'sbi-note', text: '固定键位' })),
        h('p', { class: 'sbi-note', text: '手柄固定键位：左摇杆 / 十字键 移动，A 跳，X 攻击，B 格挡，Y 拾取/投掷（standard mapping）。' }),
      ),
    );

    conflictBox.replaceChildren();
    const conflicts = findConflicts(bindings);
    if (conflicts.length === 0) {
      conflictBox.append(h('p', { class: 'sbi-ok', text: '没有跨玩家的按键冲突。' }));
    } else {
      for (const c of conflicts) {
        conflictBox.append(
          h('p', {
            class: 'sbi-line',
            text: `冲突：「${formatKeyCode(c.code)}」同时被 ${c.uses
              .map((u) => `P${u.player + 1} 的「${ACTION_LABELS[u.action]}」`)
              .join('、')} 使用`,
          }),
        );
      }
    }
  }

  function renderTest(): void {
    rawBox.replaceChildren();
    if (downOrder.length === 0) rawBox.append(h('span', { class: 'sbi-muted', text: '（没有按键按下）' }));
    else
      for (const code of downOrder)
        rawBox.append(h('span', { class: 'sbi-chip' }, h('code', { text: code }), h('em', { text: formatKeyCode(code) })));

    playersBox.replaceChildren();
    for (const i of keyboardPlayers) {
      const binding = bindings[i];
      const row = h('div', { class: 'sbi-player-row' });
      const color = game.fighters[i]?.color ?? '#8b93a7';
      row.append(
        h('span', { class: 'sbi-dot', attrs: { style: `background:${color}` } }),
        h('strong', { class: 'sbi-pname', text: `P${i + 1}` }),
      );
      const chips = h('div', { class: 'sbi-chips' });
      for (const action of ACTIONS) {
        const codes = Object.keys(binding).filter((code) => binding[code] === action && downCodes.has(code));
        if (codes.length > 0)
          chips.append(
            h(
              'span',
              { class: 'sbi-chip sbi-held' },
              h('span', { text: ACTION_LABELS[action] }),
              ...codes.map((code) => h('code', { attrs: { title: code }, text: formatKeyCode(code) })),
            ),
          );
      }
      if (chips.childElementCount === 0) chips.append(h('span', { class: 'sbi-muted', text: '（无动作）' }));
      row.append(chips, h('span', { class: 'sbi-source', text: '键盘' }));
      playersBox.append(row);
    }

    padsBox.replaceChildren();
    const pads = readAllPads();
    if (pads.length === 0) {
      padsBox.append(h('p', { class: 'sbi-muted', text: '（没有检测到手柄。插入后按任意键刷新）' }));
    }
    for (const pad of pads) {
      const chips = h('div', { class: 'sbi-chips' });
      for (const c of [...GAMEPAD_BUTTONS, ...GAMEPAD_DPAD]) {
        if (pad.buttons[c.button]?.pressed) chips.append(h('span', { class: 'sbi-chip sbi-held', text: c.label }));
      }
      if (chips.childElementCount === 0) chips.append(h('span', { class: 'sbi-muted', text: '（没有按下按钮）' }));
      const held = gamepadHeldActions(pad);
      const actions = h('div', { class: 'sbi-chips' });
      for (const action of ACTIONS) if (held.has(action)) actions.append(h('span', { class: 'sbi-chip sbi-held', text: ACTION_LABELS[action] }));
      if (actions.childElementCount === 0) actions.append(h('span', { class: 'sbi-muted', text: '（无动作）' }));
      padsBox.append(
        h(
          'div',
          { class: 'sbi-pad' },
          h('strong', { text: `手柄 ${pad.index}` }),
          h('span', { class: 'sbi-note', text: pad.id }),
          h('span', { class: 'sbi-note', text: `轴 L (${(pad.axes[0] ?? 0).toFixed(2)}, ${(pad.axes[1] ?? 0).toFixed(2)})` }),
          chips,
          actions,
        ),
      );
    }
  }

  function tick(): void {
    if (!visible) return;
    if (tab === 'test') renderTest();
    raf = requestAnimationFrame(tick);
  }

  function setTab(next: 'test' | 'bind'): void {
    tab = next;
    testPane.hidden = next !== 'test';
    bindPane.hidden = next !== 'bind';
    tabTest.classList.toggle('is-active', next === 'test');
    tabBind.classList.toggle('is-active', next === 'bind');
    if (next === 'bind') renderBind();
    else renderTest();
  }

  function onPanelKeyDown(e: KeyboardEvent): void {
    if (capturing) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        capturing = null;
        renderBind();
        return;
      }
      if (e.isComposing || e.key === 'Process') {
        flash('输入法正在拦截按键，请切换到英文输入法再绑定', 'warn');
        return;
      }
      if (e.repeat) return;
      if (e.code === 'F1') {
        flash('F1 是打开设置面板的快捷键，不能绑定为游戏按键', 'warn');
        return;
      }
      const { player, action } = capturing;
      const binding = bindings[player];
      if (!binding) return;
      rebindAction(binding, action, e.code);
      captureHandler?.([e.code]);
      saveBindings(bindings);
      capturing = null;
      renderBind();
      flash(`P${player + 1}「${ACTION_LABELS[action]}」→ ${formatKeyCode(e.code)}（${e.code}）`);
      return;
    }
    if (e.code === 'F1' || e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      hide();
    }
  }

  function show(nextTab: 'test' | 'bind'): void {
    if (visible) return;
    visible = true;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    clearGameInput?.();
    prevPaused = game.paused;
    game.paused = pauseBox.checked || prevPaused;
    setTab(nextTab);
    root.classList.add('sbi-open');
    (nextTab === 'test' ? tabTest : tabBind).focus();
    window.addEventListener('keydown', onPanelKeyDown, true);
    raf = requestAnimationFrame(tick);
  }

  function hide(): void {
    if (!visible) return;
    visible = false;
    clearGameInput?.();
    game.paused = prevPaused;
    root.classList.remove('sbi-open');
    window.removeEventListener('keydown', onPanelKeyDown, true);
    cancelAnimationFrame(raf);
    raf = 0;
    capturing = null;
    clearTimeout(flashTimer);
    flashBox.className = 'sbi-flash';
    onPanelClose?.();
    previousFocus?.focus({ preventScroll: true });
    previousFocus = null;
  }

  function setPanelPaused(on: boolean): void {
    pauseBox.checked = on;
    if (visible) {
      clearGameInput?.();
      game.paused = on || prevPaused;
    }
  }

  tabTest.addEventListener('click', () => setTab('test'));
  tabBind.addEventListener('click', () => setTab('bind'));
  closeBtn.addEventListener('click', hide);
  backdrop.addEventListener('click', hide);
  resetButton.addEventListener('click', resetAll);
  pauseBox.addEventListener('change', () => {
    setPanelPaused(pauseBox.checked);
  });

  setTab('test');

  return {
    isOpen: () => visible,
    show,
    hide,
    setTab,
    setPanelPaused,
    dispose() {
      hide();
      root.remove();
    },
  };
}

export interface InputSettingsOptions {
  /** 防止菜单中按住的游戏键延续到战斗。 */
  clearInput?: () => void;
  onClose?: () => void;
  /** 打开时显示的分页，默认「按键测试」。 */
  tab?: 'test' | 'bind';
  /** 是否暂停游戏，默认沿用面板复选框（默认勾选）。 */
  pause?: boolean;
  /** 可选：游戏的 KeyboardState；改键后把新键补进捕获集，避免浏览器默认行为。 */
  keyboard?: KeyboardState;
  /** 可选：自定义捕获回调，优先级高于 keyboard。 */
  capture?: (codes: Iterable<string>) => void;
}

/** 记录改键后补 capture 的方式（不访问 KeyboardSource 私有字段）。 */
function rememberCapture(opts: InputSettingsOptions): void {
  if (opts.clearInput) clearGameInput = opts.clearInput;
  if (opts.capture) {
    captureHandler = opts.capture;
    return;
  }
  if (opts.keyboard) {
    const keyboard = opts.keyboard;
    captureHandler = (codes) => keyboard.capture(codes);
  }
}

/**
 * 打开输入设置覆盖层（F1 也可打开）。T6 暂停菜单「改键」按钮可以直接调用：
 * `openInputSettings(game, { tab: 'bind' })`。重复调用会复用同一个面板。
 */
export function openInputSettings(game?: Game, opts: InputSettingsOptions = {}): void {
  const target = game ?? activeGame;
  if (!target) {
    console.warn('[input] openInputSettings 需要一个 Game 实例：请先 mountInputSettings(game) 或直接传入 game。');
    return;
  }
  rememberCapture(opts);
  ensureGlobals(target);
  if (!panel) panel = createPanel(target);
  if (!panel.isOpen()) panel.show(opts.tab ?? 'test');
  else if (opts.tab) panel.setTab(opts.tab);
  if (opts.pause !== undefined) panel.setPanelPaused(opts.pause);
}

/** 关闭面板；与 openInputSettings 配对，可从暂停菜单调用。 */
export function closeInputSettings(): void {
  panel?.hide();
}

export function isInputSettingsOpen(): boolean {
  return panel?.isOpen() ?? false;
}

/**
 * 启动时挂载：让 F1 开关面板、输入法提示常驻。main.ts 在创建 Game 之后调用一次：
 * `mountInputSettings(game)`；返回函数可用于热更新/测试时卸载。
 */
export function mountInputSettings(game: Game, opts: InputSettingsOptions = {}): () => void {
  onPanelClose = opts.onClose;
  rememberCapture(opts);
  ensureGlobals(game);
  return () => {
    panel?.dispose();
    panel = null;
    disposeGlobals();
    activeGame = null;
    captureHandler = null;
    clearGameInput = undefined;
    onPanelClose = undefined;
  };
}
