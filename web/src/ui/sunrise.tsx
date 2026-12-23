import { useEffect, useRef, useState } from 'react';

import { groundOf } from './stage';

/**
 * O sol nascendo na fazenda, desenhado na placa de vídeo. O sol fica sempre
 * atrás da marca, que é verde escura: é ele que dá o contraste.
 */
const SHADER = `
precision highp float;
uniform vec2 uRes; uniform vec2 uMark; uniform vec2 uHalf; uniform float uTime; uniform float uPx; uniform float uGround;
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash2(vec2 p){ return vec2(hash(p),hash(p+71.7)); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s; }
float fbm3(vec2 p){ float a=.5,s=0.; for(int i=0;i<3;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s; }
float seg(vec2 p,vec2 a,vec2 b){ vec2 q=p-a,d=b-a; return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.)); }
/* colmeia regular: x = distância da linha, y = distância do nó, zw = casa */
vec4 hive(vec2 p){ vec2 s=vec2(1.7320508,3.); vec2 a=mod(p,s)-s*.5, b=mod(p-s*.5,s)-s*.5;
  vec2 g=dot(a,a)<dot(b,b)?a:b; vec2 q=abs(g);
  float e=.8660254-max(q.x,dot(q,vec2(.5,.8660254)));
  float v=min(length(q-vec2(0.,1.)),length(q-vec2(.8660254,.5)));
  return vec4(e,v,p-g); }
vec3 grain(vec3 c,vec2 f){ return c+(hash(f)-.5)*.018; }
float ridge(float x,float k,float amp,float seed){ return (fbm3(vec2(x*k+seed,seed))-.45)*amp; }
void main(){
  vec2 f=gl_FragCoord.xy; vec2 q=(f-uMark)/uPx; float R=length(uHalf)/uPx*1.06; vec2 c=q-vec2(0.,-R*.02);
  float r=length(c); float up=q.y/ (uRes.y/uPx);
  vec3 sky=mix(vec3(.36,.36,.235),vec3(.055,.125,.10),smoothstep(-.45,.62,up));
  sky=mix(sky,vec3(.56,.44,.24),exp(-pow((q.y+R*.75)/(R*.55),2.))*.55);
  sky+=vec3(.42,.33,.17)*exp(-max(r-R,0.)/(R*.42))*.62;
  /* faixas de névoa */
  float haze=fbm(vec2(q.x*.0016+uTime*.006,q.y*.011)); sky+=vec3(.09,.075,.04)*(haze-.5)*1.4;
  /* constelação em colmeia, só no céu escuro */
  vec4 h=hive(q/62.); float on=smoothstep(.36,.62,fbm3(q/62.*.2+3.)); float far=smoothstep(R*1.08,R*1.7,r); float run=pow(.5+.5*sin((q.x*.8-q.y)*.011-uTime*.9),6.);

  sky+=vec3(.75,.72,.45)*(1.-smoothstep(.0,.03,h.x))*on*far*(.17+.55*run);
  sky+=vec3(1.,.86,.45)*(smoothstep(.075,.03,h.y)+.25*smoothstep(.3,.0,h.y))*on*far*.85;
  /* o sol */
  float y=c.y/R; vec3 sun=mix(vec3(.80,.60,.29),vec3(.84,.775,.55),smoothstep(-.85,.35,y));
  float veil=fbm(vec2(q.x*.0022-uTime*.008,q.y*.02+4.)); sun=mix(sun,vec3(.70,.60,.37),smoothstep(.52,.8,veil)*.35*smoothstep(.5,-.7,y));
  vec3 col=mix(sky,sun,smoothstep(1.2,-1.2,r-R));
  /* morros, do mais longe ao mais perto, com renques de mato na crista */
  float base=-R*.66; float x=q.x;
  for(int i=0;i<3;i++){ float k=float(i);
    float top=base-k*R*.085+ridge(x,.0019+k*.0006,R*(.32-k*.04),3.+k*17.);
    float wood=smoothstep(.50,.72,noise(vec2(x*.013,k*9.+2.)))*(k<.5?.35:1.); top+=wood*(5.+k*3.)*(.55+.9*noise(vec2(x*.16,k))+.35*noise(vec2(x*.5,k+4.)));
    vec3 tint=mix(vec3(.45,.42,.25),vec3(.230,.260,.150),pow((k+.6)/2.8,.62));
    float depth=clamp((top-q.y)/(R*.34),0.,1.); tint=mix(tint,tint*.72+vec3(.10,.085,.04)*(2.-k)/2.,depth);
    tint+=vec3(.5,.36,.14)*exp(-abs(x)/(R*.9))*exp(-max(top-q.y,0.)/(4.+k*2.))*.5*(1.-k*.2);
    col=mix(col,tint,smoothstep(-.8,.8,top-q.y)); }
  /* neblina rasteira: é contra ela que os bichos aparecem */
  float g=(uGround-uMark.y)/uPx; float low=exp(-pow((q.y-g)/(R*.24),2.)); col=mix(col,vec3(.56,.47,.27)*(.62+.5*exp(-abs(x)/(R*1.5))),low*.62*(.75+.5*fbm(vec2(x*.004+uTime*.01,q.y*.012))));
  float grass=noise(vec2(x*.35,2.))*2.5+noise(vec2(x*1.1,7.))*3.5; float dy=g+grass-q.y;
  float zz=1./(max(dy,0.)+18.); float w=x*zz*15.; float fade=smoothstep(.55,.12,zz*15./6.2832);
  vec3 land=vec3(.036,.066,.042)+vec3(.115,.125,.05)*pow(.5+.5*sin(w),3.)*fade*exp(-abs(x)/(R*1.6))*(.5+.7*noise(vec2(w*2.4,log(max(dy,0.)+18.)*46.)));
  col=mix(col,land,smoothstep(-.8,.8,dy));
  vec2 v=f/uRes-.5; col*=1.-dot(v,v)*.75;
  gl_FragColor=vec4(grain(col,f),1.); }`;

