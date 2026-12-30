import * as T from "three";
import { Fingers, positionHand } from "./grasp";
import type { Posture } from "./posture";
import { fingerFeatures } from "./finger-features";
import { Sleeve } from "./sleeve";
import { lighting, type Daylight } from "./daylight";
import skinURL from "./art/cuticle.webp";

const vector = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

const vertexShader = `
varying vec3 n,w;
varying vec2 st;
#ifdef SKIN_DETAILS
attribute vec3 rest;
attribute float contact;
varying float strain;
varying vec3 original;
#endif
void main(){
  #ifdef SKIN_DETAILS
  original=rest;
  strain=contact;
  #endif
  st=uv;
  w=(modelMatrix*vec4(position,1.)).xyz;
  n=mat3(modelMatrix)*normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;
const skinShader =
  lighting +
  `
varying vec3 n,w;
varying vec2 st;
uniform sampler2D skin;
uniform mat4 palmTile;
uniform vec3 fingers[10];
uniform float pressure;
uniform vec2 articulation;
// Cleavage contrast, vein contrast and skin-detail phase per seat.
uniform vec4 features;
varying float strain;
varying vec3 original;
${fingerFeatures}
// Surface detail is evaluated in the bind pose, so that veins, nails
// and transverse folds follow the skin as the individual joints rotate.
float hash21(vec2 p){
  vec3 h=fract(p.xyx*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.x+h.y)*h.z);
}
float grain(vec2 uv){
  vec2 p=floor(uv),f=fract(uv);f=f*f*(3.-2.*f);
  return mix(mix(hash21(p),hash21(p+vec2(1.,0.)),f.x),mix(hash21(p+vec2(0.,1.)),hash21(p+1.),f.x),f.y);
}
float vessels(vec3 p){
  float band=smoothstep(-.62,-.18,p.y)*(1.-smoothstep(.09,.36,p.y));
  float a=p.x+.087-.24*p.y-.041*sin(8.1*p.y+.47);
  float b=p.x+.192+.13*p.y-.024*sin(11.*p.y);
  float c=p.x-.074+.46*p.y-.036*sin(14.*p.y);
  float dist=min(min(abs(a),abs(b)),abs(c));
  return exp(-sq(dist*35.))*band*smoothstep(.042,.121,p.z)*(.19+.63*grain(p.xy*21.));
}
uniform vec3 tint;
void main(){
 vec3 N=normalize(n);
 vec3 v=normalize(cameraPosition-w);
 // A dorsal and a palmar projection registered to the original
 // (unarticulated) mesh. Blend over the sides of the digits so the
 // transverse creases never swim while a fingertip curls or compresses.
 vec3 p=original;
 vec2 projectedNormal=st*2.-1.;
 vec2 q=vec2(383.5+590.*p.x,595.5-590.*p.y);
 // Contract the atlas footprint a few texels at glancing angles so
 // diffuse reflectance never includes the grey outside a fingertip.
 float edge=1.-smoothstep(.03,.68,abs(projectedNormal.x));
 q.x-=projectedNormal.y*(1.81+4.42*edge);
 vec2 atlas=(q+vec2(.5))/vec2(1536.,1024.);
 vec3 back=texture2D(skin,atlas,-.73).rgb;
 vec3 palm=texture2D(skin,vec2(1.-atlas.x,atlas.y),-.68).rgb;
 float mid=smoothstep(.162,.314,p.x-.056*p.y);
 float dorsal=smoothstep(-.813,.592,projectedNormal.x+.33*mid*projectedNormal.y);
 vec3 pigment=mix(palm,back,dorsal);
 float mask=smoothstep(.073,.21,pigment.r-pigment.b);
 vec3 tone=mix(vec3(.716,.342,.232),vec3(.643,.316,.207),dorsal);
 vec3 tex=mix(tone,pigment*vec3(.968,1.,1.109),mask*(1.-.38*edge));
 vec3 albedo=pow(max(tex,vec3(.015)),vec3(1.,.925,.911))*tint;
 float micro=hash21(floor((p.xy+.24*p.z)*887.));
 float fold=skinCrease(p,vec3(.084,.545,.114))+skinCrease(p,vec3(-.08,.57,.114))+skinCrease(p,vec3(-.236,.54,.107))+skinCrease(p,vec3(-.39,.408,.065));
 fold+=.76*(skinCrease(p,vec3(.091,.727,.107))+skinCrease(p,vec3(-.08,.785,.117))+skinCrease(p,vec3(-.239,.725,.10))+skinCrease(p,vec3(-.42,.53,.05)));
 float nail=cuticle(p);
 float enamelCover=1.-smoothstep(.83,1.08,nail);
 vec2 surface=p.xy+.24*p.z;
 float freckles=grain(surface*94.+features.z);
 float veins=vessels(p+vec3(.022*sin(features.z+6.4*p.y),.019*cos(features.z),0.))*features.y;
 float freckle=smoothstep(.84,.99,freckles);
 float warmth=grain(surface*12.63+features.z)-.5;
 float marks=sin(p.y*265.+cos(p.x*42.+p.y*8.)*1.4+features.z);
 float joints=skinCrease(p,vec3(.081,.326,.139))+skinCrease(p,vec3(-.071,.341,.143))+skinCrease(p,vec3(-.211,.315,.137))+skinCrease(p,vec3(-.36,.232,.079));
 float narrow=sin(135.*p.y+cos(20.*p.x+features.z)*2.52+1.37*warmth);
 float wrinkles=(fold+.68*joints)*smoothstep(.45,.985,narrow)*(.62+.71*smoothstep(.09,.921,articulation.x));
 float bed=1.-smoothstep(.82,1.15,nail);
 float ridge=pow(.5+.5*marks,4.)*fold;
 albedo*=mix(.954,1.046,micro)+warmth*.131-.158*freckle;
 albedo*=mix(vec3(1.),vec3(.801,.941,.981),veins);
 float mottle=grain(surface*29.)-.5;
 albedo*=vec3(1.+.068*mottle,1.+.097*mottle,1.+.159*mottle);
 float thumbJoint=skinCrease(p,vec3(.345,.29,.042));
 // The thumb turns onto its side as it opposes the index finger.
 float bedSide=smoothstep(.42,.91,projectedNormal.y)*smoothstep(.329,.418,p.y)*mid;
 float outline=length(vec2((p.y-.407)*18.,(p.z-.035)*22.));
 float outer=bedSide*(1.-smoothstep(.76,1.16,outline));
 enamelCover=max(enamelCover,outer);
 bed=max(bed,outer);
 float thumbBase=exp(-sq((p.x-.229)*11.)-sq((p.y+.098)*8.));
 // Skin slides over the saddle joint before the tip closes. Two
 // shallow creases run across the raised web, on the palm side.
 float foldIn=smoothstep(.056,.88,articulation.x);
 float web=exp(-sq((p.x-.217)*7.2)-sq((p.y-.061)*4.9));
 float line=p.y-.826*(p.x-.216)+.164*sin(p.x*6.3)-.109+
         .052*foldIn-.021*articulation.y;
 float rise=exp(-sq(23.*line))-.61*exp(-sq(29.*(line+.042)));
 float webFold=web*rise*(.28+.46*foldIn);
 // The saddle fold continues from the edge of the thumb into the
 // palm. A second, shorter crease appears when the thumb bears weight.
 float saddle=p.x-.177-.413*p.y+.63*p.y*p.y+.025*foldIn+.009*warmth;
 float creaseWidth=.010+.56*fwidth(saddle);
 float saddleLine=exp(-sq(saddle/creaseWidth))-.42*exp(-sq((saddle-.023)/creaseWidth));
 float hollow=web*(1.-dorsal)*(.27+.73*foldIn);
 float opposition=hollow*(saddleLine+.48*exp(-sq((saddle+.051)/creaseWidth)));
 // Along the base of the thumb the tissue bunches around the rotating
 // joint, including the side seen when the new tile turns towards us.
 float hinge = p.y+.092-.31*(p.x-.19)+.46*sq(p.x-.206)+.038*foldIn+.009*warmth;
 float foldWidth=.014+.58*fwidth(hinge);
 float fan=exp(-sq((p.x-.239)*7.18))*(.35+.65*foldIn);
 float furrow=fan*(exp(-sq(hinge/foldWidth))+.63*exp(-sq((hinge+.049)/foldWidth))
       -.43*exp(-sq((hinge-.025)/foldWidth)));
 albedo*=1.-.308*webFold-.361*opposition-.271*furrow;
 N=normalize(N+.173*furrow*(N.zxy-N.yzx));
 N=normalize(N+webFold*(.289*N.zxy-.164*N.yzx));
 float flex=thumbJoint*.71+thumbBase*(.29+.47*foldIn);
 float skinfold=features.z+172.*p.y+5.3*sin(16.*p.x+p.y*3.)+2.8*grain(p.xy*19.)+3.*p.z;
 float stress=pow(.5+.5*sin(skinfold),5.)*(.45+.55*grain(surface*37.));
 albedo*=1.-features.x*flex*(.062+.204*stress);
 // Soft mottling, pores, and a faint flush over each compressing joint.
 float grainFine=grain(vec2(p.x+.6*p.y,p.z-.73*p.y)*133.)-.5;
 albedo*=1.+grainFine*.107;
 float flush=clamp(thumbJoint+.65*fold+.53*joints,0.,1.);
 albedo+=vec3(.035,.009,.007)*flush;
 albedo=mix(albedo,vec3(dot(albedo,vec3(.27,.63,.1))),.126);
 albedo*=mix(vec3(1.),vec3(.871,.625,.548),(fold+joints*.66)*features.x);
 albedo*=1.-features.x*(.29*ridge+.304*wrinkles);
 // Between the wrist and each knuckle the extensor tendon lifts
 // the skin, widening into a hood where the finger begins. Project
 // the slope along the hand, not the camera or a fixed light.
 vec3 dx=dFdx(w),dy=dFdy(w);
 vec3 tx=cross(dy,N)*dFdx(p.x)+cross(N,dx)*dFdy(p.x);
 tx*=inversesqrt(max(dot(tx,tx),1.e-14));
 float knuckle=1.-smoothstep(.02,.14,abs(p.y-.287));
 float sleeveEnd=smoothstep(-.302,-.116,p.y)*(1.-smoothstep(.305,.428,p.y));
 float extensor=sleeveEnd*dorsal*(1.-smoothstep(.134,.232,p.x))*
            smoothstep(-.405,-.28,p.x)*smoothstep(.001,.113,p.z);
 // Three low arcs fan out from the wrist. Their axes and heights
 // differ, and a rounded knuckle replaces each tendon at its tip.
 vec3 ty=cross(dy,N)*dFdx(p.y)+cross(N,dx)*dFdy(p.y);
 ty*=inversesqrt(max(dot(ty,ty),1.e-14));
 vec3 ax=vec3(.081,-.076,-.215);
 vec3 ay=vec3(.302,.324,.282);
 vec3 by=p.y-ay;
 float bow=.008*sin(13.*p.y+features.z);
 vec3 lateral=p.x-ax-by*vec3(.158,-.022,-.209)-bow;
 vec3 span=lateral*vec3(21.,17.6,23.);
 vec3 tension=vec3(.63,1.,.47)*exp(-span*span);
 vec3 hi=by*vec3(15.,12.,14.);
 vec3 joint=lateral*vec3(15.,14.,16.);
 vec3 pads=exp(-joint*joint-hi*hi)*vec3(.87,1.,.78);
 float lift=extensor*(.53+.47*foldIn);
 float sine=lift*dot(span,tension)*(1.-.73*knuckle);
 float dip=extensor*knuckle;
 N=normalize(N+tx*(.141*sine+.337*dip*dot(joint,pads)+.16*opposition)
        +ty*(.31*dip*dot(hi,pads)));
 float cap=dot(pads,vec3(1.));
 albedo*=1.+lift*(.066*dot(tension,vec3(1.))-.035+.054*warmth)
           +dip*(.194*cap-.125);
 albedo+=vec3(.038,.008,.004)*dip*cap;
 albedo+=.024*fold*max(0.,-narrow);
 albedo+=.042*strain*vec3(.45,.28,.22);
 albedo*=mix(vec3(1.),vec3(1.07,.91,.85),strain);
 vec3 pink=albedo*vec3(1.21,1.15,1.16)+vec3(.091,.062,.086);
 float end=max(max(smoothstep(.871,.899,p.y)*step(.0,p.x),smoothstep(.93,.96,p.y)),step(p.x,-.325)*smoothstep(.613,.64,p.y));
 albedo=mix(albedo,pink+vec3(.21,.19,.17)*end,.46*bed);
 albedo*=1.-.32*exp(-sq((nail-1.04)*9.))-.28*bedSide*exp(-sq((outline-1.02)*8.));
 vec3 facet=normalize(cross(dFdx(w),dFdy(w)));
 N=normalize(mix(N,facet,.009));
 N=normalize(N+vec3(freckles-.5,features.x*(ridge-1.36*wrinkles),veins+grainFine)*.131);


 float ao=ambientExposure(w,N),window=directExposure(w,N);
 // Wrapped, warmer light at glancing angles on the fingertips.
 vec3 power=illumination(w,N,mix(ao,1.,.28),mix(window,1.,.24));
 // Scatter the soft window light through the web of the thumb and
 // across the metacarpals, preserving the small enamel reflections.
 // Diffuse light under the web softens the line between the
 // opposed thumb and the palm as the hand turns toward the window.
 float thenar=exp(-sq((p.x-.211-.185*p.y)*6.14)-sq((p.y+.037)*4.72));
 float jointFill=thenar*(.41+.18*foldIn);
 vec3 fill=illumination(w,normalize(N+.67*v+.27*incoming(w)),mix(ao,1.,.79),mix(window,1.,.69));
 power=mix(power,fill,jointFill);
 float through=1.-smoothstep(-.21,.74,dot(N,incoming(w)));
 power+=through*vec3(.071,.059,.052)*(.72+.28*ao);
 float blood=1.-abs(dot(N,incoming(w)));
 vec3 rgb=albedo*(power+vec3(.072,.037,.027)*blood*blood);
 // The overhead field cannot see between two curled fingers. Use the
 // same moving finger segments as the tile shadow. A segment behind
 // the visible surface cannot darken its own skin.
 float shade=1.;
 for(int i=0;i<5;i++){
   vec3 root=fingers[2*i],axis=fingers[2*i+1]-root;
   float along=clamp(dot(w-root,axis)/max(.0001,dot(axis,axis)),.0,1.);
   vec3 d=root+along*axis-w;
   float r=(i==4?.206:i==3?.133:.171)*(1.-.121*along);
   float facing=smoothstep(-.028,.139,dot(N,d));
   float near=1.-smoothstep(r*r,5.79*r*r,dot(d,d));
   shade*=1.-facing*near*.687;
 }
 // Return some warm light from the shirt side, especially at the
 // left seat facing away from the window.
 float sideFill = (1.-smoothstep(-10.,-2.,w.x))*smoothstep(-.4,.85,N.z);
 rgb+=sideFill*albedo*vec3(.151,.169,.177)*(.45+.55*ao);
 rgb*=mix(vec3(.17,.111,.085),vec3(1.),shade);
 // A broad diffuse lobe through thinner pads, a separate, smaller
 // surface reflection. Contact brightens the compressed nail bed.
 float forward=pow(max(.0,dot(v,-incoming(w))),3.);
 float rim=pow(1.-abs(dot(v,N)),2.);
 rgb+=vec3(.102,.052,.036)*forward*rim;
 // The soft rim flushes under load. The smaller patch directly
 // above the contact and the nail bed pale as the finger presses.
 float pressed=smoothstep(1.,1.69,strain);
 rgb=mix(rgb,rgb*vec3(1.036,1.155,1.201)+vec3(.014,.009,.006),pressed);
 rgb+=vec3(.027,.019,.015)*(min(strain,1.)+.66*pressed)*enamelCover;
 rgb+=lacquer(w,N,v,mix(.593,.243,enamelCover),ao,window)*(.304+.815*enamelCover);
 vec3 tileSpace=(palmTile*vec4(w,1.)).xyz;
 float gap=length(max(abs(tileSpace)-vec3(.36,.51,.18),vec3(0.)))-.06;
 float contact=pressure*(1.-smoothstep(-.014,.173,gap));
 rgb*=mix(vec3(1.),vec3(.51,.41,.36),contact);
 // Shade the skin beneath the cuff, preserving the two shallow wrist
 // creases as the radius turns. This stays in the hand's own frame.
 float sleeve=p.y+.036*projectedNormal.y+.024*articulation.y+.042*projectedNormal.x;
 float wristBand=1.-smoothstep(-.449,-.181,sleeve);
 float tendon=p.y+.038*sin(13.*p.x-.46*articulation.y)+.011*warmth;
 float wristLine=exp(-sq((tendon+.276)*72.))+.63*exp(-sq((tendon+.314)*98.));
 rgb*=(1.-.417*wristBand)*(1.-.198*wristLine*(1.-.53*dorsal));
 // The shirting at the left seat is loose over the ulna. Shade the
 // turning wrist progressively from inside the placket. Reflected
 // daylight cools the back of the hand above the dark cloth.
 float denim=features.w;
 float underLip=1.-smoothstep(-.454,-.293,sleeve-.043*projectedNormal.y);
 float knuckles=clamp(dip*cap+.43*joints,0.,1.);
 float webbing=smoothstep(.168,.33,p.y)*(1.-smoothstep(.33,.562,p.y));
 vec2 valleys=.5*(lateral.xy+lateral.yz);
 float gapToWeb=min(abs(valleys.x),abs(valleys.y));
 float between=webbing*dorsal*(1.-smoothstep(.007,.046,gapToWeb));
 rgb*=1.-denim*(.443*underLip+.059*wristBand+.122*between);
 rgb+=denim*(1.-wristBand)*(.57+.43*ao)*knuckles*vec3(.018,.019,.021);
 rgb*=1.+denim*(.14*warmth+.091*grainFine-.083*veins-.12*freckle);
 gl_FragColor=vec4(photograph(rgb,w).rgb,movingFocus(w));
}`;
const clothShader =
  lighting +
  `
