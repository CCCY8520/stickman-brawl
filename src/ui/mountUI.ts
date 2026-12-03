import type { Game } from '../game';
import type { KeyBinding } from '../core/input/types';
import { loadBindings } from '../core/input/bindings';
import type { BotLevel } from '../ai/BotSource';
import { BOT_LEVELS } from '../ai/BotSource';
import { PLAYER_COLORS } from '../entities/stickman/Fighter';
import { attackKeys, controlRows } from './keyLabels';
import './styles.css';

/** UI 当前所处的界面。game 表示对局进行中，所有 DOM 覆盖层隐藏。 */
export type UIScreen = 'title' | 'join' | 'game' | 'paused' | 'results';

export interface UIOptions {
  /** 切换界面时释放动作，避免菜单按键带入对局。 */
  clearInput?: () => void;
  /** T2 的改键页。未接入时暂停菜单里的「改键」按钮置灰。 */
  openInputSettings?: (game: Game) => void;
  /** T1 的主音量设置，参数 0–1。未接入时音量滑杆置灰。 */
  setVolume?: (volume: number) => void;
  /** 音量滑杆初始值（0–1），默认 0.8。 */
  volume?: number;
  /** 在对战画面显示玩家状态与回合信息。 */
  hud?: boolean;
  /**
   * 开局前按加入情况设置玩家：参数是加入 P3/P4 的手柄序号（navigator.getGamepads 的下标）。
   * 未接入时只能 2 人对战。
   */
  setPlayers?: (gamepads: number[]) => void;
  /** 人机对战：1v1 = P1 对 1 个电脑；2v2 = P1 + 电脑队友 对 2 个电脑。未接入时标题菜单不显示人机入口。 */
  startPve?: (mode: PveMode, level: BotLevel) => void;
  /** 打开局域网联机大厅。未接入时标题菜单不显示联机入口。 */
  openLan?: () => void;
  /** 联机对局状态（联机时暂停菜单不暂停模拟、只有房主能再来一局） */
  net?: NetUIHooks;
}

export interface NetUIHooks {
  /** 是否正在联机对局 */
  active(): boolean;
  isHost(): boolean;
  /** 房主：所有人一起再来一局 */
  rematch(): void;
  /** 离开联机（回到标题时调用） */
  leave(): void;
}

export type PveMode = '1v1' | '2v2';

export interface UIController {
  readonly screen: UIScreen;
  refreshBindings(): void;
  /** 等同按 Esc：仅在游玩中生效。 */
  pause(): void;
  /** 联机对局开始 / 再来一局：重建 HUD 并切到对局画面（Game 已由联机会话配置好）。 */
  enterGame(): void;
  /** 回到标题（联机断开时调用） */
  toTitle(): void;
  /** 移除全部 DOM、事件监听和动画循环。 */
  unmount(): void;
}

interface HudCard {
  root: HTMLElement;
  hpFill: HTMLElement;
  hpText: HTMLElement;
  score: HTMLElement;
  weaponName: HTMLElement;
  weaponAmmo: HTMLElement;
  state: HTMLElement;
  hp: number;
  /** 缓存上次的武器文案，避免每帧写 DOM。 */
  gear: string;
  stateKey: string;
}

const WIN_SCORES = [3, 5, 10];
const SCREEN_COUNT = 4;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function kbd(text: string): HTMLElement {
  return el('kbd', 'sb-kbd', text);
}

/** 挂载整套 DOM 覆盖层 UI，返回控制器。对局流程与模拟完全解耦，只读写 game 的公开状态。 */
export function mountUI(root: HTMLElement, game: Game, opts: UIOptions = {}): UIController {
  return new UIRoot(root, game, opts);
}

class UIRoot implements UIController {
  private readonly opts: UIOptions;
  private readonly container: HTMLDivElement;
  private screenState: UIScreen = 'title';
  private bindings: KeyBinding[];
  private readonly joined: boolean[];
  /** 键盘玩家数（P1/P2） */
  private readonly interactiveSlots: number;
  /** P3/P4 绑定的手柄序号，null = 空位 */
  private readonly padOf: (number | null)[] = [null, null];
  /** 上一帧各手柄 A / Start 是否按下（只认按下沿） */
  private padPrev = new Map<number, { a: boolean; start: boolean }>();
  private pendingWinScore = 5;
  private botLevel: BotLevel = 'normal';
  private levelRow!: HTMLElement;
  private volume: number;


  private readonly offs: (() => void)[] = [];
  private raf = 0;

  // 标题页
  private titleKicker!: HTMLElement;
  private controlsRow!: HTMLElement;
  private titleStartBtn!: HTMLButtonElement;

  // 加入页
  private slotsRow!: HTMLElement;
  private slotBtns: HTMLButtonElement[] = [];
  private scoreRow!: HTMLElement;
  private joinStartBtn!: HTMLButtonElement;
  private joinHint!: HTMLElement;