/** Do mais nítido ao mais leve. Computador fraco desce; no fim, fica parado. */
const SHARPNESS = [1.5, 1, 0.6];
/** Quadros medidos antes de decidir se a máquina dá conta. */
const SAMPLE = 20;
/** Tão lenta que não dá para esperar os vinte: com este tempo somado já se decide. */
const PATIENCE_MS = 2000;

function prepare(canvas: HTMLCanvasElement) {
  const options = { antialias: false, powerPreference: 'low-power' } as const;
  const fast = canvas.getContext('webgl', { ...options, failIfMajorPerformanceCaveat: true }) as WebGLRenderingContext | null;
  const gl = fast ?? canvas.getContext('webgl', options) as WebGLRenderingContext | null;
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'], [gl.FRAGMENT_SHADER, SHADER]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const spots = { res: at('uRes'), mark: at('uMark'), half: at('uHalf'), time: at('uTime'), px: at('uPx'), ground: at('uGround') };
  return { gl, spots, fast: fast !== null };
}

export function Sunrise() {
  const ref = useRef<HTMLCanvasElement>(null);
  /** Sem placa de vídeo o sol é só de CSS (ver login.css). */
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    const canvas = ref.current!;
    const brand = document.querySelector<HTMLElement>('.login-brand')!;
    const ready = prepare(canvas);
    // Sem folga para desenhar: o gado em volta também para, senão a tela segue pesada.
    const rest = () => canvas.parentElement?.setAttribute('data-still', '');
    if (!ready) {
      rest();
      setPlain(true);
      return;
    }
    const { gl, spots, fast } = ready;
    let level = 0;
    const draw = (now: number) => {
      const area = canvas.getBoundingClientRect();
      const ratio = Math.min(devicePixelRatio, SHARPNESS[level]!);
      const width = Math.round(area.width * ratio), height = Math.round(area.height * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      const box = brand.getBoundingClientRect();
      gl.uniform2f(spots.res, width, height);
      gl.uniform1f(spots.px, ratio);
      gl.uniform1f(spots.ground, groundOf(area.width, area.height) * ratio);
      gl.uniform1f(spots.time, now / 1000);
      gl.uniform2f(spots.mark, (box.left - area.left + box.width / 2) * ratio, height - (box.top - area.top + box.height / 2) * ratio);
      gl.uniform2f(spots.half, (Math.min(box.width, 560) / 2) * ratio, (box.height / 2) * ratio);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    if (!fast) rest();
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let still = !fast || calm.matches;
    let frame = 0, last = 0, spent = 0, count = 0, measuring = false;
    const hidden = () => { measuring = false; };
    document.addEventListener('visibilitychange', hidden);
    const loop = (now: number) => {
      if (still) return;
      const gap = now - last;
      if (gap > 40) {
        last = now;
        draw(now);
        // O primeiro quadro (e o da volta de uma aba escondida) não mede nada.
        if (measuring) { spent += gap; count += 1; }
        measuring = true;
        if (count === SAMPLE || (count >= 3 && spent > PATIENCE_MS)) {
          if (spent / count > 90) {
            if (level < SHARPNESS.length - 1) level += 1;
            else {
              still = true;
              rest();
            }
          }
          spent = count = 0;
        }
      }
      frame = requestAnimationFrame(loop);
    };
    const fit = new ResizeObserver(() => draw(still ? 20000 : performance.now()));
    fit.observe(canvas);
    fit.observe(brand);
    const settle = () => {
      cancelAnimationFrame(frame);
      still = !fast || calm.matches;
      if (still) draw(20000);
      else frame = requestAnimationFrame(loop);
    };
    settle();
    calm.addEventListener('change', settle);
    const lost = () => setPlain(true);
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      still = true;
      cancelAnimationFrame(frame);
      fit.disconnect();
      calm.removeEventListener('change', settle);
      document.removeEventListener('visibilitychange', hidden);
      canvas.removeEventListener('webglcontextlost', lost);
    };
  }, []);
  return <canvas ref={ref} className="login-scene" data-plain={plain || undefined} aria-hidden />;
}
