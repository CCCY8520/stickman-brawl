import type { WeaponDef } from '../data/types';
import type { Camera } from './Camera';

/**
 * 武器剪影绘制。局部坐标以米为单位、y 轴向上，枪口朝 +x。
 * 调用方传入武器刚体中心的世界坐标与旋转角；flip=true 时左右镜像（朝左持握）。
 */
type Ctx = CanvasRenderingContext2D;

const METAL = '#2b303d';
const DARK = '#171a21';
const WOOD = '#8a5a32';

function box(ctx: Ctx, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function line(ctx: Ctx, color: string, width: number, x1: number, y1: number, x2: number, y2: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function poly(ctx: Ctx, color: string, pts: [number, number][]): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

function circle(ctx: Ctx, color: string, x: number, y: number, r: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function drawWeapon(
  ctx: Ctx,
  cam: Camera,
  def: WeaponDef,
  x: number,
  y: number,
  angle: number,
  flip = false,
): void {
  const s = cam.scale;
  if (s <= 0) return;
  ctx.save();
  ctx.translate(cam.x(x), cam.y(y));
  ctx.rotate(-angle);
  // 米 → 像素，同时把 y 轴翻成屏幕方向；flip 时镜像 x。
  ctx.scale(flip ? -s : s, -s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const color = def.color ?? '#c9d1e0';
  switch (def.id) {
    case 'pistol':
      drawPistol(ctx, color);
      break;
    case 'revolver':
      drawRevolver(ctx, color);
      break;
    case 'ak':
      drawAk(ctx, color);
      break;
    case 'sniper':
      drawSniper(ctx, color);
      break;
    case 'shotgun':
      drawShotgun(ctx, color);
      break;
    case 'minigun':
      drawMinigun(ctx, color);
      break;
    case 'grenade':
      drawGrenade(ctx, color);
      break;
    case 'rpg':
      drawRpg(ctx, color);
      break;
    case 'snake':
      drawSnake(ctx, color);
      break;
    case 'laser_ak':
      drawLaserAk(ctx, color);
      break;
    case 'sword':
      drawSword(ctx, color);
      break;
    case 'spear':
      drawSpear(ctx, color);
      break;
    default:
      drawGeneric(ctx, def, color);
  }
  ctx.restore();
}

function drawPistol(ctx: Ctx, c: string): void {
  box(ctx, c, -0.21, -0.05, 0.42, 0.1);
  box(ctx, METAL, -0.22, -0.02, 0.08, 0.08);
  box(ctx, METAL, 0.17, -0.025, 0.06, 0.05);
  poly(ctx, METAL, [
    [-0.14, -0.04],
    [-0.03, -0.04],
    [-0.08, -0.2],
    [-0.19, -0.2],
  ]);
  line(ctx, c, 0.012, 0.02, -0.03, -0.02, -0.11);
  line(ctx, c, 0.012, -0.02, -0.11, -0.11, -0.13);
  box(ctx, METAL, -0.19, 0.05, 0.06, 0.02);
}

function drawRevolver(ctx: Ctx, c: string): void {
  box(ctx, c, -0.23, -0.01, 0.47, 0.06);
  box(ctx, METAL, -0.24, -0.06, 0.3, 0.12);
  circle(ctx, METAL, -0.02, 0, 0.085);
  circle(ctx, c, -0.02, 0, 0.045);
  poly(ctx, METAL, [
    [-0.17, -0.05],
    [-0.05, -0.05],
    [-0.1, -0.22],
    [-0.22, -0.22],
  ]);
  line(ctx, METAL, 0.015, -0.2, 0.06, -0.14, 0.1);
  box(ctx, METAL, 0.21, -0.02, 0.05, 0.04);
}

function drawAk(ctx: Ctx, c: string): void {
  poly(ctx, WOOD, [
    [-0.46, -0.02],
    [-0.3, -0.02],
    [-0.3, 0.07],
    [-0.46, 0.1],
  ]);
  box(ctx, METAL, -0.32, -0.08, 0.46, 0.16);
  box(ctx, c, -0.32, -0.02, 0.3, 0.1);
  box(ctx, WOOD, 0.08, -0.05, 0.28, 0.1);
  box(ctx, METAL, 0.3, 0, 0.2, 0.035);
  box(ctx, METAL, 0.12, 0.05, 0.2, 0.025);
  poly(ctx, METAL, [
    [-0.06, -0.08],
    [0.1, -0.08],
    [0.06, -0.28],
    [-0.1, -0.26],
  ]);
  poly(ctx, METAL, [
    [-0.22, -0.08],
    [-0.12, -0.08],
    [-0.16, -0.24],
    [-0.26, -0.22],
  ]);
  box(ctx, METAL, 0.44, 0.02, 0.05, 0.04);
  line(ctx, METAL, 0.015, 0.38, 0.02, 0.38, 0.1);
}

function drawSniper(ctx: Ctx, c: string): void {
  poly(ctx, WOOD, [
    [-0.55, -0.02],
    [-0.3, -0.02],
    [-0.3, 0.06],
    [-0.55, 0.09],
  ]);
  box(ctx, METAL, -0.42, -0.06, 0.55, 0.12);
  box(ctx, c, 0.05, 0, 0.62, 0.035);
  box(ctx, METAL, 0.6, -0.02, 0.08, 0.07);
  box(ctx, METAL, -0.22, 0.08, 0.38, 0.07);
  circle(ctx, c, -0.22, 0.115, 0.035);
  circle(ctx, c, 0.16, 0.115, 0.035);
  poly(ctx, METAL, [
    [-0.3, -0.06],
    [-0.2, -0.06],
    [-0.24, -0.22],
    [-0.34, -0.2],
  ]);
  line(ctx, METAL, 0.012, 0.1, 0, -0.02, -0.2);
  line(ctx, METAL, 0.012, 0.1, 0, 0.2, -0.2);
}

function drawShotgun(ctx: Ctx, c: string): void {
  poly(ctx, WOOD, [
    [-0.4, -0.02],
    [-0.24, -0.02],
    [-0.24, 0.07],
    [-0.4, 0.1],
  ]);
  box(ctx, METAL, -0.26, -0.07, 0.34, 0.14);
  box(ctx, c, -0.05, 0.01, 0.46, 0.035);
  box(ctx, c, -0.05, -0.045, 0.46, 0.035);
  box(ctx, WOOD, 0, -0.09, 0.2, 0.045);
  box(ctx, METAL, 0.39, -0.06, 0.04, 0.12);
  poly(ctx, METAL, [
    [-0.16, -0.07],
    [-0.08, -0.07],
    [-0.12, -0.22],
    [-0.2, -0.2],
  ]);
}

function drawMinigun(ctx: Ctx, c: string): void {
  box(ctx, METAL, -0.4, -0.12, 0.58, 0.24);
  box(ctx, c, -0.32, -0.08, 0.5, 0.16);
  for (let i = 0; i < 5; i++) box(ctx, METAL, 0.14, -0.1 + i * 0.05, 0.38, 0.022);
  box(ctx, METAL, 0.48, -0.13, 0.035, 0.26);
  circle(ctx, METAL, -0.16, -0.16, 0.13);
  circle(ctx, c, -0.16, -0.16, 0.06);
  poly(ctx, METAL, [
    [-0.34, -0.12],
    [-0.24, -0.12],
    [-0.28, -0.28],
    [-0.38, -0.26],
  ]);
}

function drawGrenade(ctx: Ctx, c: string): void {
  circle(ctx, c, 0, 0, 0.1);
  circle(ctx, METAL, 0, 0.015, 0.035);
  box(ctx, METAL, -0.04, 0.09, 0.08, 0.06);
  line(ctx, METAL, 0.015, 0.03, 0.12, 0.06, 0.17);
  line(ctx, METAL, 0.015, -0.06, -0.05, 0.06, -0.05);
  line(ctx, METAL, 0.01, -0.07, 0.07, 0.07, 0.07);
  line(ctx, METAL, 0.01, -0.07, -0.07, 0.07, -0.07);
}

function drawRpg(ctx: Ctx, c: string): void {
  box(ctx, c, -0.62, -0.07, 1.26, 0.14);
  poly(ctx, METAL, [
    [-0.62, -0.09],
    [-0.72, -0.16],
    [-0.72, 0.16],
    [-0.62, 0.09],
  ]);
  poly(ctx, METAL, [
    [0.5, 0.09],
    [0.72, 0],
    [0.5, -0.09],
  ]);
  box(ctx, METAL, -0.2, 0.07, 0.16, 0.04);
  poly(ctx, METAL, [
    [-0.32, -0.07],
    [-0.22, -0.07],
    [-0.26, -0.24],
    [-0.36, -0.22],
  ]);
  box(ctx, METAL, -0.05, -0.07, 0.06, 0.05);
  line(ctx, DARK, 0.015, -0.6, 0.05, 0.48, 0.05);
}

function drawSnake(ctx: Ctx, c: string): void {
  box(ctx, METAL, -0.3, -0.08, 0.5, 0.16);
  box(ctx, c, -0.32, -0.06, 0.18, 0.12);
  ctx.strokeStyle = c;
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(-0.1, 0);
  ctx.quadraticCurveTo(0.12, 0.09, 0.3, 0.02);
  ctx.stroke();
  circle(ctx, c, 0.31, 0.02, 0.07);
  circle(ctx, METAL, 0.34, 0.045, 0.018);
  line(ctx, c, 0.012, 0.37, 0.02, 0.43, 0.05);
  line(ctx, c, 0.012, 0.37, 0.02, 0.43, -0.01);
  poly(ctx, METAL, [
    [-0.2, -0.08],
    [-0.1, -0.08],
    [-0.14, -0.24],
    [-0.24, -0.22],
  ]);
}

function drawLaserAk(ctx: Ctx, c: string): void {
  box(ctx, METAL, -0.32, -0.09, 0.48, 0.18);
  box(ctx, c, -0.2, -0.05, 0.3, 0.1);
  box(ctx, METAL, 0.12, 0.01, 0.38, 0.04);
  box(ctx, '#ffffff', 0.1, 0.03, 0.38, 0.012);
  box(ctx, METAL, -0.08, 0.09, 0.2, 0.04);
  box(ctx, c, -0.05, 0.1, 0.12, 0.02);
  poly(ctx, METAL, [
    [-0.22, -0.09],
    [-0.12, -0.09],
    [-0.16, -0.26],
    [-0.26, -0.24],
  ]);
  poly(ctx, METAL, [
    [-0.05, -0.09],
    [0.08, -0.09],
    [0.04, -0.26],
    [-0.1, -0.24],
  ]);
  line(ctx, c, 0.012, -0.32, 0.06, -0.32, -0.06);
}

function drawSword(ctx: Ctx, c: string): void {
  poly(ctx, c, [
    [0.02, 0.04],
    [0.5, 0.025],
    [0.56, 0],
    [0.5, -0.025],
    [0.02, -0.04],
  ]);
  line(ctx, '#ffffff', 0.012, 0.05, 0, 0.5, 0);
  box(ctx, '#d4a94a', 0, -0.14, 0.035, 0.28);
  box(ctx, METAL, -0.4, -0.035, 0.4, 0.07);
  for (let i = 0; i < 4; i++) {
    line(ctx, '#6b4a2a', 0.008, -0.36 + i * 0.08, -0.035, -0.34 + i * 0.08, 0.035);
  }
  circle(ctx, '#d4a94a', -0.43, 0, 0.045);
}

function drawSpear(ctx: Ctx, c: string): void {
  box(ctx, WOOD, -0.95, -0.022, 1.7, 0.044);
  poly(ctx, c, [
    [0.75, 0.055],
    [0.95, 0],
    [0.75, -0.055],
  ]);
  poly(ctx, METAL, [
    [0.75, 0.06],
    [0.82, 0.02],
    [0.82, -0.02],
    [0.75, -0.06],
  ]);
  line(ctx, METAL, 0.012, 0.68, 0.03, 0.72, 0.03);
  line(ctx, METAL, 0.012, 0.68, -0.03, 0.72, -0.03);
  circle(ctx, METAL, -0.95, 0, 0.04);
}

function drawGeneric(ctx: Ctx, def: WeaponDef, c: string): void {
  const { w, h } = def.body;
  box(ctx, c, -w / 2, -h / 2, w, h);
  box(ctx, METAL, -w / 2, -h / 2, Math.max(0.02, w * 0.15), h);
  if (def.muzzle) circle(ctx, METAL, def.muzzle[0], def.muzzle[1], Math.min(0.04, h * 0.4));
  if (def.grip) circle(ctx, METAL, def.grip[0], def.grip[1], 0.04);
}
