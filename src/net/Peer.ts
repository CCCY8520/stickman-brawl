/**
 * WebRTC 点对点连接 + 「连接码」信令（不需要任何服务器）。
 *
 * 流程：房主 createInvite() 得到邀请码 → 发给客人 → 客人 acceptInvite(邀请码) 得到回复码 → 发回房主 → 房主 finish(回复码)。
 * 两边各开两条数据通道：ctl（可靠、有序）和 fast（不重传、不保序，用于每帧输入）。
 */
import type { Link } from './Lockstep';
import type { NetMsg } from './protocol';

const CODE_PREFIX = 'SB1';
/** 收集本机地址最多等多久（局域网一般几十毫秒就够） */
const GATHER_TIMEOUT = 2500;

export class PeerLink implements Link {
  onMessage: ((msg: NetMsg) => void) | null = null;
  onClose: (() => void) | null = null;
  /** 两条通道都打开后触发 */
  onOpen: (() => void) | null = null;
  private ctl: RTCDataChannel;
  private fast: RTCDataChannel;
  private closed = false;

  constructor(readonly pc: RTCPeerConnection) {
    // negotiated 通道：两边用相同 id 直接创建，不需要额外协商
    this.ctl = pc.createDataChannel('ctl', { negotiated: true, id: 0, ordered: true });
    this.fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    for (const ch of [this.ctl, this.fast]) {
      ch.onmessage = (e) => {
        try {
          this.onMessage?.(JSON.parse(e.data as string) as NetMsg);
        } catch {
          /* 忽略坏消息 */
        }
      };
      ch.onopen = () => {
        if (this.open) this.onOpen?.();
      };
      ch.onclose = () => this.handleClose();
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.handleClose();
    };
  }

  get open(): boolean {
    return !this.closed && this.ctl.readyState === 'open' && this.fast.readyState === 'open';
  }

  send(msg: NetMsg, fast = false): void {
    const ch = fast ? this.fast : this.ctl;
    if (ch.readyState !== 'open') return;
    // 积压太多（对方卡住）时丢掉快速通道消息，反正下一帧会重发
    if (fast && ch.bufferedAmount > 64 * 1024) return;
    try {
      ch.send(JSON.stringify(msg));
    } catch {
      /* 通道正在关闭 */
    }
  }

  close(): void {
    if (this.closed) return;
    try {
      if (this.ctl.readyState === 'open') this.ctl.send(JSON.stringify({ t: 'bye' } satisfies NetMsg));
    } catch {
      /* ignore */
    }
    this.handleClose();
  }

  private handleClose(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
    this.onClose?.();
  }
}

function newPeer(): RTCPeerConnection {
  // 局域网直连不需要 STUN/TURN
  return new RTCPeerConnection({ iceServers: [] });
}

function waitGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, GATHER_TIMEOUT);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/** 房主：生成一张邀请。finish(回复码) 后连接建立。 */
export async function createInvite(): Promise<{ link: PeerLink; code: string; finish(answer: string): Promise<void> }> {
  const pc = newPeer();
  const link = new PeerLink(pc);
  await pc.setLocalDescription(await pc.createOffer());
  await waitGathering(pc);
  const code = await encodeCode('o', pc.localDescription!.sdp);
  return {
    link,
    code,
    finish: async (answer: string) => {
      const { kind, sdp } = await decodeCode(answer);
      if (kind !== 'a') throw new Error('这不是回复码（看起来是邀请码）');
      await pc.setRemoteDescription({ type: 'answer', sdp });
    },
  };
}

/** 客人：用邀请码生成回复码，房主填入后自动连上。 */
export async function acceptInvite(invite: string): Promise<{ link: PeerLink; code: string }> {
  const { kind, sdp } = await decodeCode(invite);
  if (kind !== 'o') throw new Error('这不是邀请码（看起来是回复码）');
  const pc = newPeer();
  const link = new PeerLink(pc);
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitGathering(pc);
  const code = await encodeCode('a', pc.localDescription!.sdp);
  return { link, code };
}

// ---------------------------------------------------------------- 连接码编解码

/** SDP 压缩后转 base64url，前缀 SB1o.（邀请）/ SB1a.（回复） */
export async function encodeCode(kind: 'o' | 'a', sdp: string): Promise<string> {
  const bytes = await pipe(new TextEncoder().encode(sdp), new CompressionStream('deflate-raw'));
  return `${CODE_PREFIX}${kind}.${toB64(bytes)}`;
}

export async function decodeCode(code: string): Promise<{ kind: 'o' | 'a'; sdp: string }> {
  const clean = code.replace(/\s+/g, '');
  const m = /^SB1([oa])\.([A-Za-z0-9_-]+)$/.exec(clean);
  if (!m) throw new Error('连接码格式不对，请完整复制');
  try {
    const bytes = await pipe(fromB64(m[2]), new DecompressionStream('deflate-raw'));
    return { kind: m[1] as 'o' | 'a', sdp: new TextDecoder().decode(bytes) };
  } catch {
    throw new Error('连接码不完整或已损坏，请重新复制');
  }
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
