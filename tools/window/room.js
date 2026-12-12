import * as THREE from "three";
import { Condensation, Outside } from "./weather.js";

// This set is rendered offline so a phone can show it in its video
// decoder without a persistent GL context, timer or simulation thread.
const vertexShader = `varying vec2 at;
void main(){at=uv;gl_Position=vec4(position,1.);}`;
const fragmentShader = `
varying vec2 at;
uniform sampler2D setPhoto,water,otherWater,foliage;
uniform float time,phase,fade;
uniform vec3 observer,angles;
const vec2 size=vec2(1672.,940.);
const float f=1332.;
float noise(vec2 a){
 vec3 p=fract(a.xyx*vec3(.1031,.1030,.0973));
 p+=dot(p,p.yzx+33.33);
 return fract((p.x+p.y)*p.z);
}
float smoothNoise(vec2 x){
 vec2 q=floor(x),t=fract(x);
 t=t*t*(3.-2.*t);
 return mix(mix(noise(q),noise(q+vec2(1.,0.)),t.x),mix(noise(q+vec2(0.,1.)),noise(q+vec2(1.)),t.x),t.y);
}
float turbulence(vec2 q){
 mat2 r=mat2(.872,.49,-.49,.872);
 float v=.53*smoothNoise(q);
 q=r*q*2.19+13.1;
 v+=.26*smoothNoise(q);
 q=r*q*2.11+117.;
 v+=.135*smoothNoise(q);
 q=r*q*2.02;
 v+=.075*smoothNoise(q);
 return v;
}
vec2 photoUV(vec2 p){return vec2(p.x/size.x,1.-p.y/size.y);}
vec2 projected(vec3 world){return world.xy*(f/world.z)+size*.5;}
vec3 clouds(vec3 scene,vec2 p){
 if(p.x<1380.||p.y<154.||p.y>462.)return scene;
 float mixTime=phase*6.28318;
 float d=460.-p.y;
 vec2 q=vec2((p.x-1532.)*.021,d*.013);

 float dispersion=.0;
 // Scattered light through a warm, rising volume just above the tea.
 for(int i=0;i<6;i++){
   float z=float(i)/6.-.5;
   vec2 off=vec2(z*.97,-time*1.22);
   off.x+=.15*sin(7.*mixTime);
   vec2 curl=vec2(turbulence(q+off),turbulence(q+off+53.23))-.5;
   float displacement=sin(d*.025+mixTime*3.)*.44+d*.002;
   float u=(q.x-displacement-(curl.x*1.42)+z*.36);
   float density=smoothstep(.34,.84,turbulence(q*2.4+off*1.37+curl*2.2));
   dispersion+=density*exp(-u*u*(2.9-.53*q.y)-z*z*8.);
 }
 float tail=smoothstep(0.,.05,phase)*(1.-smoothstep(.94,1.,phase))*smoothstep(0.,25.,d)*(1.-smoothstep(24.,199.,d));
 return scene+vec3(.038,.039,.041)*dispersion*tail;
}
float cap(vec2 uv){
 return mix(texture2D(water,uv).a,texture2D(otherWater,uv).a,fade);
}
vec3 throughGlass(vec2 p,vec3 base,vec3 ray){
 // The glass, tree and opposite block have independent intersections.
 // Use window coordinates only for condensation and the aperture.
 vec2 tree=projected(observer+ray*((10.6-observer.z)/ray.z));
 vec2 facade=projected(observer+ray*((31.8-observer.z)/ray.z));
 vec2 skyline=projected(observer+ray*((93.-observer.z)/ray.z));
 vec2 street=mix(skyline,facade,smoothstep(1260.,1304.,facade.x));
 vec3 beyond=texture2D(setPhoto,photoUV(street)).rgb;

 const vec2 sheet=vec2(780.,368.);
 vec2 u=vec2((p.x-900.)/780.,1.-p.y/368.);
 vec4 branch=texture2D(foliage,u+(tree-p)*vec2(1.,-1.)/sheet,.91);
 float visible=smoothstep(1195.,1203.,p.x)*(1.-smoothstep(350.,360.,p.y));
 vec3 canopy=mix(branch.rgb,vec3(.82,.87,.88),.27);
 vec3 col=mix(beyond,canopy,branch.a*visible);
 vec2 delta=.65/sheet;
 float h=cap(u);
 vec2 deriv=vec2(cap(u+vec2(delta.x,0.))-cap(u-vec2(delta.x,0.)),
                 cap(u+vec2(0.,delta.y))-cap(u-vec2(0.,delta.y)));
 vec3 N=normalize(vec3(-deriv*1.21,1.));
 vec3 v=normalize(vec3((p-.5*size)/f,1.));
 vec3 bent=refract(vec3(v.xy,-v.z),N,1./1.333);
 vec2 offset=(bent.xy-v.xy)*156.;
 vec3 behind=texture2D(setPhoto,clamp(photoUV(street-offset),vec2(.721,.635),vec2(.999,1.)),1.5).rgb;
 vec3 reflected=reflect(-v,N);
 float sky=smoothstep(-.77,.63,-reflected.y);
 float fresnel=.024+.66*pow(1.-max(0.,dot(N,v)),3.);
 vec3 wet=mix(behind*.83,vec3(1.32,1.36,1.39)*sky,fresnel);
 wet+=vec3(.51)*smoothstep(.72,.92,sky)*abs(N.y);
 float edge=1.-smoothstep(.07,.47,h);
 wet+=vec3(.34,.36,.38)*edge;
 col=mix(col,wet,.62*smoothstep(.01,.23,h));
 float inside=visible;
 if(p.y<47.&&p.x<1214.)inside=.0;
 if(p.x<1147.&&p.x>916.&&p.y<353.){
   inside=smoothstep(.28,.56,base.b)*(1.-smoothstep(.015,.105,base.g-base.b))*smoothstep(910.,925.,p.x)*(1.-smoothstep(1141.,1147.,p.x));
   if(abs(p.x-1024.)<12.)inside=.0;
 }
 return mix(base,col,inside);
}
// Small pieces of leaf suspended in the circulating tea. Short axes
// foreshorten as each fragment turns. The surface and sediment stay put.
vec3 infusion(vec2 p,vec3 col){
 if(p.x<1481.||p.x>1588.||p.y<606.||p.y>666.)return col;
 for(int i=0;i<3;i++){
   float f=float(i),a=phase*6.283185;
   float u=1.4+f*2.75+a;
   vec2 center=vec2(1494.+f*32.+9.*sin(u),633.+20.*cos(u)+6.*sin(2.*u+f));
   float tilt=1.45*cos(u+.48)+.88*sin(2.*u+f);
   vec2 d=p-center;
   vec2 st=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*d;
   float wide=.29+.92*abs(cos(3.*u));
   float dist=length((st-vec2(.0,.026*st.x*st.x))/vec2(4.+f*1.4,wide));
   float amount=1.-smoothstep(.34,1.41,dist);
   vec3 body=mix(vec3(.206,.186,.064),vec3(.44,.409,.17),smoothstep(-1.,1.,st.y));
   col=mix(col,body,amount*.64);
 }
 return col;
}
void main(){
 vec2 pixel=vec2(at.x,1.-at.y)*size;
 float a=phase*6.283185;
 // Calibrated perspective camera. The door frame, tabletop, seats, window
 // surround and apartment block are at separate physical distances.
 vec3 r=normalize(vec3((pixel-size*.5)/(f*1.015),1.));
 r=normalize(r+cross(angles,r));
 vec2 screen=projected(r);
 vec3 hit=observer+r*((4.12-observer.z)/r.z);
 vec3 closeFrame=observer+r*((.77-observer.z)/r.z);
 if(projected(closeFrame).x<335.)hit=closeFrame;
 else if(screen.x<555.)hit=observer+r*((3.39-observer.z)/r.z);
 else if(screen.y>417.){
   float z=screen.x<776.?2.33:2.86;
   float t=(z-observer.z)/r.z;
   const vec3 normal=vec3(0.,1.,.12);
   float table=(.453-dot(normal,observer))/max(.001,dot(normal,r));
   hit=observer+r*min(t,table);
   // Intersect the drinking glass before the baize. Its top and foot
   // have to follow a single rigid object as the lens moves.
   if(screen.x>1447.&&screen.x<1627.&&screen.y>446.&&screen.y<771.){
     vec3 up=normalize(normal);
     vec3 foot=vec3(.725,.290,1.38);
     vec3 g=observer-foot;
     vec3 q=g-up*dot(g,up),d=r-up*dot(r,up);
     float b=dot(q,d),l=dot(d,d);
     float delta=b*b-l*(dot(q,q)-.074*.074);
     float depth=(-b-sqrt(max(.0,delta)))/l;
     hit=observer+r*depth;
   }
 }
 vec2 p=projected(hit);
 vec3 col=texture2D(setPhoto,photoUV(p)).rgb;
 if(p.x>900.&&p.y<362.)col=throughGlass(p,col,r);
 col=infusion(p,clouds(col,p));
 float light=.985+.019*sin(a*2.+.33)+.009*sin(a*3.-1.4);
 float canopy=.13*turbulence(p*.002+vec2(sin(a),cos(a))*.068);
 float sun=smoothstep(430.,1600.,p.x);
 col*=mix(.98,light+canopy*.27,sun);
 float grain=noise(gl_FragCoord.xy+time*173.4)+noise(gl_FragCoord.yx-time*217.)-1.;
 col+=grain*.009;
 gl_FragColor=vec4(col,1.);
}`;

