import { still } from './anim'
import type { Anim, Clip, ClipKind, Grade, Mask, TextStyle } from './types'

export interface Setting {
  name: string
  label: string
  min: number
  max: number
  start: number
  step?: number
  unit?: string
}
const s = (name: string, label: string, min: number, max: number, start: number, step = 0.01, unit = ''): Setting => ({ name, label, min, max, start, step, unit })

/** Position is a share of the picture, so a layout survives a change of size. */
export const TRANSFORM = [
  s('x', 'Across', -1.5, 1.5, 0, 0.001), s('y', 'Down', -1.5, 1.5, 0, 0.001), s('scale', 'Size', 0, 5, 1, 0.01, '×'), s('stretch', 'Width only', 0.1, 4, 1, 0.01, '×'),
  s('rotate', 'Turn', -360, 360, 0, 0.1, '°'), s('opacity', 'Opacity', 0, 1, 1),
  s('left', 'Crop left', 0, 1, 0, 0.001), s('right', 'Crop right', 0, 1, 0, 0.001), s('top', 'Crop top', 0, 1, 0, 0.001), s('bottom', 'Crop bottom', 0, 1, 0, 0.001), s('round', 'Round corners', 0, 1, 0),
]
export const SOUND = [
  s('volume', 'Volume', 0, 4, 1), s('pan', 'Left and right', -1, 1, 0), s('fadeIn', 'Fade in', 0, 10, 0, 0.05, 's'), s('fadeOut', 'Fade out', 0, 10, 0, 0.05, 's'),
  s('low', 'Bass', -24, 24, 0, 0.5, 'dB'), s('mid', 'Middle', -24, 24, 0, 0.5, 'dB'), s('high', 'Treble', -24, 24, 0, 0.5, 'dB'),
  s('lowCut', 'Rumble cut', 0, 400, 0, 1, 'Hz'), s('highCut', 'Hiss cut', 2000, 20000, 20000, 10, 'Hz'), s('compress', 'Even out', 0, 1, 0), s('clean', 'Reduce noise', 0, 1, 0), s('echo', 'Echo', 0, 1, 0), s('room', 'Room', 0, 1, 0),
]
export const GRADE = [
  s('exposure', 'Exposure', -4, 4, 0), s('contrast', 'Contrast', -1, 1, 0), s('highlights', 'Highlights', -1, 1, 0), s('shadows', 'Shadows', -1, 1, 0), s('whites', 'Whites', -1, 1, 0), s('blacks', 'Blacks', -1, 1, 0),
  s('warmth', 'Warmth', -1, 1, 0), s('tint', 'Tint', -1, 1, 0), s('saturation', 'Saturation', 0, 3, 1), s('vibrance', 'Vibrance', -1, 1, 0), s('hue', 'Hue', -180, 180, 0, 1, '°'), s('fade', 'Faded film', 0, 1, 0), s('lutMix', 'LUT strength', 0, 1, 1),
]
/** Each wheel is a push towards a colour (x, y) and a brightness. */
export const WHEELS = [['lift', 'Shadows'], ['gamma', 'Middle'], ['gain', 'Highlights']] as const
export const MASK = [s('x', 'Across', -1, 1, 0, 0.001), s('y', 'Down', -1, 1, 0, 0.001), s('w', 'Width', 0, 2, 0.6), s('h', 'Height', 0, 2, 0.6), s('rotate', 'Turn', -360, 360, 0, 0.1, '°'), s('round', 'Round corners', 0, 1, 0), s('feather', 'Soft edge', 0, 1, 0.05)]

export interface EffectType {
  type: string
  label: string
  group: 'Blur and light' | 'Key' | 'Style' | 'Warp' | 'Film and tape'
  settings: Setting[]
  /** GLSL that returns the new colour at `uv`. `src(uv)` reads the layer, colours are not premultiplied, `px` is one pixel, `t` is seconds. */
  code: string
  /** Extra passes run the same code with `pass` set to 0, 1, … */
  passes?: number
}

