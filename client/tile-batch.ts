import * as T from "three";
import facesURL from "./art/faces.webp";
import jadeURL from "./art/jade.webp";
import { TILE_KINDS } from "../shared/tile-kinds";

const capacity = 192;
const slots = new Map(TILE_KINDS.map((k, i) => [k, i]));
// One indexed shell, including the lacquer backing. The rings describe the
// profile from the jade reverse to the print face, in actual table units.
function shell() {
  const xyz: number[] = [],
    normals: number[] = [],
    triangles: number[] = [];
  const profile = [
    [-0.24, 0.055, -1, 0],
    [-0.223, 0.016, -0.65, 0.76],
    [-0.184, 0, 0, 1],
    [0.16, 0, 0, 1],
    [0.216, 0.018, 0.65, 0.76],
    [0.24, 0.065, 1, 0],
  ];
  const steps = 3,
    N = 4 * (steps + 1);
  for (const [j, [z, inset, nz, nxy]] of profile.entries()) {
    for (let corner = 0; corner < 4; corner++) {
      const x = corner === 0 || corner === 3 ? 0.33 : -0.33,
        y = corner <= 1 ? 0.48 : -0.48;
      for (let k = 0; k <= steps; k++) {
        const angle = ((corner + k / steps) * Math.PI) / 2,
          c = Math.cos(angle),
          s = Math.sin(angle);
        xyz.push(x + (0.09 - inset) * c, y + (0.09 - inset) * s, z);
        normals.push(nxy * c, nxy * s, nz);
        if (j > 0) {
          const a = (j - 1) * N + corner * (steps + 1) + k,
            b = (j - 1) * N + ((corner * (steps + 1) + k + 1) % N);
          triangles.push(a, b, a + N, b, b + N, a + N);
        }
      }
    }
  }
  const front = N * (profile.length - 1);
  for (let i = 1; i < N - 1; i++)
    triangles.push(0, i + 1, i, front, front + i, front + i + 1);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  g.setIndex(triangles);
  return g;
}
const vertexShader = `
attribute vec2 face;
varying vec2 tile;
varying vec3 p, norm, eye;
void main(){
  p=position; tile=face;
  vec4 w=instanceMatrix*vec4(position,1.);
  norm=mat3(instanceMatrix)*normal;
  eye=cameraPosition-w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const fragmentShader = `
uniform sampler2D prints, lacquer;
varying vec2 tile;
varying vec3 p, norm, eye;
void main(){
  vec3 n=normalize(norm), viewDir=normalize(eye);
  vec3 sun=normalize(vec3(-.45,.88,.56));
  float diffuse=max(dot(n,sun),0.);
  float sheen=pow(max(0.,dot(n,normalize(sun+viewDir))),34.);
  vec2 uv=p.xy/vec2(.84,1.14)+.5;
  vec3 ivory=mix(vec3(.85,.712,.53),vec3(1.,.97,.87),uv.y);
  vec3 col=ivory;
  if(p.z<-.101){
    col=texture2D(lacquer,vec2(1.-uv.x,uv.y)).rgb*1.42+vec3(.003,.014,.018);
    col*=(1.-smoothstep(-.12,-.103,p.z))*.42+.58;
  }else if(p.z>.235 && tile.x>=0.){
    vec2 faceUV=(uv-.5)*1.10+.5;
    vec2 cell=vec2(mod(tile.x,8.),3.-floor(tile.x/8.));
    vec4 ink=texture2D(prints,(cell+clamp(faceUV,.008,.992))/vec2(8.,4.));
    col=mix(col,ink.rgb,ink.a);
  }
  float edge=1.-smoothstep(.001,.059,.24-abs(p.z));
  col*=.44+.57*diffuse+.13*n.y+.11*edge;
  col+=vec3(.58,.48,.29)*sheen;
  col+=pow(1.-max(0.,dot(n,viewDir)),3.)*vec3(.12,.119,.075);
  if(tile.y>0.){
    float line=smoothstep(.40,.49,max(abs(uv.x-.5),abs(uv.y-.5)));
    col=mix(col,vec3(1.,.52,.05),line*.94);
    col+=vec3(.16,.078,.002)*tile.y;
  }
  gl_FragColor=vec4(col,1.);
  #include <colorspace_fragment>
}`;

// Contact patches share a draw. They track footprint, elevation and yaw
// without a second camera pass over all 128 pieces.
const shadowMaterial = () =>
  new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v;void main(){
    vec2 q=abs(v-.5)-vec2(.275,.286);
    float d=length(max(q,0.))+min(max(q.x,q.y),0.);
    gl_FragColor=vec4(.008,.017,.014,.61*(1.-smoothstep(-.06,.21,d)));
  }`,
  });