export async function setup(hz, duration) {
  const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
  renderer.setSize(1672, 940);
  const field = new Condensation(),
    canopy = new Outside();
  const glass = new THREE.CanvasTexture(field.canvas);
  const other = new THREE.CanvasTexture(document.createElement("canvas"));
  const leaves = new THREE.CanvasTexture(canopy.canvas);
  const apartment = await new THREE.TextureLoader().loadAsync(
    "/client/art/window.webp",
  );
  const uniforms = {
    setPhoto: { value: apartment },
    water: { value: glass },
    otherWater: { value: other },
    foliage: { value: leaves },
    time: { value: 0 },
    phase: { value: 0 },
    fade: { value: 0 },
    observer: { value: new THREE.Vector3() },
    angles: { value: new THREE.Vector3() },
  };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms }),
  );
  const cam = new THREE.Camera();
  mesh.frustumCulled = false;
  const settle = (frames) => {
    for (let j = 0; j < frames * 6; j++) field.step(1 / (hz * 6));
  };
  settle(hz * 5);
  const blend = Math.floor(hz * 1.2),
    initial = [];
  for (let j = 0; j < blend; j++) {
    settle(1);
    const canvas = document.createElement("canvas");
    canvas.width = field.canvas.width;
    canvas.height = field.canvas.height;
    canvas.getContext("2d").drawImage(field.draw(), 0, 0);
    initial.push(canvas);
  }
  const shake = (a, p) =>
    Math.sin(3 * a + p) +
    0.31 * Math.sin(7 * a + 2 * p) +
    0.18 * Math.cos(13 * a - p) +
    0.083 * Math.sin(23 * a + 1.9 * p) +
    0.036 * Math.cos(42 * a + p * 5) +
    0.021 * Math.sin(79 * a - 2 * p);
  return (n) => {
    const t = n / hz,
      a = (t / duration) * Math.PI * 2;
    settle(1);
    uniforms.time.value = t;
    uniforms.phase.value = t / duration;
    uniforms.observer.value.set(
      0.0021 * shake(a, 2.3),
      0.00094 * shake(a, -1),
      0.00108 * shake(a, 1),
    );
    uniforms.angles.value.set(
      0.00037 * shake(a, 2.1),
      0.00056 * shake(a, 1.4),
      0.00062 * shake(a, 1.1),
    );
    const cross = n - hz * duration + blend;
    if (cross >= 0) {
      other.image = initial[cross];
      other.needsUpdate = true;
      uniforms.fade.value = THREE.MathUtils.smoothstep(cross, 0, blend - 1);
    }
    canopy.draw(t, duration);
    leaves.needsUpdate = true;
    field.draw();
    glass.needsUpdate = true;
    renderer.render(mesh, cam);
    return renderer.domElement.toDataURL("image/jpeg", 0.974).split(",")[1];
  };
}
