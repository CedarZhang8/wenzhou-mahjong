import { MathUtils, Vector3, Vector4 } from "three";

// Each shirt front has five gores, sampled at the hem, waist, ribs,
// armhole and yoke. The anchor motion is in the wearer's local frame.
// Move the coarse fabric with a damped lattice and transfer its shear and
// compression to the much finer mesh. No per-frame geometry upload.
const grid = 5;
const area = grid * grid;
const count = area * 3;
const nodes = () => Array.from({ length: count }, () => new Vector3());
const smooth = MathUtils.smoothstep;
export class Drape {
  readonly field = Array.from({ length: count }, () => new Vector4());
  private target = nodes();
  private previous = nodes();
  private current = nodes();
  private velocity = nodes();
  private force = new Vector3();
  private motion = new Vector3();
  private delta = new Vector3();
  private time = -1;
  step(
    t: number,
    spine: readonly Vector4[],
    ribs: readonly Vector4[],
    support: Vector4,
    lean: Vector4,
    neck?: Vector4,
  ) {
    const dt = t - this.time;
    if (dt === 0) return;
    const reset = this.time < 0 || dt < 0 || dt > 0.27;
    this.time = t;
    for (let s = 0; s < 3; s++) {
      const { x: pitch, y: yaw, z: tilt, w: offset } = spine[s];
      const { x: breath, y: settle, z: shift, w: weight } = ribs[s];
      const lift = lean.x === s + 1 ? lean.z : 0;
      for (let i = 0; i < grid; i++) {
        const x = 0.5 * i - 1,
          arm = Math.sign(x);
        const higher = Math.max(0, arm * weight);
        const raising = Math.max(0, -lean.y * x) * lift;
        const prop =
          s === 0 ? Math.max(x, 0) * (1 - support.y + 0.3 * support.z) : 0;
        const hitch =
          (0.28 * shift + 0.35 * settle + 0.24 * breath) * x +
          0.34 * higher +
          0.66 * raising +
          0.64 * prop;
        // The collar is pinned to the clavicle. Its pull is opposed
        // by the resting elbow and the waistband. Use the pose for
        // these anchors so a paused or interrupted gesture stays put.
        const turn = s === 2 && neck ? neck.x - neck.z : 0;
        const near = s === 2 ? Math.max(0, x) : s === 0 ? Math.max(0, -x) : 0;
        const returning =
          s === 0 ? support.x - support.y - 0.46 * support.z : 0;
        const reach = s === 2 && neck ? neck.z : 0;
        const pull =
          0.41 * weight * x + 0.61 * raising + 0.32 * prop - 0.23 * shift * x;
        for (let j = 0; j < grid; j++) {
          const h = j * 0.25;
          const pinned = smooth(h, 0.0, 0.57);
          const chest = Math.sin(h * Math.PI);
          const gather = (1 - 0.69 * h) * pinned;
          const edge = Math.abs(x);
          const looseness = s === 2 ? 1.21 : s === 0 ? 0.92 : 1;
          const q = s * area + j * grid + i;
          const target = this.target[q];
          target
            .set(
              -0.147 * offset * gather -
                yaw * chest * 1.24 +
                x * (pull * 0.254 + 0.034 * breath) * pinned,
              hitch * pinned * (0.33 + 0.28 * edge) +
                tilt * x * chest * 2.38 -
                0.51 * pitch * chest,
              chest * (0.091 * breath + pitch * 0.92 - 0.72 * x * yaw) +
                (0.29 * pull + 0.11 * hitch) * pinned,
            )
            .multiplyScalar(looseness);
          if (s !== 1 && pinned > 0) {
            const lift = reach * (0.231 - 0.33 * x) + turn * 0.279;
            // Pass the diagonal strain down to the breast before the
            // slack collects at the side seam. The intervening rings
            // are free to lag behind these kinematic anchors.
            const sleeve =
              near * (returning * 0.52 + reach * 0.228 - 0.29 * shift);
            const yoke = h * h;
            target.x +=
              pinned * (0.196 * turn + 0.187 * sleeve - 0.115 * reach * x);
            target.y +=
              pinned *
              (yoke * (lift + 0.38 * sleeve) -
                0.19 * reach * chest +
                0.61 * returning * x);
            target.z +=
              pinned *
              (yoke * (0.231 * turn - 0.447 * sleeve) +
                chest * (0.223 * reach + 0.286 * returning * x));
          }
          if (reset) {
            this.previous[q].copy(target);
            this.current[q].copy(target);
            this.velocity[q].set(0, 0, 0);
          }
        }
      }
    }
    const steps = reset ? 0 : Math.max(1, Math.ceil(dt * 120));
    const h = steps ? dt / steps : 0;
    const { force, motion, delta } = this;
    for (let step = 1; step <= steps; step++) {
      for (let q = 0; q < count; q++) {
        const i = q % grid,
          j = Math.floor(q / grid) % grid;
        const edge = i === 0 || i === grid - 1;
        const pin = j === 0 || j === grid - 1;
        const knit = q >= 2 * area;
        const k = pin ? 609 : knit ? 111 : 181;
        const damping = pin ? 27 : knit ? 10.6 : 14.6;
        const p = this.current[q];
        motion.lerpVectors(this.previous[q], this.target[q], step / steps);
        force.subVectors(motion, p).multiplyScalar(k);
        // The stronger vertical threads transmit a shoulder lift down to
        // the lower rows. Sideways shear is freer in the knitted top.
        if (!pin) {
          force.addScaledVector(
            delta.subVectors(this.current[q - grid], p),
            57,
          );
          force.addScaledVector(
            delta.subVectors(this.current[q + grid], p),
            69,
          );
          if (!edge) {
            const stiffness = knit ? 31 : 57;
            force.addScaledVector(
              delta.subVectors(this.current[q - 1], p),
              stiffness,
            );
            force.addScaledVector(
              delta.subVectors(this.current[q + 1], p),
              stiffness,
            );
          }
        }
        this.velocity[q]
          .addScaledVector(force, h)
          .multiplyScalar(1 / (1 + h * damping));
      }
      for (let q = 0; q < count; q++) {
        this.current[q]
          .addScaledVector(this.velocity[q], h)
          .clampLength(0, 1.14);
      }
    }
    for (let q = 0; q < count; q++) {
      this.previous[q].copy(this.target[q]);
      const p = this.current[q];
      const i = q % grid,
        j = Math.floor(q / grid) % grid;
      const low = j === 0 ? q : q - grid,
        high = j === grid - 1 ? q : q + grid;
      const left = i === 0 ? q : q - 1,
        right = i === grid - 1 ? q : q + 1;
      // Negative strain slackens a fabric strip. One end is attached to
      // the moving shoulder and the other is held under the waist.
      // In-plane compression along the most compressed direction.
      // Include shear: a pulled shoulder can form a diagonal fold
      // even when horizontal and vertical stretches cancel.
      const ax = this.current[left],
        bx = this.current[right];
      const ay = this.current[low],
        by = this.current[high];
      const xx = (ax.x - bx.x) * (i === 0 || i === grid - 1 ? 0.4762 : 0.2381);
      const yy = (ay.y - by.y) * (j === 0 || j === grid - 1 ? 0.4608 : 0.2304);
      const xy = ((ax.y - bx.y) * 0.2381 + (ay.x - by.x) * 0.2304) * 0.5;
      const trace = 0.5 * (xx + yy);
      const principal = trace + Math.sqrt((xx - yy) ** 2 * 0.25 + xy * xy);
      const strain = 5.16 * trace + 4.29 * principal;
      this.field[q].set(p.x, p.y, p.z, MathUtils.clamp(strain, -1, 1));
    }
  }
}

export const drapeVertex = `
uniform vec4 fabric[75];
vec4 samplePanel(float seat,vec2 xy){
  vec2 uv=clamp((xy+vec2(4.2,2.75))*vec2(.47619,.46083),.0,3.9999);
  ivec2 ij=ivec2(uv);
  vec2 f=fract(uv);
  int k=int(seat+1.)*25+ij.y*5+ij.x;
  return mix(mix(fabric[k],fabric[k+1],f.x),mix(fabric[k+5],fabric[k+6],f.x),f.y);
}`;