export class TileBatch {
  private face = new T.InstancedBufferAttribute(
    new Float32Array(capacity * 2),
    2,
  );
  private tiles: T.InstancedMesh<T.BufferGeometry, T.ShaderMaterial>;
  private shadows = new T.InstancedMesh(
    new T.PlaneGeometry(),
    shadowMaterial(),
    capacity,
  );
  private prints: T.Texture;
  private lacquer: T.Texture;
  private hitGeometry = new T.BoxGeometry(0.86, 1.15, 0.48);
  private hitMaterial = new T.MeshBasicMaterial();
  private shadow = new T.Object3D();
  private count = 0;
  private staticCount = 0;
  constructor(scene: T.Scene, ready: () => void) {
    const loader = new T.TextureLoader();
    this.prints = loader.load(facesURL, ready);
    this.lacquer = loader.load(jadeURL, ready);
    for (const t of [this.prints, this.lacquer]) {
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = 4;
    }
    const geo = shell();
    geo.setAttribute("face", this.face);
    this.tiles = new T.InstancedMesh(
      geo,
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          prints: { value: this.prints },
          lacquer: { value: this.lacquer },
        },
      }),
      capacity,
    );
    for (const m of [this.tiles, this.shadows]) {
      m.frustumCulled = false;
      m.count = 0;
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      scene.add(m);
    }
  }
  // The pick proxies never enter the scene or issue a draw call.
  make(kind?: string) {
    const node = new T.Group();
    node.userData.kind = kind;
    node.add(new T.Mesh(this.hitGeometry, this.hitMaterial));
    return node;
  }
  beginStatic() {
    this.count = 0;
  }
  endStatic() {
    this.staticCount = this.count;
  }
  begin() {
    this.count = this.staticCount;
  }
  add(node: T.Object3D, lit = false) {
    const i = this.count++;
    node.updateMatrixWorld();
    this.tiles.setMatrixAt(i, node.matrixWorld);
    this.face.setXY(i, slots.get(node.userData.kind) ?? -1, lit ? 1 : 0);
    const m = node.matrixWorld.elements,
      s = node.scale.x;
    const q = this.shadow;
    q.position.set(m[12] + 0.075 * s, 0.013, m[14] + 0.075 * s);
    q.rotation.set(-Math.PI / 2, -Math.atan2(m[2], m[0]), 0, "YXZ");
    q.scale.set(1.28 * s, Math.abs(m[6]) > 0.35 ? 1.57 * s : 0.91 * s, 1);
    q.updateMatrix();
    this.shadows.setMatrixAt(i, q.matrix);
  }
  flush() {
    for (const m of [this.tiles, this.shadows]) {
      m.count = this.count;
      m.instanceMatrix.needsUpdate = true;
    }
    this.face.needsUpdate = true;
  }
  dispose() {
    for (const m of [this.tiles, this.shadows]) {
      m.geometry.dispose();
      m.material.dispose();
      m.dispose();
    }
    for (const x of [
      this.hitGeometry,
      this.hitMaterial,
      this.prints,
      this.lacquer,
    ])
      x.dispose();
  }
}
