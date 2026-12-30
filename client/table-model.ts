import * as T from "three";
import { addJoinery } from "./furniture";
import felt from "./art/baize.webp";
import timber from "./art/timber.webp";
import { lighting, type Daylight } from "./daylight";

const vertexShader = `
attribute float band;
varying float b;
varying vec3 w,nor;
void main(){
  w=position;nor=normal;b=band;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const fragmentShader =
  lighting +
  `
uniform vec2 area;
uniform vec3 fingers[10];
uniform bool grasping;
uniform sampler2D cloth,wood;
varying vec3 w,nor;
varying float b;
void main(){
  vec3 n=normalize(nor),eye=normalize(cameraPosition-w);
  float ao=ambientExposure(w,n),shadow=directExposure(w,n);
  float side=max(abs(w.x),abs(w.z));
  vec3 color;
  if(b<.005){
    vec2 uv=vec2(w.x,-w.z)/18.82+.5;
    vec3 yarn=texture2D(cloth,uv).rgb;
    // Irregular fibres, compressed at the rail and burnished near the centre.
    float edge=smoothstep(8.89,9.39,side);
    float wear=1.-smoothstep(1.,8.,length(w.xz));
    float gloss=mix(.1,.4,wear);
    // The pile is brushed into broad, uneven tracks. Recover its local
    // slope from the photographic weave, in table space. Clamp the tail
    // of the distribution so the nap does not glitter in a grazing view.
    float pileHeight=yarn.g+.37*yarn.r;
    vec3 dx=dFdx(w),dy=dFdy(w);
    vec3 a=cross(dy,n),c=cross(n,dx);
    float det=dot(dx,a);
    vec3 gradient=(dFdx(pileHeight)*a+dFdy(pileHeight)*c)
                    *sign(det)/max(.00001,abs(det));
    float track=sin(w.z*1.51+.73*sin(w.x*.96)+.63*cos(w.z*2.7));
    float nap=clamp(.43*track+4.*(yarn.g-.098),-.9,.9);
    n=normalize(n-clamp(.091*gradient,vec3(-.088),vec3(.088))+
      vec3(.026,.0,-.034)*nap);
    vec3 pigment=yarn*vec3(1.56,1.14,1.93)+vec3(.009,.015,.013);
    pigment*=1.-.58*edge+.045*nap;
    float rim=pow(max(.0,1.-dot(eye,n)),3.);
    float pile=pow(max(.0,dot(reflect(-eye,n),incoming(w))),5.);
    color=illumination(w,n,ao,shadow)*pigment;
    color+=vec3(.031,.068,.061)*(rim+pile*gloss)*ao*shadow;
    // Worn binding pressed under the wooden bead. Use distance from
    // the rounded corner so the piping continues around the mitre.
    vec2 bevelDist=abs(w.xz)-8.9;
    float inset=.48-length(max(bevelDist,vec2(.0)));
    float softness=max(.004,.64*fwidth(inset));
    float bind=1.-smoothstep(.028-softness,.069+softness,inset);
    float hem=1.-smoothstep(.0,.012+softness,abs(inset-.073));
    color*=1.-.35*bind-.31*hem;
    color+=vec3(.019,.032,.028)*ao*shadow*bind;
    // Short, cloth-coloured contact shadow below the rounded toe. The
    // green channel contains only the silhouettes touching the cloth.
    float coverage=textureLod(overhead,w.xz/24.+.5,level+1.49).g;
    float contact=smoothstep(.008,.72,coverage);
    color*=(1.+wear*.09)*(1.-.637*contact);
    // The fingers block more of the sky as they descend. This penumbra
    // remains on the felt when a palm moves over an existing tile.
    vec2 air=textureLod(overhead,w.xz/24.+.5,level+4.44).ba;
    float height=air.x*8./max(air.y,.001);
    color*=1.-air.y*(.529-.369*smoothstep(.86,3.7,height));
    // A broad sky shadow alone misses the last millimetres where a
    // finger rests against the baize. Only sample the small patch
    // beneath the active hand, using its existing animated pad centres.
    if(grasping && distance(fingers[1],w)<3.75){
      float cover=0.;
      for(int i=0;i<5;i++){
        vec3 d=fingers[2*i+1]-w;
        float radius=i==4?.21:(i==3?.127:.16);
        float gap=max(.0,d.y-radius);
        float span=radius+.074+.279*gap;
        cover+=.541*(1.-smoothstep(.0,1.43,gap))/(1.+dot(d.xz,d.xz)/(span*span));
      }
      color*=1.-min(.60,cover);
    }
    if(area.x>0.){
      vec2 d=abs(w.xz)-area;
      float distance=max(d.x,d.y);
      float line=max(.009,.7*fwidth(distance));
      color*=1.+.103*(1.-smoothstep(-.43,.18,distance));
      color+=vec3(.081,.087,.043)*(1.-smoothstep(.0,.013+line,abs(distance)))*ao;
    }
  }else if(b>20.){
    vec2 st=w.xz+.17*w.zx;
    float d=b>26.&&b<42.||b>48.5?st.x+st.y:w.y;
    float r=b>26.&&b<42.||b>48.5?w.y:st.x+st.y;
    vec2 tex=vec2(.49+.43*sin(.078*d),.5+.394*sin(r*.23));
    vec3 dark=texture2D(wood,tex).rgb;
    float light=(.42+.35*n.y+.52*max(0.,dot(n,incoming(w))));
    light*=.18+.82*smoothstep(-17.,2.,w.y);
    light*=b>36.?.42+.58*smoothstep(8.,16.,side):.46;
    vec3 shine=lacquer(w,n,eye,.48,.36,.5);
    color=dark*vec3(1.24,1.21,.85)*light+.26*light*shine;
  }else{
    bool zSide=abs(w.z)>abs(w.x);
    vec2 aligned=zSide?w.zx:w.xz;
    vec2 grainUV=vec2(aligned.y/20.+.5,.11+b*.012+step(.0,aligned.x)*.25+(zSide?.36:.0));
    vec3 grain=texture2D(wood,grainUV,-.22).rgb;
    float scratch=smoothstep(.14,.38,grain.r);
    float join=1.-smoothstep(.005,.025,abs(abs(w.x)-abs(w.z)));
    float gap=1.-smoothstep(.12,2.8,b);
    float bevel=smoothstep(4.2,7.3,b)*(1.-smoothstep(7.3,9.2,b));
    vec3 body=grain*(.74+.26*bevel)+vec3(.007,.004,.004);
    body*=1.-.76*gap-.51*join;
    float varnish=smoothstep(.04,.26,grain.r)*(.66+.34*grain.g);
    vec3 fibre=zSide ? vec3(1.,0.,0.) : vec3(0.,0.,1.);
    float breakUp=sin(aligned.y*14.6+grain.r*6.5);
    n=normalize(n+fibre*((varnish-.43)*.047+.009*breakUp));
    vec3 spec=lacquer(w,n,eye,.28+.093*scratch+.08*join+.054*varnish,ao,shadow);
    color=body*illumination(w,n,ao,shadow)+spec*(.73-.40*gap);
    if(b>9.5)color*=.73;
  }
  gl_FragColor=photograph(color,w);

}`;

// The baize and the curved profile of the mitred rails share a single draw.
export function makeTable(loaded: () => void, light: Daylight) {
  const positions: number[] = [],
    normals: number[] = [],
    bands: number[] = [],
    indices: number[] = [];
  // Half width, height, normal angle from +y towards the outside edge.
  const profile = [
    [9.006, 0.0, 0],
    [9.025, 0.0025, -9],
    [9.047, 0.006, 0],
    [9.061, 0.002, 11],
    [9.12, 0.0, 0],
    [9.14, -0.015, -34],
    [9.16, 0.05, -85],
    [9.17, 0.113, -56],
    [9.22, 0.15, -19],
    [9.27, 0.155, 0],
    [9.81, 0.156, 0],
    [9.88, 0.138, 31],
    [9.94, 0.078, 65],
    [9.96, 0.006, 90],
    [9.96, -0.6, 90],
    [9.935, -0.69, 133],
    [9.87, -0.72, 180],
  ];
  const N = 32;
  for (const [j, [half, y, a]] of profile.entries()) {
    const tilt = (a * Math.PI) / 180;
    for (let i = 0; i < N; i++) {
      const k = Math.floor(i / 8),
        t = ((k + (i % 8) / 7) * Math.PI) / 2;
      const c = Math.cos(t),
        s = Math.sin(t),
        r = half + 0.26 - 8.9;
      positions.push(
        (k === 0 || k === 3 ? 8.9 : -8.9) + r * c,
        y,
        (k < 2 ? 8.9 : -8.9) + r * s,
      );
      normals.push(c * Math.sin(tilt), Math.cos(tilt), s * Math.sin(tilt));
      bands.push(Math.max(0, j - 4));
      if (j > 0) {
        const a = j * N + i,
          b = j * N + ((i + 1) % N);
        indices.push(a - N, b - N, a, b - N, b, a);
      }
    }
  }
  for (let i = 1; i < N - 1; i++) indices.push(0, i + 1, i);
  addJoinery(positions, normals, bands, indices);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  geo.setAttribute("band", new T.Float32BufferAttribute(bands, 1));
  geo.setIndex(indices);
  const loader = new T.TextureLoader();
  const [cloth, wood] = [felt, timber].map((src) => {
    const t = loader.load(src, loaded);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  });
  const area = new T.Vector2();
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: {
      area: { value: area },
      cloth: { value: cloth },
      wood: { value: wood },
      ...light.uniforms,
    },
    vertexShader,
    fragmentShader,
  });
  return {
    mesh: new T.Mesh(geo, mat),
    setDropArea(visible: boolean, sideways: boolean) {
      if (!visible) area.set(0, 0);
      else area.set(sideways ? 4.5 : 5.8, sideways ? 5.8 : 4.5);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      cloth.dispose();
      wood.dispose();
    },
  };
}