varying vec3 n,w;
varying vec2 st;
uniform vec3 tint;
uniform bool knit;
float noise(vec2 p){
 vec3 p3=fract(p.xyx*vec3(.0931,.1030,.0873));
 p3+=dot(p3,p3.yzx+31.33);
 return fract((p3.x+p3.y)*p3.z);
}
void main(){
 vec3 N=normalize(n);
 vec3 v=normalize(cameraPosition-w);
 float rim=1.-max(0.,dot(N,v));
 float ao=mix(.61,1.,ambientExposure(w,N)),k=mix(.45,1.,directExposure(w,N));
 float pile=noise(floor(st*vec2(296.,79.)));
 float rib=sin(st.x*6.283185*51.)*.105;
 float cuff=1.-smoothstep(.52,.60,st.y);
 float thread=sin(45.*st.y+4.*sin(st.x*119.))*.064;
 float fibres=.86+pile*.28+rib*(.54+.46*cuff)+thread+.046*cos(st.y*52.);
 float crease=.5+.5*sin(st.y*4.32+3.43*sin(st.x*6.28+st.y*.683)+2.04*sin(st.y*2.43));
 fibres*=1.-.19*pow(crease,4.)*(1.-cuff);
 if(knit){
   // The right neighbour wears a ribbed knit. Carry its columns all the
   // way from the arm to the narrower, doubled-back cuff.
   float rows=st.x*6.2831853;
   float course=rows*25.+1.74*sin(rows*3.+st.y*1.43)+.66*sin(st.y*4.52+rows*5.);
   float fade=1.-smoothstep(1.4,4.86,fwidth(course));
   float spacing=cos(course)+.39*cos(2.*course-.28);
   float stitch=cos(54.*st.y+.83*sin(course))*cos(course+.35);
   fibres*=1.+fade*(.171*spacing+.063*stitch-.059);
   N=normalize(N+.23*fade*sin(course)*vec3(.41,.78,.53));
   fibres*=.955+.053*cos(rows*4.+.86*sin(st.y*2.5));
 }
 // The turned hem has a row of narrow ribs with a dark welt
 // behind it. Filter the knit down to a broad weave at distance.
 float ribs=6.2831853*st.x*36.+.8*sin(12.566*st.x+st.y);
 float detail=1.-smoothstep(1.58,4.27,fwidth(ribs));
 float welt=1.-smoothstep(.012,.082,abs(st.y-.572));
 float herring=cos(ribs)+.34*cos(2.*ribs+.43);
 fibres*=1.+.184*detail*cuff*herring-.326*welt;
 fibres*=1.+.071*detail*cuff*sin(47.*st.y+.69*herring);
 vec3 color=tint*(.97-.042*cuff)*fibres;
 color*=illumination(w,N,ao,k);
 color+=vec3(.054,.057,.061)*rim*rim*(.54+.46*pile)*ao;
 gl_FragColor=vec4(photograph(color,w).rgb,movingFocus(w));
}`;

const yarn = [0x574a41, 0x323c50, 0x393a40, 0xc9c3c4];
// Account for the stronger window light on the back of a reaching
// hand. The three seated faces are mostly in the reflected light.
const tones = [0xdad3cd, 0xbbc3c5, 0xb6bdc9, 0xcbd3d5];
// The same scan is used for collision, with differences in pigmentation
// and skin texture fixed to the corresponding seat's bind coordinates.
// Crease contrast, vascular colour, grain phase and denim cuff occlusion.
const details = [
  new T.Vector4(1.14, 1.18, 0, 0),
  new T.Vector4(1.43, 1.28, 1.55, 1),
  new T.Vector4(1.22, 1.46, -0.82, 0),
  new T.Vector4(0.86, 0.75, 4.13, 0),
];
const wristLocal = vector(0.052, -0.029, 0.45);

export class Hands {
  private readonly mesh = new T.Mesh<T.BufferGeometry, T.ShaderMaterial>();
  private readonly cuff = new Sleeve();
  private readonly sleeve = new T.Mesh<T.BufferGeometry, T.ShaderMaterial>();
  private readonly caster: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  readonly skin: T.Texture;
  private fingers?: Fingers;
  private disposed = false;
  constructor(
    scene: T.Scene,
    private light: Daylight,
  ) {
    this.skin = new T.Texture();
    this.skin.colorSpace = T.SRGBColorSpace;
    this.skin.flipY = false;
    this.skin.anisotropy = 4;
    this.mesh.material = new T.ShaderMaterial({
      vertexShader,
      defines: { SKIN_DETAILS: 1 },
      fragmentShader: skinShader,
      uniforms: {
        ...light.uniforms,
        skin: { value: this.skin },
        tint: { value: new T.Color() },
        palmTile: { value: new T.Matrix4() },
        pressure: { value: 0 },
        articulation: { value: new T.Vector2() },
        features: { value: new T.Vector4() },
      },
    });
    this.sleeve.material = new T.ShaderMaterial({
      vertexShader,
      fragmentShader: clothShader,
      uniforms: {
        ...light.uniforms,
        tint: { value: new T.Color() },
        knit: { value: false },
      },
    });
    this.sleeve.geometry = this.cuff.geometry;
    this.caster = new T.Mesh(this.cuff.shadow, this.sleeve.material);
    this.caster.layers.set(1);
    this.mesh.layers.enable(1);
    for (const m of [this.mesh, this.sleeve, this.caster]) {
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
    }
  }
  load(data: Promise<ArrayBuffer>, loaded: () => void) {
    new T.ImageLoader().load(skinURL, (image) => {
      if (this.disposed) return;
      this.skin.image = image;
      this.skin.needsUpdate = true;
      loaded();
    });
    data
      .then((buf) => {
        if (this.disposed) return;
        this.fingers = new Fingers(buf);
        this.mesh.geometry = this.fingers.geometry;
        loaded();
      })
      .catch(() => {
        /* The interaction stays playable when the decorative model is missing. */
      });
  }
  private prepared = false;
  restore() {
    this.prepared = false;
  }
  prepare(renderer: T.WebGLRenderer, camera: T.Camera) {
    if (!this.fingers || this.prepared) return;
    this.prepared = true;
    // Some ANGLE drivers defer shader specialization and vertex-buffer
    // uploads until a real draw. Use one offscreen pixel before the first
    // gesture, with exactly the same attachment formats as the main pass.
    const { mesh, sleeve } = this;
    const showPalm = mesh.visible,
      showSleeve = sleeve.visible;
    const layers = camera.layers.mask;
    const bounds = renderer.getScissor(new T.Vector4());
    const scissor = renderer.getScissorTest();
    mesh.visible = sleeve.visible = true;
    camera.layers.enableAll();
    renderer.setScissor(0, 0, 1, 1);
    renderer.setScissorTest(true);
    try {
      renderer.render(mesh, camera);
      renderer.render(sleeve, camera);
    } finally {
      renderer.setScissor(bounds);
      renderer.setScissorTest(scissor);
      camera.layers.mask = layers;
      mesh.visible = showPalm;
      sleeve.visible = showSleeve;
    }
  }
  readonly grip = vector();
  readonly target = vector();
  readonly lean = new T.Vector4();
  side = -1;
  private active = 0;
  hide() {
    this.light.uniforms.grasping.value = false;
    this.mesh.visible = this.sleeve.visible = this.caster.visible = false;
    this.side = -1;
    this.lean.set(0, 0, 0, 0);
  }
  // pivot is the point between the thumb and two fingertips, in table space.
  hold(
    pivot: T.Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror = 1,
    active = 1,
    piece?: T.Object3D,
    pressure = 0,
    action = 0,
  ) {
    if (!this.fingers) return;
    this.grip.copy(pivot);
    this.target.copy(piece?.position ?? pivot);
    this.side = side;

    const m = this.mesh;
    positionHand(m, pivot, side, yaw, tilt, roll, mirror);
    this.fingers.curl(curl, m, piece, pressure, action);
    this.fingers.fingerSegments(m, this.light.uniforms.fingers.value);
    this.light.uniforms.grasping.value = active > 0.035;
    m.material.uniforms.pressure.value = piece ? pressure : 0;
    m.material.uniforms.articulation.value.set(curl, roll);
    if (piece) m.material.uniforms.palmTile.value.copy(piece.matrix).invert();
    const wrist = wristLocal
      .clone()
      .multiply(m.scale)
      .applyQuaternion(m.quaternion)
      .add(m.position);

    const angle = -Math.PI * 0.5 * side,
      up = vector(0, 1, 0);
    const local = wrist.clone().applyAxisAngle(up, -angle);
    const extension = T.MathUtils.smoothstep(12 - local.z, 2, 14);
    this.lean.set(side, mirror, active, extension);
    this.active = active;
    m.material.uniforms.tint.value.setHex(tones[side]);
    m.material.uniforms.features.value.copy(details[side]);
    this.sleeve.material.uniforms.tint.value.setHex(yarn[side]);
    this.sleeve.material.uniforms.knit.value = side === 3;
    this.caster.visible =
      this.sleeve.visible =
      this.mesh.visible =
        active > 0.035;
  }
  fitSleeve(posture: Posture, time: number) {
    if (this.side < 0 || !this.mesh.visible) return;
    const m = this.mesh;
    const { x: side, y: mirror, w: extension } = this.lean;
    const angle = -Math.PI * 0.5 * side,
      up = vector(0, 1, 0);
    const wrist = wristLocal
      .clone()
      .multiply(m.scale)
      .applyQuaternion(m.quaternion)
      .add(m.position);
    const through = vector(0, 0, 1).applyQuaternion(m.quaternion);
    // Only the first-person shoulder is behind the lens.
    const shoulder =
      side === 0
        ? vector(
            4.71 * mirror + extension * wrist.x * 0.23,
            4.8 - 1.5 * extension,
            19.2 - extension * 2.89,
          )
        : posture.shoulder(this.lean);
    const pole =
      side === 0
        ? vector(mirror * 0.7, -0.65, 0.7)
        : vector(mirror * 0.529, -1, 0.645).applyAxisAngle(up, angle);
    // The garment already supplies the camera-facing sleeve for the
    // other seats. Its proxy only needs positions for shadow casting.
    const shadowOnly = side !== 0 && posture.dressed;
    this.sleeve.visible = !shadowOnly;
    posture.cuff.step(time, side, wrist, through, m.rotation.z);
    this.cuff.fit(
      wrist,
      through,
      shoulder,
      pole,
      this.active,
      side,
      posture.sleeve,
      shadowOnly,
      posture.cuff.state,
    );
  }
  dispose() {
    this.disposed = true;
    this.mesh.geometry.dispose();
    this.cuff.geometry.dispose();
    this.cuff.shadow.dispose();
    this.mesh.material.dispose();
    this.sleeve.material.dispose();
    this.skin.dispose();
  }
}
