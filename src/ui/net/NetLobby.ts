/**
 * 局域网联机大厅（DOM 覆盖层）：建房 / 加入，交换连接码，选分数，开局。
 * 对局中只显示一个小状态条（等待谁、掉线、重新同步）。
 */
import type { NetSession } from '../../net/NetSession';
import { MAX_NET_PLAYERS } from '../../net/NetSession';
import { releaseLocalAddresses, revealLocalAddresses } from '../../net/Peer';
import { PLAYER_COLORS } from '../../entities/stickman/Fighter';
import './net.css';

type View = 'closed' | 'menu' | 'host' | 'join';

export interface LobbyDeps {
  /** 创建房间（返回会话） */
  host(): NetSession;
  /** 用邀请码加入，返回会话和回复码 */
  join(invite: string): Promise<{ session: NetSession; reply: string }>;
  /** 关闭大厅回到标题 */
  onBack(): void;
}

const WIN_SCORES = [3, 5, 10];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text: string, cls = 'sb-btn'): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  return b;
}

async function copyText(text: string, area?: HTMLTextAreaElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 非 https（局域网 IP 访问开发服务器）时剪贴板 API 不可用，退回选中复制
    if (!area) return false;
    area.focus();
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

export class NetLobby {
  private root = el('div', 'sb-ui sb-net');
  private screen = el('section', 'sb-screen');
  private panel = el('div', 'sb-panel sb-net-panel');
  private statusBar = el('div', 'sb-net-status');
  private toastEl = el('div', 'sb-net-toast');
  private view: View = 'closed';
  session: NetSession | null = null;
  /** 当前邀请码 / 回复码 */
  private code = '';
  private error = '';
  private busy = false;
  private toastTimer = 0;
  private statusTimer = 0;
  private lastProgress = '';
  /** 用真实局域网 IP（需要麦克风权限） */
  private realIp = localStorage.getItem('sb-net-realip') === '1';

  constructor(
    parent: HTMLElement,
    private deps: LobbyDeps,
  ) {
    this.screen.append(this.panel);
    this.root.append(this.screen, this.statusBar, this.toastEl);
    parent.append(this.root);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.view !== 'closed') {
        e.preventDefault();
        e.stopPropagation();
        this.back();
      }
    });
    this.statusTimer = window.setInterval(() => this.updateStatus(), 200);
  }

  get isOpen(): boolean {
    return this.view !== 'closed';
  }

  open(): void {
    this.error = '';
    this.setView('menu');
  }

  /** 对局开始：隐藏大厅 */
  hide(): void {
    this.setView('closed');
  }

  /** 会话结束：有原因就回大厅首页提示，没有就直接关掉 */
  ended(reason: string): void {
    this.session = null;
    this.code = '';
    if (reason) {
      this.error = reason;
      this.setView('menu');
    } else {
      this.setView('closed');
    }
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('is-on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('is-on'), 3500);
  }

  /** 会话状态变化 */
  refresh(): void {
    if (this.view === 'host' || this.view === 'join') this.render();
  }

  private setView(v: View): void {
    this.view = v;
    // 离开大厅（开局 / 关闭 / 回首页）就不再需要麦克风权限
    if (v === 'closed' || v === 'menu') releaseLocalAddresses();
    this.screen.classList.toggle('is-active', v !== 'closed');
    this.render();
  }

  private back(): void {
    if (this.view === 'host' || this.view === 'join') {
      this.session?.leave();
      this.session = null;
      this.code = '';
      this.error = '';
      this.setView('menu');
    } else {
      this.setView('closed');
      this.deps.onBack();
    }
  }

  private updateStatus(): void {
    const s = this.session;
    // 连接进度（含超时）变化时重画大厅
    const progress = s && s.state === 'lobby' ? s.linkProgress() : '';
    if (progress !== this.lastProgress) {
      this.lastProgress = progress;
      this.refresh();
    }
    const text = s?.state === 'game' ? s.waiting() : null;
    this.statusBar.textContent = text ?? '';
    this.statusBar.classList.toggle('is-on', !!text);
  }

  // ---------------------------------------------------------------- 渲染

  private render(): void {
    this.panel.replaceChildren();
    if (this.view === 'menu') this.renderMenu();
    else if (this.view === 'host') this.renderHost();
    else if (this.view === 'join') this.renderJoin();
  }

  private head(title: string, sub: string): void {
    this.panel.append(el('p', 'sb-kicker', '局域网联机'), el('h2', 'sb-panel-title', title), el('p', 'sb-net-sub', sub));
    if (this.error) this.panel.append(el('p', 'sb-net-error', this.error));
  }

  private renderMenu(): void {
    this.head('和同一网络里的朋友对战', '大家连同一个 Wi-Fi / 局域网，都打开这个页面。一人建房，其他人加入，2–4 人。');
    const steps = el('ol', 'sb-net-steps');
    for (const t of [
      '房主点「创建房间」→「邀请一位玩家」，把邀请码发给对方（微信、QQ 都行）',
      '对方点「加入房间」，粘贴邀请码，把生成的回复码发回给房主',
      '房主粘贴回复码，连上后点「开始对战」',
    ])
      steps.append(el('li', undefined, t));
    const keys = el('p', 'sb-hint', '每人在自己电脑上操作：WASD + J/K/L 或 方向键 + 小键盘 1/2/3，也可以用手柄。');
    const opt = el('label', 'sb-net-opt');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = this.realIp;
    box.onchange = () => {
      this.realIp = box.checked;
      localStorage.setItem('sb-net-realip', box.checked ? '1' : '0');
    };
    opt.append(box, el('span', undefined, '使用真实局域网地址（连不上时勾选；浏览器会请求麦克风权限，只为拿到本机 IP，连上后立即关闭，不会录音）'));
    const actions = el('div', 'sb-actions');
    const hostBtn = button('创建房间', 'sb-btn sb-btn-primary');
    const joinBtn = button('加入房间');
    const backBtn = button('返回', 'sb-btn sb-btn-ghost');
    hostBtn.onclick = () => {
      this.error = '';
      this.session = this.deps.host();
      this.setView('host');
    };
    joinBtn.onclick = () => {
      this.error = '';
      this.code = '';
      this.setView('join');
    };
    backBtn.onclick = () => this.back();
    actions.append(hostBtn, joinBtn, backBtn);
    this.panel.append(steps, keys, opt, actions);
    hostBtn.focus({ preventScroll: true });
  }

  private slots(names: { label: string; state: string; on: boolean }[]): HTMLElement {
    const row = el('div', 'sb-slots');
    names.forEach((n, i) => {
      const slot = el('div', n.on ? 'sb-slot is-joined' : 'sb-slot is-locked');
      slot.style.setProperty('--pc', PLAYER_COLORS[i % PLAYER_COLORS.length]);
      const head = el('div', 'sb-slot-head');
      head.append(el('span', 'sb-dot'), el('span', 'sb-slot-name', n.label));
      slot.append(head, el('p', 'sb-slot-state', n.state));
      row.append(slot);
    });
    return row;
  }

  private codeBox(label: string, code: string): HTMLElement {
    const box = el('div', 'sb-net-code');
    box.append(el('span', 'sb-net-label', label));
    const area = el('textarea', 'sb-net-text');
    area.readOnly = true;
    area.value = code;
    area.rows = 3;
    const copy = button('复制', 'sb-btn');
    copy.onclick = async () => {
      const ok = await copyText(code, area);
      copy.textContent = ok ? '已复制' : '请手动复制';
    };
    box.append(area, copy);
    return box;
  }

  private inputBox(label: string, placeholder: string, action: string, run: (text: string) => Promise<void>): HTMLElement {
    const box = el('div', 'sb-net-code');
    box.append(el('span', 'sb-net-label', label));
    const area = el('textarea', 'sb-net-text');
    area.placeholder = placeholder;
    area.rows = 3;
    const go = button(action, 'sb-btn sb-btn-primary');
    go.disabled = this.busy;
    go.onclick = async () => {
      const text = area.value.trim();
      if (!text) return area.focus();
      this.busy = true;
      this.error = '';
      go.disabled = true;
      try {
        await run(text);
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
      }
      this.busy = false;
      this.render();
    };
    box.append(area, go);
    setTimeout(() => area.focus({ preventScroll: true }), 0);
    return box;
  }

  /** 连接进度与排查提示 */
  private progressBox(s: NetSession): HTMLElement | null {
    const p = s.linkProgress();
    const info = s.localInfo;
    const box = el('div', 'sb-net-diag');
    if (info) {
      const parts = [];
      if (info.lan) parts.push(`局域网 IP ${info.lan} 个`);
      if (info.mdns) parts.push(`匿名地址 ${info.mdns} 个`);
      if (info.stun) parts.push(`公网映射 ${info.stun} 个`);
      box.append(el('p', 'sb-hint', `本机可用地址：${parts.join('、') || '无'}`));
    }
    if (p === 'checking') box.append(el('p', 'sb-net-wait', '正在打通连接…（最多 15 秒）'));
    if (p === 'failed') {
      const err = el('div', 'sb-net-error');
      err.append(el('strong', undefined, '连不上对方。可以这样试：'));
      const ol = el('ol', 'sb-net-steps');
      for (const t of [
        '双方都回到上一页，勾选「使用真实局域网地址」并允许麦克风，然后重新邀请（最常见的原因）',
        '确认两台电脑连的是同一个 Wi-Fi，且路由器没开「AP 隔离 / 访客网络」',
        'Windows 弹出防火墙提示时选择允许；网络类型设为「专用网络」',
        '双方都用 Chrome 或 Edge，并刷新到同一版本',
      ])
        ol.append(el('li', undefined, t));
      err.append(ol);
      box.append(err);
    }
    return box.childElementCount ? box : null;
  }

  private renderHost(): void {
    const s = this.session;
    if (!s) return;
    this.head('你是房主', '邀请朋友加入，人到齐后开始。');
    const names = [{ label: 'P1', state: '你（房主）', on: true }];
    for (let i = 1; i < MAX_NET_PLAYERS; i++) {
      const g = s.guests[i - 1];
      names.push({
        label: `P${i + 1}`,
        state: g ? (g.open ? '已连接' : '连接中…') : s.pending && i === s.guests.length + 1 ? '邀请中…' : '空位',
        on: !!g?.open,
      });
    }
    this.panel.append(this.slots(names));

    if (s.pending && s.linkProgress() !== 'idle') {
      // 已填入回复码：显示连接进度
      const diag = this.progressBox(s);
      if (diag) this.panel.append(diag);
      const retry = button(s.linkProgress() === 'failed' ? '重新邀请' : '取消', 'sb-btn sb-btn-ghost');
      retry.onclick = () => {
        this.code = '';
        s.cancelInvite();
      };
      this.panel.append(retry);
    } else if (s.pending && this.code) {
      this.panel.append(
        this.codeBox('① 把邀请码发给朋友', this.code),
        this.inputBox('② 粘贴朋友发回的回复码', 'SB1a.……', '连接', async (text) => {
          await s.acceptReply(text);
        }),
      );
      const diag = this.progressBox(s);
      if (diag) this.panel.append(diag);
      const cancel = button('取消这次邀请', 'sb-btn sb-btn-ghost');
      cancel.onclick = () => {
        this.code = '';
        s.cancelInvite();
      };
      this.panel.append(cancel);
    } else if (s.guests.length < MAX_NET_PLAYERS - 1) {
      const inv = button(this.busy ? '生成中…' : '邀请一位玩家', 'sb-btn');
      inv.disabled = this.busy;
      inv.onclick = async () => {
        this.busy = true;
        this.error = '';
        this.render();
        try {
          if (this.realIp) await revealLocalAddresses();
          this.code = await s.invite();
        } catch (e) {
          this.error = e instanceof Error ? e.message : String(e);
        }
        this.busy = false;
        this.render();
      };
      this.panel.append(inv);
    }

    const scoreRow = el('div', 'sb-net-row');
    scoreRow.append(el('span', 'sb-net-label', '先到几分获胜'));
    for (const n of WIN_SCORES) {
      const chip = button(String(n), 'sb-chip');
      chip.classList.toggle('is-active', s.winScore === n);
      chip.onclick = () => s.setWinScore(n);
      scoreRow.append(chip);
    }
    const actions = el('div', 'sb-actions');
    const start = button('开始对战', 'sb-btn sb-btn-primary');
    const ready = s.guests.filter((g) => g.open).length;
    start.disabled = ready === 0;
    start.title = ready === 0 ? '至少要连上一位朋友' : '';
    start.onclick = () => {
      try {
        s.start();
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        this.render();
      }
    };
    const leave = button('解散房间', 'sb-btn sb-btn-ghost');
    leave.onclick = () => this.back();
    actions.append(start, leave);
    this.panel.append(scoreRow, actions);
  }

  private renderJoin(): void {
    const s = this.session;
    this.head('加入房间', '向房主要一个邀请码。');
    if (!s) {
      this.panel.append(
        this.inputBox('① 粘贴房主的邀请码', 'SB1o.……', '生成回复码', async (text) => {
          if (this.realIp) await revealLocalAddresses();
          const { session, reply } = await this.deps.join(text);
          this.session = session;
          this.code = reply;
        }),
      );
    } else if (!s.connected) {
      this.panel.append(this.codeBox('② 把回复码发回给房主，等房主粘贴后自动连上', this.code));
      const diag = this.progressBox(s);
      if (diag) this.panel.append(diag);
      else this.panel.append(el('p', 'sb-net-wait', '等待房主连接…'));
    } else {
      this.panel.append(el('p', 'sb-net-ok', `已连上房主 · 房间 ${s.players} 人 · 先到 ${s.winScore} 分`));
      this.panel.append(el('p', 'sb-net-wait', '等待房主开始…'));
    }
    const actions = el('div', 'sb-actions');
    const leave = button('离开', 'sb-btn sb-btn-ghost');
    leave.onclick = () => this.back();
    actions.append(leave);
    this.panel.append(actions);
  }

  destroy(): void {
    clearInterval(this.statusTimer);
    this.root.remove();
  }
}
