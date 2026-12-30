import * as T from "three";
import { MotionScale } from "./motion-scale";
import type { Hands } from "./hands";
import { frameTable, HandShutter } from "./camera";
import { Daylight, focus } from "./daylight";
import empty from "./art/interior.webp";
import street from "./art/street.webp";
import { apartment } from "./apartment";
import { soleContacts } from "./footwear";
import { makeGuests } from "./guests";
import terrazzo from "./art/terrazzo.webp";

const roomVS = `
varying vec3 ray;
void main(){
  vec4 v=inverse(projectionMatrix)*vec4(position.xy,0.,1.);
  ray=transpose(mat3(viewMatrix))*v.xyz;
  gl_Position=vec4(position.xy,.999999,1.);
}`;

// A finite, camera-projected set. The back wall, seat backs and floor sit at
// different distances. The floor extends underneath and beyond the plate.
const roomFS =
  focus +
  apartment +
  `
uniform sampler2D floorMap;
uniform vec3 occupied;
uniform vec4 contacts[6];
varying vec3 ray;
void main(){
  vec3 r=normalize(ray),o=cameraPosition;
  float floorT=(o.y+17.)/max(-r.y,.00001);
  vec3 ground=o+floorT*r;
  float wallT=(o.z+22.5)/max(.0001,-r.z);
  vec3 wall=o+wallT*r;
  vec2 uv=projectSet(wall);
  vec3 room=outside(wall,r,uv,texture2D(reflectedSet,uv,.74).rgb,.97);
  vec3 floorCol=texture2D(floorMap,ground.xz/51.,1.3).rgb;
  floorCol*=.49+.27*smoothstep(-25.,25.,ground.x)-.28*(1.-smoothstep(5.,16.,length(ground.xz)));
  // Broad furniture shadows and the much shorter occlusion close to a foot.
  vec2 foot=abs(ground.xz)-8.82;
  vec2 chair=abs(ground.xz)-vec2(15.12,0.);
  vec2 back=ground.xz+vec2(0.,15.96);
  float limb=min(length(abs(chair)-vec2(4.15,4.67)),length(abs(back)-vec2(4.67,4.15)));
  float distance=min(limb,length(foot));
  float under=min(length(chair),length(back));
  floorCol*=.26+.74*smoothstep(.0,.8,distance);
  floorCol*=.21+.79*smoothstep(.0,10.,under);
  floorCol*=.45+.55*smoothstep(.0,3.5,distance);
  if(wall.y< -13.4 && under<14.){
    float shoe=64.;
    for(int i=0;i<6;i++){
      if(occupied[i/2]<.5)continue;
      vec2 r=ground.xz-contacts[i].xy;
      vec2 d=contacts[i].zw-contacts[i].xy;
      vec2 delta=r-d*clamp(dot(r,d)/dot(d,d),.0,1.);
      shoe=min(shoe,dot(delta,delta));
    }
    floorCol*=(.23+.77*smoothstep(.64,2.37,shoe))*(.46+.54*smoothstep(.51,12.9,shoe));
  }
  vec3 color=mix(floorCol,room,smoothstep(-18.,-13.4,wall.y));
  gl_FragColor=vec4(pow(max(color,vec3(.0001)),vec3(.4545)),lensDepth(o+min(floorT,wallT)*r));
}`;

const depthCode = `
uniform sampler2D exposure;
uniform vec4 crop;
varying vec2 lens;
float unpackDepth(float a){
  return a>.73?max(.0,(a-.747)/.37):a;
}`;

