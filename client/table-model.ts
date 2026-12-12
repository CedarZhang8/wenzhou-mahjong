import * as T from "three";
import felt from "./art/felt.webp";

// Continuous felt, brass inlay and layered hardwood lip in one indexed mesh.
export function makeTable(loaded: () => void) {
  const positions: number[] = [],
    bands: number[] = [],
    indices: number[] = [];
  const profile = [
    [8.71, 0.003, 0],
    [8.77, 0.045, 1],
    [8.79, 0.046, 2],
    [8.83, 0.063, 3],
    [9.23, 0.063, 4],
    [9.26, 0.065, 5],
    [9.34, 0.045, 6],
    [9.42, -0.06, 7],
    [9.42, -0.34, 8],
    [9.34, -0.44, 9],
    [9.21, -0.53, 10],
  ];
  const N = 24;
  for (const [j, [half, y, band]] of profile.entries()) {
    for (let i = 0; i < N; i++) {
      const k = Math.floor(i / 6),
        a = ((k + (i % 6) / 5) * Math.PI) / 2;
      const r = half - 8.33;
      positions.push(
        (k === 0 || k === 3 ? 8.33 : -8.33) + r * Math.cos(a),
        y,
        (k < 2 ? 8.33 : -8.33) + r * Math.sin(a),
      );
      bands.push(band);
      if (j > 0) {
        const a = j * N + i,
          b = j * N + ((i + 1) % N);
        indices.push(a - N, b - N, a, b - N, b, a);
      }
    }
  }
  for (let i = 1; i < N - 1; i++) indices.push(0, i + 1, i);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("band", new T.Float32BufferAttribute(bands, 1));
  geo.setIndex(indices);
  const cloth = new T.TextureLoader().load(felt, loaded);
  cloth.colorSpace = T.SRGBColorSpace;
  cloth.anisotropy = 4;
  const area = new T.Vector2();
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { area: { value: area }, cloth: { value: cloth } },
    vertexShader: `attribute float band; varying float b; varying vec2 v;
 void main(){v=position.xz;b=band;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec2 area;uniform sampler2D cloth; varying vec2 v; varying float b;
 void main(){
   vec3 color;
   if(b<.01){
     vec2 uv=vec2(v.x,-v.y)/17.42+.5;
     color=texture2D(cloth,uv).rgb*vec3(1.42,1.63,1.96)+vec3(.002,.009,.011);
     color*=1.14-.45*dot(v,v)/150.;
     if(area.x>0.){
       vec2 d=abs(v)-area;
       float edge=max(d.x,d.y);
       color+=vec3(.005,.035,.022)*(1.-smoothstep(-.24,0.,edge));
       color=mix(color,vec3(.98,.68,.28),.66*(1.-smoothstep(.012,.042,abs(edge))));
     }
   }else{
     vec2 p=abs(v.x)>abs(v.y)?v.xy:v.yx;
     float grain=sin(p.x*111.+2.*sin(p.y*1.3)+sin(p.y*.62));
     float shine=pow(max(0.,cos(p.y*.45-1.)),4.);
     color=vec3(.126,.042,.019)*(.72+grain*.17+.1*sin(p.x*380.+grain*4.)+.28*shine);
     if(b<1.||b>7.)color*=.34;
     if((b>1.&&b<2.)||(b>4.&&b<5.))color=vec3(.73,.4,.111)*(.64+.36*shine);
     if(b>6.&&b<7.)color+=vec3(.18,.09,.018)*(7.-b);
   }
   gl_FragColor=vec4(color,1.);
   #include <colorspace_fragment>
 }`,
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
    },
  };
}
