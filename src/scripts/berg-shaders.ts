const COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime, uAspect, uDist, uEye, uShift, uTan, uGlass;

float hash(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+7.1; a*=.5; } return s; }

float wave(float x){
  return .026*sin(x*1.7+uTime*.9)+.016*sin(x*3.9-uTime*1.3)+.008*sin(x*8.3+uTime*2.1);
}
vec3 waterColor(vec2 g){
  float d = max(-g.y,0.);
  vec3 c = mix(vec3(.055,.365,.425), vec3(.022,.205,.275), smoothstep(0.,1.9,d));
  c = mix(c, vec3(.012,.105,.16), smoothstep(1.2,5.2,d));
  c = mix(c, vec3(.010,.062,.102), smoothstep(4.5,10.,d));
  return c;
}`;

const GLASS = `
// The scene is a cutaway: a glass plane stands in front of the ice. This gives
// the world position where the current pixel meets that plane.
vec2 glass(){
  vec2 ndc = gl_FragCoord.xy/uRes*2.-1.;
  float t = uDist-uGlass;
  return vec2(ndc.x*uTan*uAspect*t, uEye+(ndc.y-uShift)*uTan*t);
}
`;

const PROJECT = `
vec4 project(vec3 p){
  float w = uDist-p.z;
  return vec4(p.x/(uTan*uAspect), (p.y-uEye)/uTan+uShift*w, (w*(80.+.5)-80.)/(79.5), w);
}`;

export const backgroundVertex = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0,1); }`;

export const backgroundFragment = `${COMMON}${GLASS}
out vec4 o;
void main(){
  vec2 g = glass();
  float dir = gl_FragCoord.y/uRes.y*2.-1.-uShift;
  float x = gl_FragCoord.x/uRes.x;
  float w = wave(g.x), px = uTan*2.*(uDist-uGlass)/uRes.y;
  vec3 c;
  if(g.y > w){
    float up = max(dir,0.);
    vec3 sky = mix(vec3(.965,.86,.83), vec3(.86,.905,.92), smoothstep(0.,.42,up));
    sky = mix(sky, vec3(.73,.82,.86), smoothstep(.35,1.5,up));
    sky += vec3(.09,.035,.01)*exp(-pow((x-.3)*2.4,2.)-up*4.5);
    float cloud = fbm(vec3(x*uAspect*1.3+uTime*.006, up*6., 2.));
    sky = mix(sky, vec3(.965,.965,.96), smoothstep(.45,.85,cloud)*.5*smoothstep(.02,.2,up));
    c = sky;
    if(dir<0. && uEye>0.){
      float t = -uEye/(dir*uTan);
      vec2 s = vec2((x*2.-1.)*uTan*uAspect*t, uDist-t);
      float r = fbm(vec3(s.x*1.6, s.y*.55+uTime*.12, uTime*.16));
      float far = smoothstep(uDist-uGlass, uDist*3.5, t);
      vec3 sea = mix(vec3(.20,.47,.53), vec3(.70,.78,.79), clamp(far*.85+(r-.45)*.9,0.,1.));
      // Here c is the sky at the horizon. The far sea fades into it, so no edge shows.
      c = mix(sea, c, smoothstep(.45,1.,far));
    }
  } else {
    c = waterColor(g);
    float d = -g.y;
    float slant = g.x+g.y*.38;
    float shaft = fbm(vec3(slant*1.15, uTime*.05, 1.))*fbm(vec3(slant*3.1, uTime*.08, 5.));
    c += vec3(.25,.55,.55)*smoothstep(.16,.5,shaft)*exp(-d*.42)*.6;
    c += vec3(.10,.20,.20)*exp(-d*3.2);
    c += vec3(.012,.03,.036)*(fbm(vec3(g*.7,uTime*.04))-.5);
    if(d>9.){
      // The sea floor: three ridges, the nearest one last.
      for(int i=0;i<3;i++){
        float f = float(i);
        float gx = g.x*(1.+f*.35)+f*17.;
        float top = 13.15+f*.55-.9*fbm(vec3(gx*.42,f*3.,1.))-.12*fbm(vec3(gx*3.1,f,2.));
        float body = smoothstep(0.,.03,d-top);
        float grain = fbm(vec3(gx*2.2,(d-top)*6.,f));
        vec3 rock = mix(vec3(.045,.20,.255), vec3(.014,.085,.125), smoothstep(0.,.9,d-top))*(.62+.24*f)*(.7+.6*grain);
        c = mix(c, rock, body);
      }
    }
  }
  float line = abs(g.y-w)/px;
  c = mix(c, vec3(.96,.99,.98), (1.-smoothstep(1.,3.,line))*.9);
  c += (hash(vec3(gl_FragCoord.xy,mod(uTime,9.)))-.5)*.018;
  o = vec4(c,1);
}`;

