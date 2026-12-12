import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { lighting, type Daylight } from "./daylight";

// The authoritative dice already exist in the committed wall manifest.
// We only animate their path. The same physical die is rotated onto a face.
const side = 0.614,
  fillet = 0.081;
export const faceValues = [3, 4, 1, 6, 2, 5];
const normals = [
  new T.Vector3(1, 0, 0),
  new T.Vector3(-1, 0, 0),
  new T.Vector3(0, 1, 0),
  new T.Vector3(0, -1, 0),
  new T.Vector3(0, 0, 1),
  new T.Vector3(0, 0, -1),
];
const up = new T.Vector3(0, 1, 0);
const bases = normals.map((normal) =>
  new T.Quaternion().setFromUnitVectors(normal, up),
);
const axes = [
  new T.Vector3(0.81, 0.36, 0.35).normalize(),
  new T.Vector3(0.74, -0.07, -0.53).normalize(),
];
const vertexShader = `
attribute float pip;
varying vec3 norm,w;
varying vec2 faceUV;
varying float count;
void main(){
   w=(instanceMatrix*vec4(position,1.)).xyz;
   norm=mat3(instanceMatrix)*normal;
   faceUV=uv-.5; count=pip;
   gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;

const fragmentShader =
  lighting +
  `
varying vec3 norm,w;
varying vec2 faceUV;
varying float count;
void main(){
   float face=floor(count+.5);
   vec2 uv=faceUV;
   float radius=face==1.?.138:face==6.?.069:.083;
   if(face>1.){
     vec2 corners=uv-sign(uv)*vec2(.239,.232);
     bool diagonal=uv.x*uv.y>0.;
     vec2 delta=diagonal||face>3.?corners:vec2(.5);
     if(face==6.&&abs(uv.y)<.116)delta.y=uv.y;
     if(mod(face,2.)==1.&&length(uv)<length(delta))delta=uv;
     uv=delta;
   }
   float dist=length(uv)-radius;
   float aa=max(fwidth(dist),.0005);
   float paint=1.-smoothstep(-aa*.55,aa*.55,dist);
   vec3 rimNormal=normalize(norm);
   float height=clamp(-dist/radius,.0,.77);
   vec3 gradient=dFdx(height)*normalize(dFdx(w))+dFdy(height)*normalize(dFdy(w));
   vec3 n=normalize(rimNormal+gradient*.65);
   vec3 eye=normalize(cameraPosition-w);
   vec3 red=vec3(.59,.016,.007),indigo=vec3(.009,.015,.048);
   vec3 tone=mix(vec3(.892,.856,.756),face==1.||face==4.?red:indigo,paint);
   float ao=ambientExposure(w,n)*(1.-.47*height);
   float shadow=directExposure(w,n);
   vec3 color=tone*illumination(w,n,ao,shadow);
   color+=lacquer(w,n,eye,.31-.1*paint,ao,shadow)*.62;
   gl_FragColor=photograph(color,w);
}`;

const bounce = (s: number, span: number) =>
  s > 0 && s < span ? 92 * s * (span - s) : 0;
export const diceMs = 1340;

export function diePose(
  index: number,
  value: number,
  dealerSide: number,
  elapsedMs: number,
) {
  const t = T.MathUtils.clamp(elapsedMs / (index === 0 ? 916 : 976), 0, 1);
  const sign = index === 0 ? -1 : 1;
  const end = faceValues.indexOf(value);
  const turn = (-dealerSide * Math.PI) / 2;
  const spin = (1 - t) ** 2;
  const yaw = sign * (value * 0.178 + spin * 2.7) + turn + 0.1;
  const tumble = new T.Quaternion().setFromAxisAngle(
    axes[index],
    spin * (16.8 + value * 0.91),
  );
  const rotation = new T.Quaternion()
    .setFromAxisAngle(up, yaw)
    .multiply(tumble)
    .multiply(bases[end]);
  const floorNormal = up.clone().applyQuaternion(rotation.clone().invert());
  const separation =
    fillet +
    (side * 0.5 - fillet) *
      (Math.abs(floorNormal.x) +
        Math.abs(floorNormal.y) +
        Math.abs(floorNormal.z));
  const height =
    bounce(t + 0.12, 0.355) +
    bounce(t - 0.235, 0.187) +
    bounce(t - 0.422, 0.101) +
    bounce(t - 0.523, 0.058);
  const center = new T.Vector3(
    sign * (0.69 + 0.49 * (1 - spin)) + 0.27 * Math.sin(value),
    separation + height,
    6.72 * spin - 0.78 + sign * 0.31 + t * 0.036 * value,
  ).applyAxisAngle(up, turn);
  return { center, rotation };
}

export class Dice {
  readonly mesh: T.InstancedMesh<RoundedBoxGeometry, T.ShaderMaterial>;
  private transform = new T.Matrix4();
  constructor(daylight: Daylight) {
    const geo = new RoundedBoxGeometry(side, side, side, 3, fillet);
    const pips = new Float32Array(geo.attributes.position.count);
    for (const g of geo.groups)
      pips.fill(faceValues[g.materialIndex!], g.start, g.start + g.count);
    geo.clearGroups();
    geo.setAttribute("pip", new T.BufferAttribute(pips, 1));
    geo.setAttribute(
      "extent",
      new T.InstancedBufferAttribute(
        new Float32Array(3).fill(side * 0.5),
        3,
        false,
        2,
      ),
    );
    const mat = new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { ...daylight.uniforms },
    });
    this.mesh = new T.InstancedMesh(geo, mat, 2);
    this.mesh.layers.enable(1);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  }
  frame(
    values: readonly number[] | null | undefined,
    dealerSide: number,
    elapsedMs: number,
  ) {
    this.mesh.visible =
      !!values && values.length === 2 && elapsedMs >= 0 && elapsedMs < diceMs;
    if (!this.mesh.visible || !values) return;
    for (let i = 0; i < 2; i++) {
      const { center, rotation } = diePose(i, values[i], dealerSide, elapsedMs);
      this.transform.makeRotationFromQuaternion(rotation).setPosition(center);
      this.mesh.setMatrixAt(i, this.transform);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