const loop = (n: number, body: string) => `vec4 sum=vec4(0.);float w=0.;for(int i=-${n};i<=${n};i++){float f=float(i)/${n}.;${body}}return un(sum/w);`

export const EFFECTS: EffectType[] = [
  { type: 'blur', label: 'Blur', group: 'Blur and light', settings: [s('amount', 'Amount', 0, 1, 0.2)], passes: 2, code: loop(24, 'float g=exp(-f*f*4.);sum+=pre(src(uv+(pass==0?vec2(1,0):vec2(0,1))*f*amount*.12*vec2(res.y/res.x,1.)))*g;w+=g;') },
  { type: 'motion', label: 'Direction blur', group: 'Blur and light', settings: [s('amount', 'Amount', 0, 1, 0.2), s('angle', 'Direction', 0, 360, 0, 1, '°')], code: loop(24, 'sum+=pre(src(uv+vec2(cos(radians(angle)),sin(radians(angle))*res.x/res.y)*f*amount*.15));w+=1.;') },
  { type: 'zoomblur', label: 'Zoom blur', group: 'Blur and light', settings: [s('amount', 'Amount', 0, 1, 0.3)], code: loop(24, 'sum+=pre(src(.5+(uv-.5)*(1.+f*amount*.4)));w+=1.;') },
  { type: 'sharpen', label: 'Sharpen', group: 'Blur and light', settings: [s('amount', 'Amount', 0, 3, 0.8)], code: 'vec4 c=src(uv);vec3 n=(src(uv+px*vec2(1,0)).rgb+src(uv-px*vec2(1,0)).rgb+src(uv+px*vec2(0,1)).rgb+src(uv-px*vec2(0,1)).rgb)*.25;return vec4(c.rgb+(c.rgb-n)*amount*2.,c.a);' },
  { type: 'glow', label: 'Glow', group: 'Blur and light', settings: [s('amount', 'Amount', 0, 3, 0.8), s('from', 'Starts at', 0, 1, 0.6), s('size', 'Size', 0, 1, 0.4)], code: 'vec4 c=src(uv);vec3 g=vec3(0.);float w=0.;for(int i=0;i<64;i++){float r=sqrt((float(i)+.5)/64.),a=float(i)*2.39996;vec4 q=src(uv+vec2(cos(a),sin(a))*r*size*.15*vec2(res.y/res.x,1.));float k=1.-r*.8;g+=q.rgb*q.a*smoothstep(from,from+.25,luma(q.rgb))*k;w+=k;}return vec4(1.-(1.-clamp(c.rgb,0.,1.))*(1.-clamp(g/w*amount*1.6,0.,1.)),c.a);' },
  { type: 'vignette', label: 'Dark corners', group: 'Blur and light', settings: [s('amount', 'Amount', -1, 1, 0.5), s('size', 'Size', 0, 1, 0.5)], code: 'vec4 c=src(uv);float d=length((uv-.5)*vec2(1.,.8))*1.5;float v=smoothstep(size*.9+.1,size*.9+.75,d)*amount;return vec4(v>0.?c.rgb*(1.-v):mix(c.rgb,vec3(1.),-v),c.a);' },
  // Cuts what leans more to the screen's colour than to any other, so a dull or unevenly lit screen works too.
  { type: 'chroma', label: 'Green screen', group: 'Key', settings: [s('hue', 'Screen colour', 0, 360, 120, 1, '°'), s('reach', 'Reach', 0, 1, 0.5), s('soft', 'Soft edge', 0, 1, 0.15), s('spill', 'Remove spill', 0, 1, 0.7)], code: 'vec4 c=src(uv);vec3 k=hue2rgb(hue/360.);vec2 a=chr(c.rgb),b=chr(k);vec3 n=normalize(vec3(b,0.));float d=(dot(a,n.xy)-length(a-dot(a,n.xy)*n.xy))/max(length(b),.001),e=mix(.3,0.,reach);float m=1.-smoothstep(e,e+soft*.5+.001,d);float s=max(0.,dot(a,n.xy)-length(b)*.05)*spill;vec3 o=c.rgb-unchr(n.xy*s);return vec4(o,c.a*m);' },
  { type: 'lumakey', label: 'Brightness key', group: 'Key', settings: [s('from', 'Cut below', 0, 1, 0.2), s('soft', 'Soft edge', 0, 1, 0.1), s('flip', 'Cut the bright side', 0, 1, 0, 1)], code: 'vec4 c=src(uv);float m=smoothstep(from,from+soft+.001,luma(c.rgb));return vec4(c.rgb,c.a*(flip>.5?1.-m:m));' },
  { type: 'shadow', label: 'Drop shadow', group: 'Key', settings: [s('amount', 'Strength', 0, 1, 0.6), s('far', 'Distance', 0, 1, 0.2), s('angle', 'Direction', 0, 360, 45, 1, '°'), s('soft', 'Softness', 0, 1, 0.3)], code: 'vec4 c=src(uv);float a=0.;vec2 o=uv-vec2(cos(radians(angle)),sin(radians(angle))*res.x/res.y)*far*.1;for(int i=0;i<32;i++){float r=sqrt((float(i)+.5)/32.),g=float(i)*2.39996;a+=src(o+vec2(cos(g),sin(g)*res.x/res.y)*r*soft*.05).a;}a=a/32.*amount*(1.-c.a);float o2=c.a+a;return vec4(o2>0.?c.rgb*c.a/o2:vec3(0.),o2);' },
  { type: 'outline', label: 'Outline', group: 'Key', settings: [s('size', 'Width', 0, 1, 0.2), s('hue', 'Colour', 0, 360, 50, 1, '°'), s('white', 'Whiteness', 0, 1, 1)], code: 'vec4 c=src(uv);float a=0.;for(int i=0;i<32;i++){float g=float(i)*.19635;a=max(a,src(uv+vec2(cos(g),sin(g)*res.x/res.y)*size*.03).a);}vec3 k=mix(hue2rgb(hue/360.),vec3(1.),white);return vec4(mix(k,c.rgb,c.a),max(a,c.a));' },
  { type: 'mono', label: 'Black and white', group: 'Style', settings: [s('amount', 'Amount', 0, 1, 1), s('red', 'Red light', -1, 2, 0.3), s('blue', 'Blue light', -1, 2, 0.11)], code: 'vec4 c=src(uv);float g=dot(c.rgb,vec3(red,1.-red-blue,blue));return vec4(mix(c.rgb,vec3(g),amount),c.a);' },
  { type: 'duotone', label: 'Two colours', group: 'Style', settings: [s('dark', 'Dark colour', 0, 360, 250, 1, '°'), s('light', 'Light colour', 0, 360, 45, 1, '°'), s('amount', 'Amount', 0, 1, 1)], code: 'vec4 c=src(uv);float g=clamp(luma(c.rgb),0.,1.);return vec4(mix(c.rgb,mix(hue2rgb(dark/360.)*.35,mix(hue2rgb(light/360.),vec3(1.),.55),g),amount),c.a);' },
  { type: 'poster', label: 'Few colours', group: 'Style', settings: [s('steps', 'Steps', 2, 16, 5, 1)], code: 'vec4 c=src(uv);return vec4(floor(clamp(c.rgb,0.,1.)*steps*.9999)/(steps-1.),c.a);' },
  { type: 'halftone', label: 'Print dots', group: 'Style', settings: [s('size', 'Dot size', 0.1, 1, 0.3), s('ink', 'Black ink only', 0, 1, 0, 1)], code: 'float d=size*.03;vec2 a=vec2(res.x/res.y,1.);vec4 c=src(uv);vec3 o;for(int i=0;i<3;i++){float g=i==0?.26:i==1?1.31:0.;mat2 m=mat2(cos(g),-sin(g),sin(g),cos(g));vec2 q=m*(uv*a)/d;vec2 k=floor(q)+.5;vec3 v=src((transpose(m)*(k*d))/a).rgb;float l=ink>.5?luma(v):v[i];o[i]=smoothstep(-.08,.08,length(q-k)-sqrt(1.-clamp(l,0.,1.))*.72);if(ink>.5){o=vec3(o[i]);break;}}return vec4(o,c.a);' },
  { type: 'edges', label: 'Ink drawing', group: 'Style', settings: [s('amount', 'Line strength', 0, 4, 1.5), s('keep', 'Keep colour', 0, 1, 0)], code: 'vec4 c=src(uv);float x=0.,y=0.;for(int i=-1;i<=1;i++){float k=i==0?2.:1.;x+=k*(luma(src(uv+px*vec2(1.5,float(i)*1.5)).rgb)-luma(src(uv+px*vec2(-1.5,float(i)*1.5)).rgb));y+=k*(luma(src(uv+px*vec2(float(i)*1.5,1.5)).rgb)-luma(src(uv+px*vec2(float(i)*1.5,-1.5)).rgb));}float e=clamp(1.-length(vec2(x,y))*amount,0.,1.);return vec4(mix(vec3(1.),c.rgb,keep)*e,c.a);' },
  { type: 'invert', label: 'Negative', group: 'Style', settings: [s('amount', 'Amount', 0, 1, 1)], code: 'vec4 c=src(uv);return vec4(mix(c.rgb,1.-c.rgb,amount),c.a);' },
  { type: 'pixel', label: 'Pixels', group: 'Style', settings: [s('size', 'Size', 0, 1, 0.2)], code: 'vec2 n=vec2(res.x/res.y,1.)/(size*.12+.002);return src((floor(uv*n)+.5)/n);' },
  { type: 'mirror', label: 'Mirror', group: 'Warp', settings: [s('sides', 'Sides', 1, 12, 1, 1), s('turn', 'Turn', 0, 360, 0, 1, '°')], code: 'if(sides<1.5){return src(vec2(.5+abs(uv.x-.5),uv.y));}vec2 p=(uv-.5)*vec2(res.x/res.y,1.);float a=atan(p.y,p.x)+radians(turn),k=6.28318/sides;a=abs(mod(a,k)-k*.5);p=vec2(cos(a),sin(a))*length(p);return src(abs(mod(p/vec2(res.x/res.y,1.)+.5,2.)-1.));' },
  { type: 'lens', label: 'Lens bend', group: 'Warp', settings: [s('amount', 'Amount', -1, 1, 0.4)], code: 'vec2 p=(uv-.5)*vec2(res.x/res.y,1.);float r=dot(p,p);return src(.5+(uv-.5)*(1.+amount*r)/(1.+max(0.,amount)*.25));' },
  { type: 'wave', label: 'Waves', group: 'Warp', settings: [s('amount', 'Height', 0, 1, 0.2), s('size', 'Size', 0.05, 1, 0.3), s('speed', 'Speed', 0, 5, 1)], code: 'float k=6.28318/(size*.5);return src(uv+vec2(sin(uv.y*k+t*speed*3.),cos(uv.x*k+t*speed*2.4))*amount*.04);' },
  { type: 'shake', label: 'Camera shake', group: 'Warp', settings: [s('amount', 'Amount', 0, 1, 0.3), s('speed', 'Speed', 0.1, 5, 1.5)], code: 'float q=t*speed*4.;vec2 o=vec2(vnoise(vec2(q,1.7))-.5,vnoise(vec2(q,9.2))-.5)*amount*.12;float a=(vnoise(vec2(q,4.4))-.5)*amount*.12;vec2 r=vec2(res.x/res.y,1.),p=(uv-.5)*r;p=mat2(cos(a),-sin(a),sin(a),cos(a))*p*(1.-amount*.12);return src(p/r+.5+o);' },
  { type: 'grain', label: 'Film grain', group: 'Film and tape', settings: [s('amount', 'Amount', 0, 1, 0.3), s('size', 'Size', 1, 6, 1.5)], code: 'vec4 c=src(uv);float n=hash(floor(uv*res/size)+floor(t*24.)*vec2(17.3,9.1))+hash(floor(uv*res/size)+floor(t*24.)*vec2(3.1,27.7))-1.;return vec4(c.rgb+n*amount*.35*(1.-abs(luma(c.rgb)-.45)),c.a);' },
  { type: 'split', label: 'Colour split', group: 'Film and tape', settings: [s('amount', 'Amount', 0, 1, 0.25), s('angle', 'Direction', 0, 360, 0, 1, '°')], code: 'vec2 o=vec2(cos(radians(angle)),sin(radians(angle)))*amount*.03;vec4 c=src(uv),r=src(uv+o),b=src(uv-o);return vec4(r.r,c.g,b.b,max(c.a,max(r.a,b.a)));' },
  { type: 'glitch', label: 'Glitch', group: 'Film and tape', settings: [s('amount', 'Amount', 0, 1, 0.4), s('speed', 'Speed', 0.1, 5, 1)], code: 'float k=floor(t*speed*12.);float b=floor(uv.y*mix(8.,40.,hash(vec2(k,2.))));float on=step(1.-amount*.6,hash(vec2(b,k)));float o=(hash(vec2(b,k+7.))-.5)*on*amount*.4;vec4 c=src(uv+vec2(o,0.));return vec4(src(uv+vec2(o+amount*.012*on,0.)).r,c.g,src(uv+vec2(o-amount*.012*on,0.)).b,c.a);' },
  { type: 'tape', label: 'Old tape', group: 'Film and tape', settings: [s('amount', 'Wear', 0, 1, 0.5)], code: 'vec2 p=uv;p.x+=(vnoise(vec2(uv.y*60.,t*9.))-.5)*.006*amount+(smoothstep(.93,1.,uv.y)*(hash(vec2(floor(uv.y*220.),floor(t*30.)))-.5))*.12*amount;vec4 c=src(p);float b=0.,q=0.;for(int i=0;i<6;i++){vec3 s=src(p+vec2(float(i)*.0022*amount,0.)).rgb;b+=s.r-luma(s);q+=s.b-luma(s);}float l=luma(c.rgb);vec3 o=vec3(l+b/6.,l-(b*.51+q*.19)/6.,l+q/6.);o*=1.-.12*amount*sin(uv.y*res.y*1.5708);o+=(hash(uv*res+t)-.5)*.12*amount;return vec4(mix(c.rgb,o,min(1.,amount*2.)),c.a);' },
]
export const EFFECT = Object.fromEntries(EFFECTS.map((e) => [e.type, e]))