export const bergVertex = `${COMMON}${PROJECT}
in vec3 aPos, aNormal, aEdge;
uniform float uTurn, uX, uMirror;
out vec3 vLocal, vWorld, vNormal, vEdge;
vec3 turn(vec3 p){ float c = cos(uTurn), s = sin(uTurn); return vec3(p.x*c+p.z*s, p.y, p.z*c-p.x*s); }
void main(){
  vLocal = aPos;
  vEdge = aEdge;
  vNormal = turn(aNormal);
  vWorld = turn(aPos)*vec3(1,uMirror,1)+vec3(uX,0,0);
  gl_Position = project(vWorld);
}`;

export const bergFragment = `${COMMON}${GLASS}
in vec3 vLocal, vWorld, vNormal, vEdge;
uniform float uMirror, uDim;
out vec4 o;
float caustic(vec2 p){
  float v = 0.;
  for(int i=0;i<3;i++){
    float f = float(i);
    p += vec2(sin(p.y*1.7+uTime*.5+f), cos(p.x*1.5-uTime*.4+f*2.));
    v += 1./(1.+18.*abs(sin(p.x+p.y*.6)));
  }
  return v/3.;
}
// Nearly flat sheets of fractured ice inside the block, broken into short runs.
float fracture(vec3 p, vec3 dir, float scale){
  float d = abs(fract(dot(p,dir)*scale+.22*fbm(p*1.1))-.5);
  float run = smoothstep(.52,.68,fbm(p*1.3+dir*9.));
  return (1.-smoothstep(0.,.012*scale,d))*run;
}
void main(){
  vec2 g = glass();
  float w = wave(g.x);
  bool inAir = g.y>w;
  if(uMirror<0.){
    // Reflection of the tip, only on the strip of open water behind the glass.
    if(!inAir || vWorld.y>0.) discard;
    float ripple = noise(vec3(g.x*3., g.y*46., uTime*.7));
    o = vec4(.72,.83,.86, smoothstep(.3,.75,ripple)*.6*exp(vWorld.y*.7));
    return;
  }
  if((vWorld.y>0.)!=inAir) discard;

  // Round the edge between two facets by blending to the shared smooth normal.
  vec3 flatN = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  vec3 smoothN = normalize(vNormal); smoothN *= sign(dot(smoothN,flatN)+1e-4);
  float edge = min(vEdge.x,min(vEdge.y,vEdge.z));
  float chip = fbm(vLocal*5.);
  float bevel = 1.-smoothstep(0., inAir ? .07 : .16, edge+(chip-.5)*.09);
  vec3 n = normalize(mix(flatN, smoothN, bevel*.85));

  // Fine pits on the surface.
  vec3 q = vLocal*vec3(7.,4.5,7.);
  vec3 pit = vec3(noise(q),noise(q+19.),noise(q+41.))-.5;
  vec3 q2 = vLocal*21.;
  pit += .6*(vec3(noise(q2),noise(q2+19.),noise(q2+41.))-.5);
  n = normalize(n+pit*(inAir ? .22 : .26));

  vec3 tilted = vec3(vLocal.x*.5+vLocal.y*.35, vLocal.y*4.-vLocal.x*1.1, vLocal.z*.5);
  float strata = fbm(tilted);
  float veins = fracture(vLocal,vec3(.82,.5,.28),.9)+.7*fracture(vLocal,vec3(-.6,.74,.3),1.3)+.5*fracture(vLocal,vec3(.2,.96,-.2),1.1);
  float bubbles = smoothstep(.72,.95,noise(vLocal*vec3(17.,5.,17.)))*smoothstep(.45,.7,strata);
  float rim = pow(1.-clamp(n.z,0.,1.),2.5);

  vec3 c;
  if(inAir){
    float key = clamp(dot(n,normalize(vec3(-.55,.62,.5))),0.,1.);
    float fill = clamp(dot(n,normalize(vec3(.8,.15,.4))),0.,1.);
    c = mix(vec3(.30,.52,.62), vec3(.90,.945,.955), smoothstep(.05,1.,key));
    c += vec3(.075,.02,.0)*pow(key,4.)+vec3(.01,.05,.07)*fill;
    c = mix(c, vec3(.52,.76,.83), smoothstep(.42,.66,strata)*.32);
    c = mix(c, vec3(.44,.75,.84), rim*.5);
    c += .10*bevel*key+.05*bubbles-.10*veins*vec3(1.,.55,.4);
    // Wet ice at the waterline.
    float wet = exp(-max(vWorld.y-.04*chip,0.)*7.);
    c = mix(c, vec3(.16,.47,.55), wet*.72);
  } else {
    float d = -vWorld.y;
    float key = clamp(dot(n,normalize(vec3(-.42,.72,.55)))*.75+.25,0.,1.);
    vec3 lit = mix(vec3(.02,.21,.29), vec3(.47,.80,.84), key*key);
    lit += vec3(.10,.36,.40)*rim*.8;
    lit += vec3(.22,.42,.42)*bevel*key*.55;
    lit *= .74+.52*strata;
    lit += vec3(.32,.55,.56)*(veins*.34+bubbles*.30);
    lit += vec3(.45,.75,.72)*pow(caustic(vWorld.xz*1.5+vWorld.y*.7),2.)*exp(-d*.8)*1.1*max(n.y+.55,0.);
    lit *= mix(vec3(1), vec3(.16,.42,.58), 1.-exp(-d*.22));
    float fog = clamp(.14+.5*(1.-exp(-d*.16))+uDim, 0., .96);
    c = mix(lit, waterColor(g), fog);
  }
  c += (hash(vec3(gl_FragCoord.xy,3.))-.5)*.018;
  o = vec4(c,1);
}`;