  // 暂停页
  private resumeBtn!: HTMLButtonElement;
  private restartBtn!: HTMLButtonElement;
  private pauseTitle!: HTMLElement;
  private pauseHint!: HTMLElement;
  private settingsBtn!: HTMLButtonElement;
  private volumeInput!: HTMLInputElement;
  private volumeValue!: HTMLElement;

  // 结算页
  private resultsKicker!: HTMLElement;
  private resultsTitle!: HTMLElement;
  private resultsScores!: HTMLElement;
  private againBtn!: HTMLButtonElement;

  // HUD
  private hudEl: HTMLElement | null = null;
  private hudCards: HudCard[] = [];
  private bannerEl!: HTMLElement;
  private bannerKicker!: HTMLElement;
  private bannerMain!: HTMLElement;
  private bannerKey = '';
  private hudGoal!: HTMLElement;
  private goalKey = '';
  /** 本回合各玩家的死亡原因，用于把「出界」和「阵亡」区分开。 */
  private readonly deathCause = new Map<number, 'damage' | 'fall' | 'hazard'>();
  /** 本回合坠落出界的玩家，用于回合横幅措辞（含同时出界）。 */
  private readonly fallen = new Set<number>();

  constructor(
    root: HTMLElement,
    private readonly game: Game,
    opts: UIOptions,
  ) {
    this.opts = opts;
    this.volume = Math.min(1, Math.max(0, opts.volume ?? 0.8));
    this.bindings = loadBindings();
    this.interactiveSlots = Math.min(2, game.playerCount, this.bindings.length);
    this.joined = new Array<boolean>(this.interactiveSlots).fill(false);

    this.container = el('div', 'sb-ui');
    this.container.dataset.screen = 'title';
    this.buildTitle();
    this.buildJoin();
    this.buildPause();
    this.buildResults();
    if (this.opts.hud === true) this.buildHud();
    root.appendChild(this.container);

    window.addEventListener('keydown', this.onKeyDown);
    this.container.addEventListener('click', this.onClick);
    document.addEventListener('visibilitychange', this.onVisibility);

    this.offs.push(
      this.game.bus.on('matchEnd', ({ winner, scores }) => {
        if (this.screenState === 'game') this.showResults(winner, scores);
      }),
      this.game.bus.on('roundStart', () => {
        this.deathCause.clear();
        this.fallen.clear();
      }),
      this.game.bus.on('death', ({ player, cause }) => {
        this.deathCause.set(player, cause);
        if (cause === 'fall') this.fallen.add(player);
      }),
    );

    this.showTitle();
    this.raf = requestAnimationFrame(this.tick);
  }

  get screen(): UIScreen {
    return this.screenState;
  }

  pause(): void {
    this.openPause();
  }

  enterGame(): void {
    this.game.paused = false;
    if (this.hudEl) {
      this.hudEl.remove();
      this.hudCards.length = 0;
      this.buildHud();
    }
    this.bannerKey = '';
    this.setScreen('game');
    this.updateHud();
  }

  toTitle(): void {
    this.showTitle();
  }

  private get netActive(): boolean {
    return !!this.opts.net?.active();
  }

  unmount(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    this.container.removeEventListener('click', this.onClick);
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.container.remove();
  }

  // ---------------------------------------------------------------- 界面构建

  private buildTitle(): void {
    const screen = el('section', 'sb-screen sb-title');
    screen.dataset.screen = 'title';
    const panel = el('div', 'sb-panel sb-title-panel');

    this.titleKicker = el('p', 'sb-kicker');
    const logo = el('h1', 'sb-logo', '火柴人大乱斗');
    const subtitle = el('p', 'sb-subtitle', 'STICKMAN BRAWL · 本地双人物理格斗');
    this.controlsRow = el('div', 'sb-controls');

    const actions = el('div', 'sb-actions sb-modes');
    this.titleStartBtn = el('button', 'sb-btn sb-btn-primary', '双人对战 1v1');
    this.titleStartBtn.type = 'button';
    this.titleStartBtn.dataset.act = 'start';
    actions.append(this.titleStartBtn);
    if (this.opts.startPve) {
      for (const [mode, label] of [['1v1', '人机对战 1v1'], ['2v2', '人机组队 2v2']] as const) {
        const b = el('button', 'sb-btn', label);
        b.type = 'button';
        b.dataset.act = 'pve';
        b.dataset.mode = mode;
        actions.append(b);
      }
    }
    if (this.opts.openLan) {
      const b = el('button', 'sb-btn', '局域网联机');
      b.type = 'button';
      b.dataset.act = 'lan';
      actions.append(b);
    }

    // 电脑难度
    this.levelRow = el('div', 'sb-levels');
    if (this.opts.startPve) {
      this.levelRow.append(el('span', 'sb-levels-label', '电脑难度'));
      for (const lv of Object.keys(BOT_LEVELS) as BotLevel[]) {
        const chip = el('button', 'sb-chip', BOT_LEVELS[lv].name);
        chip.type = 'button';
        chip.dataset.act = 'level';
        chip.dataset.level = lv;
        chip.classList.toggle('is-active', lv === this.botLevel);
        this.levelRow.append(chip);
      }
    }

    const hint = el('p', 'sb-hint sb-hint-center');
    hint.innerHTML = '<kbd class="sb-kbd">Enter</kbd> 双人对战 · 人机模式由 P1 操作，2v2 有一个电脑队友';

    panel.append(this.titleKicker, logo, subtitle, this.controlsRow, actions, this.levelRow, hint);
    screen.append(panel);
    this.container.append(screen);
  }

