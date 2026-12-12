import { MathUtils, Vector3, Vector4 } from "three";

import { Drape } from "./drape";
import { HairMotion } from "./hair";
import { Tea } from "./teacup";
import { SupportArm } from "./support-arm";

const x = new Vector3(1, 0, 0),
  y = new Vector3(0, 1, 0),
  z = new Vector3(0, 0, 1);
const gesture = (t: number, a: number, b: number, c: number, d: number) =>
  MathUtils.smoothstep(t, a, b) * (1 - MathUtils.smoothstep(t, c, d));

// One pose per seat, shared by the torso shader, the reaching sleeve
// and its shoulder socket. All angles are in the seated player's frame.
export class Posture {
  dressed = false;
  // Sixteen transported cross sections from shoulder to wrist. Only
  // one hand can be carrying a tile during an animation at any time.
  // The support hand is animated separately from the one that
  // carries a tile. Share its elbow rotation with the optical shutter.
  readonly tea = new Tea();
  readonly resting = new SupportArm();
  readonly hair = new HairMotion();
  readonly neck = new Vector4();
  readonly cloth = new Drape();
  readonly support = new Vector4();
  readonly palm = new Vector3();
  readonly sleeve = Array.from({ length: 48 }, () => new Vector4());
  readonly attention = [new Vector4(), new Vector4(), new Vector4()];
  readonly expression = [new Vector4(), new Vector4(), new Vector4()];
  readonly ribs = [new Vector4(), new Vector4(), new Vector4()];
  readonly spine = [new Vector4(), new Vector4(), new Vector4()];
  update(tick: number, lean: Vector4) {
    const clock = tick % 19.8;
    for (let i = 0; i < 3; i++) {
      const s = i - 1;
      const lifting = i + 1 === lean.x ? lean.z : 0;
      // Eye closure takes less time than reopening. Each seat has
      // independent intervals and an occasional shorter second blink.
      const blinkTime = (tick + [1.624, 4.227, 0.84][i]) % 17.43;
      const close = (at: number) =>
        gesture(blinkTime, at, at + 0.069, at + 0.087, at + 0.207);
      const lids =
        close(2.184) +
        close(4.96) +
        close(8.323) +
        close(8.711) +
        close(14.583);
      const glance =
        gesture(blinkTime, 1.66, 1.783, 2.15, 2.31) -
        gesture(blinkTime, 5.18, 5.3, 6.31, 6.5);
      const chin =
        gesture(blinkTime, 1.483, 1.76, 1.85, 2.093) +
        0.63 * gesture(blinkTime, 4.8, 5.19, 5.46, 5.82);
      this.expression[i].set(lids, glance, chin, lifting);
      // Saccade first, then the head turns, then the cheek lifts.
      // Avoid repeating in unison even over several turns.
      const phase = (tick * (1.0 - 0.065 * s) + [0.58, 4.96, 10.34][i]) % 23.71;
      const eyes =
        gesture(phase, 2.197, 2.316, 2.941, 3.09) +
        gesture(phase, 6.818, 6.918, 7.294, 7.462) +
        gesture(phase, 10.93, 11.05, 12.12, 12.234) +
        gesture(phase, 18.698, 18.864, 19.151, 19.23);
      const glanceUp =
        gesture(phase, 2.19, 2.57, 2.91, 3.34) +
        0.64 * gesture(phase, 6.794, 7.12, 7.34, 7.808) +
        gesture(phase, 10.99, 11.35, 11.98, 12.52) +
        0.79 * gesture(phase, 18.737, 19.06, 19.15, 19.59);
      const smile =
        0.661 * gesture(phase, 2.623, 3.328, 4.04, 5.13) +
        (s > 0 ? 0.483 : 0.956) * gesture(phase, 11.25, 11.84, 12.09, 13.41) +
        (s > 0 ? 0.895 : 0.63) * gesture(phase, 18.79, 19.22, 19.74, 20.49);
      // The eyes reach their target first. The shoulder under the
      // raised cheek then follows, and settles a little after the chin.
      const follow =
        (s > 0 ? 0.52 : 1) *
        (gesture(phase, 2.374, 2.97, 3.49, 4.17) +
          0.722 * gesture(phase, 6.994, 7.39, 7.59, 8.16) +
          gesture(phase, 11.172, 11.763, 12.42, 13.02) +
          0.678 * gesture(phase, 18.933, 19.37, 19.95, 20.408)) *
        (1 - lifting);
      const bounce = smile * (1 - lifting) * Math.sin(10.9 * phase + 2.4 * s);
      const hair = gesture(phase, 11.23, 11.62, 12.26, 12.68) - glanceUp;
      this.attention[i]
        .set(eyes, glanceUp, smile, hair)
        .multiplyScalar(1 - lifting);
      const t = (tick * (1 + s * 0.142) + 4 * (s + 1)) % 13.2;
      const breath =
        Math.sin(tick * (1.377 + s * 0.179) + s * 3.345 - 0.536) +
        0.28 * Math.sin(2.76 * tick + 3 * s);
      const settle =
        gesture(t, 4.25, 5.46, 6.64, 8.53) +
        0.66 * gesture(t, 10.1, 10.8, 11.21, 12.61);
      const shift =
        gesture(t, 1.14, 1.98, 2.92, 4.22) -
        gesture(t, 8.15, 8.94, 9.33, 11.15);
      // Weight stays on the seat. A reach turns the near shoulder
      // before the arm extends; only the spectators shift in their chairs.
      const load =
        (1 - lifting) *
        (s < 0
          ? 0.372 * gesture(clock, 2.129, 3.749, 4.629, 6.41) -
            0.42 * gesture(clock, 11, 13, 14.1, 16)
          : s > 0
            ? -0.24 * gesture(clock, 1.39, 2.33, 3.95, 5.13) +
              0.61 * gesture(clock, 7.31, 7.89, 8.84, 9.64)
            : 0.17 * gesture(clock, 0.55, 1.84, 3.44, 4.95) -
              0.56 * gesture(clock, 10.3, 10.89, 11.44, 12.4));
      const lag = Math.sin(3.6 * tick + 4.6 * s + 0.9) * 0.095 * Math.abs(load);
      const reaction =
        smile * (1 - lifting) * Math.sin(tick * 10.51 + 3.71 * s);
      this.ribs[i].set(
        breath + 0.287 * reaction + 0.29 * bounce,
        settle + 0.146 * reaction + (0.44 + 0.17 * s) * follow,
        shift + 0.38 * follow,
        load + (0.278 * s - 0.18) * follow,
      );
      const turn =
        0.029 * Math.sin(0.852 * tick + 3.2 * s + 0.48) +
        0.032 * gesture(t, 1.2, 1.9, 3.1, 4.1) -
        0.023 * gesture(t, 6.91, 7.86, 9.1, 9.97) +
        0.066 * settle -
        0.035 * shift +
        lean.y * lifting * 0.156 +
        0.075 * load +
        (i === 2 ? -0.101 : i === 1 ? -0.078 : 0.064) * follow;
      // The player opposite leans forward with one elbow closer to
      // the rail, the other two sit at different heights and angles.
      const gaze =
        i === 1
          ? 0.135 + 0.054 * gesture(clock, 1.17, 2.07, 2.43, 3.44)
          : i === 2
            ? 0.072
            : 0;
      const readjust =
        i === 1 ? gesture(clock, 1.892, 2.55, 2.84, 4.47) * (1 - lifting) : 0;
      const tilt =
        0.017 * reaction +
        0.043 * readjust +
        gaze * (1 - lifting * 0.68) +
        0.022 -
        0.041 * s +
        0.021 * Math.sin(0.765 * tick + s * 2.3) +
        0.013 * Math.cos(0.407 * tick + s * 3.14) +
        0.048 * gesture(t, 5.3, 6.1, 7.4, 9) +
        0.038 * shift +
        0.008 * breath +
        lifting * (0.085 + 0.225 * lean.w) +
        0.031 * load +
        0.022 * Math.abs(load) -
        (0.048 + 0.014 * s) * follow +
        0.012 * bounce;
      const relax = i === 1 ? -0.073 * (1 - lifting) : i === 2 ? 0.037 : 0;
      this.spine[i].set(
        tilt,
        turn - 0.104 * readjust,
        0.032 * load +
          0.021 * lag +
          relax -
          0.036 * readjust +
          0.038 * follow +
          0.008 * bounce,
        0.42 * settle +
          0.16 * shift -
          0.23 * load +
          (i === 1 ? -0.63 + 0.4 * readjust : 0),
      );
      if (s < 0) {
        // A player with a drink at the lips stays more upright. Release
        // that constraint as the supporting hand returns to the lap.
        const hold = 1 - gesture(tick % 37.41, 2.215, 4.938, 33.76, 34.81);
        const back = this.spine[i];
        back.x = MathUtils.lerp(
          back.x,
          Math.min(back.x, 0.051) +
            0.019 * Math.tanh(Math.max(0, back.x - 0.051) * 10),
          hold,
        );
        back.y = MathUtils.lerp(back.y, Math.min(back.y, 0.055), hold);
        back.w *= 1 - 0.64 * hold;
      }
      if (s > 0) {
        // Eyes lead. Transfer the turn to the lower neck and
        // shoulder over a longer interval than the initial glance.
        const response = (delay: number) =>
          (gesture(
            phase,
            2.21 + delay,
            2.71 + delay,
            2.92 + delay,
            3.55 + delay,
          ) +
            0.64 *
              gesture(
                phase,
                6.81 + delay,
                7.21 + delay,
                7.38 + delay,
                7.84 + delay,
              ) +
            gesture(
              phase,
              11.02 + delay,
              11.58 + delay,
              11.84 + delay,
              12.62 + delay,
            ) +
            0.79 *
              gesture(
                phase,
                18.67 + delay,
                19.21 + delay,
                19.31 + delay,
                19.94 + delay,
              )) *
          (1 - lifting);
        const look = this.attention[i].y;
        const nodBack =
          (1 - lifting) *
          (gesture(phase, 11.77, 12.01, 12.072, 12.38) -
            0.58 * gesture(phase, 12.15, 12.39, 12.49, 12.82));
        this.neck.set(
          response(0.078),
          response(0.219),
          response(0.347),
          nodBack,
        );
        const aim =
          -0.117 * Math.cos(1.52 * tick + 2) +
          0.158 * gesture(t, 0.77, 1.17, 1.97, 2.35) -
          0.19 * gesture(t, 5.2, 5.78, 7.21, 7.6) -
          0.142 * look;
        const nod =
          0.35 +
          0.052 * Math.sin(1.32 * tick + 0.47) +
          0.066 * gesture(t, 4.6, 5, 5.21, 5.62) +
          0.12 * lifting -
          0.086 * look -
          0.044 * this.neck.x +
          0.034 * nodBack;
        this.hair.step(tick, nod, aim + this.spine[i].y, tilt, this.spine[i].z);
      }
    }
    const fall = this.tea.pose(tick, this.spine[0], this.ribs[0].x);
    const carry = 1 - this.tea.grip.w;
    this.support.set(
      fall,
      0.71 * fall + 0.29 * carry,
      carry - fall,
      this.tea.center.w,
    );
    this.resting.pose(
      fall,
      carry,
      this.tea.wrist,
      this.tea.release,
      this.tea.hand,
    );
    this.palm.copy(this.tea.handWorld);
    this.cloth.step(tick, this.spine, this.ribs, this.support, lean);
  }
  shoulder(lean: Vector4) {
    const i = lean.x - 1,
      s = i - 1;
    const { x: tilt, y: turn, z: roll, w: offset } = this.spine[i];
    const { x: breath, y: settle, w: weight } = this.ribs[i];
    const arm = -lean.y;
    // Coordinates of the armhole inside the jacket. Apply the very
    // same rotations about the hip, in their shader order.
    const pivot = new Vector3(
      arm * 3.45,
      4.89 +
        0.08 * breath +
        0.4 * settle * arm +
        0.4 * lean.z +
        0.36 * Math.max(0, weight * arm) +
        4.7,
      0.23 + 0.24 * lean.z,
    );
    pivot
      .applyAxisAngle(x, tilt)
      .applyAxisAngle(y, turn)
      .applyAxisAngle(z, roll);
    pivot.x += offset;
    pivot.y -= 4.7;
    if (s > 0) {
      pivot.y -= 0.84;
      pivot.x *= 0.888;
    }
    pivot.applyAxisAngle(y, (-s * Math.PI) / 2);
    pivot.x += 14.93 * s;
    if (!s) pivot.z -= 15.92;
    return pivot;
  }
}