export const lineVertex = `${COMMON}${PROJECT}
in vec3 aPos;
uniform float uTurn, uX;
out float vAt;
void main(){
  vAt = aPos.z;
  // The logo lies on the silhouette. The thread moves to the front of the ice with depth.
  float z = clamp(-aPos.y,0.,1.2);
  gl_Position = project(vec3(aPos.x*cos(uTurn)+z*sin(uTurn)+uX, aPos.y, z*cos(uTurn)-aPos.x*sin(uTurn)));
}`;

export const lineFragment = `${COMMON}
in float vAt;
uniform float uReach, uSoft, uAlpha;
out vec4 o;
void main(){
  float a = 1.-smoothstep(uReach-uSoft,uReach,vAt);
  if(a<.01) discard;
  o = vec4(vec3(.976,.435,.447)+.22*smoothstep(uReach-uSoft*3.,uReach,vAt)*step(.02,uSoft), a*uAlpha);
}`;

export const snowVertex = `${COMMON}${PROJECT}
in vec3 aPos;
uniform float uCenter, uSpan, uScale;
out float vA;
void main(){
  float y = uCenter+uSpan*(fract(aPos.y-uTime*.0035*(1.+aPos.z)-uCenter/uSpan)-.5)*1.3;
  float x = (aPos.x-.5)*uSpan*uAspect*1.2+.12*sin(uTime*.25+aPos.y*40.);
  vec4 p = project(vec3(x, y, aPos.z*2.4));
  gl_Position = p;
  gl_PointSize = uScale*(1.2+3.2*aPos.z*aPos.z*aPos.z);
  vA = .16+.4*aPos.z;
}`;

export const snowFragment = `${COMMON}${GLASS}
in float vA;
out vec4 o;
void main(){
  vec2 g = glass();
  if(g.y>wave(g.x)-.05) discard;
  float r = length(gl_PointCoord-.5)*2.;
  o = vec4(.75,.92,.93, vA*(1.-smoothstep(.3,1.,r)));
}`;
