import * as THREE from 'three';
import { themeUniforms } from './themes.js';
import { eruptUniforms, ERUPT_GLSL } from './Eruption.js';
import { bankGrassTexture } from './grassTexture.js';

// ==============================================================================
// POND — organic wobbly-circle basin with depth, a muddy bank, and a live water
// surface. The outline is a radius function R(theta) built from a few low-order
// sine harmonics, so the shape is a slightly uneven circle that loops seamlessly.
// ==============================================================================

const TAU = Math.PI * 2;
// (x frequency, z frequency, angular speed, amplitude), shared with the water shader.
const SWELL_A = new THREE.Vector4(0.25, 0, 0.9, 0.05);
const SWELL_B = new THREE.Vector4(0.08, 0.31, -1.1, 0.04);

const MAX_RIPPLES = 8;
export const FISH_TRAIL = 8;   // fish wake samples (lava look)
export const MAX_PAD_RING = 32; // nearest pads the boiling-edge ring circles (lava look)
// Basin drops to full depth by this normalised radius (shallows = the band beyond it).
const SHELF_IN = 0.5;

// ==============================================================================
// WATER SHADER — ported from Fling-Frog's pondWater.frag. The water is opaque:
// instead of blending over the basin mesh it looks *through* the surface at a
// procedural pond bed (same depth profile as floorAt), so we get:
//   1. surface slope from crossing travelling waves (+ splash ripples),
//   2. refraction: the bed lookup shifts by that slope, more in deep water,
//   3. light on the bed: drifting dappled sun + a wobbly caustic net,
//   4. the water column: teal absorption, then fog into the deep colour,
//   5. the surface: fresnel sky, broken glints, sparse whitecaps.
// Units are metres (Fling-Frog px / 22.5). The result feeds MeshStandardMaterial
// as diffuse, so frog / pad shadows still land on the water.
// ==============================================================================
const WATER_GLSL = /* glsl */ `
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform float uRippleR[${MAX_RIPPLES}];
uniform float uRippleTime;
uniform float uPondR;
uniform vec3 uHarm[4];          // (k, amp, phase) outline harmonics
uniform float uShelfIn;         // floorAt shelf start (normalised radius)
uniform float uDepth;           // deepest point below the surface (m)
varying vec3 vRipWorld;

// Theme-driven (see themes.js); shared uniforms so one write updates every material.
uniform vec3 uWaterShallow, uWaterDeep, uWaterReflect, uWaterFoam;
uniform float uWaterGlow, uAbsorb, uFresnel, uCausticGain, uGlintGain, uCapGain, uCapCover, uWaveSpeed;
#define WATER_TINT    uWaterShallow
#define WATER_DEEP    uWaterDeep
#define SKY_TINT      uWaterReflect
#define CAUSTIC_CELL  4.2
#define CAUSTIC_GAIN  uCausticGain
#define GLINT_GAIN    uGlintGain
#define CAP_GAIN      uCapGain
#define CAP_COVER     uCapCover
// Lava look (off in the marsh: every lava branch is skipped while its amount is 0).
uniform vec3 uLavaCool, uLavaHot, uLavaBright, uLavaCrustCol;
uniform float uLavaMix, uLavaHeat, uLavaRiver, uLavaCrust, uLavaFlow, uPadBoil, uPadHeat;
uniform vec4 uPadRing[${MAX_PAD_RING}];   // (x, z, radius, 1 = live pad)
uniform vec4 uFishTrail[${FISH_TRAIL}];   // (x, z, age 0..1, strength): [0] = the fish now

float wHash(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
vec2 wHash2(vec2 p){ p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
float wNoise(vec2 p){
  vec2 i=floor(p), f=fract(p), u=f*f*(3.0-2.0*f);
  return mix(mix(wHash(i),wHash(i+vec2(1,0)),u.x), mix(wHash(i+vec2(0,1)),wHash(i+vec2(1,1)),u.x), u.y);
}

float shoreR(vec2 p){
  float th=atan(p.y,p.x), s=1.0;
  for(int i=0;i<4;i++) s+=uHarm[i].y*sin(uHarm[i].x*th+uHarm[i].z);
  return uPondR*s;
}
// 0 at the shore .. 1 at the deep flat bottom (matches Pond.floorAt).
float depthAt(vec2 p){
  float u=length(p)/shoreR(p);
  return 1.0-smoothstep(uShelfIn,1.0,u);
}
vec2 wave(vec2 p, vec2 dir, float len, float speed, float amp, float t){
  float k=6.2831/len; return dir*(amp*cos(k*dot(dir,p)-speed*k*t));
}
vec2 waveDomain(vec2 p, float t){
  return p+1.8*vec2(wNoise(p/11.5+t*0.05), wNoise(p/11.5+7.3-t*0.05));
}
vec2 surfaceSlope(vec2 p, float t){
  vec2 q=waveDomain(p,t);
  vec2 s=wave(q,vec2(0.80,0.60),9.3,0.98,0.34,t);
  s+=wave(q,vec2(-0.45,0.89),6.0,0.80,0.26,t);
  s+=wave(q,vec2(0.97,-0.24),3.7,0.62,0.20,t);
  s+=wave(q,vec2(-0.70,-0.71),2.3,0.49,0.14,t);
  return s;
}
float crestFoam(vec2 q, vec2 dir, float len, float speed, float t, float seed){
  vec2 along=vec2(-dir.y,dir.x);
  float a=dot(q,along), d=dot(q,dir)-speed*t;
  // Bend each crest line and vary its spacing so rows don't line up into a grid.
  float k=6.2831/len;
  float bend=(wNoise(vec2(a/(len*1.7),d/(len*2.3))+seed)-0.5)*3.2;
  float ph=k*(d+bend)+seed*1.7, h=sin(ph);
  float crest=smoothstep(0.9,0.99,h)+0.4*smoothstep(0.7,0.93,h)*step(0.0,cos(ph));
  // Which crest row we're on: give each row its own breakup pattern + strength.
  float row=floor(ph/6.2831+0.25);
  float rowAmt=0.35+0.65*fract(sin(row*12.9898+seed*78.233)*43758.5453);
  vec2 np=vec2(a/0.98,d/0.53)+seed+row*vec2(3.7,1.3);
  float patchy=smoothstep(0.35,0.7,wNoise(vec2(a,d)/(len*0.9)+seed*2.1+row*0.61));
  return crest*rowAmt*patchy*smoothstep(0.56,0.8,wNoise(np)*0.65+wNoise(np*2.7+3.1)*0.35);
}
float whitecaps(vec2 p, float t){
  vec2 q=waveDomain(p,t)+2.4*(vec2(wNoise(p/4.9+t*0.07),wNoise(p/4.9+2.9-t*0.06))-0.5);
  float gust=smoothstep(1.0-CAP_COVER,1.0-CAP_COVER+0.3,wNoise(p/31.0+vec2(t*0.025,-t*0.015)));
  if(gust<=0.0) return 0.0;
  float f=crestFoam(q,vec2(0.80,0.60),9.3,0.98,t,0.0)+crestFoam(q,vec2(-0.45,0.89),6.0,0.80,t,5.3)*0.6
          +crestFoam(q,vec2(0.97,-0.24),3.7,0.62,t,11.9)*0.45;
  return min(f,1.0)*(0.55+0.45*wNoise(p/0.2+vec2(t*0.8,0.0)))*gust;
}
float cellEdge(vec2 p, float t){
  vec2 i=floor(p), f=fract(p); float d1=8.0, d2=8.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y), o=0.5+0.42*sin(t+6.2831*wHash2(i+g)), r=g+o-f; float d=dot(r,r);
    if(d<d1){d2=d1;d1=d;} else if(d<d2){d2=d;}
  }
  return sqrt(d2)-sqrt(d1);
}
float caustic(vec2 world, float t){
  vec2 p=world/CAUSTIC_CELL;
  vec2 w=vec2(wNoise(p*0.55+t*0.10),wNoise(p*0.55+4.1-t*0.09));
  w+=0.5*vec2(wNoise(p*1.3-t*0.14),wNoise(p*1.3+9.7+t*0.12));
  p+=(w-0.75)*1.1;
  float e1=cellEdge(p,t*0.55), e2=cellEdge(p*1.45+3.7,t*0.75+2.0);
  float wv=0.08+0.12*w.x;
  float c1=1.0-smoothstep(0.0,wv,e1), c2=1.0-smoothstep(0.0,wv*0.8,e2);
  return c1*0.65+c2*0.4+c1*c2*0.9;
}
// ---- Lava: one heat value through a black-body ramp ----
vec2 lavaCells(vec2 p, float t){
  vec2 i=floor(p), f=fract(p); float d1=8.0, d2=8.0, id=0.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y), h=wHash2(i+g), o=0.5+0.4*sin(t+6.2831*h), r=g+o-f; float d=dot(r,r);
    if(d<d1){d2=d1;d1=d;id=h.x;} else if(d<d2){d2=d;}
  }
  return vec2(sqrt(d2)-sqrt(d1), id);
}
vec3 lavaRamp(float k){
  vec3 c=mix(uLavaCool*0.7,uLavaCool,smoothstep(0.0,0.2,k));
  c=mix(c,uLavaHot,smoothstep(0.2,0.56,k));
  c=mix(c,uLavaBright,smoothstep(0.6,0.95,k));
  return c*(1.0+0.5*smoothstep(1.0,1.4,k));
}
// Churning pools with bright rivers along the seams, a fine crackle, sparks, and a
// cooled crust skinning over against the bank. Metres; stir = splash ripple energy.
// A fish swimming under the lava: the surface bulges and churns bright over its back,
// and rings roll out behind it along its trail. Returns (heat, push.x, push.y).
vec3 fishDisturb(vec2 w, float t){
  vec3 o=vec3(0.0);
  vec4 h=uFishTrail[0];
  if(h.w<=0.0) return o;
  // Head: a crust hump rides over the fish's back (dark, stretched along its swim
  // direction) with molten lava welling up hot around it.
  vec2 dir=h.xy-uFishTrail[2].xy; float dm=length(dir);
  dir=dm>0.05?dir/dm:vec2(0.0,1.0);
  vec2 d0=w-h.xy;
  vec2 loc=vec2(dot(d0,dir),dot(d0,vec2(-dir.y,dir.x)));
  float e=length(loc/vec2(2.2,1.2));
  float hump=1.0-smoothstep(0.55,1.0,e);
  float rim=exp(-pow((e-1.1)/0.28,2.0));
  float pulse=0.8+0.2*sin(t*5.0);
  o.x+=h.w*(rim*0.9*pulse-hump*0.55);
  o.yz+=h.w*d0/max(length(d0),1e-3)*hump*0.7;
  // Wake: rings rolling out from where it has been, and a churned hot streak.
  for(int i=1;i<${FISH_TRAIL};i++){
    vec4 f=uFishTrail[i];
    if(f.w<=0.0) continue;
    vec2 d=w-f.xy; float dl=length(d);
    float age=f.z, live=1.0-age;
    float r=1.4+age*3.6;
    float ring=exp(-pow((dl-r)/(0.4+age*0.5),2.0))*live*live;
    float blob=exp(-dl*dl/(1.4+age*2.5))*live;
    o.x+=f.w*(blob*0.45*(0.75+0.25*sin(t*6.0+dl*3.0-float(i)))+ring*0.55);
    o.yz+=f.w*ring*d/max(dl,1e-3)*1.3;
  }
  return o;
}
vec3 lavaSurface(vec2 w, float tReal, float stir){
  float t=tReal*uLavaFlow;
  vec3 fishD=fishDisturb(w,tReal);
  w-=fishD.yz;
  vec2 p=w/15.0;
  vec2 flow=vec2(wNoise(p+vec2(t*0.022,-t*0.016)),wNoise(p+5.2+vec2(-t*0.018,t*0.02)))-0.5;
  flow+=0.25*(vec2(wNoise(p*3.1-t*0.04),wNoise(p*3.1+8.3+t*0.035))-0.5);
  vec2 q=w+flow*8.0;
  float hot=smoothstep(0.4,0.72,wNoise(p*0.7+3.1+vec2(t*0.01,t*0.007)));
  vec2 pool=lavaCells(q/9.0,t*0.1);
  float width=0.2*(0.16+0.84*hot*hot);
  float river=exp(-pool.x/width);
  float core=1.0-smoothstep(0.0,width*0.35,pool.x);
  float cool=smoothstep(0.12,0.8,pool.y)*smoothstep(0.05,0.42,pool.x);
  float lip=smoothstep(0.02,0.12,pool.x)*(1.0-smoothstep(0.12,0.3,pool.x));
  vec2 fq=q+0.9*(vec2(wNoise(q/2.1),wNoise(q/2.1+4.7))-0.5);
  float fine=cellEdge(fq/2.8+7.7,t*0.16+2.0);
  float crack=exp(-fine/(0.03+0.05*wNoise(q/4.5+2.2)));
  float body=wNoise(q/3.2+flow*1.6+vec2(t*0.03,-t*0.02))*0.65+wNoise(q/1.3+flow*3.0)*0.35;
  float k=uLavaHeat+(body-0.5)*0.4+0.08*hot;
  k-=cool*0.35*(0.75+0.5*body);
  k+=lip*0.07*cool;
  k+=crack*0.17*(0.6+0.8*hot)*(1.0-0.45*cool);
  k+=river*uLavaRiver*(0.5+0.5*hot)+core*0.2*(0.4+0.6*hot);
  k*=1.0+0.06*sin(t*0.8+pool.y*40.0);
  vec2 sp=q/0.6;
  float spark=step(0.965,wHash(floor(sp)))*(1.0-smoothstep(0.1,0.34,length(fract(sp)-0.5)));
  k+=spark*0.45*(0.5+0.5*sin(t*3.0+wHash(floor(sp)+9.1)*40.0))*(0.25+0.75*river);
  k+=stir*0.4+fishD.x;
  vec3 col=lavaRamp(k)+uLavaHot*0.16*river*hot;
  float dC=length(w), sr=shoreR(w);
  float shore=smoothstep(sr-7.0,sr-0.4,dC);
  float crust=shore*smoothstep(0.03,0.2,min(pool.x,fine*0.6+0.04))*uLavaCrust;
  return mix(col,uLavaCrustCol*(0.7+0.6*body),crust);
}
${ERUPT_GLSL}
// Boiling ring hugging each pad's edge: bubbles in water, swelling domes that
// burst in lava. Returns premultiplied-ish colour + coverage.
vec4 padBoilRing(vec2 w, float t){
  vec4 acc=vec4(0.0);
  for(int i=0;i<${MAX_PAD_RING};i++){
    vec4 pr=uPadRing[i];
    if(pr.w<=0.0) continue;
    vec2 dv=w-pr.xy; float R=pr.z, d=length(dv), rn=d/R;
    if(rn<0.92||rn>1.6) continue;
    // hot shimmer band pressed against the pad
    float band=smoothstep(1.55,1.0,rn)*smoothstep(0.92,1.02,rn)*uPadHeat*pr.w;
    acc.rgb+=mix(vec3(1.0,0.85,0.7),uLavaHot,gLM)*band*(0.08+0.06*wNoise(w*3.0+t*1.5));
    float cells=floor(10.0+R*4.0);
    float ang=atan(dv.y,dv.x)/6.2831+0.5;
    for(int ring=0;ring<2;ring++){
      float off=float(ring)*0.5;
      float cell=mod(floor(ang*cells+off),cells);
      float h1=wHash(vec2(cell,float(i)*3.7+off)), h2=wHash(vec2(cell+3.1,float(i)*1.3+off));
      if(h1>uPadBoil*1.15) continue;
      float life=fract(t*mix(0.9+1.6*uPadBoil,0.4+0.45*uPadBoil,gLM)*(0.7+0.6*h2)+h1*7.0+off*3.0);
      float a=(cell+0.5-off)/cells*6.2831-3.14159;
      vec2 c=pr.xy+vec2(cos(a),sin(a))*R*(1.1+0.26*h2);
      float full=R*mix(0.04+0.08*h1,0.08+0.1*h1,gLM);
      float size=full*(0.3+0.7*pow(min(life/0.8,1.0),0.6));
      float bd=length(w-c), e=0.04;
      float fade=1.0-smoothstep(0.8,1.0,life);
      float top=1.0-clamp(bd/size,0.0,1.0);
      float dome=(1.0-smoothstep(size-e,size+e,bd))*fade;
      float rim=(1.0-smoothstep(e,e*3.0,abs(bd-size)))*fade;
      // water: a bright rim and faint fill; lava: a dark skin stretched hot over the top
      vec3 skin=mix(uLavaCool,uLavaHot,smoothstep(0.0,0.5,top));
      skin=mix(skin,uLavaBright,smoothstep(0.15,0.95,top)*life*life);
      vec3 bc=mix(uWaterFoam*(rim*0.85+dome*0.2),skin*dome+uLavaBright*rim*smoothstep(0.6,0.8,life)*0.7,gLM);
      float cov=mix(clamp(rim*0.85+dome*0.25,0.0,1.0),dome,gLM);
      acc.rgb=bc+acc.rgb*(1.0-cov); acc.a=cov+acc.a*(1.0-cov);
    }
  }
  return acc;
}

// Splash ripples: travelling ring packets that tilt the surface.
void ripples(vec2 p, inout vec2 slope, inout float foam){
  for(int i=0;i<${MAX_RIPPLES};i++){
    vec4 r=uRipples[i]; float age=uRippleTime-r.z;
    if(r.w<=0.0||age<0.0||age>4.0) continue;
    vec2 dv=p-r.xy; float d=max(length(dv),1e-3), r0=uRippleR[i];
    float front, env, ph;
    if(r0>0.0){
      // Sharp ring: a thin crisp circle launched from radius r0 (e.g. a pad's rim).
      front=r0+age*2.6;
      float x=d-front;
      env=exp(-x*x/0.06)*exp(-age*1.1)*step(r0*0.9,d)/(1.0+age*0.6);
      ph=x*14.0;
    } else {
      front=age*3.2;
      env=exp(-(d-front)*(d-front)/1.4)*exp(-age)/(1.0+d*0.25);
      ph=(d-front)*5.0;
    }
    slope+=(dv/d)*(r.w*env*9.0*sin(ph));
    foam+=r.w*env*max(0.0,cos(ph));
  }
}

// Returns water colour (rgb) + coverage (a). The water is alpha-blended over the
// real basin mesh: shallow water is nearly clear, deep water nearly opaque.
vec4 pondWater(vec2 world, vec3 viewDir, float tReal, out vec2 slope, out float sparkle){
  float t=tReal*uWaveSpeed;
  slope=surfaceSlope(world,t);
  float foam=0.0;
  ripples(world,slope,foam);

  // Absorption by real metres of water: clear shallows, murky depths.
  float depthM=depthAt(world)*uDepth;
  vec3 col=mix(WATER_TINT,WATER_DEEP,1.0-exp(-depthM*uAbsorb));
  col*=mix(1.0,0.6,1.0-exp(-depthM*0.05));      // darkens on into the deep
  float alpha=mix(0.10,0.93,1.0-exp(-depthM*0.11));

  // Fresnel sky: more reflection (and less see-through) at grazing angles.
  float fres=0.07+uFresnel*pow(1.0-abs(viewDir.y),4.0);
  col=mix(col,SKY_TINT,fres);
  alpha=mix(alpha,1.0,fres);

  float facing=dot(slope,normalize(vec2(-0.35,-0.94)));
  float glint=smoothstep(0.30,0.55,facing)*smoothstep(0.72,0.9,wNoise(world/1.0+vec2(t*0.6,-t*0.4)));
  sparkle=glint*GLINT_GAIN;
  float cap=clamp(whitecaps(world,t)*CAP_GAIN+foam*2.0,0.0,0.85);
  col=mix(col,uWaterFoam,cap);
  alpha=max(alpha,cap);
  alpha=max(alpha,sparkle);

  float lm=lavaMask(world,uLavaMix);
  gLM=lm;
  if(uBoil>0.0&&lm<1.0){
    float bk=uBoil*(1.0-lm);
    vec2 br=boilRoll(world,tReal);
    col*=1.0+(br.x-0.5)*0.45*bk;
    col+=uWaterReflect*smoothstep(0.55,0.75,br.x)*0.07*bk;
    col=mix(col,uWaterFoam,br.y*0.3*bk);
    alpha=max(alpha,max(br.y*0.3,0.25)*bk);
  }
  if(lm>0.0){
    col=mix(col,lavaSurface(world,tReal,foam),lm);
    alpha=mix(alpha,1.0,lm);
    if(uVentOn>0.5) col+=uLavaBright*lm*(1.0-lm)*1.4; // hot advancing front
  }
  if(uPadBoil>0.0||uPadHeat>0.0){
    vec4 b=padBoilRing(world,tReal);
    col=b.rgb+col*(1.0-b.a);
    alpha=max(alpha,b.a);
  }

  // Shade under the bank.
  float dC=length(world);
  col*=mix(1.0,0.86,smoothstep(shoreR(world)-6.0,shoreR(world)+1.0,dC));
  return vec4(col,alpha);
}

// Light reaching the bed: drifting sun dapple + caustic net (used by the basin).
vec3 bedLight(vec2 world, float t){
  vec2 slope=surfaceSlope(world,t);
  float sun=smoothstep(0.25,0.8,wNoise(world/25.0+vec2(t*0.018,t*0.011))*0.75+wNoise(world/9.3-vec2(t*0.03,0.0))*0.35);
  float c=caustic(world+slope*0.45,t)*(0.35+0.9*sun);
  return vec3(1.0,0.98,0.82)*c*CAUSTIC_GAIN;
}
`;

