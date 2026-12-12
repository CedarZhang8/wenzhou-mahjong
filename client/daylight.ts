import * as T from "three";

// Two orthographic height fields. The second is sheared along the skylight
// direction, so its texels correspond to points where rays hit the baize.
// Each RGBA texel holds height and coverage for two classes of surfaces.
// Filter the table and the moving arm separately so a high sleeve crossing
// a low tile cannot average into the shape of a new edge on the tile.
const shadowVertex = `
uniform vec2 shift;
varying float altitude,gap;
#ifdef USE_INSTANCING
attribute vec3 extent;
#endif
void main(){
 vec4 pt=vec4(position,1.);
 #ifdef USE_INSTANCING
 pt=instanceMatrix*pt;
 // Support of a rounded box along world up. A die can be above
 // the cloth even while its lowest corner is under its centre.
 vec3 vertical=abs(vec3(instanceMatrix[0].y,instanceMatrix[1].y,instanceMatrix[2].y));
 float r=extent.x<.34?.081:.058;
 gap=max(.0,instanceMatrix[3].y-dot(vertical,extent-vec3(r))-r);
 // A settled two-storey wall has a supporting tile all the way to
 // the cloth. Its upper surface must not erase that tile's shadow.
 if(extent.x>.40&&vertical.z>.999&&abs(instanceMatrix[3].y-.72)<.0005)gap=0.;
 #else
 gap=1.;
 #endif
 pt=modelMatrix*pt;
 altitude=pt.y;
 gl_Position=vec4((pt.xz-pt.y*shift)/12.,.86-pt.y*.16,1.);
}`;
const shadowFrag = `
varying float altitude,gap;
void main(){
  float air=smoothstep(.047,.25,gap);
  gl_FragColor=vec4((1.-air)*clamp(altitude/2.,0.,1.),1.-air,
                    air*clamp(altitude/8.,0.,1.),air);
}`;

export class Daylight {
  private direction = new T.Vector2(0.72, -0.9);
  private contact: T.WebGLRenderTarget;
  private window: T.WebGLRenderTarget;
  private material = new T.ShaderMaterial({
    vertexShader: shadowVertex,
    fragmentShader: shadowFrag,
    // Each channel pair has its own upper envelope. A single depth
    // buffer would let a passing palm erase the contact underneath it.
    depthTest: false,
    depthWrite: false,
    blending: T.CustomBlending,
    blendEquation: T.MaxEquation,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    side: T.DoubleSide,
    uniforms: { shift: { value: new T.Vector2() } },
  });
  readonly uniforms;
  constructor(size: number) {
    const make = () =>
      new T.WebGLRenderTarget(size, size, {
        generateMipmaps: true,
        minFilter: T.LinearMipmapLinearFilter,
        magFilter: T.LinearFilter,
      });
    this.contact = make();
    this.window = make();
    this.uniforms = {
      fingers: { value: Array.from({ length: 10 }, () => new T.Vector3()) },
      grasping: { value: false },
      overhead: { value: this.contact.texture },
      penumbra: { value: this.window.texture },
      keyDir: { value: this.direction },
      neighborhood: { value: null as T.Texture | null },
      reflectedSet: { value: null as T.Texture | null },
      roomProjection: { value: new T.Matrix4() },
      level: { value: Math.log2(size / 1024) },
    };
  }
  render(r: T.WebGLRenderer, s: T.Scene, c: T.PerspectiveCamera) {
    const mask = c.layers.mask;
    c.layers.set(1);
    s.overrideMaterial = this.material;
    const shift = this.material.uniforms.shift.value;
    shift.set(0, 0);
    r.setRenderTarget(this.contact);
    r.render(s, c);
    shift.copy(this.direction);
    r.setRenderTarget(this.window);
    r.render(s, c);
    s.overrideMaterial = null;
    c.layers.mask = mask;
  }
  dispose() {
    this.material.dispose();
    this.contact.dispose();
    this.window.dispose();
  }
}

// All opaque surfaces use the same thin-lens approximation. A marker in
// the upper quarter of the alpha range identifies objects moving in exposure.
export const focus = `
float defocus(vec3 p){
  float depth=max(1.,-(viewMatrix*vec4(p,1.)).z);
  float rack=-(viewMatrix*vec4(0.,.64,8.62,1.)).z;
  float focal=max(2.,rack+.81);
  float foreground=min(.31,max(0.,focal/depth-1.06)*1.17);
  float spread=max(foreground,1.-focal/depth);
  return .015+min(.66,spread*1.08);
}
float movingFocus(vec3 p){
  return .747+.37*defocus(p);
}`;

