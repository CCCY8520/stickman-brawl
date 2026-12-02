/** World (meters, y-up) <-> screen (px, y-down). Fits the map; TODO: dynamic zoom to frame players. */
export class Camera {
  scale = 40;
  /** screen-shake offset in px, set by fx each frame */
  shakeX = 0;
  shakeY = 0;
  offX = 0;
  offY = 0;

  fit(viewW: number, viewH: number, worldW: number, worldH: number): void {
    this.scale = Math.min(viewW / worldW, viewH / worldH);
    this.offX = (viewW - worldW * this.scale) / 2;
    this.offY = (viewH - worldH * this.scale) / 2;
    this.viewH = viewH;
  }
  private viewH = 0;

  x(wx: number): number {
    return this.offX + wx * this.scale + this.shakeX;
  }
  y(wy: number): number {
    return this.viewH - this.offY - wy * this.scale + this.shakeY;
  }
  len(m: number): number {
    return m * this.scale;
  }
}
