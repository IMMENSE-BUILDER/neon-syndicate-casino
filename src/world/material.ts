import * as THREE from 'three';
import { CARD_STEP, printAtlas } from './atlas';
import { Layer } from './geo';
import { buildTextures } from './textures';

/** Texel columns per character row: 17 bones of three texels each, then the palette. */
export const RIG_BONES = 17;
export const PALETTE = 6;
export const RIG_WIDTH = RIG_BONES * 3 + PALETTE;

/** Values shared by every world material. */
export interface WorldUniforms {
  [k: string]: THREE.IUniform;
  uAlb: { value: THREE.DataArrayTexture };
  uNrm: { value: THREE.DataArrayTexture };
  uAtlas: { value: THREE.Texture };
  uTime: { value: number };
  uPower: { value: number };
  uNeon: { value: number };
  /** Active floor's baked lamp pools (rgb) and contact occlusion (a). */
  uField: { value: THREE.Texture | null };
  uFieldSize: { value: THREE.Vector2 };
  uFieldGain: { value: THREE.Color };
  uRefl: { value: THREE.Texture | null };
  uReflMatrix: { value: THREE.Matrix4 };
  uAlarm: { value: number };
}

const FIELD_GLSL = /* glsl */ `
uniform sampler2D uField; uniform vec2 uFieldSize; uniform vec3 uFieldGain; uniform float uPower; uniform float uTime; uniform float uNeon; uniform float uAlarm;
varying vec3 vW;
// Lower storeys and cut rock sink into darkness.
#define DEPTH_FADE mix(1.0, 0.3, 1.0 - smoothstep(-3.2, -1.2, vW.y))
vec4 lampField(vec3 p, vec3 n) {
  if (p.y < -0.9) return vec4(uFieldGain * uPower * vec3(0.3, 0.18, 0.2), 0.0);
  vec4 f = texture2D(uField, (p.xz + n.xz * 0.35) / uFieldSize + 0.5);
  float up = 0.5 + 0.5 * n.y;
  f.rgb *= uFieldGain * uPower * mix(0.42, 1.0, up) * mix(0.8, 1.15, smoothstep(0.0, 2.4, p.y));
  f.rgb /= 1.0 + max(f.r, max(f.g, f.b)) * 0.3 * smoothstep(0.3, 0.9, p.y);
  f.rgb += vec3(1.6, 0.05, 0.03) * uAlarm * (0.55 + 0.45 * sin(uTime * 5.0 + p.x * 0.12)) * (0.6 + 0.4 * up);
  f.a = 1.0 - exp(-f.a * (1.0 - smoothstep(0.0, 1.0, p.y)) * mix(0.55, 1.0, up));
  return f;
}`;

/** Adds the lamp field as indirect light plus a soft warm sheen on glossy surfaces. */
const FIELD_APPLY = /* glsl */ `
vec3 wN = inverseTransformDirection(normal, viewMatrix);
vec4 lamp = lampField(vW, wN);
irradiance += lamp.rgb * 1.25;
radiance += lamp.rgb * mix(0.34, 0.1, roughnessFactor);`;
const FIELD_AO = /* glsl */ `
float occ = 1.0 - lamp.a * 0.85;
reflectedLight.indirectDiffuse *= occ; reflectedLight.indirectSpecular *= occ; reflectedLight.directDiffuse *= mix(1.0, occ, 0.6);`;

const PERTURB = /* glsl */ `
vec3 bend(vec3 eye, vec3 n, vec3 m, vec2 uv, float face) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye); vec2 s0 = dFdx(uv), s1 = dFdy(uv);
  vec3 q1p = cross(q1, n), q0p = cross(n, q0);
  vec3 T = q1p * s0.x + q0p * s1.x, B = q1p * s0.y + q0p * s1.y;
  float d = max(dot(T, T), dot(B, B));
  float k = d == 0.0 ? 0.0 : inversesqrt(d) * face;
  return normalize(T * (m.x * k) + B * (m.y * k) + n * m.z);
}`;

const SKIN_VERTEX = /* glsl */ `
uniform highp sampler2D uRig; attribute float iRow; attribute vec2 aBone; attribute float aWeight; attribute float aSlot;
mat4 rigBone(float b) {
  int r = int(iRow + 0.5), c = int(b + 0.5) * 3;
  return transpose(mat4(texelFetch(uRig, ivec2(c, r), 0), texelFetch(uRig, ivec2(c + 1, r), 0), texelFetch(uRig, ivec2(c + 2, r), 0), vec4(0.0, 0.0, 0.0, 1.0)));
}`;