export const startValues = (settings: readonly Setting[]): Record<string, Anim> => Object.fromEntries(settings.map((x) => [x.name, still(x.start)]))

export const FLAT: [number, number][] = [[0, 0], [1, 1]]
export const newGrade = (): Grade => ({ on: true, props: { ...startValues(GRADE), ...Object.fromEntries(WHEELS.flatMap(([w]) => ['X', 'Y', 'L'].map((k) => [w + k, still(0)]))) }, curves: { rgb: FLAT, r: FLAT, g: FLAT, b: FLAT } })
export const newMask = (shape: Mask['shape']): Mask => ({ shape, invert: false, props: startValues(MASK) as Mask['props'] })

export const TEXT_MOVES = ['none', 'fade', 'rise', 'drop', 'slide', 'type', 'pop', 'words', 'blur', 'spin'] as const
export const newText = (more: Partial<TextStyle> = {}): TextStyle => ({
  text: 'Your title', font: 'Archivo Variable', weight: 700, italic: false, size: 0.12, colour: '#ffffff', align: 'center', tracking: 0, leading: 1.1, outline: 0, outlineColour: '#000000', shadow: 0.3, box: false, boxColour: '#000000cc', width: 0.86, animIn: 'none', animOut: 'none', animTime: 0.6, ...more,
})

export function newClip(kind: ClipKind, more: Pick<Clip, 'id' | 'track' | 'start' | 'length'> & Partial<Clip>): Clip {
  const props = { ...(kind === 'audio' ? {} : startValues(TRANSFORM)), ...(kind === 'audio' || kind === 'video' ? startValues(SOUND) : {}) }
  return { kind, name: kind, from: 0, speed: still(1), reverse: false, props, blend: 'normal', fit: 'contain', effects: [], ...more }
}