export const lighting =
  focus +
  `
uniform sampler2D overhead,penumbra;
uniform vec2 keyDir;
uniform float level;

float sat(float x){return clamp(x,0.,1.);}
float sq(float x){return x*x;}
float luma(vec3 v){return dot(v,vec3(.2126,.7152,.0722));}
// Window light across the room. Position and normal are in world coordinates.
vec3 incoming(vec3 at){return normalize(vec3(13.,17.,-16.)-at);}
float access(vec3 at){
 vec2 p=at.xz;
 float fromWindow=sat(.54+.030*p.x-.03*p.y);
 float reveal=smoothstep(-11.,8.,p.x-p.y*.49);
 float shade=smoothstep(2.,8.,p.y+.18*p.x);
 return .40+.40*fromWindow+.36*reveal-.16*shade;
}
float occluders(sampler2D field, vec2 uv, float y, float lod){
 vec4 m=textureLod(field,uv,lod+level);
 // Recover both conditional heights from the same filtered sample.
 vec2 h=m.rb*vec2(2.,8.)/max(m.ga,vec2(.0001));
 vec2 depth=max(vec2(.0),h-y);
 vec2 blocked=smoothstep(vec2(.012),vec2(.16+lod*.012),depth)*m.ga;
 float margin=.5-max(abs(uv.x-.5),abs(uv.y-.5));
 // A raised forearm occludes a smaller part of the sky. Suppress the
 // narrow lobes as the distance from the receiver grows.
 float width=mix(.679,.11,smoothstep(1.3,5.2,lod));
 float suspended=1.-width*smoothstep(.207,.96,depth.y);
 float unionCoverage=blocked.x+(1.-blocked.x)*blocked.y*suspended;
 return unionCoverage*smoothstep(.0,.04,margin);
}
float ambientExposure(vec3 w,vec3 n){
 vec2 a=w.xz/24.+.5;
 float near=occluders(overhead,a+n.xz*.003,w.y,1.65);
 float mid=occluders(overhead,a+n.xz*.008,w.y,3.45);
 float far=occluders(overhead,a+n.xz*.022,w.y,5.05);
 return clamp(1.-.46*near-.31*mid-.19*far,.19,1.);
}
float directExposure(vec3 w,vec3 n){
 vec2 a=(w.xz-keyDir*w.y)/24.+.5;
 float y=w.y+.015;
 float close=occluders(penumbra,a,y,1.75);
 float medium=occluders(penumbra,a,y,3.66);
 float broad=occluders(penumbra,a,y,4.86);
 return 1.-.12*close-.46*medium-.36*broad;
}
// Linear daylight, warm plaster bounce and green bleed onto low edges.
vec3 illumination(vec3 w,vec3 n,float ao,float shadow){
 vec3 k=incoming(w);
 float fromWindow=access(w);
 float nl=dot(n,k);
 float hemisphere=n.y*.5+.5;
 vec3 ambient=mix(vec3(.112,.14,.095),vec3(.44,.385,.315),hemisphere);
 ambient+=vec3(.045,.032,.023)*n.z;
 vec3 direct=vec3(.79,.86,.96)*sat((nl+.19)/1.19);
 return ambient*ao*(.79+.28*fromWindow)+direct*fromWindow*shadow;
}
// The luminous window is a finite rectangle in the room, not a point
// highlight glued to the camera. Mullions become softer with roughness.
vec3 reflection(vec3 w,vec3 n,vec3 v,float roughness){
 vec3 r=reflect(-v,n);
 float width=.12+roughness*roughness*13.;
 vec3 p=w+r*((20.+w.z)/max(.025,-r.z));
 vec2 box=abs(p.xy-vec2(9.8,10.))-vec2(12.,9.);
 float pane=(1.-smoothstep(-width,width,max(box.x,box.y)))*smoothstep(.08,.29,-r.z);
 float frame=abs(mod(p.x+1.6,7.6)-3.8);
 float bar=1.-(1.-smoothstep(.02,.18+width,frame))*.8/(1.+width);
 float sky=.74+.42*smoothstep(2.,13.,p.y);
 float edges=(.32+max(0.,r.y)*.7);
 vec3 bounce=vec3(.154,.128,.102)*edges;
 bounce+=vec3(.36,.41,.47)*max(0.,dot(r,normalize(vec3(1.,.75,-.6))));
 float soften=max(0.,1.-roughness*.91);
 return bounce+vec3(3.9,4.37,5.01)*pane*bar*sky*soften;
}
vec3 lacquer(vec3 w,vec3 n,vec3 v,float roughness,float ao,float shadow){
 float grazing=pow(1.-max(0.,dot(n,v)),5.);
 float fresnel=mix(.041,.72,grazing);
 return reflection(w,n,v,roughness)*fresnel*(.28+.72*shadow)*sqrt(ao);
}
// Sensor response with a soft roll-off in the bright window reflections.
// Alpha stores the circle of confusion, in CSS pixels divided by four.
vec4 photograph(vec3 linear,vec3 pos){
 vec3 x=max(vec3(.0005),linear*vec3(1.08,1.02,.93));
 x=mix(x,x/(x+.21),smoothstep(vec3(.55),vec3(1.18),x));
 vec3 rgb=pow(x,vec3(.4545));
 return vec4(rgb,defocus(pos));
}
`;
