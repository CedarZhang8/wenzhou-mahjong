// Landmarks in scan coordinates, shared by the active and resting hands.
export const fingerFeatures = `
float enamel(vec3 p,vec3 middle,vec2 radius,float slope){
  vec2 q=p.xy-middle.xy;
  q.x-=q.y*slope;
  vec2 d=abs(q/radius);
  d.x*=1.-.092*q.y/radius.y;
  return pow(dot(d*d,d),1./3.)+clamp((middle.z-p.z)*260.,0.,10.);
}
float skinCrease(vec3 p,vec3 center){
   vec2 d=(p.xy-center.xy)*vec2(14.,22.);
   return exp(-dot(d,d))*smoothstep(center.z,center.z+.03,p.z);
}
float cuticle(vec3 p) {
  float d=enamel(p,vec3(.096,.831,.098),vec2(.045,.064),.05);
  d=min(d,enamel(p,vec3(-.085,.892,.094),vec2(.045,.066),.0));
  d=min(d,enamel(p,vec3(-.242,.793,.091),vec2(.043,.058),-.09));
  d=min(d,enamel(p,vec3(-.432,.591,.049),vec2(.037,.052),-.27));
  return min(d,enamel(p,vec3(.409,.413,.037),vec2(.048,.061),.50));
}
`;

// Changes in cross-section are easiest to see in the hand held in
// profile. On a curled hand the tendons stand proud of the metacarpals,
// the soft pad flattens, and there is a narrow waist between two joints.
// x, y, z are in the bind frame; offset along each target's own normal.
const joints = [
  [0.081, 0.302, 0.546, 0.734, 0.092, 0.043],
  [-0.076, 0.324, 0.571, 0.777, 0.096, -0.023],
  [-0.215, 0.282, 0.541, 0.724, 0.091, -0.097],
  [-0.359, 0.222, 0.406, 0.531, 0.053, -0.189],
];
export function profileRelief(x: number, y: number, z: number, dorsal: number) {
  if (y < -0.27 || x > 0.212 + 0.06 * y) return 0;
  const digit = x > 0 ? 0 : x > -0.154 ? 1 : x > -0.301 ? 2 : 3;
  const [base, root, pip, dip, depth, slope] = joints[digit];
  const axis = base + slope * (y - root);
  const across = x - axis;
  const bell = (v: number, w: number) => Math.exp((-v * v) / (w * w));
  const ridge = bell(across, 0.043);
  const tension = [0.63, 1, 0.54, 0.36][digit];
  const tendon =
    bell(y - 0.092, 0.184) *
    bell(across - 0.028 * (y - root) - 0.006 * Math.sin(y * 14), 0.056) *
    tension;
  const top = Math.max(0, dorsal);
  const flex = bell(y - pip, 0.047);
  const tip = bell(y - dip, 0.033);
  const knuckle =
    bell(y - root, 0.058) * bell(across, 0.06) * (0.6 + 0.53 * tension);
  const pad = bell(y - dip - 0.073, 0.054);
  const shaft =
    bell(y - (pip + dip) * 0.5, 0.071) + bell(y - (pip + root) * 0.5, 0.088);
  const dorsalJoint =
    top *
    (0.026 * knuckle + 0.009 * tendon + 0.011 * flex * ridge + 0.005 * tip);
  const radial = 0.002 * flex + 0.003 * tip + 0.005 * pad + 0.009 * shaft;
  const inside = bell(z - depth + 0.049, 0.036);
  return (
    dorsalJoint +
    radial -
    0.004 * inside * (tip + flex) -
    0.004 * tendon * (1 - top)
  );
}
