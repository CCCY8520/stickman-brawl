/**
 * 电脑玩家：实现 InputSource，每个固定步根据局面输出动作，和键盘 / 手柄完全同一套接口。
 *
 * 行为（按优先级）：
 *  1. 脚下没路就不往前走；前面有墙或坑就跳；目标在高处就跳 / 二段跳。
 *  2. 空手时优先去抢最近的散落武器（比敌人近得多时）。
 *  3. 有枪：保持中距离，视线通畅且枪口大致对准就开火；近战武器 / 空手：贴脸再打。
 *  4. 看到敌人举枪对着自己、或敌人贴脸出拳时，按难度概率格挡。
 * 难度只改反应时间、瞄准容差、格挡概率和开火节奏，不作弊（不读对方按键）。
 * 随机数用自己的 Rng，不影响 game.rng 的序列。
 */
import { RAPIER } from '../physics/rapier';
import { QUERY_WORLD_ONLY } from '../physics/groups';
import { Rng } from '../core/rng';
import { DT } from '../core/loop';
import type { Action, InputSource, PlayerInput } from '../core/input/types';
import { emptyInput } from '../core/input/types';
import type { Game } from '../game';
import type { Fighter } from '../entities/stickman/Fighter';

export type BotLevel = 'easy' | 'normal' | 'hard';

export const BOT_LEVELS: Record<BotLevel, { name: string; react: number; aimTol: number; block: number; fireGap: number; pickup: number }> = {
  easy: { name: '简单', react: 0.42, aimTol: 0.55, block: 0.12, fireGap: 0.45, pickup: 0.6 },
  normal: { name: '普通', react: 0.24, aimTol: 0.35, block: 0.35, fireGap: 0.2, pickup: 0.85 },
  hard: { name: '困难', react: 0.12, aimTol: 0.22, block: 0.65, fireGap: 0.05, pickup: 1 },
};

interface V {
  x: number;
  y: number;
}

export class BotSource implements InputSource {
  private prev = new Set<Action>();
  private rng: Rng;
  private thinkT = 0;
  private blockT = 0;
  private fireT = 0;
  private jumpCd = 0;
  /** 反应延迟：记住的目标位置（每次「思考」时刷新） */
  private seen: V | null = null;
  private goal: V | null = null;
  private targetIdx = -1;
  private aimJitter = 0;
  private wanderDir = 1;
  /** 看不见敌人的累计时间；超过阈值就绕路换角度 */
  private blindT = 0;
  private detourT = 0;
  private detourX = 0;

  constructor(
    private game: Game,
    readonly index: number,
    readonly level: BotLevel = 'normal',
    seed = 1,
  ) {
    this.rng = new Rng(seed * 7919 + index * 104729);
  }

  private get cfg() {
    return BOT_LEVELS[this.level];
  }

  poll(): PlayerInput {
    const held = this.decide();
    const pressed = new Set<Action>();
    const released = new Set<Action>();
    for (const a of held) if (!this.prev.has(a)) pressed.add(a);
    for (const a of this.prev) if (!held.has(a)) released.add(a);
    this.prev = held;
    return { held, pressed, released };
  }

