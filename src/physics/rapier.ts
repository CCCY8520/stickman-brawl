// Single import point for the physics engine. Only files under src/physics and
// src/entities may import RAPIER; everything else goes through PhysicsWorld.
import RAPIER from '@dimforge/rapier2d-deterministic-compat';

let ready: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}
export { RAPIER };