  private buildJoin(): void {
    const screen = el('section', 'sb-screen sb-join');
    screen.dataset.screen = 'join';
    const panel = el('div', 'sb-panel sb-join-panel');

    const title = el('h2', 'sb-panel-title', '加入对战');
    const sub = el('p', 'sb-hint sb-hint-center', '每位玩家按自己的「攻击」键加入（也可以点击自己的槽位）');
    this.slotsRow = el('div', 'sb-slots');

    const scoreBlock = el('div', 'sb-score-block');
    scoreBlock.append(el('span', 'sb-score-label', '先到几分获胜'));
    this.scoreRow = el('div', 'sb-score-row');
    scoreBlock.append(this.scoreRow);

    const footer = el('div', 'sb-footer');
    const backBtn = el('button', 'sb-btn sb-btn-ghost', '返回标题');
    backBtn.type = 'button';
    backBtn.dataset.act = 'back';
    this.joinStartBtn = el('button', 'sb-btn sb-btn-primary', '等待玩家加入…');
    this.joinStartBtn.type = 'button';
    this.joinStartBtn.dataset.act = 'join-start';
    this.joinStartBtn.disabled = true;
    footer.append(backBtn, this.joinStartBtn);

    this.joinHint = el('p', 'sb-hint sb-hint-center');
    panel.append(title, sub, this.slotsRow, scoreBlock, footer, this.joinHint);
    screen.append(panel);
    this.container.append(screen);
  }

  private buildPause(): void {
    const screen = el('section', 'sb-screen sb-paused');
    screen.dataset.screen = 'paused';
    const panel = el('div', 'sb-panel sb-menu-panel');

    this.pauseTitle = el('h2', 'sb-panel-title', '已暂停');
    panel.append(this.pauseTitle);

    const menu = el('div', 'sb-menu');
    this.resumeBtn = menuButton('继续游戏', 'resume');
    const restartBtn = menuButton('重新开始', 'restart');
    this.restartBtn = restartBtn;
    this.settingsBtn = menuButton('改键', 'settings');
    const titleBtn = menuButton('回到标题', 'title');
    menu.append(this.resumeBtn, restartBtn, this.settingsBtn, titleBtn);

    const volumeRow = el('div', 'sb-volume');
    volumeRow.append(el('span', 'sb-volume-label', '主音量'));
    this.volumeInput = el('input', 'sb-volume-input');
    this.volumeInput.type = 'range';
    this.volumeInput.min = '0';
    this.volumeInput.max = '100';
    this.volumeInput.step = '1';
    this.volumeValue = el('span', 'sb-volume-value');
    volumeRow.append(this.volumeInput, this.volumeValue);

    if (!this.opts.setVolume) {
      volumeRow.classList.add('is-disabled');
      this.volumeInput.disabled = true;
      volumeRow.title = '音频系统未接入（T1）';
    } else {
      this.volumeInput.addEventListener('input', () => {
        const value = Number(this.volumeInput.value) / 100;
        this.volume = value;
        this.volumeValue.textContent = `${Math.round(value * 100)}%`;
        this.opts.setVolume?.(value);
      });
    }

    if (!this.opts.openInputSettings) {
      this.settingsBtn.disabled = true;
      this.settingsBtn.title = '改键页未接入（T2）';
    }

    const hint = el('p', 'sb-hint sb-hint-center');
    hint.innerHTML = '按 <kbd class="sb-kbd">Esc</kbd> 继续游戏';
    this.pauseHint = hint;

    panel.append(menu, volumeRow, hint);
    screen.append(panel);
    this.container.append(screen);
  }