  private decide(): Set<Action> {
    const g = this.game;
    const me = g.fighters[this.index];
    const fighting = g.rounds.phase === 'fight' || g.rounds.phase === 'roundOver';
    if (!me || !me.alive || !fighting || g.paused) {
      this.seen = null;
      return emptyInput().held;
    }
    this.thinkT -= DT;
    this.blockT -= DT;
    this.fireT -= DT;
    this.jumpCd -= DT;
    this.detourT -= DT;

    const enemies = g.fighters.filter((f) => f.alive && f.team !== me.team);
    const pos = me.position;
    if (this.thinkT <= 0) this.think(me, enemies);
    const target = g.fighters[this.targetIdx];
    const out = new Set<Action>();
    if (!target || !target.alive || !this.seen) {
      // 没有敌人（回合结束）：原地待着
      return out;
    }

    const weapon = g.weapons.held(me);
    const fire = weapon?.def.fire;
    const isGun = !!fire && weapon!.def.kind !== 'melee';

    // ---------------- 移动
    // 长时间看不见敌人（被平台挡住、上下重叠）：横向绕开换个角度
    if (this.lineOfSight(pos, target.position)) this.blindT = 0;
    else this.blindT += DT;
    if (this.blindT > 0.8 && this.detourT <= 0) {
      this.detourT = 1.4;
      this.blindT = 0;
      // 绕路：去自己这一侧离目标 5 米外的位置（重叠时随机选边），不来回换边
      const side = Math.abs(pos.x - target.position.x) < 1.5 ? this.wanderDir : Math.sign(pos.x - target.position.x) || 1;
      const [mw] = this.game.map.size;
      this.detourX = Math.max(1.5, Math.min(mw - 1.5, target.position.x + side * 5));
      if (Math.abs(this.detourX - pos.x) < 1) this.detourX = target.position.x - side * 5; // 已经在那了：换到另一边
      this.detourT = 2.2;
    }
    const goal = this.detourT > 0 ? { x: this.detourX, y: pos.y } : (this.goal ?? this.seen);
    let dx = goal.x - pos.x;
    if (Math.abs(dx) < 0.4) dx = 0;
    let dir = Math.sign(dx);
    if (dir !== 0 && !this.groundAhead(pos, dir, 0.9)) {
      // 前面是坑：远处有落脚点就跳过去，否则别走
      if (this.groundAhead(pos, dir, 2.8) && me.grounded && this.jumpCd <= 0) this.jump(out);
      else if (!(goal.y < pos.y - 1.5 && this.groundBelow({ x: pos.x + dir * 1.2, y: pos.y }))) dir = 0;
    }
    if (dir !== 0 && this.wallAhead(pos, dir)) this.jump(out);
    // 目标在上方：头顶有平台挡着就先走到平台边缘外，再跳 + 二段跳
    if (goal.y > pos.y + 1.1 && Math.abs(goal.x - pos.x) < 6) {
      if (this.ray({ x: pos.x, y: pos.y + 0.6 }, { x: 0, y: 1 }, 3.2)) {
        const side = this.clearSide(pos, goal.x);
        if (side !== 0) dir = side;
      } else if (me.grounded) this.jump(out);
      else if (me.torso.linvel().y < 1.5 && pos.y < goal.y - 0.3) this.jump(out);
    }
    // 空中掉落时救一下：二段跳
    if (!me.grounded && me.torso.linvel().y < -4 && !this.groundBelow(pos) && this.jumpCd <= 0) this.jump(out);
    // 站在危险区（激光要开、锯片过来）：往远离的一侧跑
    if (g.hazards?.dangerAt(pos.x, pos.y, 0.2)) {
      const l = g.hazards.dangerAt(pos.x - 1.5, pos.y);
      const r = g.hazards.dangerAt(pos.x + 1.5, pos.y);
      if (l !== r) dir = l ? 1 : -1;
      else if (me.grounded) this.jump(out);
    }
    if (dir > 0) out.add('right');
    else if (dir < 0) out.add('left');

    // ---------------- 朝向与瞄准
    const tx = this.seen.x - pos.x;
    const ty = this.seen.y + this.aimJitter - pos.y;
    const dist = Math.hypot(tx, ty);
    // 交战距离内且没在赶路时转向敌人
    if (dir === 0 || (isGun && dist < 14 && !this.goal)) {
      out.delete('left');
      out.delete('right');
      if (Math.abs(tx) > 0.2) out.add(tx > 0 ? 'right' : 'left');
      // 有枪又站得近：后撤一点但先转身对准，所以只在已经朝向敌人时才后撤
    }
    if (isGun && Math.abs(ty) > Math.abs(tx) * 0.5) out.add(ty > 0 ? 'up' : 'down');

    // ---------------- 攻击
    if (isGun) {
      const range = fire!.range ?? 20;
      const aim = me.aim;
      const err = Math.acos(Math.max(-1, Math.min(1, (aim.x * tx + aim.y * ty) / (dist || 1))));
      if (dist < range * 1.1 && err < this.cfg.aimTol && this.lineOfSight(pos, this.seen) && this.fireT <= 0) {
        if (fire!.mode === 'auto') out.add('attack');
        else if (!this.prev.has('attack')) {
          out.add('attack');
          this.fireT = Math.max(fire!.cooldown, this.cfg.fireGap * this.rng.range(0.6, 1.4));
        }
      }
    } else {
      const reach = weapon ? weapon.def.body.w + 0.6 : 1.25;
      if (Math.abs(tx) < reach && Math.abs(ty) < 1.4 && !this.prev.has('attack') && this.fireT <= 0) {
        out.add('attack');
        this.fireT = this.cfg.fireGap * 0.5;
      }
    }

    // ---------------- 格挡
    if (this.blockT > 0) {
      out.add('block');
      out.delete('attack');
    }
    return out;
  }

