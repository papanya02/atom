/** Small purpose-built WebGL2 renderer: PBR-style lighting, soft shadows, grid, selection outline. */
import type { Vec3 } from '../core/types';
import { STRIDE, type Mesh, type DrawText, hexRgb } from './mesh';
import { identity, lookAt, multiply, ortho, add, normalize, scale, type Mat4 } from './math';

export interface DrawItem {
  key: string;
  mesh: Mesh;
  model: Mat4;
  ghost?: boolean;
  outline?: 'selected' | 'hover';
  /** channel → lit colour */
  lit?: { channel: string; color: Vec3; level?: number }[];
  castShadow?: boolean;
  /** Skip the buffer cache (geometry that changes while dragging). */
  dynamic?: boolean;
}

export interface Marker { position: Vec3; color: string; size: number; ring?: boolean; /** soft smoke puff with this opacity */ smoke?: number }

export interface Frame {
  viewProj: Mat4;
  eye: Vec3;
  items: DrawItem[];
  /** Drawn last, on top of everything, unlit (transform gizmo). */
  overlay: { mesh: Mesh; model: Mat4; highlight: number }[];
  markers: Marker[];
  /** additive glows (fire, hot parts) */
  glows?: Marker[];
  grid: boolean;
  shadows: boolean;
  focus: Vec3;
  radius: number;
}