export interface Patch { skinned?: boolean; instanced?: boolean; ghost?: boolean; cards?: boolean }

export class Materials {
  readonly uniforms: WorldUniforms;
  readonly ready: Promise<void>;
  readonly rig = { value: null as THREE.DataTexture | null };
  /** Shells and other one-off merged geometry. */
  readonly solid: THREE.MeshStandardMaterial;
  /** Instanced furniture with a per-instance `iState`. */
  readonly furniture: THREE.MeshStandardMaterial;
  /** Playing cards: `iState.w` picks the face. */
  readonly cards: THREE.MeshStandardMaterial;
  readonly glass: THREE.MeshStandardMaterial;
  readonly character: THREE.MeshStandardMaterial;
  readonly characterDepth: THREE.MeshDepthMaterial;
  readonly ghost: THREE.MeshStandardMaterial;

  constructor(renderer: THREE.WebGLRenderer) {
    const set = buildTextures(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    this.ready = set.ready;
    this.uniforms = {
      uAlb: { value: set.albedo }, uNrm: { value: set.normal }, uAtlas: { value: printAtlas() },
      uTime: { value: 0 }, uPower: { value: 1 }, uNeon: { value: 1 }, uField: { value: null }, uFieldSize: { value: new THREE.Vector2(1, 1) },
      uFieldGain: { value: new THREE.Color(1, 1, 1) }, uRefl: { value: null }, uReflMatrix: { value: new THREE.Matrix4() }, uAlarm: { value: 0 },
    };
    this.solid = this.uber({});
    this.furniture = this.uber({ instanced: true });
    this.cards = this.uber({ instanced: true, cards: true });
    this.character = this.uber({ skinned: true });
    this.glass = this.uber({});
    Object.assign(this.glass, { transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
    this.ghost = this.uber({ ghost: true });
    Object.assign(this.ghost, { transparent: true, opacity: 0.55 });
    this.characterDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.characterDepth.onBeforeCompile = (s) => {
      s.uniforms.uRig = this.rig;
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SKIN_VERTEX}`)
        .replace('#include <begin_vertex>', 'mat4 rm = rigBone(aBone.x) * (1.0 - aWeight) + rigBone(aBone.y) * aWeight; vec3 transformed = (rm * vec4(position, 1.0)).xyz;');
    };
    this.characterDepth.customProgramCacheKey = () => 'nsc-rig-depth';
  }

  /** One physically based material that reads all surface parameters from vertex attributes. */
  uber(p: Patch): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      if (p.skinned) s.uniforms.uRig = this.rig;
      if (p.ghost) s.uniforms.uTint = m.userData.tint ??= { value: new THREE.Color(0.2, 1, 0.5) };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec4 aPbr; attribute vec2 aUv; ${p.instanced ? 'attribute vec4 iState;' : ''}
varying vec4 vPbr; varying vec2 vArt; varying vec4 vState; varying vec3 vW;
${p.skinned ? SKIN_VERTEX : ''}`)
        .replace('#include <beginnormal_vertex>', p.skinned
          ? 'mat4 rm = rigBone(aBone.x) * (1.0 - aWeight) + rigBone(aBone.y) * aWeight; vec3 objectNormal = normalize(mat3(rm) * normal);'
          : '#include <beginnormal_vertex>')
        .replace('#include <begin_vertex>', p.skinned ? 'vec3 transformed = (rm * vec4(position, 1.0)).xyz;' : '#include <begin_vertex>')
        .replace('#include <color_vertex>', `#include <color_vertex>
vPbr = aPbr; vArt = aUv${p.cards ? ` + vec2(iState.w * ${CARD_STEP.toFixed(8)}, 0.0)` : ''}; vState = ${p.instanced ? 'iState' : 'vec4(1.0, 0.0, 0.0, 0.0)'};
${p.skinned ? `if (aSlot > 0.5) { vec4 pal = texelFetch(uRig, ivec2(${RIG_BONES * 3 - 1} + int(aSlot + 0.5), int(iRow + 0.5)), 0); vColor *= pal.rgb; }
vState.y = texelFetch(uRig, ivec2(${RIG_BONES * 3}, int(iRow + 0.5)), 0).a;` : ''}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
vec4 wp4 = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
wp4 = instanceMatrix * wp4;
#endif
vW = (modelMatrix * wp4).xyz;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; uniform sampler2D uAtlas;
varying vec4 vPbr; varying vec2 vArt; varying vec4 vState;
${p.ghost ? 'uniform vec3 uTint;' : ''}
${FIELD_GLSL}
${PERTURB}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
int layer = int(vPbr.w + 0.5);
float li = float(max(layer - 1, 0));
vec4 tile = texture(uAlb, vec3(vArt, li));
vec3 bump = texture(uNrm, vec3(vArt, li)).xyz * 2.0 - 1.0;
vec4 art = texture2D(uAtlas, vArt);
bool tiled = layer > 0 && layer < ${Layer.print};
vec3 glow = diffuseColor.rgb;
if (tiled) { diffuseColor.rgb *= tile.rgb; glow = diffuseColor.rgb; }
else if (layer == ${Layer.print}) { diffuseColor.rgb = diffuseColor.rgb * (1.0 - art.a) + art.rgb; glow = diffuseColor.rgb; }
else if (layer == ${Layer.neon}) { if (art.a < 0.22) discard; glow = art.rgb * art.a; diffuseColor.rgb = vec3(0.02); }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vPbr.x * (tiled ? tile.a * 2.0 : 1.0), 0.04, 1.0);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;')
        .replace('#include <normal_fragment_maps>', 'if (tiled) normal = bend(-vViewPosition, normal, bump, vArt, faceDirection);')
        .replace('#include <emissivemap_fragment>', `
float lit = uPower * vState.x;
if (vState.z > 0.5) lit *= step(0.42, fract(sin(floor(uTime * 9.0) * 12.98 + vState.w) * 437.5));
totalEmissiveRadiance += glow * vPbr.z * lit * (layer == ${Layer.neon} ? uNeon : 1.0);`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${FIELD_APPLY}`)
        .replace('#include <aomap_fragment>', FIELD_AO)
        .replace('#include <opaque_fragment>', `
float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.0);
outgoingLight += vState.y * vec3(1.0, 0.72, 0.28) * (0.08 + rim * 0.9);
${p.ghost ? 'outgoingLight = mix(outgoingLight, uTint * (0.35 + rim * 1.6 + 0.12 * sin(vW.y * 26.0 - uTime * 5.0)), 0.62);' : ''}
outgoingLight *= DEPTH_FADE;
#include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => `nsc-${JSON.stringify(p)}`;
    return m;
  }

  /**
   * Continuous floor whose zones come from a signed distance map: red is
   * metres into the soft floor (negative on stone), green is metres to the nearest wall.
   */
  floor(sdf: THREE.Texture, size: THREE.Vector2, kind: 'main' | 'vip' | 'vault'): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1 });
    m.userData.wings = { value: new THREE.Vector2(0, 0) };
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, { uSdf: { value: sdf }, uSize: { value: size }, uWings: m.userData.wings });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; uniform sampler2D uSdf; uniform vec2 uSize; uniform sampler2D uRefl; uniform mat4 uReflMatrix; uniform vec2 uWings;
${FIELD_GLSL}
${PERTURB}
float cell(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cloud(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    vec2 c = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    s += a * mix(mix(cell(c), cell(c + vec2(1.0, 0.0)), f.x), mix(cell(c + vec2(0.0, 1.0)), cell(c + 1.0), f.x), f.y);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5;
  }
  return s;
}
// Woven rosette: x is gold line work, y is the darker rug field.
vec2 rosette(vec2 p, float r, float aa) {
  float l = length(p) / r; float w = aa / r; float a = atan(p.y, p.x);
  float line = 0.0;
  #define LINE(D, T) line = max(line, 1.0 - smoothstep(T, T + w * 1.5, abs(D)))
  LINE(l - 0.985, 0.008); LINE(l - 0.93, 0.004); LINE(l - 0.56, 0.0035); LINE(l - 0.2, 0.005);
  LINE(l - (0.745 + 0.15 * cos(a * 12.0)), 0.0035); LINE(l - (0.745 - 0.15 * cos(a * 12.0)), 0.0035);
  LINE(l - (0.38 + 0.15 * cos(a * 8.0)), 0.0035);
  return vec2(line, 1.0 - smoothstep(0.985 - w, 0.985 + w, l));
}
float gShut = 0.0; float gRefl = 0.0; float gBlur = 0.0;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
vec2 P = vW.xz;
vec4 zone = texture2D(uSdf, P / uSize + 0.5);
float d = zone.r;
float px = length(vec2(dFdx(P.x), dFdy(P.y))) + 1e-4;
${kind === 'vault' ? FLOOR_VAULT : floorLuxury(kind)}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(rough, 0.05, 1.0);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
        .replace('#include <normal_fragment_maps>', 'normal = bend(-vViewPosition, normal, bump, P, faceDirection);')
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${FIELD_APPLY}`)
        .replace('#include <aomap_fragment>', FIELD_AO)
        .replace('#include <opaque_fragment>', `
if (gRefl > 0.001 && vW.y > -0.9) {
  vec4 rp = uReflMatrix * vec4(vW, 1.0);
  vec2 ruv = rp.xy / rp.w + bump.xy * 0.006;
  vec3 mir = textureLod(uRefl, ruv, gBlur).rgb * 0.6 + textureLod(uRefl, ruv, gBlur + 1.8).rgb * 0.4;
  outgoingLight += min(mir, vec3(5.0)) * gRefl;
}
outgoingLight *= 1.0 - gShut * 0.55;
outgoingLight *= DEPTH_FADE;
#include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => `nsc-floor-${kind}`;
    return m;
  }
}

const SAMPLE = (layer: number, uv: string): string => `texture(uAlb, vec3(${uv}, ${layer - 1}.0))`;
const SAMPLE_N = (layer: number, uv: string): string => `texture(uNrm, vec3(${uv}, ${layer - 1}.0)).xyz * 2.0 - 1.0`;

/** Woven rosettes that give open carpet a centrepiece without taking up any cells: x, z, radius. */
const RUGS: Record<'main' | 'vip', [number, number, number][]> = {
  main: [[-20, -8, 3.1], [-20, 9, 3.1], [20, -8, 3.1], [20, 9, 3.1]],
  vip: [[-11.5, 2.4, 4.9], [4, -4.4, 4], [4, 7, 4.9], [14, -4, 3.1], [14, 7, 3.1]],
};

function floorLuxury(kind: 'main' | 'vip'): string {
  const carpet = kind === 'main' ? Layer.carpet : Layer.carpetVip;
  return /* glsl */ `
vec4 cA = ${SAMPLE(carpet, 'P * 0.46')};
vec3 cN = ${SAMPLE_N(carpet, 'P * 0.46')};
// Large slabs with hairline joints, each slab offset so veins do not repeat.
vec2 slab = P / 2.0; vec2 id = floor(slab); vec2 sf = fract(slab);
vec2 off = fract(sin(vec2(dot(id, vec2(12.9, 78.2)), dot(id, vec2(39.3, 11.1)))) * 43758.5);
vec2 mUv = P * 0.27 + off;
vec4 mA = textureGrad(uAlb, vec3(mUv, ${Layer.marble - 1}.0), dFdx(P) * 0.27, dFdy(P) * 0.27);
vec4 kA = ${SAMPLE(Layer.blackMarble, 'P * 0.31')};
vec2 e = min(sf, 1.0 - sf) * 2.0;
float joint = 1.0 - smoothstep(0.006, 0.006 + px * 1.4, min(e.x, e.y));
vec3 stone = mA.rgb * (1.0 - joint * 0.5) * vec3(0.62, 0.575, 0.52);
float aa = px * 0.75;
float soft = smoothstep(-aa, aa, d);
float band = smoothstep(-0.62 - aa, -0.62 + aa, d) * (1.0 - soft);
float b1 = 1.0 - smoothstep(0.022 - aa * 0.4, 0.022 + aa, abs(d + 0.02));
float b2 = 1.0 - smoothstep(0.02 - aa * 0.4, 0.02 + aa, abs(d + 0.62));
float b3 = (1.0 - smoothstep(0.01, 0.01 + aa, abs(d + 0.32))) * band;
float inlay = clamp(b1 + b2 + b3 * 0.8, 0.0, 1.0);
float hem = 1.0 - smoothstep(0.24 - aa, 0.24 + aa, abs(d - 0.24));
vec3 carpet = cA.rgb * ${kind === 'main' ? '1.0' : '1.15'};
carpet = mix(carpet, carpet * 0.42, hem * 0.7);
float trim = 1.0 - smoothstep(0.018, 0.018 + aa, abs(d - 0.5));
carpet = mix(carpet, vec3(0.42, 0.24, 0.075), trim * 0.85);
vec2 rug = vec2(0.0);
${RUGS[kind].map(([x, z, r]) => `rug = max(rug, rosette(P - vec2(${x.toFixed(2)}, ${z.toFixed(2)}), ${r.toFixed(2)}, aa));`).join('\n')}
carpet = mix(carpet, ${kind === 'main' ? 'vec3(0.075, 0.012, 0.03)' : 'vec3(0.085, 0.02, 0.1)'} * (0.75 + 0.5 * cA.g / max(cA.r, 0.02)), rug.y * 0.72);
carpet = mix(carpet, vec3(0.42, 0.25, 0.085), rug.x * 0.7);
stone = mix(stone, kA.rgb, band);
diffuseColor.rgb = mix(stone, carpet, soft);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.6, 0.26), inlay);
float rough = mix(mix(mA.a * 2.0 * 0.16, 0.12, band), 0.93, soft);
rough = mix(rough, 0.28, inlay);
float metal = inlay;
vec3 bump = normalize(mix(vec3(0.0, 0.0, 1.0), cN, soft));
gRefl = (1.0 - soft) * mix(0.5, 0.42, band) * (1.0 - joint * 0.6);
gBlur = 0.8;
// Unbought wings are bare slab in the dark.
float shut = max(uWings.x * step(P.x, 8.0 - uSize.x * 0.5), uWings.y * step(uSize.x * 0.5 - 8.0, P.x));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.007, 0.0065, 0.008), shut);
rough = mix(rough, 0.95, shut); metal *= 1.0 - shut; gShut = shut; gRefl *= 1.0 - shut;`;
}

const FLOOR_VAULT = /* glsl */ `
// Two scales at different angles hide the texture's repeat.
vec2 Q = mat2(0.83, 0.56, -0.56, 0.83) * P;
vec4 cA = mix(${SAMPLE(Layer.concrete, 'P * 0.25')}, ${SAMPLE(Layer.concrete, 'Q * 0.137 + 0.37')}, 0.5);
vec3 cN = normalize(${SAMPLE_N(Layer.concrete, 'P * 0.25')} + vec3(0.0, 0.0, 0.4));
vec4 tA = ${SAMPLE(Layer.tiles, 'P * 0.42')};
vec3 tN = ${SAMPLE_N(Layer.tiles, 'P * 0.42')};
float aa = px * 0.75;
float office = smoothstep(-aa, aa, d - 1.0);
float vault = smoothstep(-aa, aa, -1.0 - d);
float wear = cloud(P * 0.16);
float wet = smoothstep(0.52, 0.7, wear) * 0.55;
wet *= (1.0 - office) * (1.0 - vault * 0.75);
diffuseColor.rgb = cA.rgb * mix(0.6, 0.42, wet) * (0.88 + 0.24 * cloud(P * 0.5 + 31.0));
diffuseColor.rgb = mix(diffuseColor.rgb, cA.rgb * vec3(0.92, 0.97, 1.0), vault);
vec2 bay = abs(fract(P / 3.6) - 0.5) * 3.6;
float seam = (1.0 - smoothstep(0.018, 0.018 + aa * 1.5, 1.8 - max(bay.x, bay.y))) * (1.0 - office);
diffuseColor.rgb *= 1.0 - seam * 0.42;
diffuseColor.rgb = mix(diffuseColor.rgb, tA.rgb * vec3(0.32, 0.38, 0.46), office);
// Wheel-worn lane lines and drain channels, drawn from the blue mask.
float paint = zone.b; float drain = zone.a;
float stripe = step(0.5, fract((P.x + P.y) * 1.6));
vec3 hazard = mix(vec3(0.05), vec3(0.62, 0.4, 0.03), stripe);
diffuseColor.rgb = mix(diffuseColor.rgb, hazard * (0.6 + cA.g), smoothstep(0.45, 0.55, paint) * 0.85);
float grate = step(0.45, fract((P.x + P.y) * 7.0));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012 + 0.05 * grate), smoothstep(0.45, 0.55, drain));
diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.9, zone.g));
float rough = mix(cA.a * 1.7, 0.1, wet);
rough = mix(rough, 0.42, max(office, vault * 0.8));
float metal = 0.0;
vec3 bump = normalize(mix(mix(cN, vec3(0.0, 0.0, 1.0), wet * 0.85), tN, office));
gRefl = wet * 0.26 + office * 0.1 + vault * 0.09;
gBlur = mix(2.4, 0.9, wet);`;
