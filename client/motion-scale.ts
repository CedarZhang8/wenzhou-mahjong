// Do not resize the canvas, hit plane or framebuffer in the middle of a
// gesture. Only the 3D exposure inside the buffer can use fewer samples.
// A timer, a suspended tab and the first frame after loading are not
// indications of GPU speed.
export class MotionScale {
  private last?: number;
  private level = 0;
  private slow = 0;
  private quick = 0;

  step(now: number, moving: boolean, density: number) {
    const dt = this.last === undefined ? 0 : now - this.last;
    this.last = moving ? now : undefined;
    if (!moving || dt <= 0 || dt > 180) {
      this.slow = this.quick = this.level = 0;
      return 1;
    }
    // Do not penalise a single GC pause or a stable 30 Hz display.
    this.slow = dt >= 38 ? this.slow + 1 : Math.max(0, this.slow - 1);
    this.quick = dt <= 21 ? this.quick + 1 : 0;
    if (this.slow >= 5) {
      this.level = Math.min(2, this.level + 1);
      this.slow = 0;
    } else if (this.quick >= 32) {
      this.level = Math.max(0, this.level - 1);
      this.quick = 0;
    }
    // Be conservative at 1x. Retina screens have more headroom before
    // they lose a physical sample per CSS pixel.
    return 1 - this.level * (density >= 1.24 ? 0.116 : 0.073);
  }
}