  private buildResults(): void {
    const screen = el('section', 'sb-screen sb-results');
    screen.dataset.screen = 'results';
    const panel = el('div', 'sb-panel sb-results-panel');

    this.resultsKicker = el('p', 'sb-kicker');
    this.resultsTitle = el('h2', 'sb-results-title');
    this.resultsScores = el('div', 'sb-results-scores');

    const actions = el('div', 'sb-footer');
    this.againBtn = el('button', 'sb-btn sb-btn-primary', '再来一局');
    this.againBtn.type = 'button';
    this.againBtn.dataset.act = 'again';
    const titleBtn = el('button', 'sb-btn sb-btn-ghost', '回到标题');
    titleBtn.type = 'button';
    titleBtn.dataset.act = 'title';
    actions.append(this.againBtn, titleBtn);

    const hint = el('p', 'sb-hint sb-hint-center');
    hint.innerHTML = '按 <kbd class="sb-kbd">Enter</kbd> 再来一局，<kbd class="sb-kbd">Esc</kbd> 回到标题';

    panel.append(this.resultsKicker, this.resultsTitle, this.resultsScores, actions, hint);
    screen.append(panel);
    this.container.append(screen);
  }

  private buildHud(): void {
    const hud = el('div', 'sb-hud');
    const top = el('div', 'sb-hud-top');

    const cards: HTMLElement[] = [];
    for (let i = 0; i < this.game.playerCount; i++) {
      const color = this.game.colorOf(i) ?? PLAYER_COLORS[i % PLAYER_COLORS.length];
      const card = el('div', 'sb-hud-card');
      card.style.setProperty('--pc', color);

      const head = el('div', 'sb-hud-head');
      head.append(el('span', 'sb-dot'), el('span', 'sb-hud-name', this.game.playerNames[i] ?? `P${i + 1}`));
      const hpText = el('span', 'sb-hud-hp', '100');
      const score = el('span', 'sb-hud-score', `0/${this.game.rounds.winScore}`);
      head.append(hpText, score);

      const hpBar = el('div', 'sb-hp');
      const hpFill = el('div', 'sb-hp-fill');
      hpBar.append(hpFill);

      const gear = el('div', 'sb-hud-gear');
      const weaponName = el('span', 'sb-hud-weapon-name', '空手');
      const weaponAmmo = el('span', 'sb-hud-ammo');
      const state = el('span', 'sb-hud-state');
      gear.append(weaponName, weaponAmmo, state);

      card.append(head, hpBar, gear);
      cards.push(card);
      this.hudCards.push({
        root: card,
        hpFill,
        hpText,
        score,
        weaponName,
        weaponAmmo,
        state,
        hp: 100,
        gear: '',
        stateKey: '',
      });
    }

    this.hudGoal = el('div', 'sb-hud-goal', `先到 ${this.game.rounds.winScore} 分`);
    top.classList.toggle('is-wide', cards.length > 2);
    const half = Math.ceil(cards.length / 2);
    top.append(...cards.slice(0, half), this.hudGoal, ...cards.slice(half));

    this.bannerEl = el('div', 'sb-banner');
    this.bannerKicker = el('div', 'sb-banner-kicker');
    this.bannerMain = el('div', 'sb-banner-main');
    this.bannerEl.append(this.bannerKicker, this.bannerMain);

    const hint = el('div', 'sb-hud-hint');
    hint.innerHTML = `<kbd class="sb-kbd">Esc</kbd> ${this.netActive ? '菜单' : '暂停'}`;

    hud.append(top, this.bannerEl, hint);
    this.container.append(hud);
    this.hudEl = hud;
  }

  // ---------------------------------------------------------------- 状态切换

  private setScreen(next: UIScreen): void {
    this.opts.clearInput?.();
    const active = document.activeElement as HTMLElement | null;
    if (active && this.container.contains(active)) active.blur();
    this.screenState = next;
    this.container.dataset.screen = next;
    for (const screen of this.container.querySelectorAll<HTMLElement>('.sb-screen')) {
      screen.classList.toggle('is-active', screen.dataset.screen === next);
    }
  }

  private showTitle(): void {
    if (this.netActive) this.opts.net!.leave();
    this.game.paused = true;
    this.opts.setPlayers?.([]); // 回到默认的双人键盘配置（标题页的键位卡按 2 人显示）
    this.bindings = loadBindings();
    this.joined.fill(false);
    this.padOf.fill(null);
    this.renderTitleControls();
    this.renderJoinSlots();
    this.renderScoreChips();
    this.renderJoinFooter();
    this.setScreen('title');
    this.titleStartBtn.focus({ preventScroll: true });
  }

  private showJoin(): void {
    this.game.paused = true;
    this.bindings = loadBindings();
    this.joined.fill(false);
    this.padOf.fill(null);
    this.padPrev = this.readPads(); // 已经按着的键不算加入

    this.renderTitleControls();
    this.renderJoinSlots();
    this.renderJoinFooter();
    this.setScreen('join');
    const first = this.slotBtns.find((_, index) => !this.joined[index]);
    (first ?? this.joinStartBtn).focus({ preventScroll: true });
  }