const COMMON_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in vec3 aColor;
layout(location=3) in vec3 aMat; layout(location=4) in vec2 aUv;
uniform mat4 uModel, uViewProj;`;

const MAIN_VS = `${COMMON_VS}
uniform mat4 uLight;
out vec3 vPos, vNormal, vColor, vMat; out vec2 vUv; out vec4 vShadow;
void main(){
  vec4 w = uModel * vec4(aPos,1.0);
  vPos = w.xyz; vNormal = mat3(uModel) * aNormal; vColor = aColor; vMat = aMat; vUv = aUv;
  vShadow = uLight * vec4(w.xyz + normalize(vNormal) * 0.25, 1.0);
  gl_Position = uViewProj * w;
}`;

const SHADOW_FN = `
uniform highp sampler2DShadow uShadow; uniform float uShadowOn, uTexel;
float shadowAt(vec4 s){
  vec3 p = s.xyz / s.w * 0.5 + 0.5;
  if (uShadowOn < 0.5 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float sum = 0.0;
  for (int x=-2;x<=2;x++) for (int y=-2;y<=2;y++) sum += texture(uShadow, vec3(p.xy + vec2(x,y) * uTexel * 1.3, p.z - 0.0008));
  return sum / 25.0;
}`;

const MAIN_FS = `#version 300 es
precision highp float;
in vec3 vPos, vNormal, vColor, vMat; in vec2 vUv; in vec4 vShadow;
uniform vec3 uEye, uGlow; uniform float uAlpha, uTexMode, uGlowMix;
uniform sampler2D uTex;
out vec4 outColor;
${SHADOW_FN}
const float PI = 3.14159265;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
vec3 env(vec3 r){
  float h = r.y;
  vec3 c = mix(vec3(0.045,0.05,0.07), vec3(0.34,0.37,0.46), smoothstep(-0.25, 0.7, h));
  c += vec3(0.9,0.92,1.0) * pow(max(dot(r, normalize(vec3(-0.4,0.75,0.5))),0.0), 14.0) * 0.9;
  c += vec3(0.28,0.85,0.82) * pow(max(dot(r, normalize(vec3(0.85,0.25,-0.45))),0.0), 8.0) * 0.35;
  c += vec3(0.55,0.45,0.96) * pow(max(dot(r, normalize(vec3(-0.9,0.15,-0.3))),0.0), 8.0) * 0.35;
  return c;
}
vec3 light(vec3 n, vec3 v, vec3 l, vec3 radiance, vec3 base, float rough, float metal){
  float nl = max(dot(n,l),0.0); if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(l+v); float nv = max(dot(n,v),0.001), nh = max(dot(n,h),0.0), vh = max(dot(v,h),0.0);
  float a = rough*rough, a2 = a*a; float d = nh*nh*(a2-1.0)+1.0; float D = a2/(PI*d*d+1e-6);
  float k = (rough+1.0)*(rough+1.0)/8.0; float G = (nl/(nl*(1.0-k)+k)) * (nv/(nv*(1.0-k)+k));
  vec3 F0 = mix(vec3(0.04), base, metal); vec3 F = F0 + (1.0-F0)*pow(1.0-vh,5.0);
  vec3 spec = D*G*F/(4.0*nl*nv+1e-4);
  vec3 diff = (1.0-F)*(1.0-metal)*base/PI;
  return (diff+spec)*radiance*nl;
}
void main(){
  vec3 base = vColor; float alpha = uAlpha;
  if (uTexMode > 0.5) {
    vec4 t = texture(uTex, vUv);
    if (t.a < 0.04) discard;
    base = pow(t.rgb, vec3(2.2)); alpha *= t.a;
    if (uTexMode > 1.5) { outColor = vec4(pow(base*1.05, vec3(1.0/2.2)), alpha); return; }
  }
  vec3 n = normalize(vNormal); vec3 v = normalize(uEye - vPos);
  if (dot(n,v) < -0.08) n = -n;
  float rough = clamp(vMat.x, 0.08, 1.0), metal = vMat.y;
  float sh = shadowAt(vShadow);
  vec3 c = light(n, v, normalize(vec3(-0.42,0.82,0.4)), vec3(3.1,2.98,2.86)*mix(0.22,1.0,sh), base, rough, metal);
  c += light(n, v, normalize(vec3(0.7,0.35,-0.55)), vec3(0.55,0.78,0.95), base, rough, metal);
  vec3 hemi = mix(vec3(0.09,0.085,0.12), vec3(0.42,0.45,0.54), n.y*0.5+0.5);
  c += base*(1.0-metal)*hemi*mix(0.75,1.0,sh);
  vec3 F0 = mix(vec3(0.04), base, metal);
  vec3 F = F0 + (max(vec3(1.0-rough),F0)-F0)*pow(1.0-max(dot(n,v),0.0),5.0);
  c += env(reflect(-v,n)) * F * mix(1.0, 0.35, rough) * (metal > 0.5 ? 1.35 : 0.8);
  c += base * vMat.z * 1.4;
  c = mix(c, uGlow * (1.9 + 1.2*pow(max(dot(n,v),0.0),2.0)), uGlowMix);
  c = aces(c*1.02);
  c = pow(c, vec3(1.0/2.2));
  if (uAlpha < 0.99) c = mix(c, vec3(0.28,0.84,0.82), 0.45);
  outColor = vec4(c, alpha);
}`;

const DEPTH_FS = `#version 300 es
precision mediump float; uniform vec4 uColor; out vec4 outColor; void main(){ outColor = uColor; }`;
const DEPTH_VS = `${COMMON_VS}
void main(){ gl_Position = uViewProj * uModel * vec4(aPos,1.0); }`;

const OVERLAY_FS = `#version 300 es
precision highp float; in vec3 vColor, vNormal; uniform float uHighlight; out vec4 outColor;
void main(){ vec3 c = pow(vColor, vec3(1.0/2.2)); c *= 0.85 + 0.15*abs(normalize(vNormal).y); if (uHighlight > 0.5) c = mix(c, vec3(1.0), 0.55); outColor = vec4(c,1.0); }`;

const QUAD_VS = `#version 300 es
precision highp float; out vec2 vUv;
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv = p; gl_Position = vec4(p*2.0-1.0, 0.999999, 1.0); }`;

const BG_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor;
void main(){
  vec3 c = mix(vec3(0.036,0.042,0.058), vec3(0.080,0.092,0.128), smoothstep(0.95, 0.0, distance(vUv, vec2(0.5,0.62))));
  c += vec3(0.032,0.022,0.07) * smoothstep(0.75,0.0,distance(vUv, vec2(0.12,0.9)));
  c += vec3(0.004,0.030,0.032) * smoothstep(0.65,0.0,distance(vUv, vec2(0.95,0.15)));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5453)-0.5)/255.0;
  outColor = vec4(c,1.0);
}`;

