import type { BufferAttribute } from "three";

// UV islands must not split the lighting on skin. A scan can contain
// several copies of a vertex for its different texture coordinates.
// Weld only the normal field in bind space, leaving UVs and indices alone.
export class SkinSurface {
  private maps: {
    start: number;
    keys: Uint32Array;
    triangles: Uint16Array;
    count: number;
    soft: boolean;
  }[] = [];
  add(
    start: number,
    points: Int16Array,
    triangles: Uint16Array,
    soft: boolean,
  ) {
    const keys = new Uint32Array(points.length / 3);
    const unique = new Map<number, number>();
    for (let j = 0; j < keys.length; j++) {
      // Each key is an exact integer below 2^48, including negative coordinates.
      const key =
        (points[3 * j] * 65536 + points[3 * j + 1]) * 65536 + points[3 * j + 2];
      let index = unique.get(key);
      if (index === undefined) {
        index = unique.size;
        unique.set(key, index);
      }
      keys[j] = index;
    }
    this.maps.push({ start, keys, triangles, count: unique.size, soft });
  }
  resolve(normals: BufferAttribute) {
    for (const { start, keys, triangles, count, soft } of this.maps) {
      const data = new Float32Array(3 * count);
      const smooth = new Float32Array(data.length);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i] * 3;
        data[k] += normals.getX(start + i);
        data[k + 1] += normals.getY(start + i);
        data[k + 2] += normals.getZ(start + i);
      }
      const unit = (v: Float32Array) => {
        for (let k = 0; k < v.length; k += 3) {
          const w =
            1 /
            Math.max(
              0.001,
              Math.sqrt(
                v[k] * v[k] + v[k + 1] * v[k + 1] + v[k + 2] * v[k + 2],
              ),
            );
          v[k] *= w;
          v[k + 1] *= w;
          v[k + 2] *= w;
        }
      };
      unit(data);
      // A short edge-aware filter smooths the broad reflections across
      // the cheek without softening the eyelids and nostrils.
      if (soft) {
        for (let j = 0; j < triangles.length; j++) {
          const k = keys[triangles[j]] * 3;
          const l = keys[triangles[j % 3 === 2 ? j - 2 : j + 1]] * 3;
          const cosine =
            data[k] * data[l] +
            data[k + 1] * data[l + 1] +
            data[k + 2] * data[l + 2];
          if (cosine < 0.51) continue;
          for (let d = 0; d < 3; d++) {
            smooth[k + d] += data[l + d] * cosine;
            smooth[l + d] += data[k + d] * cosine;
          }
        }
        unit(smooth);
        for (let k = 0; k < data.length; k++)
          data[k] = 0.52 * data[k] + 0.48 * smooth[k];
        unit(data);
      }
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i] * 3;
        normals.setXYZ(start + i, data[k], data[k + 1], data[k + 2]);
      }
    }
  }
}