  private showResults(winner: number, scores: number[]): void {
    this.setScreen('results');
    this.game.paused = false;
    const color = this.sideColor(winner);
    this.resultsTitle.textContent = `${this.game.sideNames[winner] ?? `P${winner + 1}`} 获胜！`;
    this.resultsTitle.style.color = color;
    const opponents = scores.filter((_, index) => index !== winner);
    this.resultsKicker.textContent = `最终比分 ${[scores[winner], ...opponents].join(' : ')} · 先到 ${this.game.rounds.winScore} 分`;
    this.resultsScores.replaceChildren();
    scores.forEach((score, index) => {
      const isWinner = index === winner;
      const row = el('div', isWinner ? 'sb-result-row is-winner' : 'sb-result-row');
      row.style.setProperty('--pc', this.sideColor(index));
      row.append(el('span', 'sb-dot'), el('span', 'sb-result-name', this.game.sideNames[index] ?? `P${index + 1}`));
      if (isWinner) row.append(el('span', 'sb-result-tag', '胜'));
      row.append(el('span', 'sb-result-score', `${score} 分`));
      this.resultsScores.append(row);
    });
    const waitHost = this.netActive && !this.opts.net!.isHost();
    this.againBtn.disabled = waitHost;
    this.againBtn.textContent = waitHost ? '等待房主再来一局' : '再来一局';
    (waitHost ? this.resultsScores : this.againBtn).focus({ preventScroll: true });
  }

  private pname(i: number): string {
    return this.game.playerNames[i] ?? `P${i + 1}`;
  }

  /** 一方的代表色：该方第一名玩家的颜色 */
  private sideColor(side: number): string {
    for (let i = 0; i < this.game.playerCount; i++) {
      if (this.game.sideOf(i) === side) return this.game.colorOf(i) ?? PLAYER_COLORS[i % PLAYER_COLORS.length];
    }
    return PLAYER_COLORS[side % PLAYER_COLORS.length];
  }

  private openPause(): void {
    if (this.screenState !== 'game' || this.game.rounds.phase === 'matchOver') return;
    const net = this.netActive;
    // 联机时菜单只是盖在上面，模拟不停
    if (!net) this.game.paused = true;
    this.pauseTitle.textContent = net ? '联机菜单' : '已暂停';
    this.pauseHint.innerHTML = net ? '联机中游戏不会暂停 · 按 <kbd class="sb-kbd">Esc</kbd> 回到对局 · 回到标题会离开房间' : '按 <kbd class="sb-kbd">Esc</kbd> 继续游戏';
    this.restartBtn.disabled = net && !this.opts.net!.isHost();
    this.restartBtn.textContent = net ? (this.opts.net!.isHost() ? '所有人重新开始' : '重新开始（仅房主）') : '重新开始';
    this.syncVolumeUI();
    this.setScreen('paused');
    this.resumeBtn.focus({ preventScroll: true });
  }

  private resume(): void {
    if (this.screenState !== 'paused') return;
    this.game.paused = false;
    this.setScreen('game');
    this.bannerKey = '';
    this.updateHud();
  }

  private restartNow(): void {
    if (this.screenState !== 'paused' && this.screenState !== 'results') return;
    if (this.netActive) {
      // 联机：房主发起，所有机器在同一帧重开后由会话调用 enterGame
      if (this.opts.net!.isHost()) this.opts.net!.rematch();
      return;
    }
    this.game.restartMatch();
    this.game.paused = false;
    this.bannerKey = '';
    this.setScreen('game');
    this.updateHud();
  }

  private startMatch(): void {
    if (this.screenState !== 'join' || !this.allJoined()) return;
    const pads = this.padOf.filter((p): p is number => p !== null);
    this.opts.setPlayers?.(pads);
    this.beginMatch();
  }

  /** 人机对战：跳过加入界面直接开局。 */
  private startPve(mode: PveMode): void {
    if (this.screenState !== 'title' || !this.opts.startPve) return;
    this.opts.startPve(mode, this.botLevel);
    this.beginMatch();
  }

  private beginMatch(): void {
    this.game.rounds.winScore = this.pendingWinScore;
    this.game.paused = false;
    this.game.restartMatch();
    if (this.hudEl) {
      this.hudEl.remove();
      this.hudCards.length = 0;
      this.buildHud();
    }
    this.bannerKey = '';
    this.setScreen('game');
    this.updateHud();
  }

  private openSettings(): void {
    const open = this.opts.openInputSettings;
    if (!open) return;

    open(this.game);
  }

  refreshBindings(): void {
    if (this.screenState !== 'title' && this.screenState !== 'join') return;
    this.renderTitleControls();
    this.renderJoinSlots();
  }