const GROUND_VS = `#version 300 es
precision highp float; uniform mat4 uViewProj, uLight; uniform vec3 uFocus; uniform float uSize;
out vec3 vPos; out vec4 vShadow;
void main(){
  vec2 q = vec2(gl_VertexID==1||gl_VertexID==2||gl_VertexID==4 ? 1.0 : -1.0, gl_VertexID==2||gl_VertexID==4||gl_VertexID==5 ? 1.0 : -1.0);
  vPos = vec3(uFocus.x + q.x*uSize, -0.06, uFocus.z + q.y*uSize);
  vShadow = uLight * vec4(vPos,1.0); gl_Position = uViewProj * vec4(vPos,1.0);
}`;
const GROUND_FS = `#version 300 es
precision highp float; in vec3 vPos; in vec4 vShadow; uniform vec3 uFocus; uniform float uSize, uGrid; out vec4 outColor;
${SHADOW_FN}
float line(vec2 p, float step_){ vec2 q = p/step_; vec2 f = abs(fract(q-0.5)-0.5)/fwidth(q); return (1.0-min(min(f.x,f.y),1.0)) * clamp(1.6 - max(fwidth(q).x,fwidth(q).y)*4.0, 0.0, 1.0); }
void main(){
  float fade = smoothstep(uSize*0.95, uSize*0.2, distance(vPos.xz, uFocus.xz));
  float minor = line(vPos.xz, 2.54)*0.10, major = line(vPos.xz, 25.4)*0.26;
  vec3 col = vec3(0.50,0.56,0.74); float a = max(minor, major)*uGrid;
  if (abs(vPos.z) < fwidth(vPos.z)) { col = vec3(0.545,0.46,0.965); a = max(a, 0.5*uGrid); }
  if (abs(vPos.x) < fwidth(vPos.x)) { col = vec3(0.28,0.835,0.815); a = max(a, 0.5*uGrid); }
  float sh = (1.0 - shadowAt(vShadow)) * 0.55;
  float outA = sh + a*fade*(1.0-sh);
  outColor = vec4(col*a*fade*(1.0-sh)/max(outA,1e-4), outA);
}`;

