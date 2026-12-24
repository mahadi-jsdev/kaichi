import { BLENDS, TRANSITIONS } from '@/core/types'
import { EFFECT, type EffectType } from '@/core/catalog'

/*
 * Every layer is a texture the size of the picture, with its first row at the top.
 * Layers hold premultiplied colour, so soft edges mix without dark fringes.
 */
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler3D;
in vec2 uv;out vec4 result;uniform vec2 res;
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
vec4 pre(vec4 c){return vec4(c.rgb*c.a,c.a);}
vec4 un(vec4 c){return c.a>.0001?vec4(c.rgb/c.a,c.a):vec4(0.);}
`

/** Puts a source on the picture: size, turn, place, crop, round corners and mask. */
export const PLACE = `${HEAD}
uniform sampler2D source;uniform vec2 fit;uniform vec2 pos;uniform vec2 scale;uniform float turn;uniform vec4 crop;uniform float corner;uniform vec2 flip;uniform int quarter;
uniform int mask;uniform bool invert;uniform vec4 box;uniform float maskTurn;uniform float maskRound;uniform float feather;uniform vec2 points[32];uniform int count;
uniform bool alphaOnly;
mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float rect(vec2 p,vec2 half_,float r){vec2 d=abs(p)-half_+r;return length(max(d,0.))+min(max(d.x,d.y),0.)-r;}
float path(vec2 p){float d=1e9,s=1.;for(int i=0,j=count-1;i<count;j=i,i++){vec2 a=points[i]*fit,b=points[j]*fit,e=b-a,w=p-a;vec2 q=w-e*clamp(dot(w,e)/max(dot(e,e),1e-6),0.,1.);d=min(d,dot(q,q));bvec3 c=bvec3(p.y>=a.y,p.y<b.y,e.x*w.y>e.y*w.x);if(all(c)||all(not(c)))s=-s;}return s*sqrt(d);}
void main(){
  vec2 s=max(abs(scale),1e-5);
  vec2 q=rot(-turn)*((uv-.5-pos)*res)/s;
  vec2 size=fit*(1.-crop.xz-crop.yw),centre=(crop.xz-crop.yw)*.5*fit;
  float k=min(s.x,s.y),d=rect((q-centre)*s,size*.5*s,corner*.5*min(size.x*s.x,size.y*s.y));
  float a=size.x<=0.||size.y<=0.?0.:clamp(.5-d,0.,1.);
  if(mask>0){
    vec2 m=rot(-maskTurn)*(q-box.xy*fit);float e;
    if(mask==1)e=rect(m,box.zw*fit*.5,maskRound*.5*min(box.z*fit.x,box.w*fit.y));
    else if(mask==2){vec2 r=max(box.zw*fit*.5,1e-3);float l=length(m/r);e=(l-1.)*min(r.x,r.y);}
    else e=path(m/max(box.zw,1e-3))*min(box.z,box.w);
    float f=max(feather*.5*min(fit.x,fit.y),1./k),c=smoothstep(f*.5,-f*.5,e);
    a*=invert?1.-c:c;
  }
  vec2 t=q/fit*flip+.5;
  if(quarter==1)t=vec2(t.y,1.-t.x);else if(quarter==2)t=1.-t;else if(quarter==3)t=vec2(1.-t.y,t.x);
  vec4 c=texture(source,clamp(t,0.,1.));
  result=alphaOnly?vec4(a):c*a;
}`

export const FLAT = `${HEAD}uniform vec4 colour;void main(){result=pre(colour);}`

/** To the screen: the picture's first row goes to the top. */
export const SHOW = `${HEAD}uniform sampler2D a;void main(){vec4 c=texture(a,vec2(uv.x,1.-uv.y));result=vec4(c.rgb,1.);}`

/** Brightness and two colour differences to RGB. Colour samples sit on the left pixel of each pair, hence the shift. */
export const YUV = `${HEAD}uniform sampler2D bright;uniform sampler2D u;uniform sampler2D v;uniform int paired;uniform vec2 weights;uniform int full;uniform float shift;
void main(){vec2 c=vec2(uv.x+shift,uv.y);float y=texture(bright,uv).r,b=texture(u,c).r-128./255.,r=(paired==1?texture(u,c).g:texture(v,c).r)-128./255.;
if(full==0){y=(y-16./255.)*255./219.;b*=255./224.;r*=255./224.;}
float red=y+2.*(1.-weights.x)*r,blue=y+2.*(1.-weights.y)*b;result=vec4(clamp(vec3(red,(y-weights.x*red-weights.y*blue)/(1.-weights.x-weights.y),blue),0.,1.),1.);}`

export const COPY = `${HEAD}uniform sampler2D a;void main(){result=texture(a,uv);}`

export const BLEND = `${HEAD}
uniform sampler2D under;uniform sampler2D over;uniform int mode;uniform float opacity;
vec3 clip(vec3 c){float l=luma(c),n=min(min(c.r,c.g),c.b),x=max(max(c.r,c.g),c.b);if(n<0.)c=l+(c-l)*l/(l-n);if(x>1.)c=l+(c-l)*(1.-l)/(x-l);return c;}
vec3 mixed(vec3 b,vec3 s){
  switch(mode){
    ${BLENDS.map((name, i) => {
      const code: Record<string, string> = {
        normal: 's', multiply: 'b*s', screen: 'b+s-b*s', overlay: 'mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,b))', 'hard-light': 'mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,s))',
        'soft-light': 'mix(b-(1.-2.*s)*b*(1.-b),b+(2.*s-1.)*(mix(((16.*b-12.)*b+4.)*b,sqrt(b),step(.25,b))-b),step(.5,s))',
        add: 'min(b+s,1.)', subtract: 'max(b-s,0.)', difference: 'abs(b-s)', darken: 'min(b,s)', lighten: 'max(b,s)',
        dodge: 'min(b/max(1.-s,1e-4),1.)', burn: '1.-min((1.-b)/max(s,1e-4),1.)', colour: 'clip(s+luma(b)-luma(s))', luminosity: 'clip(b+luma(s)-luma(b))',
      }
      return `case ${i}:return ${code[name]};`
    }).join('\n    ')}
  }
  return s;
}
void main(){
  vec4 b=texture(under,uv),s=texture(over,uv)*opacity;
  if(mode==0){result=s+b*(1.-s.a);return;}
  vec3 m=mixed(clamp(un(b).rgb,0.,1.),clamp(un(s).rgb,0.,1.));
  result=vec4(s.rgb*(1.-b.a)+b.rgb*(1.-s.a)+m*s.a*b.a,s.a+b.a*(1.-s.a));
}`

/** An adjustment layer: shows the changed picture where its shape is, the old one elsewhere. */
export const ADJUST = `${HEAD}uniform sampler2D under;uniform sampler2D over;uniform sampler2D shape;uniform float opacity;void main(){result=mix(texture(under,uv),texture(over,uv),texture(shape,uv).a*opacity);}`

export const GRADE = `${HEAD}
uniform sampler2D a;uniform sampler2D curves;uniform sampler3D lut;uniform float lutSize;uniform float lutMix;
uniform float exposure,contrast,highlights,shadows,whites,blacks,warmth,tint,saturation,vibrance,hue,fade;uniform vec3 lift,gamma,gain;
void main(){
  vec4 p=un(texture(a,uv));vec3 c=p.rgb;
  c=pow(max(c,0.),vec3(2.2))*exp2(exposure)*vec3(1.+warmth*.35,1.-tint*.25,1.-warmth*.35);
  c=pow(max(c,0.),vec3(1./2.2));
  float l=luma(c);
  c+=highlights*.35*smoothstep(.35,1.,l)*(1.-.4*l)+shadows*.35*(1.-smoothstep(0.,.65,l))*(.25+l);
  c=(c-blacks*-.15)/(1.-blacks*-.15)*(1.+whites*.25);
  c=(c-.45)*(contrast<0.?1.+contrast*.9:1.+contrast*1.6)+.45;
  c=c*(1.+gain)+lift*(1.-c);
  c=pow(max(c,0.),1./max(1.+gamma,.05));
  l=luma(c);
  float spread=max(max(c.r,c.g),c.b)-min(min(c.r,c.g),c.b);
  c=mix(vec3(l),c,max(0.,saturation*(1.+vibrance*(1.-clamp(spread*1.6,0.,1.)))));
  if(hue!=0.){float h=radians(hue),s=sin(h),k=cos(h);vec3 w=vec3(.57735);c=c*k+cross(w,c)*s+w*dot(w,c)*(1.-k);}
  c=clamp(c,0.,1.);
  vec3 u=c*(255./256.)+.5/256.;
  c=vec3(texture(curves,vec2(u.r,.5)).r,texture(curves,vec2(u.g,.5)).g,texture(curves,vec2(u.b,.5)).b);
  if(lutSize>1.)c=mix(c,texture(lut,c*(lutSize-1.)/lutSize+.5/lutSize).rgb,lutMix);
  c=mix(c,c*.78+.14,fade);
  result=pre(vec4(c,p.a));
}`

const HELP = `
uniform sampler2D a;uniform float t;uniform int pass;
vec4 src(vec2 p){return un(texture(a,1.-abs(mod(p,2.)-1.)));}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
vec3 hue2rgb(float h){return clamp(abs(mod(h*6.+vec3(0,4,2),6.)-3.)-1.,0.,1.);}
vec2 chr(vec3 c){return vec2(dot(c,vec3(-.1146,-.3854,.5)),dot(c,vec3(.5,-.4542,-.0458)));}
vec3 unchr(vec2 c){return vec3(1.5748*c.y,-.1873*c.x-.4681*c.y,1.8556*c.x);}
`
const built = new Map<string, string>()
/** Turns an entry of the effects list into a whole shader. */
export function effectShader(e: EffectType): string {
  let code = built.get(e.type)
  if (!code) {
    code = `${HEAD}${HELP}${e.settings.map((s) => `uniform float ${s.name};`).join('')}\nvec4 effect(){vec2 px=1./res;${e.code}}\nvoid main(){vec4 c=effect();result=pre(vec4(max(c.rgb,0.),clamp(c.a,0.,1.)));}`
    built.set(e.type, code)
  }
  return code
}
export const allShaders = () => [PLACE, YUV, FLAT, SHOW, COPY, BLEND, ADJUST, GRADE, TRANSITION, ...Object.values(EFFECT).map(effectShader)]

export const TRANSITION = `${HEAD}
uniform sampler2D from;uniform sampler2D to;uniform float p;uniform int kind;uniform float angle;uniform float time;
float hash(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
vec4 A(vec2 q){return q==clamp(q,0.,1.)?texture(from,q):vec4(0.);}
vec4 B(vec2 q){return q==clamp(q,0.,1.)?texture(to,q):vec4(0.);}
vec4 A2(vec2 q){return texture(from,1.-abs(mod(q,2.)-1.));}
vec4 B2(vec2 q){return texture(to,1.-abs(mod(q,2.)-1.));}
vec4 over(vec4 s,vec4 b){return s+b*(1.-s.a);}
void main(){
  vec2 dir=vec2(cos(angle),sin(angle));dir/=max(abs(dir.x),abs(dir.y));
  float e=p<.5?4.*p*p*p:1.-pow(-2.*p+2.,3.)*.5;
  vec4 a=A(uv),b=B(uv);
  switch(kind){
    ${TRANSITIONS.map((name, i) => {
      const code: Record<string, string> = {
        dissolve: 'result=mix(a,b,p);',
        'dip-black': 'result=p<.5?mix(a,vec4(0,0,0,1),p*2.):mix(vec4(0,0,0,1),b,p*2.-1.);',
        'dip-white': 'result=p<.5?mix(a,vec4(1),p*2.):mix(vec4(1),b,p*2.-1.);',
        wipe: 'vec2 n=vec2(cos(angle),sin(angle));float reach=abs(n.x)+abs(n.y);float d=dot(uv-.5,n)/reach+.5;result=mix(b,a,smoothstep(0.,.02,d-e*1.02));',
        slide: 'result=over(B(uv+dir*(1.-e)),a);',
        push: 'result=over(B(uv+dir*(1.-e)),A(uv-dir*e));',
        zoom: 'vec4 x=vec4(0.),y=vec4(0.);for(int i=0;i<12;i++){float j=(float(i)+hash(uv))/12.;x+=A2(.5+(uv-.5)/(1.+e*2.5+j*e*.6));y+=B2(.5+(uv-.5)/(1.-(1.-e)*.6-j*(1.-e)*.12));}result=mix(x/12.,y/12.,smoothstep(.35,.65,p));',
        spin: 'vec4 x=vec4(0.),y=vec4(0.);vec2 r=vec2(res.x/res.y,1.);for(int i=0;i<14;i++){float j=(float(i)+hash(uv))/14.-.5,s=sin(p*3.14159)*.35*j;float g=e*2.4+s,h=(e-1.)*2.4+s;vec2 q=(uv-.5)*r;x+=A2(mat2(cos(g),sin(g),-sin(g),cos(g))*q/r+.5);y+=B2(mat2(cos(h),sin(h),-sin(h),cos(h))*q/r+.5);}result=mix(x/14.,y/14.,smoothstep(.4,.6,p));',
        iris: 'float d=length((uv-.5)*vec2(res.x/res.y,1.))/length(vec2(res.x/res.y,1.)*.5);result=mix(b,a,smoothstep(0.,.015,d-e*1.02));',
        blur: 'float k=sin(p*3.14159)*.06;vec4 x=vec4(0.),y=vec4(0.);for(int i=0;i<32;i++){float g=float(i)*2.39996,l=sqrt((float(i)+.5)/32.)*k;vec2 o=vec2(cos(g),sin(g)*res.x/res.y)*l;x+=A2(uv+o);y+=B2(uv+o);}result=mix(x/32.,y/32.,smoothstep(.2,.8,p));',
        glitch: 'float k=sin(p*3.14159),s=floor(time*24.);float row=floor(uv.y*24.);float o=(hash(vec2(row,s))-.5)*step(.45,hash(vec2(row,s+3.)))*k*.35;vec2 q=uv+vec2(o,0.),c=vec2(.02*k,0.);bool n=hash(vec2(floor(uv.y*9.),s+5.))<p;vec4 m=n?B2(q):A2(q);result=vec4((n?B2(q+c):A2(q+c)).r,m.g,(n?B2(q-c):A2(q-c)).b,m.a);',
        luma: 'float l=luma(un(a).rgb);result=mix(a,b,smoothstep(l-.12,l+.12,p*1.24-.12));',
      }
      return `case ${i}:{${code[name]}break;}`
    }).join('\n    ')}
  }
}`
