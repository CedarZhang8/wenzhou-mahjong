// Used only when baking the menu loop. All units are in the calibrated
// pane's coordinates and seconds. Nothing here runs inside a live room.
function rng(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}

export class Condensation {
  random = rng(32865);
  drops = [];
  T = 0;
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 1560;
    this.canvas.height = 736;
    this.ctx = this.canvas.getContext("2d");
    this.ctx.scale(2, 2);
    const c = this.ctx;
    this.profile = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 12; i++) {
      const r = i / 12;
      this.profile.addColorStop(
        r,
        "rgba(255,255,255," + (1 - r * r) ** 0.78 + ")",
      );
    }
    for (let i = 0; i < 335; i++) {
      this.drop(
        780 * this.random(),
        365 * this.random(),
        0.51 + this.random() * 1.012,
        0,
      );
    }
  }
  drop(x, y, r, vy) {
    this.drops.push({
      x,
      y,
      m: r * r * r,
      vx: 0,
      vy,
      bead: 0,
      age: 0,
      life: 2 + this.random() * 8,
      wet: 0,
      delta: this.random(),
    });
  }
  step(dt) {
    const rnd = this.random;
    const time = (this.T += dt);
    if (rnd() < dt * 13) {
      this.drop(rnd() * 780, rnd() * 368, 0.6 + 1.3 * rnd() ** 2, 0);
    }
    if (rnd() < dt * 0.55) {
      this.drop(
        rnd() * 780,
        rnd() < 0.46 ? -6 : rnd() * 241,
        1.91 + rnd() * 0.896,
        5 + rnd() * 49,
      );
    }
    const grid = new Map();
    const count = this.drops.length;
    for (let i = 0; i < count; i++) {
      const d = this.drops[i];
      if (!d.m) continue;
      const { x, y, m } = d;
      const r = Math.cbrt(m);
      d.age += dt;
      if (d.age > d.life) d.m *= Math.exp(-dt * 1.2);
      // Contact-line hysteresis. Small beads stick. A coalescing bead
      // can unpin, accelerate, then lose volume in the trail and stop.
      const threshold =
        8.54 +
        3.17 * Math.sin(0.084 * x + 0.184 * y) +
        2.6 * Math.sin(y * 0.572 - x * 0.097);
      if (m > threshold || d.vy > 2) {
        const acceleration =
          1070 * (1 - threshold / (m * (d.vy > 2 ? 1.22 : 1)));
        d.vy = Math.max(
          0,
          d.vy +
            dt *
              (acceleration -
                (1.61 + 5 * d.delta) * d.vy -
                0.004 * d.vy * d.vy),
        );
        d.vx +=
          dt *
          ((0.06 * Math.sin(y * 0.13 + x) +
            0.12 * Math.sin(y * 0.036 - x * 0.04) +
            0.03 * Math.sin(time)) *
            d.vy *
            7 -
            d.vx * 9);
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.bead += d.vy * dt;
        if (d.bead > 3 + d.delta * 14) {
          const size = 0.57 + Math.min(1, r / 3) * rnd() * 0.75;
          this.drop(d.x + 0.42 * r * (rnd() - 0.5), d.y - r * 1.9, size, 0);
          d.m -= size ** 3 + 0.15;
          d.bead = 0;
          d.delta = rnd();
        }
      }
      // Spatial hashing avoids testing every bead against the whole pane.
      const key = (Math.floor(d.y / 10) + 1) * 128 + Math.floor(d.x / 10);
      for (const k of [
        key - 129,
        key - 128,
        key - 127,
        key - 1,
        key,
        key + 1,
        key + 127,
        key + 128,
        key + 129,
      ]) {
        const other = grid.get(k);
        if (!other || !other.m) continue;
        if (
          (other.x - d.x) ** 2 + (other.y - d.y) ** 2 >
          (Math.cbrt(other.m) + r) ** 2
        )
          continue;
        const sum = other.m + d.m,
          f = other.m / sum;
        d.x += (other.x - d.x) * f;
        d.y += (other.y - d.y) * f;
        d.vy += (other.vy - d.vy) * f;
        d.m = sum;
        other.m = 0;
        d.age = 0;
      }
      grid.set(key, d);
    }
    this.drops = this.drops.filter((d) => d.y < 377 && d.m > 0.068);
  }
  draw() {
    const c = this.ctx;
    c.clearRect(0, 0, 780, 368);
    c.fillStyle = this.profile;
    for (const d of this.drops) {
      const r = Math.cbrt(d.m);
      c.save();
      c.translate(d.x, d.y);
      c.rotate(-d.vx * 0.022);
      c.scale(r, r * (1.03 + 0.0042 * d.vy));
      c.globalAlpha = Math.min(1, d.age * 23);
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    return this.canvas;
  }
}

