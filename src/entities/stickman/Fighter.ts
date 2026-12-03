import { RAPIER } from '../../physics/rapier';
import type { Body, Collider, PhysicsWorld } from '../../physics/PhysicsWorld';
import { fighterBit, fighterGroups, groups, G_HAZARD, G_WEAPON, G_WORLD, QUERY_WORLD_ONLY } from '../../physics/groups';
import type { PlayerInput } from '../../core/input/types';
import type { EventBus } from '../../core/events';
import { TUNING as T } from './tuning';
import type { WeaponDef } from '../../data/types';

type RevJoint = InstanceType<typeof RAPIER.RevoluteImpulseJoint>;

export type PartName =
  | 'torso' | 'head'
  | 'thighL' | 'shinL' | 'thighR' | 'shinR'
  | 'upperArmL' | 'lowerArmL' | 'upperArmR' | 'lowerArmR';

export interface Part {
  name: PartName;
  body: Body;
  collider: Collider;
  halfLen: number; // capsule half segment (0 for head)
  radius: number;
}

type JointName = 'neck' | 'hipL' | 'kneeL' | 'hipR' | 'kneeR' | 'shoulderL' | 'elbowL' | 'shoulderR' | 'elbowR';

/** 道具带来的乘数（T11） */
export interface FighterMods {
  moveScale: number;
  jumpScale: number;
  gravityScale: number;
  punchDamageScale: number;
  punchKnockbackScale: number;
  punchRangeScale: number;
  damageTaken: number;
  knockbackTaken: number;
  extraAirJumps: number;
}

export function defaultMods(): FighterMods {
  return {
    moveScale: 1, jumpScale: 1, gravityScale: 1,
    punchDamageScale: 1, punchKnockbackScale: 1, punchRangeScale: 1,
    damageTaken: 1, knockbackTaken: 1, extraAirJumps: 0,
  };
}

export const PLAYER_COLORS = ['#ff5a5a', '#4fa8ff', '#5ee07a', '#ffd23f'];

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Active-ragdoll stickman (Stick Fight / TABS style):
 *  - "puppet string" upward force on torso when a ray from the hip hits ground
 *  - PD torque keeping torso upright
 *  - joint motors (Rapier built-in PD) pose limbs; force caps make it soft
 *  - arms aim with 8-direction input
 */
export class Fighter {
  readonly parts = new Map<PartName, Part>();
  private joints = new Map<JointName, RevJoint>();
  hp = T.hp;
  alive = true;
  facing: 1 | -1 = 1;
  aim = { x: 1, y: 0 };
  grounded = false;
  blocking = false;
  stun = 0;
  /** 格挡耐久 0..100（T13）；渲染按比例缩小盾 */
  blockHp = T.blockHpMax;
  private blockIdle = 0;
  /** 破盾后要等耐久回到一定值才能再举盾 */
  private guardBroken = false;
  /** 倒地剩余时间（含起身阶段） */
  downT = 0;
  private wallJumpCd = 0;
  /** 关节 PD 的整体倍率（倒地时很小，起身时拉回） */
  private pdScale = 1;
  private airJumpsLeft = T.airJumps;
  private sinceGrounded = 0;
  private walkPhase = 0;
  private punchT = -1;
  private punchCd = 0;
  private punchHit = new Set<number>();
  private totalMass = 0;
  /** Held weapon (WeaponSystem owns the physical weapon; this is what the body needs to pose). */
  weapon: { def: WeaponDef } | null = null;
  /** World angle the front arm is forced to (melee swings). null = follow aim. */
  armOverride: number | null = null;

  constructor(
    readonly index: number,
    private phys: PhysicsWorld,
    private bus: EventBus,
    spawn: [number, number],
  ) {
    this.build(spawn[0], spawn[1]);
    this.facing = spawn[0] < 16 ? 1 : -1;
    this.aim = { x: this.facing, y: 0 };
  }

