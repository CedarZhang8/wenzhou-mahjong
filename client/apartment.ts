// Finite walls and a distant facade seen through six individual panes.
// The same projection feeds the environment and the reflection in the
// lacquer. Coordinates of the casements were measured in the room plate.
export const apartment = `
uniform sampler2D reflectedSet,neighborhood;
uniform mat4 roomProjection;

vec2 projectSet(vec3 at){
  vec4 clip=roomProjection*vec4(at,1.);
  vec2 image=vec2(.0,-.185)+clip.xy/max(.001,clip.w)*vec2(.427,.40);
  return vec2(.493,.479)+image*vec2(.61,.565);
}
float interval(float x,float a,float b,float soft){
  return smoothstep(a-soft,a+soft,x)*(1.-smoothstep(b-soft,b+soft,x));
}
float pane(vec2 p,float soft){
  float t=(p.y-65.)/145.;
  float panel=interval(p.x,430.-t,511.-6.*t,soft);
  panel+=interval(p.x,527.-7.*t,653.-14.*t,soft);
  panel+=interval(p.x,663.-13.*t,802.-22.*t,soft);
  float bot=192.+.052*(p.x-442.);
  return panel*interval(p.y,67.,bot,soft);
}
vec3 outside(vec3 wall,vec3 direction,vec2 uv,vec3 base,float lod){
  vec2 p=vec2(uv.x,1.-uv.y)*vec2(836.,470.);
  if(p.x<425.||p.x>809.||p.y<59.||p.y>217.)return base;
  float clear=pane(p,.8+lod*.61);
  // Keep the curtain and the trailing plant in front of the glazing.
  if(p.x<499.&&p.y>145.)clear*=smoothstep(.018,.168,base.b);
  if(clear<.001)return base;
  vec3 facade=wall+direction*(320./max(.01,-direction.z));
  vec2 farUV=vec2(.5,.483)+(projectSet(facade)-vec2(.737,.724))*vec2(1.73,1.62);
  vec3 block=textureLod(neighborhood,farUV,lod+.38).rgb;
  vec3 haze=vec3(.699,.74,.786);
  vec3 beyond=mix(block,haze,.204)*vec3(.947,.974,1.012);
  return mix(base,beyond,clear*.956);
}
`;