  private joinSlot(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.interactiveSlots) return;
    if (this.joined[index]) return;
    this.joined[index] = true;
    this.renderJoinSlots();
    this.renderJoinFooter();
    if (this.allJoined()) this.joinStartBtn.focus({ preventScroll: true });
  }

  private allJoined(): boolean {
    return this.interactiveSlots > 0 && this.joined.every(Boolean);
  }

  // ---------------------------------------------------------------- 页面内容

  private renderTitleControls(): void {
    this.titleKicker.textContent = `本地对战 · 先到 ${this.pendingWinScore} 分`;
    this.controlsRow.replaceChildren();
    for (let i = 0; i < this.game.playerCount; i++) {
      const card = el('div', 'sb-player-card');
      card.style.setProperty('--pc', PLAYER_COLORS[i % PLAYER_COLORS.length]);

      const head = el('div', 'sb-player-head');
      head.append(el('span', 'sb-dot'), el('span', 'sb-player-name', `P${i + 1}`));
      card.append(head);

      const list = el('dl', 'sb-keys');
      const rows = controlRows(this.bindings[i]);
      for (const row of rows) {
        const line = el('div', 'sb-key-row');
        line.append(el('dt', undefined, row.label));
        const keys = el('dd');
        for (const key of row.keys) keys.append(kbd(key));
        line.append(keys);
        list.append(line);
      }
      if (rows.length === 0) list.append(el('p', 'sb-hint', '未绑定按键'));
      card.append(list);
      this.controlsRow.append(card);
    }
  }

  private renderJoinSlots(): void {
    this.slotsRow.replaceChildren();
    this.slotBtns = [];
    for (let i = 0; i < SCREEN_COUNT; i++) {
      const color = PLAYER_COLORS[i % PLAYER_COLORS.length];
      const playable = i < this.interactiveSlots;
      const joined = playable && this.joined[i];

      const slot: HTMLElement = playable ? el('button', 'sb-slot') : el('div', 'sb-slot is-locked');
      slot.style.setProperty('--pc', color);
      if (playable) {
        const button = slot as HTMLButtonElement;
        button.type = 'button';
        button.dataset.act = 'join';
        button.dataset.player = String(i);
        this.slotBtns.push(button);
      }
      if (joined) slot.classList.add('is-joined');

      const head = el('div', 'sb-slot-head');
      head.append(el('span', 'sb-dot'), el('span', 'sb-slot-name', `P${i + 1}`));
      slot.append(head);

      if (playable) {
        slot.append(el('p', 'sb-slot-state', joined ? '已加入' : '未加入'));
        const keyHint = el('p', 'sb-slot-key');
        const keys = attackKeys(this.bindings[i]);
        if (keys.length > 0) {
          keyHint.append(document.createTextNode('按 '));
          for (const key of keys) keyHint.append(kbd(key));
        } else {
          keyHint.textContent = '点击加入';
        }
        slot.append(keyHint);
      } else {
        const pad = this.padOf[i - 2] ?? null;
        if (pad !== null) slot.classList.add('is-joined');
        slot.append(el('p', 'sb-slot-state', pad !== null ? `已加入 · 手柄 ${pad + 1}` : '手柄可选'));
        slot.append(el('p', 'sb-slot-key', pad !== null ? '按 B 退出' : this.opts.setPlayers ? '手柄按 A 加入' : '暂不可加入'));
      }

      this.slotsRow.append(slot);
    }
  }

  private renderScoreChips(): void {
    this.scoreRow.replaceChildren();
    for (const score of WIN_SCORES) {
      const chip = el('button', 'sb-chip', String(score));
      chip.type = 'button';
      chip.dataset.act = 'score';
      chip.dataset.score = String(score);
      chip.classList.toggle('is-active', score === this.pendingWinScore);
      this.scoreRow.append(chip);
    }
  }

  private renderJoinFooter(): void {
    const ready = this.allJoined();
    this.joinStartBtn.disabled = !ready;
    this.joinStartBtn.textContent = ready ? '开始对战' : '等待玩家加入…';
    this.joinHint.textContent = ready
      ? '全员就位，按 Enter 开始对战'
      : `按各自的攻击键加入（${this.joined.filter(Boolean).length}/${this.interactiveSlots}），手柄按 A 加入 P3/P4`;
  }

  private syncVolumeUI(): void {
    const percent = Math.round(this.volume * 100);
    this.volumeInput.value = String(percent);
    this.volumeValue.textContent = `${percent}%`;
  }

  // ---------------------------------------------------------------- HUD

  private tick = (): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.screenState === 'game') this.updateHud();
    else if (this.screenState === 'join' && this.opts.setPlayers) this.pollPadJoin();
  };

  /** 读取所有手柄的 A（0）、B（1）、Start（9）按下状态。 */
  private readPads(): Map<number, { a: boolean; start: boolean; b?: boolean }> {
    const out = new Map<number, { a: boolean; start: boolean; b?: boolean }>();
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      out.set(pad.index, { a: !!pad.buttons[0]?.pressed, b: !!pad.buttons[1]?.pressed, start: !!pad.buttons[9]?.pressed });
    }
    return out;
  }

  /** 加入界面：手柄按 A 加入 P3/P4，B 退出，Start 开始（全员就位时）。 */
  private pollPadJoin(): void {
    const now = this.readPads();
    let changed = false;
    for (const [index, st] of now) {
      const prev = this.padPrev.get(index) as { a: boolean; start: boolean; b?: boolean } | undefined;
      const seat = this.padOf.indexOf(index);
      if (st.a && !prev?.a && seat < 0) {
        const free = this.padOf.indexOf(null);
        if (free >= 0) {
          this.padOf[free] = index;
          changed = true;
        }
      } else if (st.b && !prev?.b && seat >= 0) {
        this.padOf[seat] = null;
        changed = true;
      } else if (st.start && !prev?.start && seat >= 0) {
        this.startMatch();
      }
    }
    this.padPrev = now;
    if (changed) {
      this.renderJoinSlots();
      this.renderJoinFooter();
    }
  }

  private updateHud(): void {
    if (!this.hudEl) return;
    const { rounds, fighters, weapons } = this.game;

    fighters.forEach((fighter, index) => {
      const card = this.hudCards[index];
      if (!card) return;
      const hp = Math.max(0, Math.min(100, fighter.hp));
      if (card.hp !== hp) {
        card.hp = hp;
        card.hpFill.style.width = `${hp}%`;
      }
      const hpText = String(Math.ceil(hp));
      if (card.hpText.textContent !== hpText) card.hpText.textContent = hpText;
      const score = `${rounds.scores[this.game.sideOf(index)] ?? 0}/${rounds.winScore}`;
      if (card.score.textContent !== score) card.score.textContent = score;

      // 手持武器：中文名 + 剩余弹药；空手时明确写「空手」。用缓存比对，避免每帧写 DOM。
      const held = weapons.held(fighter);
      const gear = held ? `${held.def.name}\u0000${held.ammo}` : '空手';
      if (card.gear !== gear) {
        card.gear = gear;
        if (held) {
          card.weaponName.textContent = held.def.name;
          card.weaponAmmo.textContent = String(held.ammo);
          card.weaponAmmo.classList.toggle('is-low', held.ammo <= Math.max(1, Math.ceil(held.def.ammo * 0.25)));
        } else {
          card.weaponName.textContent = '空手';
          card.weaponAmmo.textContent = '';
          card.weaponAmmo.classList.remove('is-low');
        }
      }

      // 阵亡原因：坠落出界单独写明，和被打倒、环境击杀区分开。
      let stateText = '';
      if (!fighter.alive) {
        const cause = this.deathCause.get(index);
        stateText = cause === 'fall' ? '出界' : cause === 'hazard' ? '淘汰' : '阵亡';
      }
      if (card.stateKey !== stateText) {
        card.stateKey = stateText;
        card.state.textContent = stateText;
        card.state.classList.toggle('is-on', stateText !== '');
        card.state.classList.toggle('is-fall', stateText === '出界');
        card.root.classList.toggle('is-dead', !fighter.alive);
      }
    });

    const goal = `先到 ${rounds.winScore} 分`;
    if (this.goalKey !== goal) {
      this.goalKey = goal;
      this.hudGoal.textContent = goal;
    }

    let kicker = '';
    let main = '';
    let key = '';
    if (rounds.phase === 'countdown') {
      kicker = `第 ${rounds.round} 回合`;
      main = String(Math.max(1, Math.ceil(rounds.timer)));
      key = `countdown:${rounds.round}:${main}`;
    } else if (rounds.phase === 'roundOver') {
      kicker = `第 ${rounds.round} 回合`;
      const winner = rounds.lastWinner;
      if (winner === null) {
        // 双方同时出界（或同归于尽）时 lastWinner 为 null，直接说明平局原因。
        main =
          this.fallen.size >= 2
            ? '双双出界 · 本回合平局'
            : this.fallen.size === 1
              ? `${this.pname([...this.fallen][0])} 出界 · 本回合平局`
              : '本回合平局';
      } else {
        const loserFell = [...this.fallen].find((i) => this.game.sideOf(i) !== winner);
        const side = this.game.sideNames[winner] ?? `P${winner + 1}`;
        main =
          loserFell !== undefined
            ? `${this.pname(loserFell)} 出界 · ${side} 拿下本回合`
            : `${side} 赢下本回合`;
      }
      key = `over:${rounds.round}:${winner}:${[...this.fallen].join(',')}`;
    }

    if (key === this.bannerKey) return;
    this.bannerKey = key;
    this.bannerEl.classList.toggle('is-on', key !== '');
    if (key === '') return;
    this.bannerKicker.textContent = kicker;
    this.bannerMain.textContent = main;
    this.bannerMain.classList.remove('sb-pop');
    void this.bannerMain.offsetWidth; // 重启 CSS 动画
    this.bannerMain.classList.add('sb-pop');
  }

  // ---------------------------------------------------------------- 输入

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.key === 'Process') return;
    const target = event.target as HTMLElement | null;
    const onInput = !!target?.closest('input, textarea, select');
    const onButton = !!target?.closest('button');

    // 别的覆盖层（T2 改键页等）盖在上面时，让出全部按键，避免抢 Esc 和方向键。
    if (this.isObscured()) return;

    if (event.code === 'Escape') {
      if (event.repeat) return;
      if (this.screenState === 'game') {
        event.preventDefault();
        this.openPause();
      } else if (this.screenState === 'paused' && !this.focusOutside()) {
        event.preventDefault();
        this.resume();
      } else if (this.screenState === 'results' && !onInput) {
        event.preventDefault();
        this.showTitle();
      } else if (this.screenState === 'join') {
        event.preventDefault();
        this.showTitle();
      }
      return;
    }

    if (onInput) return;

    switch (this.screenState) {
      case 'title':
        if (isEnter(event) && !onButton) {
          event.preventDefault();
          this.showJoin();
        }
        break;
      case 'join':
        if (isEnter(event)) {
          if (!onButton) {
            event.preventDefault();
            this.startMatch();
          }
        } else {
          this.tryJoinByCode(event.code);
        }
        break;
      case 'paused':
        this.moveFocus(event.code);
        break;
      case 'results':
        if (isEnter(event) && !onButton) {
          event.preventDefault();
          this.restartNow();
        } else {
          this.moveFocus(event.code);
        }
        break;
      case 'game':
        break;
    }
  };

  private tryJoinByCode(code: string): void {
    let changed = false;
    for (let i = 0; i < this.interactiveSlots; i++) {
      if (this.joined[i]) continue;
      const binding = this.bindings[i];
      if (!binding) continue;
      const hit = Object.entries(binding).some(([keyCode, action]) => keyCode === code && action === 'attack');
      if (hit) {
        this.joined[i] = true;
        changed = true;
      }
    }
    if (!changed) return;
    this.renderJoinSlots();
    this.renderJoinFooter();
    if (this.allJoined()) this.joinStartBtn.focus({ preventScroll: true });
  }

  /** 焦点被别的覆盖层（如 T2 改键页）拿走时，不处理 Esc。 */
  private focusOutside(): boolean {
    const active = document.activeElement;
    return !!active && active !== document.body && !this.container.contains(active);
  }

  /** 屏幕中心被非本 UI、非 canvas 的元素盖住，说明有别的全屏覆盖层打开。 */
  private isObscured(): boolean {
    const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    if (!top || this.container.contains(top)) return false;
    if (top === document.body || top === document.documentElement) return false;
    return top.tagName !== 'CANVAS';
  }

  private moveFocus(code: string): void {
    let step = 0;
    if (code === 'ArrowDown' || code === 'ArrowRight') step = 1;
    else if (code === 'ArrowUp' || code === 'ArrowLeft') step = -1;
    if (step === 0) return;
    const screen = this.container.querySelector<HTMLElement>('.sb-screen.is-active');
    if (!screen) return;
    const buttons = [...screen.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = current === -1 ? 0 : (current + step + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: true });
  }

  private onClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const node = target?.closest<HTMLElement>('[data-act]');
    if (!node) return;
    switch (node.dataset.act) {
      case 'start':
        this.showJoin();
        break;
      case 'lan':
        this.opts.openLan?.();
        break;
      case 'pve':
        this.startPve(node.dataset.mode as PveMode);
        break;
      case 'level':
        this.botLevel = node.dataset.level as BotLevel;
        for (const chip of this.levelRow.querySelectorAll<HTMLElement>('[data-act="level"]')) {
          chip.classList.toggle('is-active', chip.dataset.level === this.botLevel);
        }
        break;
      case 'join':
        this.joinSlot(Number(node.dataset.player));
        break;
      case 'join-start':
        this.startMatch();
        break;
      case 'score':
        this.pendingWinScore = Number(node.dataset.score);
        this.renderScoreChips();
        this.renderTitleControls();
        break;
      case 'back':
      case 'title':
        this.showTitle();
        break;
      case 'resume':
        this.resume();
        break;
      case 'restart':
        this.restartNow();
        break;
      case 'settings':
        this.openSettings();
        break;
      case 'again':
        this.restartNow();
        break;
      default:
        break;
    }
  };

  private onVisibility = (): void => {
    if (document.hidden && this.screenState === 'game' && !this.netActive) this.openPause();
  };
}

function menuButton(text: string, act: string): HTMLButtonElement {
  const button = el('button', 'sb-btn sb-btn-menu', text);
  button.type = 'button';
  button.dataset.act = act;
  return button;
}

function isEnter(event: KeyboardEvent): boolean {
  return event.code === 'Enter' || event.code === 'NumpadEnter';
}


