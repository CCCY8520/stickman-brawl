/** All feel parameters in one place. Tweak freely; units SI. */
export const TUNING = {
  hp: 100,
  // skeleton
  thighLen: 0.45, shinLen: 0.45, torsoLen: 0.6, upperArmLen: 0.36, lowerArmLen: 0.36,
  headR: 0.2, limbR: 0.065, torsoR: 0.09,
  density: 1.0,
  // standing ("puppet string")
  rideHeight: 0.92, // desired hip height above ground
  rayLen: 1.35,
  upSpring: 160, upDamp: 18, upMax: 90, upGravityComp: 1.0, // accelerations (m/s²)
  uprightKp: 220, uprightKd: 26, uprightMax: 400, uprightInertia: 0.12, // angular accel; inertia ≈ mass*this
  // movement
  moveSpeed: 6.2, groundAccel: 55, airAccel: 22,
  jumpSpeed: 9.5, airJumps: 1, coyote: 0.08,
  // joint PD (stiffness, damping) and motor force cap
  legK: 600, legD: 40, legMax: 2000,
  // NOTE: Rapier motors are acceleration-based; gravity sag needs k in the thousands for accurate aim
  armK: 1600, armD: 75, armMax: 5000,
  punchK: 4000, punchD: 120, punchMax: 10000,
  armAssistKp: 900, armAssistKd: 50, // world-space PD on aiming arm (accel units)
  neckK: 300, neckD: 30,
  // combat
  punchTime: 0.22, punchActive: [0.04, 0.16] as [number, number], punchCooldown: 0.12,
  punchDamage: 12, punchKnockback: 7, punchSelfPush: 1.5,
  blockDamageScale: 0.15, blockKnockbackScale: 0.3,
  stunOnHit: 0.25,
};
export type Tuning = typeof TUNING;