export class Pond {
  constructor({
    radius = 100,     // average shoreline radius
    depth = 4,      // deepest point of the basin, below the water line
    waterLevel = 0,   // y of the water surface (the frog's play plane)
    bankWidth = 40,  // how far the muddy/grassy bank extends past the shore
    seed = 7,
  } = {}) {
    this.radius = radius;
    this.depth = depth;
    this.waterLevel = waterLevel;
    this.bankWidth = bankWidth;
    this.group = new THREE.Group();
    this.group.name = 'Pond';

    // --- Outline: sum of a few harmonics with seeded phases/amplitudes ---
    const rand = mulberry32(seed);
    this.harmonics = [
      { k: 2, a: 0.07 }, { k: 3, a: 0.05 }, { k: 5, a: 0.025 }, { k: 7, a: 0.012 },
    ].map(h => ({ ...h, a: h.a * (0.7 + rand() * 0.6), phase: rand() * TAU }));

    this.rippleUniforms = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -99, 0));
    this.rippleRadii = new Array(MAX_RIPPLES).fill(0);
    this.rippleTime = { value: 0 };
    this.vortex = { value: new THREE.Vector4(0, 0, 1, 0) }; // whirlpool (x, z, radius, on 0..1), written by Whirlpool.js
    /** (x, z, r, live) per pad for the lava boiling ring; main.js fills it while padBoil > 0. */
    this.padRing = Array.from({ length: MAX_PAD_RING }, () => new THREE.Vector4());
    this.fishTrail = Array.from({ length: FISH_TRAIL }, () => new THREE.Vector4());
    this._fishT = 0;
    this._rippleNext = 0;
    this._buildBasin();
    this._buildBank();
    this._buildWater();
  }

  /** Shoreline radius at angle theta (radians). */
  radiusAt(theta) {
    let s = 1;
    for (const h of this.harmonics) s += h.a * Math.sin(h.k * theta + h.phase);
    return this.radius * s;
  }

  /** Shoreline radius in the direction of a world-space (x, z) point. */
  radiusToward(x, z) {
    return this.radiusAt(Math.atan2(z, x));
  }

  /** Bank surface height at angle theta, u = metres past the shore / bankWidth (matches the bank mesh). */
  bankY(theta, u) {
    return this.waterLevel - 0.04 + 3.0 * smoothstep(0, 0.55, u) + 0.8 * Math.sin(theta * 9 + u * 3) * u;
  }

  /** Ground height at world (x, z) if it is on the bank (past the shoreline), else null (water). */
  groundAt(x, z, margin = 0) {
    const th = Math.atan2(z, x), d = Math.hypot(x, z) - this.radiusAt(th);
    if (d < margin) return null;
    return Math.max(this.waterLevel + 0.02, this.bankY(th, Math.max(0, d) / this.bankWidth));
  }

  /** Basin floor height at normalized radius u (0 = centre, 1 = shore). */
  floorAt(u) {
    // Flat-ish bottom easing up into a sloped shelf near the shore.
    const shelf = 1 - smoothstep(SHELF_IN, 1.0, u);
    return this.waterLevel - 0.04 - this.depth * shelf;
  }

  /** Drop a ripple into the surface at world (x, z); amp ~0.1 m for a baseline splash. */
  /**
   * Lava look: a fish at (x, z) disturbs the surface (strength 0..1, 0 = none). Keeps a
   * short trail (one sample every 0.18 s, fading over ~1.4 s) for the wake. No allocation.
   */
  setFish(x, z, strength, dt) {
    const tr = this.fishTrail, LIFE = 1.4, EVERY = 0.18;
    for (let i = 1; i < tr.length; i++) tr[i].z = Math.min(1, tr[i].z + dt / LIFE);
    this._fishT += dt;
    if (this._fishT >= EVERY) {
      this._fishT = 0;
      for (let i = tr.length - 1; i > 1; i--) tr[i].copy(tr[i - 1]);
      tr[1].copy(tr[0]);
    }
    tr[0].set(x, z, 0, strength);
  }

  addRipple(x, z, amp = 0.1, ringRadius = 0) {
    if (this.frozen) return; // Frozen Pond: ice doesn't ripple
    this.rippleRadii[this._rippleNext] = ringRadius;
    const slot = this.rippleUniforms[this._rippleNext];
    this._rippleNext = (this._rippleNext + 1) % MAX_RIPPLES;
    slot.set(x, z, this._time ?? 0, amp);
  }

  /**
   * Let an object show through the water when it dips below the surface:
   * it draws after the water and fades into the water colour with depth,
   * the water surface blends over it, and it tints toward the deep colour.
   */
  addSubmersible(root) {
    const level = this.waterLevel;
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (m.userData.submersible) continue;
        m.userData.submersible = true;
        const prev = m.onBeforeCompile;
        m.onBeforeCompile = (sh, r) => {
          prev?.call(m, sh, r);
          if (sh.vertexShader.includes('vSubY')) return;
          sh.uniforms.uWaterY = { value: level };
          sh.uniforms.uSubDeep = themeUniforms.uSubDeep;
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nvarying float vSubY;')
            .replace('#include <project_vertex>', '#include <project_vertex>\nvSubY = (modelMatrix * vec4(transformed, 1.0)).y;');
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying float vSubY;\nuniform float uWaterY;\nuniform vec3 uSubDeep;')
            .replace('#include <dithering_fragment>', `#include <dithering_fragment>
  float sub = max(uWaterY - vSubY, 0.0);
  if (sub > 0.0) {
    // The blended water surface adds the rest of the absorption on top.
    vec3 shallowTint = gl_FragColor.rgb * vec3(0.75, 0.92, 0.92);
    gl_FragColor.rgb = mix(shallowTint, uSubDeep, 1.0 - exp(-sub * sub * 0.35));
  }`);
        };
        m.customProgramCacheKey = () => 'submersible-' + m.uuid;
        m.needsUpdate = true;
      }
    });
  }

  /** Swell height (relative to waterLevel) at local x,z; shared with floating things. */
  swellAt(x, z, time = this._time || 0) {
    return SWELL_A.w * Math.sin(SWELL_A.x * x + SWELL_A.y * z + SWELL_A.z * time)
      + SWELL_B.w * Math.sin(SWELL_B.x * x + SWELL_B.y * z + SWELL_B.z * time);
  }

  /** Swell slope [dy/dx, dy/dz] at x,z. */
  swellSlope(x, z, time = this._time || 0, out = []) {
    const a = SWELL_A.w * Math.cos(SWELL_A.x * x + SWELL_A.y * z + SWELL_A.z * time);
    const b = SWELL_B.w * Math.cos(SWELL_B.x * x + SWELL_B.y * z + SWELL_B.z * time);
    out[0] = a * SWELL_A.x + b * SWELL_B.x;
    out[1] = a * SWELL_A.y + b * SWELL_B.y;
    return out;
  }

  update(time) {
    this._time = time;
    this.rippleTime.value = time;
    const base = this.causticLight.userData.base ?? 0.55;
    this.causticLight.intensity = base * (1 + Math.sin(time * 1.3) * 0.15);
  }

  // ---------------------------------------------------------------- builders

  // Polar grid mesh: rings x segments, mapping (u, theta) -> world via fn.
  _polarGrid(rings, segs, fn, colorFn) {
    const verts = [], cols = [], idx = [];
    const c = new THREE.Color();
    for (let r = 0; r <= rings; r++) {
      const u = r / rings;
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * TAU;
        const p = fn(u, theta);
        verts.push(p.x, p.y, p.z);
        if (colorFn) { colorFn(u, theta, p, c); cols.push(c.r, c.g, c.b); }
      }
    }
    const row = segs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * row + s, b = a + 1, d = a + row, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  _buildBasin() {
    const deep = new THREE.Color('#1d2a22');
    const mid = new THREE.Color('#3b4a2c');
    const sand = new THREE.Color('#8a7f55');
    // Rings are packed toward the shore so the steep shelf stays smooth.
    const geo = this._polarGrid(72, 256, (u, t) => {
      const uu = Math.sqrt(u);
      const R = this.radiusAt(t) * uu;
      return new THREE.Vector3(Math.cos(t) * R, this.floorAt(uu), Math.sin(t) * R);
    }, (u, t, p, c) => {
      const uu = Math.sqrt(u);
      c.copy(deep).lerp(mid, smoothstep(SHELF_IN, SHELF_IN + 0.3, uu)).lerp(sand, smoothstep(SHELF_IN, 1.0, uu));
      const n = Math.sin(p.x * 0.31 + Math.sin(p.z * 0.23)) * Math.sin(p.z * 0.27 - p.x * 0.08)
        + 0.5 * Math.sin(p.x * 1.7 - p.z * 1.3) * Math.sin(p.z * 2.1 + p.x * 0.6);
      c.multiplyScalar(0.85 + n * 0.1);
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    this.basinMat = mat;
    this._addCaustics(mat, 'pond-basin-v2');
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'PondBasin';
    this.group.add(mesh);
  }

  /** Sun dapple + caustic net on anything under the water, fading with depth. */
  _addCaustics(mat, key) {
    const harm = this.harmonics.map(h => new THREE.Vector3(h.k, h.a, h.phase));
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev?.call(mat, sh, r);
      Object.assign(sh.uniforms, themeUniforms, eruptUniforms, {
        uRipples: { value: this.rippleUniforms },
        uRippleR: { value: this.rippleRadii },
        uRippleTime: this.rippleTime,
        uPondR: { value: this.radius },
        uHarm: { value: harm },
        uShelfIn: { value: SHELF_IN },
        uDepth: { value: this.depth },
        uWaterY: { value: this.waterLevel },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRipWorld;')
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
  #ifdef USE_INSTANCING
    vRipWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  #else
    vRipWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #endif`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + WATER_GLSL + '\nuniform float uWaterY;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    float sub = max(uWaterY - vRipWorld.y, 0.0);
    float reach = exp(-sub * 0.45) * smoothstep(0.0, 0.15, sub);
    totalEmissiveRadiance += diffuseColor.rgb * bedLight(vRipWorld.xz, uRippleTime) * reach * 0.9;
  }`);
    };
    mat.customProgramCacheKey = () => key;
  }

  /**
   * Scatter the rock / pebble and eelgrass kits (GLB libraries whose root
   * nodes are the variants) across the bed as instanced meshes.
   */
  populateBed({ rocks, grass, seed = 11 } = {}) {
    const rand = mulberry32(seed);
    const variants = gltf => {
      const out = [];
      gltf.scene.traverse(o => { if (o.isMesh) out.push(o); });
      return out;
    };
    // Rejection-sample a bed position within the [uMin, uMax] radius band.
    const place = (uMin, uMax) => {
      const t = rand() * TAU;
      const u = Math.sqrt(uMin * uMin + rand() * (uMax * uMax - uMin * uMin));
      const R = this.radiusAt(t) * u;
      return { x: Math.cos(t) * R, z: Math.sin(t) * R, y: this.floorAt(u), u };
    };
    const scatter = (mesh, count, uMin, uMax, sMin, sMax, sink, sway) => {
      const geo = mesh.geometry;
      const mat = mesh.material.clone();
      if (sway) this._addSway(mat);
      else this._addCaustics(mat, 'bed-' + mesh.name);
      const im = new THREE.InstancedMesh(geo, mat, count);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      const sc = new THREE.Vector3(), pos = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        const p = place(uMin, uMax);
        const k = sMin + rand() * (sMax - sMin);
        e.set((rand() - 0.5) * 0.25, rand() * TAU, (rand() - 0.5) * 0.25);
        q.setFromEuler(e);
        sc.set(k * (0.85 + rand() * 0.3), k * (0.8 + rand() * 0.4), k * (0.85 + rand() * 0.3));
        pos.set(p.x, p.y - sink * k, p.z);
        im.setMatrixAt(i, m.compose(pos, q, sc));
      }
      im.castShadow = !sway;
      im.receiveShadow = true;
      im.name = 'Bed_' + mesh.name;
      this.group.add(im);
    };
    if (rocks) {
      for (const v of variants(rocks)) {
        if (v.name.startsWith('Pebble')) scatter(v, 40, 0.80, 0.99, 0.5, 1.2, 0.05, false);
        else scatter(v, 10, 0.3, 0.97, 0.8, 2.2, 0.15, false);
      }
    }
    if (grass) {
      // Meadows in the mid-depths and up onto the shelf.
      for (const v of variants(grass)) scatter(v, 70, 0.45, 0.95, 1.2, 2.6, 0.02, true);
    }
  }

  /** Eelgrass: sway in the current (vertex bend grows with height) + caustics. */
  _addSway(mat) {
    mat.side = THREE.DoubleSide;
    this._addCaustics(mat, 'bed-grass');
    const caustic = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      caustic(sh, r);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uRippleTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  {
    vec3 ip = vec3(0.0);
    #ifdef USE_INSTANCING
      ip = instanceMatrix[3].xyz;
    #endif
    float h = max(transformed.y, 0.0);
    float ph = uRippleTime * 0.9 + ip.x * 0.35 + ip.z * 0.27;
    float bend = h * h * 0.35;
    transformed.x += bend * sin(ph);
    transformed.z += bend * 0.6 * sin(ph * 0.73 + 1.7);
  }`);
    };
    mat.customProgramCacheKey = () => 'bed-grass-sway';
  }

  _buildBank() {
    // Vertex colours multiply the painted grass tile: damp mud at the lip, grass beyond.
    const mud = new THREE.Color('#8f7a5a');
    const grass = new THREE.Color('#ffffff');
    const geo = this._polarGrid(20, 256, (u, t) => {
      const R = this.radiusAt(t) + u * this.bankWidth;
      // Lip rises just above water at the shore, rolls up, then levels off.
      const y = this.bankY(t, u);
      return new THREE.Vector3(Math.cos(t) * R, y, Math.sin(t) * R);
    }, (u, t, p, c) => {
      c.copy(mud).lerp(grass, smoothstep(0.02, 0.12, u));
    });
    // World-space UVs: one grass tile per 7 m.
    const P = geo.attributes.position, uvs = new Float32Array(P.count * 2);
    for (let i = 0; i < P.count; i++) { uvs[i * 2] = P.getX(i) / 7; uvs[i * 2 + 1] = P.getZ(i) / 7; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, map: bankGrassTexture() });
    this.bankMat = mat;
    // Lava look: the bank chars and smoulders with ember speckle (skipped while bankScorch is 0).
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { uSweep: eruptUniforms.uSweep, uBankScorch: themeUniforms.uBankScorch, uEmberColor: themeUniforms.uEmberColor, uTime: this.rippleTime });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBankW;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBankW = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec2 vBankW;
uniform float uBankScorch, uTime;
uniform vec3 uEmberColor;
uniform vec3 uSweep; // eruption fire sweep: (progress, on, start angle)
float bkHash(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
float bkNoise(vec2 p){ vec2 i=floor(p), f=fract(p), u=f*f*(3.0-2.0*f);
  return mix(mix(bkHash(i),bkHash(i+vec2(1,0)),u.x), mix(bkHash(i+vec2(0,1)),bkHash(i+vec2(1,1)),u.x), u.y); }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float bankS = uBankScorch;
  if (uSweep.y > 0.5) {
    float ad = abs(mod(atan(vBankW.y, vBankW.x) - uSweep.z + 3.14159265, 6.2831853) - 3.14159265) / 3.14159265;
    bankS *= 1.0 - smoothstep(uSweep.x - 0.015, uSweep.x + 0.005, ad);
  }
  if (bankS > 0.0) {
    // Burnt patches go to ash; the driest stretches still glow in thin seams.
    float patchN = bkNoise(vBankW / 6.0);
    diffuseColor.rgb *= mix(1.0, mix(0.35, 0.75, patchN), bankS);
    float seam = 1.0 - smoothstep(0.0, 0.06, abs(bkNoise(vBankW / 1.7 + 3.3) - 0.5));
    float smoulder = smoothstep(0.55, 0.8, patchN) * seam * (0.6 + 0.4 * sin(uTime * 2.0 + patchN * 30.0));
    totalEmissiveRadiance += uEmberColor * smoulder * bankS * 1.5;
  }`);
    };
    mat.customProgramCacheKey = () => 'pond-bank-scorch';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.name = 'PondBank';
    this.group.add(mesh);
  }

  _buildWater() {
    // Extend slightly past the shore so the edge tucks under the bank lip.
    this.waterGeo = this._polarGrid(40, 256, (u, t) => {
      const R = (this.radiusAt(t) + 1.0) * u;
      return new THREE.Vector3(Math.cos(t) * R, 0, Math.sin(t) * R);
    });
    this.waterGeo.computeBoundingSphere();
    this.waterGeo.boundingSphere.radius += SWELL_A.w + SWELL_B.w;
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.0 });
    const harm = this.harmonics.map(h => new THREE.Vector3(h.k, h.a, h.phase));
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, themeUniforms, eruptUniforms, {
        uRipples: { value: this.rippleUniforms },
        uRippleR: { value: this.rippleRadii },
        uRippleTime: this.rippleTime,
        uSwellA: { value: SWELL_A }, uSwellB: { value: SWELL_B },
        uPondR: { value: this.radius },
        uHarm: { value: harm },
        uShelfIn: { value: SHELF_IN },
        uDepth: { value: this.depth },
        uPadRing: { value: this.padRing },
        uFishTrail: { value: this.fishTrail },
        uVortex: this.vortex,
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
varying vec3 vRipWorld;
uniform vec4 uSwellA, uSwellB;
uniform float uRippleTime;`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
  vec2 swellPhase = vec2(dot(position.xz, uSwellA.xy), dot(position.xz, uSwellB.xy))
    + uRippleTime * vec2(uSwellA.z, uSwellB.z);
  vec2 swellGrad = cos(swellPhase) * vec2(uSwellA.w, uSwellB.w);
  vec2 slope = swellGrad.x * uSwellA.xy + swellGrad.y * uSwellB.xy;
  objectNormal = normalize(vec3(-slope.x, 1.0, -slope.y));`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  transformed.y += dot(sin(swellPhase), vec2(uSwellA.w, uSwellB.w));`)
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRipWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + WATER_GLSL + '\nuniform vec4 uVortex;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
  vec2 wSlope; float wSparkle;
  vec3 wView = normalize(vRipWorld - cameraPosition);
  vec4 wAll = pondWater(vRipWorld.xz, wView, uRippleTime, wSlope, wSparkle);
  vec3 wCol = wAll.rgb;
  // Lighting multiplies this back up; divide out roughly so the look matches the 2D tuning.
  vec4 diffuseColor = vec4(wCol * 0.42, wAll.a);
  // Whirlpool (x, z, radius, on): fade out over the funnel mesh, which is the surface there.
  if (uVortex.w > 0.0) {
    float vr = length(vRipWorld.xz - uVortex.xy) / uVortex.z;
    diffuseColor.a *= mix(1.0, smoothstep(0.35, 0.6, vr), uVortex.w);
  }`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  normal = normalize(normal + (viewMatrix * vec4(-wSlope.x * 0.35, 0.0, -wSlope.y * 0.35, 0.0)).xyz);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += wCol * (0.18 + uWaterGlow) + vec3(0.85, 0.97, 1.0) * wSparkle;`);
    };
    mat.customProgramCacheKey = () => 'pond-water-v5';
    const mesh = new THREE.Mesh(this.waterGeo, mat);
    mesh.position.y = this.waterLevel;
    mesh.receiveShadow = true;
    // Transparent pass: everything opaque (bed, rocks, weed, frog, pads) is
    // already drawn, so the water blends over whatever is underneath it.
    mat.transparent = true;
    mat.depthWrite = false;
    mesh.renderOrder = 2;
    mesh.name = 'PondWater';
    this.water = mesh;
    this.group.add(mesh);

    // Soft teal light under the surface to give the depth a glow.
    this.causticLight = new THREE.PointLight('#5fd0c0', 0.55, this.radius * 2.2, 1.6);
    this.causticLight.position.set(0, this.waterLevel - this.depth * 0.45, 0);
    this.group.add(this.causticLight);
  }
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