  /** T11 道具效果乘数（ItemSystem 每步重算；默认值 = 无效果） */
  mods: FighterMods = defaultMods();
  /** 队伍（默认每人一队）；队友之间不互相伤害 */
  team = 0;
  /** 显示颜色覆盖（组队模式按队伍配色） */
  colorOverride: string | null = null;
  /** Game 注入：判断 attacker 是否是自己的队友 */
  isAlly: ((attacker: number) => boolean) | null = null;

  get color(): string {
    return this.colorOverride ?? PLAYER_COLORS[this.index % PLAYER_COLORS.length];
  }
  /** 设置全身刚体的重力倍率（低重力道具） */
  setGravityScale(k: number): void {
    for (const p of this.parts.values()) if (p.body.gravityScale() !== k) p.body.setGravityScale(k, true);
  }

  /** 正在出拳（AI 读取，用来决定格挡） */
  get punching(): boolean {
    return this.punchT >= 0;
  }
  get torso(): Body {
    return this.parts.get('torso')!.body;
  }
  get position(): { x: number; y: number } {
    return this.torso.translation();
  }

  // ---------- construction ----------
  private build(x: number, footY: number): void {
    const w = this.phys.world;
    const hipY = footY + T.thighLen + T.shinLen + T.limbR;
    const grp = fighterGroups(this.index);

    const mk = (name: PartName, cx: number, cy: number, halfLen: number, radius: number) => {
      const body = w.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(cx, cy).setAngularDamping(1.5).setLinearDamping(0.2),
      );
      const desc = halfLen > 0 ? RAPIER.ColliderDesc.capsule(halfLen, radius) : RAPIER.ColliderDesc.ball(radius);
      const collider = w.createCollider(
        desc.setDensity(T.density).setFriction(name.startsWith('shin') ? 1.2 : 0.4).setCollisionGroups(grp),
        body,
      );
      this.phys.tag(collider, { kind: 'fighter', owner: this.index, part: name });
      this.parts.set(name, { name, body, collider, halfLen, radius });
      this.totalMass += body.mass();
    };

    const shoulderY = hipY + T.torsoLen - 0.05;
    mk('torso', x, hipY + T.torsoLen / 2, T.torsoLen / 2, T.torsoR);
    mk('head', x, hipY + T.torsoLen + T.headR + 0.02, 0, T.headR);
    for (const s of ['L', 'R'] as const) {
      mk(`thigh${s}`, x, hipY - T.thighLen / 2, T.thighLen / 2, T.limbR);
      mk(`shin${s}`, x, hipY - T.thighLen - T.shinLen / 2, T.shinLen / 2, T.limbR);
      mk(`upperArm${s}`, x, shoulderY - T.upperArmLen / 2, T.upperArmLen / 2, T.limbR * 0.9);
      mk(`lowerArm${s}`, x, shoulderY - T.upperArmLen - T.lowerArmLen / 2, T.lowerArmLen / 2, T.limbR * 0.9);
    }