// All four vertices sample the same point. Use the visible surface (even
// a tilted tile or sleeve), independent of pitch, zoom and pixel ratio.
const lensVS =
  depthCode +
  `
uniform vec2 focusUV[4];
varying vec2 v;
void main(){
  v=uv;
  float rack=-(viewMatrix*vec4(0.,.64,8.62,1.)).z;
  float home=4.5/max(2.,rack+.81);
  vec2 target=vec2(0.);
  ivec2 size=ivec2(vec2(textureSize(exposure,0))*crop.xy+.5);
  for(int i=0;i<4;i++){
    vec2 at=focusUV[i];
    vec2 sampleFocus=vec2(home,0.);
    if(at.x>=0.){
      ivec2 pixel=clamp(ivec2(at*vec2(size)),ivec2(0),size-1);
      float depth=unpackDepth(texelFetch(exposure,pixel,0).a);
      if(depth>.015) sampleFocus=vec2(depth,1.);
    }
    target+=sampleFocus*(.4-.1*float(i));
  }
  lens=vec2(1./target.x,target.y);
  gl_Position=vec4(position.xy,0.,1.);
}`;
const lensFS =
  depthCode +
  `
uniform vec2 px;
uniform vec4 swipe;
uniform float exposureTime;
uniform bool economy;
uniform float noiseSeed;
varying vec2 v;
// Use normalised lens coordinates even at a fractional internal size.
// Clamp taps to the last drawn texel, never the stale strip beyond it.
vec4 sampleLens(vec2 at){
  return texture2D(exposure,min(at*crop.xy,crop.zw));
}
float grain(vec2 p){
  vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  p3+=dot(p3,p3.yxz+33.33+noiseSeed);
  return fract((p3.x+p3.y)*p3.z);
}
void main(){
 vec2 c=v-.5;
 float d2=dot(c,c);
 vec4 center=sampleLens(v);
 float depth=unpackDepth(center.a);
 float ratio=depth*lens.x;
 // Keep the old near-rack tolerance at rest. When aiming, let objects
 // closer than the subject soften just as visibly as the background.
 float nearBlur=min(mix(.31,.72,lens.y),max(0.,ratio-mix(1.06,1.02,lens.y))*1.17);
 float spread=max(nearBlur,1.-ratio-.02*lens.y);
 float coc=min(mix(.66,.76,lens.y),spread*1.08);
 vec2 radius=(mix(.37,.0,lens.y)+3.21*coc)*px;
 // The centre stays at native sampling density. Distant objects lose
 // contrast gradually, without a halo on the sharp edge of a printed tile.
 // Offset two four-ray crosses and give them different radii. A single
 // row of horizontal samples repeats a narrow highlight on both sides
 // of a blurred rim and leaves isolated subpixel hairs at full contrast.
 float openLens=smoothstep(.086,.42,coc);
 float core=mix(3.,economy?1.09:1.64,openLens);
 vec3 col=center.rgb*core;
 float weight=core;
 float marked=center.a;
 // Keep the same focal plane and four/eight texture reads as before.
 vec2 dir=vec2(.90897,.41686);
 if(radius.x>.185*px.x) for(int i=0;i<8;i++){
  if(economy && i>=4)break;
  if(i==4)dir=vec2(.34784,.93755);
  float ring=mix(1.,economy?.849:i<4?.61:1.053,openLens);
  vec4 sampleColor=sampleLens(v+radius*dir*ring);
  dir=vec2(-dir.y,dir.x);
  marked=max(marked,sampleColor.a);
  float w=1.-smoothstep(.0,.35,abs(unpackDepth(sampleColor.a)-depth)*lens.x)*(.8-.254*openLens);
  col+=sampleColor.rgb*w;
  weight+=w;
 }
 col/=weight;
 // Integrate short shutter streaks along the moving hand. An alpha marker
 // keeps the static hand rack and the rest of the view at full resolution.
 // Only integrate the expensive shutter when the lens or the path
 // actually intersects a moving surface. Reuse the lens taps, also
 // probing the swept edges of a sleeve moving across a static tile.
 if(exposureTime>.0 && marked<.73){
   vec2 stepUV=.366*swipe.xy;
   marked=max(sampleLens(v+stepUV).a,sampleLens(v-stepUV).a);
   if(!economy&&marked<.73){
     stepUV*=.41;
     marked=max(sampleLens(v+stepUV).a,sampleLens(v-stepUV).a);
   }
 }
 if(exposureTime>.0 && marked>=.73){
   vec2 d=v-swipe.zw;
   vec2 path=swipe.xy;
   // Forearm rotation is not a camera pan. Velocity falls away from
   // the grip towards the elbow; leave the shirt at the shoulder sharp.
   float fromGrip=length(d*vec2(px.y/px.x,1.));
   path*=1.-.78*smoothstep(.116,.442,fromGrip);
   vec3 scan=vec3(0.);
   float covered=.0;
   float aperture=0.;
   float inside=step(.73,center.a);
   // Distribute each shutter sample across the same pupil as the still
   // exposure. Sampling the raw image along the motion alone removes
   // all depth of field as soon as an object starts to move.
   float jitter=grain(gl_FragCoord.xy);
   vec2 pupil=vec2(.827,.562);
   const mat2 spin=mat2(-.737369,.67549,-.67549,-.737369);
   for(int i=0;i<16;i++){
      if(economy && i>=6)break;
      float f=(float(i)+jitter)/(economy?6.:16.)-.5;
      float ring=fract(.226+float(i)*.57142857);
      vec2 aperturePoint=pupil*sqrt(1.45*ring+.046);
      pupil=spin*pupil;
      vec4 tap=sampleLens(v+path*f+aperturePoint*radius);
      float visible=step(.73,tap.a);
      float w=1.-f*f*.85;
      // A stationary ivory edge behind two moving fingers must not
      // print a bright stripe across them. Weight the foreground for
      // the central exposure, keeping the falloff at its moving edge.
      float surface = visible + (1.-visible)*inside*(.38+.59*smoothstep(.13,.5,abs(f)));
      scan+=mix(col,tap.rgb,surface)*w;
      covered+=visible*w;
      aperture+=w;
   }
   col=mix(col,scan/aperture,min(1.,covered));
 }
 col*=1.-.34*d2;
 float n=grain(gl_FragCoord.xy)+grain(gl_FragCoord.yx+37.)-1.;
 col+=n*.022;
 gl_FragColor=vec4(col,1.);
}`;