  /** 低频决策：选目标、记住目标位置（反应延迟）、决定去哪、要不要格挡。 */
  private think(me: Fighter, enemies: Fighter[]): void {
    this.thinkT = this.cfg.react * this.rng.range(0.7, 1.3);
    const pos = me.position;
    if (enemies.length === 0) {
      this.targetIdx = -1;
      this.seen = null;
      return;
    }
    enemies.sort((a, b) => dist2(a.position, pos) - dist2(b.position, pos));
    const target = enemies[0];
    this.targetIdx = target.index;
    const tp = target.position;
    this.seen = { x: tp.x, y: tp.y };
    this.aimJitter = this.rng.range(-1, 1) * this.cfg.aimTol * 0.8;

    const g = this.game;
    const weapon = g.weapons.held(me);
    const tdist = Math.sqrt(dist2(tp, pos));
    this.goal = null;

    // 空手：去捡武器（和敌人比谁近）
    if (!weapon) {
      let best: V | null = null;
      let bestD = Infinity;
      for (const w of g.weapons.weapons) {
        if (w.removed || w.holder >= 0 || w.thrownBy >= 0) continue;
        const wp = w.position;
        if (wp.y < g.map.killY + 1) continue;
        const d = Math.sqrt(dist2(wp, pos));
        const enemyD = Math.min(...enemies.map((e) => Math.sqrt(dist2(wp, e.position))));
        if (d < bestD && d < enemyD * 1.6 + 2) {
          best = { x: wp.x, y: wp.y };
          bestD = d;
        }
      }
      if (best && this.rng.next() < this.cfg.pickup) this.goal = best;
    } else if (weapon.def.fire && weapon.def.kind !== 'melee') {
      // 有枪：太远就靠近，否则原地转身射击（转身优先，不后撤）
      const want = Math.min(9, (weapon.def.fire.range ?? 12) * 0.5);
      if (tdist > want + 3) this.goal = { x: tp.x, y: tp.y };
      else this.goal = { x: pos.x, y: pos.y };
    }

    // 附近有道具且比敌人近：顺手去吃
    if (!this.goal || !weapon) {
      for (const it of g.items?.items ?? []) {
        if (it.removed) continue;
        const ip = it.body.translation();
        const d = Math.sqrt(dist2(ip, pos));
        if (d < 8 && d < tdist * 0.9 && this.rng.next() < this.cfg.pickup) {
          this.goal = { x: ip.x, y: ip.y };
          break;
        }
      }
    }

    // 格挡：敌人举枪对着我，或贴脸
    const enemyWeapon = g.weapons.held(target);
    const toMe = { x: pos.x - tp.x, y: pos.y - tp.y };
    const len = Math.hypot(toMe.x, toMe.y) || 1;
    const aimedAtMe = (target.aim.x * toMe.x + target.aim.y * toMe.y) / len > 0.85;
    const gunThreat = !!enemyWeapon?.def.fire && enemyWeapon.def.kind !== 'melee' && aimedAtMe && len < 16;
    const meleeThreat = len < 2 && (target.punching || (enemyWeapon?.swingT ?? -1) >= 0);
    if ((gunThreat || meleeThreat) && this.rng.next() < this.cfg.block * 0.6) this.blockT = this.rng.range(0.2, 0.45);
    if (this.rng.next() < 0.05) this.wanderDir *= -1;
  }

  private jump(out: Set<Action>): void {
    if (this.jumpCd > 0) return;
    // 「上」的按下沿触发跳跃：上一步按着就先松开一帧
    if (this.prev.has('up')) return;
    out.add('up');
    this.jumpCd = 0.28;
  }

  private ray(from: V, dir: V, len: number) {
    return this.game.phys.world.castRay(new RAPIER.Ray(from, dir), len, true, undefined, QUERY_WORLD_ONLY);
  }

  /** 头顶被挡时，找最近的「上方畅通、脚下有地」的一侧：返回 -1 / 1，找不到返回 0。 */
  private clearSide(pos: V, goalX: number): number {
    const pref = Math.sign(goalX - pos.x) || this.wanderDir;
    for (let k = 0.6; k <= 6; k += 0.6) {
      for (const sgn of [pref, -pref]) {
        const x = pos.x + sgn * k;
        if (!this.ray({ x, y: pos.y + 0.6 }, { x: 0, y: 1 }, 3.2) && this.groundBelow({ x, y: pos.y })) return sgn;
      }
    }
    return 0;
  }

  private groundAhead(pos: V, dir: number, ahead: number): boolean {
    const x = pos.x + dir * ahead;
    // 前方有机关也当作「没路」
    if (this.game.hazards?.dangerAt(x, pos.y)) return false;
    return this.groundBelow({ x, y: pos.y });
  }

  private groundBelow(p: V): boolean {
    const depth = p.y - this.game.map.killY;
    return !!this.ray({ x: p.x, y: p.y + 0.3 }, { x: 0, y: -1 }, Math.max(0.5, Math.min(depth, 9)));
  }

  private wallAhead(pos: V, dir: number): boolean {
    return !!this.ray({ x: pos.x, y: pos.y - 0.3 }, { x: dir, y: 0 }, 0.9);
  }

  private lineOfSight(a: V, b: V): boolean {
    const d = { x: b.x - a.x, y: b.y - a.y };
    const len = Math.hypot(d.x, d.y);
    if (len < 0.01) return true;
    return !this.ray({ x: a.x, y: a.y + 0.3 }, { x: d.x / len, y: d.y / len }, len);
  }
}

function dist2(a: V, b: V): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}