    const j = (name: JointName, a: PartName, aAnchor: number, b: PartName, bAnchor: number, limits?: [number, number]) => {
      const data = RAPIER.JointData.revolute({ x: 0, y: aAnchor }, { x: 0, y: bAnchor });
      if (limits) {
        data.limitsEnabled = true;
        data.limits = limits;
      }
      const joint = w.createImpulseJoint(data, this.parts.get(a)!.body, this.parts.get(b)!.body, true) as RevJoint;
      joint.setContactsEnabled(false);
      this.joints.set(name, joint);
    };
    const ht = T.torsoLen / 2;
    j('neck', 'torso', ht + 0.02, 'head', -T.headR, [-0.6, 0.6]);
    for (const s of ['L', 'R'] as const) {
      j(`hip${s}`, 'torso', -ht, `thigh${s}`, T.thighLen / 2, [-1.9, 1.9]);
      j(`knee${s}`, `thigh${s}`, -T.thighLen / 2, `shin${s}`, T.shinLen / 2, [-2.5, 2.5]);
      j(`shoulder${s}`, 'torso', ht - 0.05, `upperArm${s}`, T.upperArmLen / 2);
      j(`elbow${s}`, `upperArm${s}`, -T.upperArmLen / 2, `lowerArm${s}`, T.lowerArmLen / 2, [-2.6, 2.6]);
    }
  }

  destroy(): void {
    for (const p of this.parts.values()) this.phys.removeBody(p.body); // joints removed with bodies
    this.parts.clear();
    this.joints.clear();
  }

  // ---------- per-step control ----------
  update(dt: number, input: PlayerInput, others: Fighter[]): void {
    if (!this.alive) return;
    this.stun = Math.max(0, this.stun - dt);
    this.punchCd = Math.max(0, this.punchCd - dt);
    this.wallJumpCd = Math.max(0, this.wallJumpCd - dt);
    // 倒地：前段几乎没有 PD（纯布偶），后段把 PD 拉回来站起
    this.downT = Math.max(0, this.downT - dt);
    this.pdScale = this.downT > T.getupTime ? T.knockdownPd : this.downT > 0 ? T.knockdownPd + (1 - T.knockdownPd) * (1 - this.downT / T.getupTime) : 1;
    const h = input.held;
    const p = input.pressed;
    const controllable = this.stun <= 0 && this.downT <= 0;

    // aim (8-dir): direction keys; horizontal defaults to facing
    const mx = (h.has('right') ? 1 : 0) - (h.has('left') ? 1 : 0);
    const my = (h.has('up') ? 1 : 0) - (h.has('down') ? 1 : 0);
    if (mx !== 0) this.facing = mx > 0 ? 1 : -1;
    const ax = mx !== 0 ? mx : my !== 0 ? 0 : this.facing;
    const len = Math.hypot(ax, my) || 1;
    this.aim = { x: ax / len, y: my / len };

    this.groundCheck(dt);
    this.stand(dt, controllable);
    if (controllable) this.move(dt, mx, p.has('up'));
    else if (this.downT > 0 && this.groundDist < T.rayLen) {
      // 倒地时在地上滑行要有摩擦，不然会一路滑出场外
      const v = this.torso.linvel();
      const dv = clamp(-v.x, -T.groundAccel * 0.45 * dt, T.groundAccel * 0.45 * dt);
      this.forEachBody((b) => b.applyImpulse({ x: b.mass() * dv, y: 0 }, true));
    }

    this.updateBlock(dt, controllable && h.has('block') && this.punchT < 0);
    if (controllable && p.has('attack') && this.punchT < 0 && this.punchCd <= 0 && !this.blocking && !this.weapon) {
      this.punchT = 0;
      this.punchHit.clear();
      const fist = this.fistPos();
      this.bus.emit('punch', { player: this.index, x: fist.x, y: fist.y });
    }
    this.poseLegs(dt, mx);
    this.poseArms(dt);
    if (this.punchT >= 0) this.updatePunch(dt, others);
  }

  private groundCheck(dt: number): void {
    const hip = this.hipPos();
    const ray = new RAPIER.Ray(hip, { x: 0, y: -1 });
    const hit = this.phys.world.castRay(ray, T.rayLen, true, undefined, QUERY_WORLD_ONLY);
    this.groundDist = hit ? hit.timeOfImpact : Infinity;
    const g = this.groundDist < T.rideHeight + 0.18;
    if (g) {
      this.grounded = true;
      this.sinceGrounded = 0;
      this.airJumpsLeft = T.airJumps + this.mods.extraAirJumps;
    } else {
      this.sinceGrounded += dt;
      this.grounded = this.sinceGrounded < T.coyote;
    }
  }
  private groundDist = Infinity;

  private stand(dt: number, controllable: boolean): void {
    const torso = this.torso;
    const k = this.downT > T.getupTime ? 0 : this.downT > 0 ? 1 - this.downT / T.getupTime : controllable ? 1 : 0.2;
    const g = -this.phys.world.gravity.y;
    // upright torque: PD toward angle 0, acceleration-style so it is mass independent
    const ang = wrap(torso.rotation());
    const inertia = this.totalMass * T.uprightInertia;
    const alpha = clamp(-T.uprightKp * ang - T.uprightKd * torso.angvel(), -T.uprightMax, T.uprightMax);
    torso.applyTorqueImpulse(alpha * inertia * k * dt, true);
    // puppet string: hold hip at ride height while the ray sees ground
    if (this.groundDist < T.rayLen) {
      const vy = torso.linvel().y;
      const acc = clamp(g * T.upGravityComp + T.upSpring * (T.rideHeight - this.groundDist) - T.upDamp * vy, 0, T.upMax) * k;
      const imp = acc * this.totalMass * dt;
      torso.applyImpulse({ x: 0, y: imp * 0.75 }, true);
      this.parts.get('head')!.body.applyImpulse({ x: 0, y: imp * 0.25 }, true);
    }
  }

  private move(dt: number, mx: number, jumpPressed: boolean): void {
    const torso = this.torso;
    const v = torso.linvel();
    const target = mx * T.moveSpeed * this.mods.moveScale;
    const accel = this.grounded ? T.groundAccel : T.airAccel;
    if (mx !== 0 || this.grounded) {
      const dv = clamp(target - v.x, -accel * dt, accel * dt);
      this.forEachBody((b) => b.applyImpulse({ x: b.mass() * dv, y: 0 }, true));
    }
    // 蹬墙跳：空中贴墙按跳，向墙外斜上方弹出，并刷新一次空中跳
    if (jumpPressed && !this.grounded && this.wallJumpCd <= 0) {
      const side = this.wallSide();
      if (side !== 0) {
        this.forEachBody((b) => b.setLinvel({ x: -side * T.wallJumpX, y: T.wallJumpY * this.mods.jumpScale }, true));
        this.facing = side > 0 ? -1 : 1;
        this.airJumpsLeft = Math.max(this.airJumpsLeft, 1);
        this.wallJumpCd = T.wallJumpCooldown;
        const pos = this.position;
        this.bus.emit('jump', { player: this.index, x: pos.x, y: pos.y, air: true, wall: true });
        return;
      }
    }
    if (jumpPressed && (this.grounded || this.airJumpsLeft > 0)) {
      const air = !this.grounded;
      if (air) this.airJumpsLeft--;
      this.grounded = false;
      this.sinceGrounded = T.coyote;
      this.forEachBody((b) => {
        const lv = b.linvel();
        b.setLinvel({ x: lv.x, y: T.jumpSpeed * this.mods.jumpScale * (air ? 0.85 : 1) }, true);
      });
      const pos = this.position;
      this.bus.emit('jump', { player: this.index, x: pos.x, y: pos.y, air });
    }
  }

  private poseLegs(dt: number, mx: number): void {
    const moving = this.grounded && mx !== 0;
    if (moving) this.walkPhase += dt * 11;
    else this.walkPhase *= 0.85;
    const s = Math.sin(this.walkPhase);
    const swing = moving ? 0.65 : 0;
    const tuck = this.grounded ? 0 : 1;
    const f = this.facing;
    // hip: + = thigh forward (toward facing). knee: shin folds backward (away from facing).
    this.motor('hipL', (swing * s + tuck * 0.9) * f, T.legK, T.legD, T.legMax);
    this.motor('hipR', (-swing * s + tuck * 0.3) * f, T.legK, T.legD, T.legMax);
    this.motor('kneeL', -(Math.max(0, -s) * swing * 1.5 + tuck * 1.4) * f, T.legK, T.legD, T.legMax);
    this.motor('kneeR', -(Math.max(0, s) * swing * 1.5 + tuck * 0.6) * f, T.legK, T.legD, T.legMax);
  }

  /** world angle a hanging (-y) limb needs to point along (dx,dy) */
  private limbAngleFor(dx: number, dy: number): number {
    return Math.atan2(dy, dx) + Math.PI / 2;
  }

  private poseArms(dt: number): void {
    const torsoAng = this.torso.rotation();
    const aimWorld = this.limbAngleFor(this.aim.x, this.aim.y);
    const front = this.facing > 0 ? 'R' : 'L';
    const back = front === 'R' ? 'L' : 'R';

    if (this.blocking) {
      // both arms up in front of face
      const up = this.limbAngleFor(this.aim.x * 0.6, 0.8);
      this.motor(`shoulder${front}`, wrap(up - torsoAng), T.armK * 2, T.armD, T.armMax * 2);
      this.motor(`shoulder${back}`, wrap(up - torsoAng), T.armK * 2, T.armD, T.armMax * 2);
      this.motor(`elbow${front}`, 1.6 * this.facing, T.armK, T.armD, T.armMax);
      this.motor(`elbow${back}`, 1.6 * this.facing, T.armK, T.armD, T.armMax);
      return;
    }
    if (this.weapon) {
      const tgt = this.armOverride ?? aimWorld;
      this.motor(`shoulder${front}`, wrap(tgt - torsoAng), T.punchK, T.punchD, T.punchMax);
      this.motor(`elbow${front}`, 0, T.punchK, T.punchD, T.punchMax);
      this.assist(`upperArm${front}`, tgt, T.armAssistKp, T.armAssistKd, dt);
      this.assist(`lowerArm${front}`, tgt, T.armAssistKp, T.armAssistKd, dt);
      const twoHanded = this.weapon.def.kind === 'gun' && this.weapon.def.body.w > 0.6;
      if (twoHanded) {
        this.motor(`shoulder${back}`, wrap(aimWorld - torsoAng), T.armK * 1.5, T.armD, T.armMax);
        this.motor(`elbow${back}`, 0.9 * this.facing, T.armK, T.armD, T.armMax);
      } else {
        this.motor(`shoulder${back}`, 0.3 * this.facing, T.armK * 0.4, T.armD, T.armMax * 0.5);
        this.motor(`elbow${back}`, 0.8 * this.facing, T.armK * 0.4, T.armD, T.armMax * 0.5);
      }
      this.motor('neck', 0, T.neckK, T.neckD, 60);
      return;
    }
    if (this.punchT >= 0) {
      const windup = this.punchT < T.punchActive[0];
      const tgt = windup ? this.limbAngleFor(-this.aim.x, -0.2) : aimWorld;
      this.motor(`shoulder${front}`, wrap(tgt - torsoAng), T.punchK, T.punchD, T.punchMax);
      this.motor(`elbow${front}`, windup ? 1.8 * this.facing : 0, T.punchK, T.punchD, T.punchMax);
      if (!windup) {
        this.assist(`upperArm${front}`, tgt, T.armAssistKp, T.armAssistKd, dt);
        this.assist(`lowerArm${front}`, tgt, T.armAssistKp, T.armAssistKd, dt);
      }
    } else {
      // guard: front arm loosely toward aim, slightly bent
      this.motor(`shoulder${front}`, wrap(aimWorld - torsoAng), T.armK, T.armD, T.armMax);
      this.motor(`elbow${front}`, 0.5 * this.facing, T.armK, T.armD, T.armMax);
    }
    // back arm hangs loosely, a bit forward
    this.motor(`shoulder${back}`, 0.3 * this.facing, T.armK * 0.4, T.armD, T.armMax * 0.5);
    this.motor(`elbow${back}`, 0.8 * this.facing, T.armK * 0.4, T.armD, T.armMax * 0.5);
    this.motor('neck', 0, T.neckK, T.neckD, 60);
  }

  private updatePunch(dt: number, others: Fighter[]): void {
    this.punchT += dt;
    const [a0, a1] = T.punchActive;
    if (this.punchT >= a0 && this.punchT <= a1) {
      const fist = this.fistPos();
      const shape = new RAPIER.Ball(0.16 * this.mods.punchRangeScale);
      // NOTE: never mutate bodies inside a Rapier query callback (wasm aliasing error). Collect first.
      const found: { owner: number; part: PartName }[] = [];
      this.phys.world.intersectionsWithShape(fist, 0, shape, (c) => {
        const tag = this.phys.tagOf(c);
        if (tag?.kind === 'fighter' && tag.owner !== this.index && !this.punchHit.has(tag.owner!)) {
          if (!found.some((f) => f.owner === tag.owner)) found.push({ owner: tag.owner!, part: tag.part as PartName });
        }
        return true;
      });
      for (const { owner, part } of found) {
        const victim = others.find((o) => o.index === owner);
        if (!victim?.alive) continue;
        this.punchHit.add(owner);
        const kb = T.punchKnockback * this.mods.punchKnockbackScale;
        victim.takeHit(this.index, T.punchDamage * this.mods.punchDamageScale, { x: this.aim.x * kb, y: this.aim.y * kb + 1.5 }, fist, part);
        this.torso.applyImpulse({ x: -this.aim.x * T.punchSelfPush, y: 0 }, true);
      }
      // self propel a little in punch direction (Stick Fight movement tech)
      if (this.punchT - dt < a0) this.torso.applyImpulse({ x: this.aim.x * T.punchLunge, y: this.aim.y * T.punchLunge }, true);
    }
    if (this.punchT > T.punchTime) {
      this.punchT = -1;
      this.punchCd = T.punchCooldown;
    }
  }

  /** Apply damage + knockback. Used by punches now, by weapons/hazards later. */
  takeHit(
    attacker: number,
    damage: number,
    impulse: { x: number; y: number },
    at: { x: number; y: number },
    part: PartName = 'torso',
    source: 'punch' | 'bullet' | 'melee' | 'thrown' | 'explosion' | 'hazard' = 'punch',
  ): void {
    if (!this.alive) return;
    // 队友伤害关闭（自己炸到自己仍然算）
    if (attacker >= 0 && attacker !== this.index && this.isAlly?.(attacker)) return;
    // blocking works if attacker is in front
    const fromFront = Math.sign(at.x - this.position.x) === this.facing;
    const blocked = this.blocking && fromFront && source !== 'explosion' && source !== 'hazard';
    const dmgScale = (blocked ? T.blockDamageScale : 1) * (part === 'head' ? 2 : 1) * (source === 'hazard' ? 1 : this.mods.damageTaken);
    const kbScale = (blocked ? T.blockKnockbackScale : 1) * this.mods.knockbackTaken;
    const dmg = Math.round(damage * dmgScale);
    this.hp -= dmg;
    // 挡下的伤害消耗格挡耐久，耗尽就破盾
    if (blocked) {
      this.blockHp -= damage * T.blockDamageDrain;
      this.blockIdle = 0;
      if (this.blockHp <= 0) this.breakGuard();
    }
    const body = this.parts.get(part)?.body ?? this.torso;
    body.applyImpulse({ x: impulse.x * kbScale, y: impulse.y * kbScale }, true);
    this.torso.applyImpulse({ x: impulse.x * kbScale * 0.5, y: impulse.y * kbScale * 0.5 }, true);
    if (!blocked) this.stun = Math.max(this.stun, T.stunOnHit);
    // 大击退：倒地
    const kbMag = Math.hypot(impulse.x, impulse.y) * kbScale;
    if (!blocked && kbMag >= T.knockdownImpulse && this.downT <= 0) {
      this.downT = T.knockdownTime + T.getupTime;
      const p = this.position;
      this.bus.emit('knockdown', { player: this.index, x: p.x, y: p.y });
    }
    this.bus.emit('hit', { attacker, victim: this.index, x: at.x, y: at.y, damage: dmg, blocked, part, source });
    if (this.hp <= 0) this.kill(source === 'hazard' ? 'hazard' : 'damage');
  }

  kill(cause: 'damage' | 'fall' | 'hazard'): void {
    if (!this.alive) return;
    this.alive = false;
    this.hp = Math.min(this.hp, 0);
    for (const name of this.joints.keys()) this.motor(name, 0, 0, 0.5, 5); // go limp
    // 尸体不再挡活人：只和地形、武器、机关碰撞（子弹仍能打到尸体）
    for (const part of this.parts.values()) part.collider.setCollisionGroups(groups(fighterBit(this.index), G_WORLD | G_WEAPON | G_HAZARD));
    const p = this.position;
    this.bus.emit('death', { player: this.index, x: p.x, y: p.y, cause });
  }

  // ---------- helpers ----------
  /**
   * Extra PD torque straight on a limb toward a WORLD angle. Joint motors alone sag under gravity
   * (they only push relative to the torso), so aiming limbs get this assist for accuracy.
   */
  private assist(name: PartName, worldAngle: number, kp: number, kd: number, dt: number): void {
    const p = this.parts.get(name);
    if (!p) return;
    const b = p.body;
    const len = p.halfLen * 2;
    const inertia = (b.mass() * len * len) / 3;
    const err = wrap(worldAngle - b.rotation());
    b.applyTorqueImpulse(inertia * (kp * err - kd * (b.angvel() - this.torso.angvel())) * dt, true);
  }

  private motor(name: JointName, target: number, k: number, d: number, max: number): void {
    const j = this.joints.get(name);
    if (!j) return;
    const s = this.alive ? this.pdScale : 1;
    j.configureMotorPosition(target, k * s, d * Math.max(s, 0.3));
    j.setMotorMaxForce(max * s);
  }

  /** 格挡耐久：举盾持续消耗，松开一会儿后恢复；破盾后要恢复到一定值才能再举 */
  private updateBlock(dt: number, want: boolean): void {
    if (this.guardBroken && this.blockHp >= T.blockMinToRaise) this.guardBroken = false;
    this.blocking = want && !this.guardBroken && this.blockHp > 0;
    if (this.blocking) {
      this.blockIdle = 0;
      this.blockHp -= T.blockDrain * dt;
      if (this.blockHp <= 0) this.breakGuard();
    } else {
      this.blockIdle += dt;
      if (this.blockIdle >= T.blockRegenDelay) this.blockHp = Math.min(T.blockHpMax, this.blockHp + T.blockRegen * dt);
    }
  }

  private breakGuard(): void {
    this.blockHp = 0;
    this.blocking = false;
    this.guardBroken = true;
    this.stun = Math.max(this.stun, T.guardBreakStun);
    const p = this.position;
    this.bus.emit('guardBreak', { player: this.index, x: p.x, y: p.y });
  }

  /** 贴墙检测：躯干左右短射线，返回墙在哪一侧（-1 / 1），没有贴墙返回 0 */
  private wallSide(): number {
    const t = this.torso.translation();
    for (const s of [this.facing, -this.facing]) {
      for (const dy of [0.15, -0.25]) {
        const hit = this.phys.world.castRay(new RAPIER.Ray({ x: t.x, y: t.y + dy }, { x: s, y: 0 }), T.wallCheck, true, undefined, QUERY_WORLD_ONLY);
        if (hit) return s;
      }
    }
    return 0;
  }

  private forEachBody(fn: (b: Body) => void): void {
    for (const p of this.parts.values()) fn(p.body);
  }

  get aimAngle(): number {
    return Math.atan2(this.aim.y, this.aim.x);
  }

  /** Is this collider one of the given arm parts (used for weapon knock-away). */
  isFrontArm(part: string): boolean {
    const s = this.facing > 0 ? 'R' : 'L';
    return part === `upperArm${s}` || part === `lowerArm${s}`;
  }

  fistPos(): { x: number; y: number } {
    const front = this.facing > 0 ? 'lowerArmR' : 'lowerArmL';
    const p = this.parts.get(front)!;
    const t = p.body.translation();
    const a = p.body.rotation();
    const l = p.halfLen + p.radius;
    // local (0,-l) rotated by a
    return { x: t.x + Math.sin(a) * l, y: t.y - Math.cos(a) * l };
  }

  hipPos(): { x: number; y: number } {
    const t = this.torso.translation();
    const a = this.torso.rotation();
    const l = T.torsoLen / 2;
    return { x: t.x + Math.sin(a) * l, y: t.y - Math.cos(a) * l };
  }
}
