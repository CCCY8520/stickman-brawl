import { RAPIER } from '../../physics/rapier';
import type { Body, Collider, PhysicsWorld } from '../../physics/PhysicsWorld';
import { G_WEAPON, G_WORLD, groups } from '../../physics/groups';
import type { WeaponDef } from '../../data/types';

export const LOOSE_GROUPS = groups(G_WEAPON, G_WORLD | G_WEAPON);

/** A physical weapon: lies on the floor, held kinematically in a hand, or flies after a throw. */
export class Weapon {
  body: Body;
  collider: Collider;
  ammo: number;
  holder = -1;
  cooldown = 0;
  burstLeft = 0;
  /** 加特林预热进度 0..1 */
  spin = 0;
  /** melee swing timer, -1 = not swinging */
  swingT = -1;
  swingHit = new Set<number>();
  thrownBy = -1;
  thrownHit = new Set<number>();
  /** player who may not re-pick this weapon until `pickupBlockT` runs out (just threw / dropped it) */
  pickupBlockBy = -1;
  pickupBlockT = 0;
  /** 1 or -1: mirrors the weapon's local y (holder facing) */
  flip: 1 | -1 = 1;
  removed = false;
  private static nextId = 1;
  readonly id = Weapon.nextId++;

  constructor(
    readonly def: WeaponDef,
    private phys: PhysicsWorld,
    x: number,
    y: number,
    angle = 0,
  ) {
    this.ammo = def.ammo;
    this.body = phys.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y).setRotation(angle).setCcdEnabled(true).setAngularDamping(0.5),
    );
    const { w, h, density } = def.body;
    this.collider = phys.world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2)
        .setDensity(density)
        .setFriction(0.7)
        .setRestitution(0.15)
        .setCollisionGroups(LOOSE_GROUPS),
      this.body,
    );
    phys.tag(this.collider, { kind: 'weapon', ref: this });
  }

  get position() {
    return this.body.translation();
  }
  get angle() {
    return this.body.rotation();
  }
  get speed() {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.y);
  }

  /** local point (weapon space, +x = muzzle direction) -> world */
  toWorld(lx: number, ly: number): { x: number; y: number } {
    const p = this.position;
    const a = this.angle;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const y = ly * this.flip;
    return { x: p.x + c * lx - s * y, y: p.y + s * lx + c * y };
  }

  grab(holder: number): void {
    this.holder = holder;
    this.thrownBy = -1;
    this.swingT = -1;
    this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    this.collider.setSensor(true);
  }

  release(vx: number, vy: number, angvel: number): void {
    this.holder = -1;
    this.swingT = -1;
    this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.collider.setSensor(false);
    this.body.setLinvel({ x: vx, y: vy }, true);
    this.body.setAngvel(angvel, true);
  }

  /** Put the grip at `hand`, pointing along `angle` (kinematic, applied on next physics step). */
  holdAt(hand: { x: number; y: number }, angle: number, flip: 1 | -1): void {
    this.flip = flip;
    const [gx, gy0] = this.def.grip;
    const gy = gy0 * flip;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.body.setNextKinematicTranslation({ x: hand.x - (c * gx - s * gy), y: hand.y - (s * gx + c * gy) });
    this.body.setNextKinematicRotation(angle);
  }

  destroy(): void {
    if (this.removed) return;
    this.removed = true;
    this.phys.removeBody(this.body);
  }
}