// A second, more distant layer of the set. Every twig is parented to a
// larger branch. The cloud cover and rain leave the lower foliage in shade.
export class Outside {
  branches = [];
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 780;
    this.canvas.height = 368;
    this.ctx = this.canvas.getContext("2d");
    const rnd = rng(4721);
    // Set coordinates are in centimetres relative to the optical centre.
    const shoot = (start, parent, depth, length, direction, breadth) => {
      const { x, y, z } = start;
      const kick = direction + (rnd() - 0.5) * 0.25;
      const end = {
        x: x + length * Math.sin(kick),
        y: y - length * Math.cos(kick),
        z: z + length * (rnd() - 0.5),
      };
      const limb = {
        start,
        parent,
        end,
        breadth,
        depth,
        phase: rnd() * 6.28,
        leaves: [],
      };
      this.branches.push(limb);
      if (depth > 0) {
        for (const sign of [-1, 1]) {
          shoot(
            end,
            limb,
            depth - 1,
            length * (0.53 + rnd() * 0.25),
            kick * 0.8 + sign * (0.22 + 0.6 * rnd()),
            breadth * 0.67,
          );
        }
        if (rnd() < 0.43 && depth > 1)
          shoot(
            end,
            limb,
            depth - 1,
            length * 0.68,
            kick * 0.54,
            breadth * 0.7,
          );
      } else {
        const sun = rnd() ** 2;
        let u = rnd() * 6;
        for (let i = 0; i < 17; i++) {
          u += 2.39996;
          const k = (i / 17) ** 0.56;
          const r = (3 + rnd() * 11) * k;
          const size = 1.65 + rnd() * 3.15;
          const angle = u * 0.82 + 0.44;
          const lit =
            rnd() * 0.53 + 0.43 * sun - 0.012 * Math.sin(u) * r - 0.035;
          limb.leaves.push({
            x: r * Math.cos(u),
            y: r * Math.sin(u),
            z: rnd() - 0.5,
            size,
            angle,
            lit,
          });
        }
      }
    };
    const sideTree = (x, y, z, n, length, angle) => {
      for (let i = 0; i < n; i++)
        shoot(
          { x, y, z: z + i * 31 },
          null,
          5,
          length * (0.83 + 0.3 * rnd()),
          angle + (i / n - 0.5) * 1.46,
          3.3,
        );
    };
    sideTree(-8, 246, 1060, 6, 51, 0.14);
    sideTree(2, 178, 1290, 4, 47, -0.26);
    sideTree(-31, 256, 1030, 4, 37, 0.13);
    sideTree(170, 251, 1113, 4, 42, 0.17);
    sideTree(259, 166, 1241, 3, 23, 0.51);
    sideTree(245, 211, 1270, 2, 27, 0.03);
    this.branches.sort((a, b) => b.depth - a.depth);
    this.drawOrder = this.branches.slice().sort((a, b) => b.end.z - a.end.z);
    this.colors = Array.from({ length: 128 }, (_, i) => {
      const t = i / 128;
      return (
        "rgb(" +
        [15 + 175 * t, 40 + 162 * t, 33 + 87 * t].map(Math.round).join(",") +
        ")"
      );
    });
  }
  draw(t, period) {
    const c = this.ctx;
    const phase = (t * 6.283185) / period;
    c.clearRect(0, 0, 780, 368);
    // Advect different frequencies of wind through the canopy. Heavy,
    // woody branches move little. The finest twigs flutter independently.
    for (const limb of this.branches) {
      const { parent, start, end, depth, phase: u } = limb;
      const a = phase - 0.0024 * end.x - 0.0011 * end.z;
      const gust =
        0.9 * Math.sin(phase * 2 - end.x * 0.004) +
        0.52 * Math.sin(5 * a + 2.4) +
        0.17 * Math.cos(12 * a) +
        0.15 * Math.sin(22 * a + u);
      const flutter =
        Math.sin(9 * a + u) +
        0.6 * Math.cos(15 * a - u) +
        0.23 * Math.sin(27 * a + u * 0.87);
      limb.flutter = flutter;
      const flex = (6 - depth) * 0.16;
      const turn = flex * (0.052 * gust + 0.035 * flutter);
      const cos = Math.cos(turn),
        sin = Math.sin(turn);
      const origin = parent?.at || start;
      limb.at = {
        x:
          origin.x +
          (end.x - start.x) * cos -
          (end.y - start.y) * sin +
          flex * gust * 0.83,
        y:
          origin.y +
          (end.x - start.x) * sin +
          (end.y - start.y) * cos +
          flex * flutter * 0.42,
        z: origin.z + (end.z - start.z) + flex * flutter,
      };
      const p = limb.at;
      limb.scale = 1320 / p.z;
      limb.x = 424 + p.x * limb.scale;
      limb.y = 165 + p.y * limb.scale;
    }
    c.lineCap = "round";
    for (const limb of this.drawOrder) {
      const { parent, x, y, breadth, scale, leaves, flutter } = limb;
      if (!parent) {
        const { x: px, y: py, z } = limb.start;
        c.strokeStyle = "rgba(62,58,50,.84)";
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(424 + (px * 1320) / z - 7, 435);
        c.lineTo(424 + (px * 1320) / z, 165 + (py * 1320) / z);
        c.lineTo(x, y);
        c.stroke();
      } else {
        c.strokeStyle = "rgba(67,70,53,.83)";
        c.lineWidth = Math.max(0.3, breadth * scale * 1.6);
        c.beginPath();
        c.moveTo(parent.x, parent.y);
        c.lineTo(x, y);
        c.stroke();
      }
      if (!leaves.length || y > 395 || x < 265 || x > 812) continue;
      for (const leaf of leaves) {
        const f = flutter * 0.19 + Math.sin(phase * 21 + leaf.angle) * 0.11;
        const rotation = leaf.angle + f;
        const u = x + scale * (leaf.x + f * 2.8),
          v = y + leaf.y * scale + f * 2.1;
        const half = leaf.size * scale * 0.78;
        const intensity = leaf.lit + f * 0.19 + (328 - y) * 0.0008;
        c.fillStyle =
          this.colors[Math.max(0, Math.min(127, Math.round(intensity * 116)))];
        c.beginPath();
        c.ellipse(
          u,
          v,
          half,
          half * (0.32 + 0.137 * Math.cos(rotation + f * 2)),
          rotation,
          0,
          Math.PI * 2,
        );
        c.fill();
      }
    }
    return this.canvas;
  }
}