export class Optics {
  readonly light: Daylight;
  private buffer: T.WebGLRenderTarget;
  private readonly standardSamples: number;
  private room: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
  private output: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
  private readonly pointer = new T.Vector2(-1, -1);
  private readonly focusUV = Array.from({ length: 4 }, () =>
    this.pointer.clone(),
  );
  private width = 0;
  private height = 0;
  private readonly path = new HandShutter();
  private prevAt = 0;
  private shadowsInvalid = true;
  private sceneTime = 0;
  private readonly motionScale = new MotionScale();
  private guests: ReturnType<typeof makeGuests>;
  private textures: T.Texture[];
  constructor(
    scene: T.Scene,
    loaded: () => void,
    private readonly software = false,
  ) {
    const small = matchMedia("(pointer:coarse)").matches;
    this.light = new Daylight(software ? 384 : small ? 768 : 1024);
    this.standardSamples = software ? 0 : small ? 2 : 4;
    this.buffer = new T.WebGLRenderTarget(1, 1, {
      samples: this.standardSamples,
    });
    const rc = new T.PerspectiveCamera(42, 16 / 9, 0.1, 150);
    frameTable(rc, 1280, 720, 33, 98, 0, 0);
    const reference = new T.Matrix4().multiplyMatrices(
      rc.projectionMatrix,
      rc.matrixWorldInverse,
    );
    const loader = new T.TextureLoader();
    this.textures = [empty, terrazzo, street].map((url) => {
      const t = loader.load(url, loaded);
      t.colorSpace = T.SRGBColorSpace;
      return t;
    });
    this.guests = makeGuests(scene, loaded);
    this.light.uniforms.reflectedSet.value = this.textures[0];
    this.light.uniforms.neighborhood.value = this.textures[2];
    this.light.uniforms.roomProjection.value.copy(reference);
    this.textures[1].wrapS = this.textures[1].wrapT = T.RepeatWrapping;
    const geometry = new T.PlaneGeometry(2, 2);
    this.room = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        uniforms: {
          ...this.light.uniforms,
          floorMap: { value: this.textures[1] },
          occupied: this.guests.uniforms.present,
          contacts: { value: soleContacts() },
        },
        vertexShader: roomVS,
        fragmentShader: roomFS,
        depthWrite: false,
      }),
    );
    this.room.renderOrder = 99;
    this.room.frustumCulled = false;
    scene.add(this.room);
    this.output = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        uniforms: {
          exposure: { value: this.buffer.texture },
          crop: { value: new T.Vector4(1, 1, 1, 1) },
          focusUV: { value: this.focusUV },
          px: { value: new T.Vector2(1, 1) },
          noiseSeed: { value: 0 },
          swipe: { value: new T.Vector4() },
          exposureTime: { value: 0 },
          economy: { value: software },
        },
        vertexShader: lensVS,
        fragmentShader: lensFS,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.output.frustumCulled = false;
  }
  setEconomy(enabled: boolean) {
    this.output.material.uniforms.economy.value = enabled || this.software;
    const samples = enabled ? 0 : this.standardSamples;
    if (this.buffer.samples !== samples) {
      // Changing the MSAA attachment requires a new framebuffer, even
      // when the screen already fits within the smaller pixel budget.
      this.buffer.dispose();
      this.buffer.samples = samples;
    }
  }
  loadGuests(hand: Promise<ArrayBuffer>) {
    return this.guests.load(hand);
  }
  setSkin(skin: T.Texture) {
    this.guests.uniforms.palmColor.value = skin;
  }
  setSeats(left: boolean, far: boolean, right: boolean) {
    this.guests.uniforms.present.value.set(+left, +far, +right);
  }
  shutter(
    camera: T.PerspectiveCamera,
    now: number,
    side: number,
    point: T.Vector3,
    lean: T.Vector4,
    freeze: boolean,
    tile?: T.Vector3,
    landing?: { point: T.Vector3; age: number },
    remaining = Infinity,
  ) {
    this.guests.uniforms.lean.value.copy(lean);
    // On a reduced-motion first visit start after the cup has been set
    // down and the support arm has reached the player's lap. Never leave
    // a frozen drink suspended in the corner of the player's field.
    if (freeze && this.sceneTime === 0) this.sceneTime = 5.63;
    if (!freeze)
      this.sceneTime += Math.max(0, Math.min(65, now - this.prevAt)) * 0.001;
    this.guests.uniforms.tick.value = this.sceneTime;
    const dt = now - this.prevAt;
    const u = this.output.material.uniforms;
    this.guests.rig.update(
      this.sceneTime,
      lean,
      side < 0 || freeze ? undefined : tile,
      freeze ? undefined : landing,
      freeze ? 0 : remaining,
    );
    const subject =
      side >= 0
        ? point
        : this.guests.uniforms.present.value.x > 0.5
          ? this.guests.rig.palm
          : undefined;
    u.exposureTime.value = this.path.track(
      camera,
      side,
      freeze ? undefined : subject,
      dt,
      u.swipe.value,
    )
      ? 1
      : 0;
    this.prevAt = now;
    return this.guests.rig;
  }
  restore() {
    this.shadowsInvalid = true;
    this.prevAt = 0;
  }
  focusAt(x = -1, y = -1) {
    if (this.pointer.x === x && this.pointer.y === y) return false;
    this.pointer.set(x, y);
    return true;
  }
  present(
    renderer: T.WebGLRenderer,
    camera: T.PerspectiveCamera,
    immediate: boolean,
  ) {
    // A short weighted history eases depth changes across tile edges.
    // Once settled there is no animation timer or persistent render loop.
    const points = this.focusUV;
    for (let i = points.length - 1; i >= 0; i--)
      points[i].copy(immediate || i === 0 ? this.pointer : points[i - 1]);
    renderer.render(this.output, camera);
    return points.some((p) => !p.equals(this.pointer));
  }
  render(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    now: number,
    refresh: boolean,
    dynamic: boolean,
    actor: Hands,
    moving = false,
  ) {
    const { width, height } = renderer.domElement;
    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      this.buffer.setSize(width, height);
      const density = renderer.getPixelRatio();
      this.output.material.uniforms.px.value.set(
        density / width,
        density / height,
      );
    }
    const u = this.output.material.uniforms;
    const scale = this.motionScale.step(
      now,
      moving && !this.software && !u.economy.value,
      renderer.getPixelRatio(),
    );
    const w = Math.max(1, Math.round(width * scale)),
      h = Math.max(1, Math.round(height * scale));
    this.buffer.viewport.set(0, 0, w, h);
    this.buffer.scissor.set(0, 0, w, h);
    this.buffer.scissorTest = scale < 1;
    u.crop.value.set(
      w / width,
      h / height,
      (w - 0.5) / width,
      (h - 0.5) / height,
    );
    u.noiseSeed.value = (now * 0.001) % 7;
    renderer.info.autoReset = false;
    renderer.info.reset();
    if (refresh || dynamic || this.shadowsInvalid)
      this.light.render(renderer, scene, camera);
    // One last pass removes a hand or a pair of dice after it leaves the frame.
    this.shadowsInvalid = dynamic;
    renderer.setRenderTarget(this.buffer);
    actor.prepare(renderer, camera);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    return scale < 1;
  }
  dispose() {
    for (const t of this.textures) t.dispose();
    this.guests.dispose();
    this.light.dispose();
    this.buffer.dispose();
    this.room.geometry.dispose();
    this.room.material.dispose();
    this.output.material.dispose();
  }
}
