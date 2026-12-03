/**
 * 局域网联机协议（锁步）。
 *
 * 只同步每一帧每名玩家按住了哪些键（7 位掩码），各机器用同一份确定性模拟自己算画面。
 * 房主（槽位 0）收齐所有人第 f 帧的输入后打包成「帧包」广播，大家拿到第 f 帧的包才推进第 f 帧。
 */
import type { Action, PlayerInput } from '../core/input/types';
import { ACTIONS } from '../core/input/types';

/** 协议版本：改了消息格式或模拟逻辑都要加一，避免不同版本的页面连在一起后不同步 */
export const PROTOCOL = 1;

/** 本地输入延迟（帧）：第 f 帧采样的按键用于第 f + DELAY 帧，给网络留出时间 */
export const INPUT_DELAY = 3;
/** 每条消息最多补发多少帧（丢包时靠重复发送补齐） */
export const SEND_WINDOW = 40;
/** 每隔多少帧比对一次状态摘要 */
export const HASH_EVERY = 60;

/** 写在帧包里的同步事件：所有机器在同一帧执行 */
export type NetEvent =
  | { k: 'restart'; seed: number }
  | { k: 'resync'; seed: number; mapIndex: number; round: number; scores: number[] };

/** 一帧的所有输入（按槽位）以及可选的同步事件 */
export interface Bundle {
  m: number[];
  e?: NetEvent;
}

/** 消息。fast 通道（不重传、不保序）只走 i / b，其余走可靠通道。 */
export type NetMsg =
  // 客人 → 房主：我需要的下一个帧包序号，以及从 from 开始的输入掩码
  | { t: 'i'; ack: number; from: number; m: number[] }
  // 房主 → 客人：我需要你的下一个输入帧序号，以及从 from 开始的帧包
  | { t: 'b'; ack: number; from: number; b: Bundle[] }
  // 客人 → 房主：第 f 帧推进完后的状态摘要
  | { t: 'h'; f: number; h: number }
  // 大厅
  | { t: 'hello'; ver: string; proto: number }
  | { t: 'welcome'; slot: number }
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; players: number; winScore: number }
  | { t: 'start'; seed: number; players: number; winScore: number; slot: number }
  | { t: 'desync'; f: number }
  | { t: 'bye' };

export function maskOf(held: ReadonlySet<Action>): number {
  let m = 0;
  ACTIONS.forEach((a, i) => {
    if (held.has(a)) m |= 1 << i;
  });
  return m;
}

export function heldOf(mask: number): Set<Action> {
  const s = new Set<Action>();
  ACTIONS.forEach((a, i) => {
    if (mask & (1 << i)) s.add(a);
  });
  return s;
}

/** 由本帧与上一帧的掩码推出 held / pressed / released（各机器算法一致，结果一致） */
export function inputOf(mask: number, prev: number): PlayerInput {
  return { held: heldOf(mask), pressed: heldOf(mask & ~prev), released: heldOf(prev & ~mask) };
}

/** 联机玩家的输入源：驱动方在每帧推进前写入 mask。 */
export class NetInputSource {
  mask = 0;
  private prev = 0;
  poll(): PlayerInput {
    const input = inputOf(this.mask, this.prev);
    this.prev = this.mask;
    return input;
  }
}
