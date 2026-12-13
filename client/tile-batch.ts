import * as T from "three";
import { apartment } from "./apartment";
import resinURL from "./art/resin.webp";
import facesURL from "./art/faces.webp";
import { lighting, type Daylight } from "./daylight";
import { TILE_KINDS } from "../shared/tile-kinds";

const capacity = 192;
const slots = new Map(TILE_KINDS.map((k, i) => [k, i]));
// One indexed shell, including the lacquer backing. The rings describe the
// profile from the jade reverse to the print face, in actual table units.
function shell(shadow = false) {
  const xyz: number[] = [],
    normals: number[] = [],
    triangles: number[] = [];
  const rings = [
    [-0.24, 0.057, -1, 0],
    [-0.235, 0.029, -0.88, 0.48],
    [-0.218, 0.011, -0.57, 0.82],
    [-0.184, 0, 0, 1],
    [0.18, 0, 0, 1],
    [0.216, 0.01, 0.57, 0.82],
    [0.234, 0.03, 0.88, 0.48],
    [0.24, 0.065, 1, 0],
  ];
  // Both height fields resolve sub-pixel curvature through filtering.
  // Keep the four support planes and the rounded silhouette, skipping
  // just the two intermediate lip rings close to the print and back.
  const profile = shadow ? rings.filter((_, i) => i !== 1 && i !== 6) : rings;
  const steps = shadow ? 2 : 3,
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
attribute vec3 face;
attribute vec2 transition;
varying vec3 tile,p,norm,w,across,along;
varying float stacked;
varying vec4 finish;
varying vec2 tool;
float variation(vec2 m){
  vec3 h=fract(m.xyx*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.x+h.y)*h.z);
}
vec4 coat(float seed){
  return vec4(variation(vec2(seed,10.3)),variation(vec2(11.2,seed)),
              variation(vec2(seed,44.1)),variation(vec2(3.2,seed)));
}
vec2 moulding(float seed){
  return vec2(variation(vec2(seed,65.3)),variation(vec2(42.2,seed)));
}
void main(){
  // Vary the radius at the moulded lip, keeping the outer footprint
  // and the two planes of support identical for every instance.
  p=position;
  // Blend the material properties instead of hashing interpolated
  // seeds, which would give the moving piece a new finish every frame.
  finish=coat(face.z);
  tool=moulding(face.z);
  float polish=fract(face.z*42.162);
  tile=face;
  if(transition.y<1.){
     float original=transition.x;
     finish=mix(coat(original),finish,transition.y);
     tool=mix(moulding(original),tool,transition.y);
     polish=mix(fract(original*42.162),polish,transition.y);
     tile.z=mix(original,face.z,transition.y);
  }
  float localWear=.14*(tool.x-.5)*normal.x+.13*(tool.y-.5)*normal.y;
  float change=.046*(polish-.5+localWear);
  vec3 local=position;
  local.xy-=sign(position.xy)*abs(normal.z)*change;
  local.z-=sign(position.z)*(1.-abs(normal.z))*change;
  across=instanceMatrix[0].xyz;along=instanceMatrix[1].xyz;
  stacked=step(.999,abs(instanceMatrix[2].y))*(1.-step(.0006,abs(instanceMatrix[3].y-.72)));
  vec4 pt=instanceMatrix*vec4(local,1.);
  w=pt.xyz;
  norm=mat3(instanceMatrix)*vec3(normal.xy,normal.z*(.79+.42*polish));
  gl_Position=projectionMatrix*viewMatrix*pt;
}`;
const fragmentShader =
  lighting +
  apartment +
  `
