import { RAPIER } from './rapier';
import { DT } from '../core/loop';
import { WORLD_GROUPS } from './groups';
import type { MapDef } from '../data/types';

export type Body = InstanceType<typeof RAPIER.RigidBody>;
export type Collider = InstanceType<typeof RAPIER.Collider>;

/** What a collider belongs to, so queries can map collider -> game object. */
export interface ColliderTag {
  kind: 'world' | 'fighter' | 'weapon' | 'projectile' | 'hazard';
  owner?: number; // fighter index
  part?: string;
  ref?: unknown;
}

export class PhysicsWorld {
  readonly world: InstanceType<typeof RAPIER.World>;
  private tags = new Map<number, ColliderTag>();

  constructor(gravityY = -22) {
    this.world = new RAPIER.World({ x: 0, y: gravityY });
    this.world.timestep = DT;
    // more iterations = stiffer ragdoll joints
    (this.world as any).numSolverIterations = 8;
  }

  step(): void {
    this.world.step();
  }

  tag(c: Collider, t: ColliderTag): void {
    this.tags.set(c.handle, t);
  }
  tagOf(c: Collider): ColliderTag | undefined {
    return this.tags.get(c.handle);
  }
  untag(c: Collider): void {
    this.tags.delete(c.handle);
  }

  removeBody(b: Body): void {
    for (let i = 0; i < b.numColliders(); i++) this.untag(b.collider(i));
    this.world.removeRigidBody(b);
  }

  buildMap(map: MapDef): void {
    for (const s of map.static) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(s.pos[0], s.pos[1]).setRotation(s.angle ?? 0),
      );
      const c = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(s.size[0] / 2, s.size[1] / 2)
          .setFriction(s.friction ?? 0.9)
          .setCollisionGroups(WORLD_GROUPS),
        body,
      );
      this.tag(c, { kind: 'world' });
    }
    // 可推动的箱子：动态刚体，算作地形（子弹会打到，人能站上去）
    this.crates.length = 0;
    for (const d of map.dynamic ?? []) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(d.pos[0], d.pos[1]).setRotation(d.angle ?? 0),
      );
      const c = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(d.size[0] / 2, d.size[1] / 2)
          .setDensity(d.density ?? 1)
          .setFriction(d.friction ?? 0.8)
          .setCollisionGroups(WORLD_GROUPS),
        body,
      );
      this.tag(c, { kind: 'world' });
      this.crates.push({ body, w: d.size[0], h: d.size[1], color: d.color ?? '#7a5a36' });
    }
  }

  /** 动态箱子（渲染读位置和角度） */
  readonly crates: { body: Body; w: number; h: number; color: string }[] = [];
}