const OUTLINE_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uPx; out vec4 outColor;
void main(){
  vec4 c = texture(uTex, vUv); vec2 m = vec2(0.0);
  for (int i=0;i<12;i++){ float a = float(i)*0.5235988; vec2 o = vec2(cos(a),sin(a))*uPx; m = max(m, texture(uTex, vUv+o).rg); m = max(m, texture(uTex, vUv+o*0.5).rg); }
  float sel = m.r*(1.0-c.r), hov = m.g*(1.0-c.g);
  if (sel > 0.02) outColor = vec4(0.62,0.53,1.0, sel);
  else if (hov > 0.02) outColor = vec4(0.28,0.84,0.82, hov*0.8);
  else if (c.r > 0.5) outColor = vec4(0.55,0.46,0.96,0.07);
  else discard;
}`;

const POINT_VS = `#version 300 es
precision highp float; layout(location=0) in vec3 aPos; layout(location=1) in vec3 aColor; layout(location=2) in vec2 aSize;
uniform mat4 uViewProj; uniform float uDpr; out vec3 vColor; out float vRing;
void main(){ gl_Position = uViewProj*vec4(aPos,1.0); gl_PointSize = aSize.x*uDpr; vColor = aColor; vRing = aSize.y; }`;
const POINT_FS = `#version 300 es
precision highp float; in vec3 vColor; in float vRing; out vec4 outColor;
void main(){
  float r = length(gl_PointCoord-0.5)*2.0; if (r > 1.0) discard;
  if (vRing > 2.9) { outColor = vec4(vColor, (vRing-3.0) * pow(1.0-r, 1.35)); return; }
  if (vRing > 1.5) { outColor = vec4(vColor, pow(1.0-r,2.0)*0.85); return; }
  float a = smoothstep(1.0,0.82,r);
  if (vRing > 0.5) a *= max(smoothstep(0.5,0.64,r), 1.0-smoothstep(0.2,0.32,r));
  outColor = vec4(vColor, a);
}`;

interface GpuMesh { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; used: number }

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private programs: Record<string, { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }> = {};
  private meshes = new Map<string, GpuMesh>();
  private textures = new Map<string, WebGLTexture>();
  private shadowTex!: WebGLTexture;
  private shadowFbo!: WebGLFramebuffer;
  private maskTex!: WebGLTexture;
  private maskFbo!: WebGLFramebuffer;
  private maskSize = [0, 0];
  private pointBuffer!: WebGLBuffer;
  private pointVao!: WebGLVertexArrayObject;
  private frame = 0;
  shadowSize: number;
  dpr = 1;

  constructor(readonly canvas: HTMLCanvasElement, shadowSize = 2048) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser does not support WebGL 2.');
    this.gl = gl;
    this.shadowSize = Math.min(shadowSize, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.init();
  }

  /** (Re)create all GPU objects, also used after a lost context is restored. */
  init() {
    const gl = this.gl;
    this.meshes.clear();
    this.textures.clear();
    this.programs = {};
    this.program('main', MAIN_VS, MAIN_FS);
    this.program('flat', DEPTH_VS, DEPTH_FS);
    this.program('overlay', MAIN_VS, OVERLAY_FS);
    this.program('bg', QUAD_VS, BG_FS);
    this.program('ground', GROUND_VS, GROUND_FS);
    this.program('outline', QUAD_VS, OUTLINE_FS);
    this.program('points', POINT_VS, POINT_FS);
    this.shadowTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.shadowFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    this.maskTex = gl.createTexture()!;
    this.maskFbo = gl.createFramebuffer()!;
    this.maskSize = [0, 0];
    this.pointBuffer = gl.createBuffer()!;
    this.pointVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.pointVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuffer);
    [[0, 3, 0], [1, 3, 12], [2, 2, 24]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, o); });
    gl.bindVertexArray(null);
  }

  private program(name: string, vs: string, fs: string) {
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader ${name}: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Program ${name}: ${gl.getProgramInfoLog(p)}`);
    this.programs[name] = { p, u: new Map() };
  }

  private use(name: string) {
    const prog = this.programs[name];
    this.gl.useProgram(prog.p);
    return (u: string) => {
      if (!prog.u.has(u)) prog.u.set(u, this.gl.getUniformLocation(prog.p, u));
      return prog.u.get(u)!;
    };
  }

  private upload(key: string, mesh: Mesh): GpuMesh {
    let g = this.meshes.get(key);
    const gl = this.gl;
    if (!g) {
      const vao = gl.createVertexArray()!;
      const buffer = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      [[0, 3, 0], [1, 3, 3], [2, 3, 6], [3, 3, 9], [4, 2, 12]].forEach(([i, n, o]) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, o * 4);
      });
      gl.bindVertexArray(null);
      g = { vao, buffer, used: 0 };
      this.meshes.set(key, g);
    }
    g.used = this.frame;
    return g;
  }

  private texture(key: string, w: number, h: number, draw: DrawText): WebGLTexture {
    let t = this.textures.get(key);
    if (t) return t;
    const gl = this.gl;
    const density = Math.min(26, 2048 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * density);
    canvas.height = Math.ceil(h * density);
    draw(canvas.getContext('2d')!, canvas.width, canvas.height);
    t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    this.textures.set(key, t);
    if (this.textures.size > 80) {
      const [oldKey, old] = this.textures.entries().next().value!;
      gl.deleteTexture(old);
      this.textures.delete(oldKey);
    }
    return t;
  }

  /** Redraw all printed labels, e.g. once web fonts have loaded. */
  resetTextures() {
    for (const t of this.textures.values()) this.gl.deleteTexture(t);
    this.textures.clear();
  }

  render(f: Frame) {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    this.frame++;
    const w = this.canvas.width, h = this.canvas.height;
    const lightDir = normalize([-0.42, 0.82, 0.4]);
    const light = multiply(ortho(f.radius, 1, f.radius * 6), lookAt(add(f.focus, scale(lightDir, f.radius * 3)), f.focus, [0, 1, 0]));

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    if (f.shadows) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const u = this.use('flat');
      gl.uniformMatrix4fv(u('uViewProj'), false, light);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(2, 4);
      for (const item of f.items) {
        if (item.ghost || item.castShadow === false) continue;
        gl.bindVertexArray(this.upload(item.key, item.mesh).vao);
        gl.uniformMatrix4fv(u('uModel'), false, item.model);
        gl.drawArrays(gl.TRIANGLES, 0, item.mesh.solid);
        for (const g of item.mesh.glow) gl.drawArrays(gl.TRIANGLES, g.start, g.count);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.043, 0.05, 0.07, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    this.use('bg');
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);

    // Ground grid with contact shadows.
    {
      const u = this.use('ground');
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.uniformMatrix4fv(u('uViewProj'), false, f.viewProj);
      gl.uniformMatrix4fv(u('uLight'), false, light);
      gl.uniform3fv(u('uFocus'), f.focus);
      gl.uniform1f(u('uSize'), Math.max(260, f.radius * 3));
      gl.uniform1f(u('uGrid'), f.grid ? 1 : 0);
      gl.uniform1i(u('uShadow'), 0);
      gl.uniform1f(u('uShadowOn'), f.shadows ? 1 : 0);
      gl.uniform1f(u('uTexel'), 1 / this.shadowSize);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    const u = this.use('main');
    gl.uniformMatrix4fv(u('uViewProj'), false, f.viewProj);
    gl.uniformMatrix4fv(u('uLight'), false, light);
    gl.uniform3fv(u('uEye'), f.eye);
    gl.uniform1i(u('uShadow'), 0);
    gl.uniform1i(u('uTex'), 1);
    gl.uniform1f(u('uShadowOn'), f.shadows ? 1 : 0);
    gl.uniform1f(u('uTexel'), 1 / this.shadowSize);

    const glows: Marker[] = [];
    const draw = (item: DrawItem) => {
      const g = this.upload(item.key, item.mesh);
      gl.bindVertexArray(g.vao);
      gl.uniformMatrix4fv(u('uModel'), false, item.model);
      gl.uniform1f(u('uAlpha'), item.ghost ? 0.55 : 1);
      gl.uniform1f(u('uTexMode'), 0);
      gl.uniform1f(u('uGlowMix'), 0);
      gl.drawArrays(gl.TRIANGLES, 0, item.mesh.solid);
      for (const part of item.mesh.glow) {
        const lit = item.lit?.find((l) => l.channel === part.channel);
        gl.uniform1f(u('uGlowMix'), lit ? 0.12 + 0.66 * Math.min(1, lit.level ?? 1) : 0);
        if (lit) {
          gl.uniform3fv(u('uGlow'), lit.color);
          const m = item.model, c = part.center;
          const p: Vec3 = [0, 1, 2].map((r) => m[r] * c[0] + m[4 + r] * c[1] + m[8 + r] * c[2] + m[12 + r]) as Vec3;
          const hex = '#' + lit.color.map((v) => Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255).toString(16).padStart(2, '0')).join('');
          glows.push({ position: p, color: hex, size: part.channel === 'press' ? 40 : 40 + 60 * Math.min(1.5, lit.level ?? 1), ring: false });
        }
        gl.drawArrays(gl.TRIANGLES, part.start, part.count);
      }
      gl.uniform1f(u('uGlowMix'), 0);
      for (const d of item.mesh.decals) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texture(d.key, d.w, d.h, d.draw));
        gl.uniform1f(u('uTexMode'), d.emissive ? 2 : 1);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(-1, -2);
        gl.drawArrays(gl.TRIANGLES, d.start, d.count);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        if (!item.ghost) gl.disable(gl.BLEND);
        gl.uniform1f(u('uTexMode'), 0);
      }
    };
    for (const item of f.items) if (!item.ghost) draw(item);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const item of f.items) if (item.ghost) { gl.enable(gl.BLEND); draw(item); }

    // Selection and hover outline from an off-screen silhouette mask.
    const outlined = f.items.filter((i) => i.outline);
    if (outlined.length) {
      if (this.maskSize[0] !== w || this.maskSize[1] !== h) {
        this.maskSize = [w, h];
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.maskTex, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const m = this.use('flat');
      gl.uniformMatrix4fv(m('uViewProj'), false, f.viewProj);
      for (const item of outlined) {
        gl.bindVertexArray(this.upload(item.key, item.mesh).vao);
        gl.uniformMatrix4fv(m('uModel'), false, item.model);
        gl.uniform4f(m('uColor'), item.outline === 'selected' ? 1 : 0, item.outline === 'hover' ? 1 : 0, 0, 1);
        gl.drawArrays(gl.TRIANGLES, 0, item.mesh.vertices.length / STRIDE);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const o = this.use('outline');
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.uniform1i(o('uTex'), 1);
      gl.uniform2f(o('uPx'), (2.4 * this.dpr) / w, (2.4 * this.dpr) / h);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
    }

    this.points(f.viewProj, [...glows, ...(f.glows ?? [])].map((g) => ({ ...g, ring: undefined })), 2, false);

    if (f.overlay.length) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.BLEND);
      const o = this.use('overlay');
      gl.uniformMatrix4fv(o('uViewProj'), false, f.viewProj);
      gl.uniformMatrix4fv(o('uLight'), false, light);
      f.overlay.forEach((item, i) => {
        gl.bindVertexArray(this.upload(`overlay${i}:${item.mesh.vertices.length}:${item.mesh.max.join()}`, item.mesh).vao);
        gl.uniformMatrix4fv(o('uModel'), false, item.model);
        gl.uniform1f(o('uHighlight'), item.highlight);
        gl.drawArrays(gl.TRIANGLES, 0, item.mesh.solid);
      });
    }
    this.points(f.viewProj, f.markers, null, false);

    gl.bindVertexArray(null);
    // Release geometry that has not been drawn for a while.
    if (this.frame % 120 === 0) {
      for (const [key, g] of this.meshes) {
        if (this.frame - g.used > 100) { gl.deleteBuffer(g.buffer); gl.deleteVertexArray(g.vao); this.meshes.delete(key); }
      }
    }
  }

  private points(viewProj: Mat4, markers: Marker[], mode: number | null, depth: boolean) {
    if (!markers.length) return;
    const gl = this.gl;
    const data = new Float32Array(markers.length * 8);
    markers.forEach((m, i) => {
      const n = parseInt(m.color.slice(1), 16);
      data.set([...m.position, ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, m.size, m.smoke !== undefined ? 3 + Math.min(0.99, m.smoke) : mode ?? (m.ring ? 1 : 0)], i * 8);
    });
    const u = this.use('points');
    gl.uniformMatrix4fv(u('uViewProj'), false, viewProj);
    gl.uniform1f(u('uDpr'), this.dpr);
    gl.bindVertexArray(this.pointVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, mode === 2 ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    if (!depth) gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.POINTS, 0, markers.length);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  }

  dispose() {
    const gl = this.gl;
    for (const g of this.meshes.values()) { gl.deleteBuffer(g.buffer); gl.deleteVertexArray(g.vao); }
    this.meshes.clear();
    this.resetTextures();
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.p);
    gl.deleteTexture(this.shadowTex); gl.deleteFramebuffer(this.shadowFbo);
    gl.deleteTexture(this.maskTex); gl.deleteFramebuffer(this.maskFbo);
    gl.deleteBuffer(this.pointBuffer); gl.deleteVertexArray(this.pointVao);
  }
}

export const IDENTITY = identity();
export const linear = hexRgb;