uniform sampler2D prints,resin;
uniform vec3 fingers[10];
uniform bool grasping;
// A vertical face can touch the thumb while remaining fully visible
// from above. Supplement the skylight map with five moving capsules.
vec2 padShadow(vec3 w,vec3 n) {
  float ambient=1.,sun=1.;
  vec3 light=incoming(w);
  for(int i=0;i<5;i++){
    vec3 a=fingers[2*i],axis=fingers[2*i+1]-a;
    float along=clamp(dot(w-a,axis)/max(.00001,dot(axis,axis)),0.,1.);
    vec3 d=a+along*axis-w;
    float radius=(i==4?.203:i==3?.131:.168)*(1.-.128*along);
    float d2=max(.00001,dot(d,d));
    float len=sqrt(d2);
    vec3 dir=d/len;
    float facing=smoothstep(-.37,.82,dot(dir,n));
    float cover=min(1.,radius*radius/d2);
    float proximity=(1.-smoothstep(.0,.136,len-radius))*facing;
    ambient*=1.-min(.89,cover*.71*facing+.37*proximity);
    sun*=1.-min(.96,(cover+.43*proximity)*smoothstep(-.09,.65,dot(dir,light))*facing);
  }
  return vec2(ambient,sun);
}
vec3 windowReflection(vec3 w,vec3 n,vec3 v,float rough){
  vec3 r=reflect(-v,n);
  if(r.z>-.26)return vec3(0.);
  vec3 point=w+r*((-22.5-w.z)/r.z);
  vec2 hit=projectSet(point);
  // Integrate a finite cone of directions. On satin plastic a reflection
  // of the casement is much broader than a reflection in clear glass.
  float lod=2.6+rough*7.5;
  vec3 mirror=textureLod(reflectedSet,hit,lod).rgb;
  vec3 glass=outside(point,r,hit,mirror,lod);
  vec3 broad=textureLod(reflectedSet,hit,lod+1.24).rgb;
  glass=mix(glass,broad,smoothstep(.16,.51,rough));
  float visible=smoothstep(.04,.15,min(min(hit.x,hit.y),min(1.-hit.x,1.-hit.y)));
  return glass*sqrt(glass)*visible*smoothstep(.26,.57,-r.z);
}
varying vec3 tile,p,norm,w,across,along;
varying float stacked;
varying vec4 finish;
varying vec2 tool;
float flecks(vec2 m) {
  vec3 h=fract(m.xyx*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.x+h.y)*h.z);
}
void main(){
  vec3 n=normalize(norm),v=normalize(cameraPosition-w);
  float ao=ambientExposure(w,n),shadow=directExposure(w,n);
  if(grasping&&distance(w,fingers[1])<4.46) {
     vec2 attenuation=padShadow(w,n);
     ao*=attenuation.x;shadow*=attenuation.y;
  }
  vec2 uv=p.xy/vec2(.84,1.14)+.5;
  float seed=tile.z;
  vec2 coord=p.xy+vec2(p.z,p.z*.55)+seed;
  float dust=flecks(floor(coord*150.));
  float wear=flecks(floor(coord*vec2(11.,550.)));
  float green=1.-smoothstep(-.156,-.144,p.z);
  // Manufacturing variation, anisotropic abrasion and handling marks.
  // Work in each tile's basis so a highlight follows the object in flight.
  float batch=finish.x;
  float polish=finish.y;
  float glaze=finish.z;
  vec2 radial=p.xy/vec2(.42,.57);
  float edge=pow(max(abs(radial.x),abs(radial.y)),4.);
  float smear=length((radial+vec2(seed-.51,batch-.54))*vec2(1.22,1.72));
  float oil=1.-smoothstep(.22,.78,smear);
  float stain=oil*(.5+.23*dust+.17*sin(130.*smear));
  float coated=smoothstep(.226,.24,abs(p.z));
  float amber=finish.w;
  float taper=tool.x;
  float offset=tool.y;
  vec2 mould=mat2(batch-.53,polish-.51,glaze-.58,taper-.43)*radial;
  vec2 slope=(vec2(batch,polish)-.5)*.063;
  slope+=mould*(.011+.023*offset);
  slope+=vec2(sin(p.y*7.+seed*14.),sin(p.x*9.+batch*20.))*.004;
  slope+=vec2(dust-.5,wear-.5)*.005;
  n=normalize(n+(across*slope.x+along*slope.y)*coated*mix(.46,1.,green));
  // Resin yellows more along handled sides and sun-exposed corners.
  float age=amber*.493+seed*.24+.214*edge+.16*stain;
  vec3 bone=vec3(.95,.906,.81)-vec3(.085,.158,.253)*age;
  bone*=.913+.146*offset;
  // A few dull edges break up the long row of grazing reflections.
  float lipWear=smoothstep(.48,.99,abs(dot(n,along)))*(.2+.8*polish);
  float bevel=1.-smoothstep(.0,.043,abs(abs(p.z)-.215));
  bone*=1.+lipWear*(.16*glaze-.107)-bevel*(.136*wear+.068*stain);
  float thumbwear=1.-smoothstep(.0,.074,abs(p.z-.151));
  bone*=1.-.056*thumbwear*oil;
  // A small area of the same pressed resin sheet per visible slot.
  // Swirls lie beneath the polish. Fine scuffs have a separate roughness.
  vec2 materialUV=.22+.56*vec2(batch,offset)+(.27+.113*polish)*p.xy;
  vec3 melamine=texture2D(resin,materialUV,-.33).rgb;
  float cloud=clamp((melamine.g-.092)*7.,-.49,.81);
  vec3 back=vec3(.011,.081,.055)*(.76+.45*glaze+.075*taper);
  back+=vec3(.012,.085,.083)*cloud+vec3(.002,.004,.003)*edge;
  back+=.19*melamine*vec3(1.6,.9,1.14);
  // Polish wears unevenly on the corners. The seed is derived only
  // from a visible slot while a tile is concealed.
  float fade=smoothstep(.21,.98,glaze)*smoothstep(.33,.94,edge);
  float rubbed=smoothstep(.35,.94,edge)*(.41+.34*dust+.25*wear);
  back*=.924+.178*offset;
  back+=vec3(.029,.036,.025)*fade*oil+.028*vec3(.99,.92,.69)*rubbed*polish;
  vec3 col=mix(bone,back,green);
  // Wear on the crown changes the angle over each polished top edge.
  // Resolve this in local coordinates so the reflected mullions stay
  // in the room as the player turns the camera or moves a tile.
  float crown=smoothstep(.69,.99,abs(dot(n,along)));
  vec3 acrossFace=normalize(cross(across,along));
  float scuff=.29+1.31*glaze;
  float bow=p.x*(.141+.142*taper)+.141*(batch-.58)+.017*sin(p.x*17.+12.*polish);
  float form=p.z*(.12+.16*offset)+.137*(polish-.52)+.034*cos(p.x*8.+13.*glaze);
  // Repeated thumb contact buffs a small patch at one end of the
  // top rail. The rubbed strip interrupts the grazing highlight,
  // including on the rounded corners. Its location follows the tile.
  float track=length(vec2(p.x-.56*(batch-.5),p.z-.18*(taper-.5))*vec2(3.6,6.1));
  float burnish=(1.-smoothstep(.21,1.1,track))*(.23+.77*polish)*crown;
  float scratch=sin((p.x+glaze)*17.83+2.17*p.z+offset);
  n=normalize(n+crown*(across*(bow*1.28+.041*scratch)+acrossFace*(form*1.43+.093*(offset-.5)*scratch)));
  float rough=.226+glaze*.177+.115*green+(wear-.5)*.041+stain*.119+green*(cloud*.117-.063*edge);
  rough+=.098*lipWear+.083*bevel*dust+.121*scuff*crown-.156*burnish;
  // The corners that are rubbed by the thumb polish unevenly.
  // In grazing light a worn corner loses the long strip of white
  // specular reflection, but the support plane remains unchanged.
  float rim=bevel*smoothstep(.26,.92,abs(dot(n,along)));
  float handling=clamp(.43*amber+.51*polish+.31*p.x+.123*oil,.0,1.);
  float buff=handling*(.36+.64*smoothstep(-.37,.39,p.x*(2.*offset-1.)+.71*glaze-.31));
  n=normalize(n+rim*(.257*(buff-.27)*acrossFace+.124*(amber-.5)*across));
  rough+=rim*(.197*buff-.034*polish);
  float recess=0.;
  // Seat-space gradients are independent of pixel size and viewing angle.
  // Opposite walls of the same groove catch the window and felt differently.
  vec2 stepXY=vec2(.0087,.0064);
  if(p.z>.228 && tile.x>=0.){
    vec2 cell=vec2(mod(tile.x,8.),3.-floor(tile.x/8.));
    float drift=(offset-.5)*.034;
    vec2 die=mat2(1.,drift,-drift,1.)*(uv-.5);
    vec2 faceUV=clamp(die*(1.084+.025*taper)+.5+(vec2(seed,glaze)-.5)*.014,.01,.99);
    vec2 scale=vec2(.125,.25);
    vec2 atlas=(cell+faceUV)*scale;
    vec4 ink=texture2D(prints,atlas);
    vec2 tx=vec2(stepXY.x*scale.x,0.);
    vec2 ty=vec2(0.,stepXY.y*scale.y);
    vec2 g=vec2(texture2D(prints,atlas+tx).a-texture2D(prints,atlas-tx).a,
                texture2D(prints,atlas+ty).a-texture2D(prints,atlas-ty).a);
    recess=min(1.,length(g));
    n=normalize(n+(across*g.x+along*g.y)*.84);
    vec3 stamp=ink.rgb*(.74+.19*batch)+vec3(.006,.005,.003);
    stamp=mix(stamp,bone,(.013+.049*age)*smoothstep(.63,.998,wear));
    col=mix(col,stamp,ink.a);
    col*=1.-.21*recess-.048*ink.a;
    rough+=.238*ink.a-.114*recess;
  }
  float join=1.-smoothstep(.0,.015,abs(p.z+.15));
  col*=1.-.24*join;
  col*=.988+.024*dust;
  // A tilted foot exposes the felt on one side. Draw the reflected
  // green light over a shorter distance on that side of the bevel.
  float reach=.112+.19*offset+.169*stain+.078*(batch-.51)*radial.x;
  float base=1.-smoothstep(.005,reach,w.y);
  vec3 diffuse=col*illumination(w,n,ao,shadow);
  // Light reflected by the felt darkens the ivory toe and tints the
  // translucent lower band. Keep it legible against the contact shadow.
  diffuse=mix(diffuse,diffuse*vec3(.67,.77,.68)*(.861+.336*batch),base);
  diffuse+=green*vec3(.004,.011,.008)*(.84+.15*n.y)*(.35+.65*smoothstep(0.,.052,w.y));
  float seam=stacked*(1.-smoothstep(.482,.581,w.y));
  diffuse*=1.-.46*seam;
  diffuse+=green*vec3(.006,.032,.018)*(1.-smoothstep(.0,.029,abs(p.z+.167)));

  vec3 spec=lacquer(w,n,v,rough,ao,shadow);
  // Clear-coated jade, fine abrasion along the long axis.
  spec*=.71+.22*wear+.12*dust+.78*(polish-.5);
  float highlight=1.-smoothstep(.029,.082,abs(p.z-.169));
  spec+=.091*highlight*reflection(w,n,v,rough)*(.187+.87*offset)*(.3+.7*shadow)*ao;
  if(green>.8&&coated>.0){
     vec3 image=windowReflection(w,n,v,rough);
     float visibility=sqrt(ao)*(.23+.77*shadow);
     float edgeReflection=pow(1.-max(.0,dot(n,v)),4.);
     float film=.077+.185*polish+.191*edgeReflection+.059*offset;
     spec*=.12+.192*glaze+.132*oil;
     spec+=image*visibility*film*(1.-rough*.84)*coated;
  }
  spec*=(1.-.71*buff*rim)*(1.+.544*burnish-.44*glaze*crown);
  diffuse*=1.-.19*handling*rim-.079*glaze*crown+.029*burnish;
  vec3 total=diffuse+spec*(1.+.44*recess);
  total+=max(.0,tile.y)*vec3(.046,.032,.011);
  gl_FragColor=photograph(total,w);
  if(tile.y<-.5)gl_FragColor.a=movingFocus(w);
  if(tile.y>1.5) {
    float edge=max(abs(p.x)-.42,abs(p.y)-.57);
    gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(1.,.72,.19),smoothstep(-.089,-.051,edge));
  }
}`;
export class TileBatch {
  private face = new T.InstancedBufferAttribute(
    new Float32Array(capacity * 3),
    3,
  );
  private transition = new T.InstancedBufferAttribute(
    new Float32Array(capacity * 2),
    2,
  ).setUsage(T.DynamicDrawUsage);
  private tiles: T.InstancedMesh<T.BufferGeometry, T.ShaderMaterial>;
  private caster: T.InstancedMesh<T.BufferGeometry, T.ShaderMaterial>;
  private prints: T.Texture;
  private resin: T.Texture;
  private hitGeometry = new T.BoxGeometry(0.86, 1.15, 0.48);
  private hitMaterial = new T.MeshBasicMaterial();
  private count = 0;
  private staticCount = 0;
  private matricesChanged = true;
  private facesChanged = true;
  constructor(scene: T.Scene, ready: () => void, light: Daylight) {
    const loader = new T.TextureLoader();
    this.prints = loader.load(facesURL, ready);
    this.resin = loader.load(resinURL, ready);
    this.resin.colorSpace = T.SRGBColorSpace;
    this.prints.colorSpace = T.SRGBColorSpace;
    this.prints.anisotropy = 4;
    const geo = shell();
    geo.setAttribute("face", this.face);
    geo.setAttribute("transition", this.transition);
    const proxy = shell(true);
    proxy.setAttribute(
      "extent",
      new T.InstancedBufferAttribute(
        new Float32Array([0.42, 0.57, 0.24]),
        3,
        false,
        capacity,
      ),
    );
    this.tiles = new T.InstancedMesh(
      geo,
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          prints: { value: this.prints },
          resin: { value: this.resin },
          ...light.uniforms,
        },
      }),
      capacity,
    );
    // Two render layers share one upload of the instance matrices.
    // The lit layer keeps the full profile. Daylight supplies the shader
    // when rendering just layer 1 into the two height fields.
    this.caster = new T.InstancedMesh(proxy, this.tiles.material, capacity);
    this.caster.instanceMatrix = this.tiles.instanceMatrix;
    this.caster.layers.set(1);
    this.caster.count = 0;
    this.caster.frustumCulled = false;
    this.tiles.frustumCulled = false;
    this.tiles.count = 0;
    this.tiles.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.face.setUsage(T.DynamicDrawUsage);
    scene.add(this.tiles, this.caster);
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
  add(node: T.Object3D, lit: boolean | "winner" = false) {
    const i = this.count++;
    node.updateMatrixWorld();
    // Compare at upload precision. A camera-only change does not dirty
    // transforms, texture cells or either of the world-space shadow maps.
    const local = node.matrixWorld.elements;
    const packed = this.tiles.instanceMatrix.array;
    const offset = i * 16;
    for (let j = 0; j < 16; j++) {
      if (packed[offset + j] !== Math.fround(local[j])) {
        this.tiles.setMatrixAt(i, node.matrixWorld);
        this.matricesChanged = true;
        break;
      }
    }
    const kind = slots.get(node.userData.kind) ?? -1;
    const light = node.userData.travel
      ? -1
      : lit === "winner"
        ? 2
        : lit
          ? 1
          : 0;
    const patina = Math.fround(node.userData.patina ?? 0.5);
    const before = Math.fround(node.userData.before ?? patina);
    const blend = Math.fround(node.userData.transition ?? 1);
    if (
      this.transition.array[i * 2] !== before ||
      this.transition.array[i * 2 + 1] !== blend
    ) {
      this.transition.setXY(i, before, blend);
      this.facesChanged = true;
    }
    const dst = this.face.array;
    if (
      dst[i * 3] !== kind ||
      dst[i * 3 + 1] !== light ||
      dst[i * 3 + 2] !== patina
    ) {
      this.face.setXYZ(i, kind, light, patina);
      this.facesChanged = true;
    }
  }
  flush() {
    const shadows = this.tiles.count !== this.count || this.matricesChanged;
    this.tiles.count = this.caster.count = this.count;
    if (this.matricesChanged) this.tiles.instanceMatrix.needsUpdate = true;
    if (this.facesChanged)
      this.face.needsUpdate = this.transition.needsUpdate = true;
    this.matricesChanged = this.facesChanged = false;
    return shadows;
  }
  dispose() {
    this.caster.geometry.dispose();
    this.caster.dispose();
    this.tiles.geometry.dispose();
    this.tiles.material.dispose();
    this.tiles.dispose();
    this.hitGeometry.dispose();
    this.hitMaterial.dispose();
    this.prints.dispose();
    this.resin.dispose();
  }
}
