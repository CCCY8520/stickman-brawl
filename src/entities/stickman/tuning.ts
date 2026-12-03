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
  punchLunge: 2.2, // 出拳时躯干向前的冲量（空中连续出拳能前移）
  // 蹬墙跳（T13）
  wallCheck: 0.42, wallJumpX: 7.5, wallJumpY: 9.2, wallJumpCooldown: 0.18,
  // 格挡耐久（T13）
  blockHpMax: 100, blockDrain: 14, blockDamageDrain: 1.2, blockRegen: 26, blockRegenDelay: 0.6,
  guardBreakStun: 0.9, blockMinToRaise: 25,
  // 倒地与起身（T13）
  knockdownImpulse: 10.5, knockdownTime: 0.9, getupTime: 0.55, knockdownPd: 0.06,
};
export type Tuning = typeof TUNING;
