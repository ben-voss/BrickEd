// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  CustomBlending,
  DoubleSide,
  type Material,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  MinEquation,
  AddEquation,
  SrcColorFactor,
  ShaderChunk,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector2,
  Vector4,
  ZeroFactor,
} from "three";
import { finishOf } from "@core/ldraw/colors";
import { BEND_WIDTH, bendTable } from "./bend";
import type { ColorDef } from "@core/types";
import { sunShadowUniforms, withSoftSun } from "./volume/sunShadow";
import { PART_OCCLUSION_GLSL, partOcclusionUniforms, type PartOcclusionUniforms } from "./volume/partOcclusion";
import { PROBE_SKY_GLSL, probeUniforms } from "./volume/SkyProbes";
import { TEXMAP_GLSL, texmapUniforms } from "./texmaps";

/**
 * Copies outside the submodel being edited are drawn faded: their colour
 * mixed most of the way to this light grey (linear), so the submodel stands
 * out and the rest still shows where it sits.
 */
export const GHOST = 0.72;
export const GHOST_MIX = 0.78;
/**
 * Faded copies' finish, [metalness, roughness]: plain plastic, whatever
 * their colour's finish. Chrome and metal faded only in colour would still
 * mirror the environment, and stand out instead of fading.
 */
export const GHOST_FINISH: [number, number] = [0, 0.28];

/**
 * G-buffer outputs for screen-space reflections (see ScreenSpaceReflections.ts).
 * Every material drawn in the main pass declares these extra outputs.
 * When rendering straight to the canvas they are simply discarded.
 *
 *   gInfo    rg = view-space normal (octahedral, mapped to 0-1 so an 8-bit target can hold it),
 *            b = metalness, a = roughness
 *   gAlbedo  rgb = base colour (tints metal reflections),
 *            a = how much ambient occlusion applies (less on light,
 *            translucent plastic: see subsurface scattering)
 *   gEnvSpec rgb = the part of the lit colour that is reflected environment
 *            light (image-based specular, clear coat included), so the
 *            composite can take it out where something blocks the sky:
 *            the environment map knows nothing of the model, so a brick's
 *            insides would otherwise mirror open sky;
 *            a = the share of the rest of the colour that is diffuse
 *            environment light, which the composite darkens where the
 *            model hides the sky (see SkyOcclusion)
 *
 * Blended materials write vec4(0): with normal alpha blending that leaves
 * the opaque surface underneath untouched.
 *
 * Packed into three targets (gbufferUniforms.uGPacked, see
 * ScreenSpaceReflections.setGBuffer), gEnvSpec isn't kept:
 *
 *   gInfo.b    the reflected environment light's brightness (its colour is
 *              taken as white, or the base colour on metal)
 *   gAlbedo.a  metalness or the diffuse share: 0.5 - metalness / 2 on metal,
 *              0.5 + share / 2 on the rest. How much ambient occlusion applies
 *              is worked out again from the base colour and finish.
 */
export const GBUFFER_GLSL = /* glsl */ `
layout(location = 1) out highp vec4 gInfo;
layout(location = 2) out highp vec4 gAlbedo;
layout(location = 3) out highp vec4 gEnvSpec;
uniform float uGPacked;
uniform float uGHardEdges;
vec2 octEncode(vec3 n) {
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  return (n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * s) * 0.5 + 0.5;
}`;

/** The G-buffer's layout, for every material writing it: 1 = packed into three targets (see GBUFFER_GLSL). */
export const gbufferUniforms = {
  uGPacked: { value: 0 },
  /** 1 when drawing with no multisampling: rounded silhouettes are cut at half coverage, not dithered. */
  uGHardEdges: { value: 0 },
};

/** Adds G-buffer outputs to a built-in material that should not reflect (e.g. ShadowMaterial). */
export function withNeutralGBuffer<T extends Material>(m: T): T {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${GBUFFER_GLSL}`)
      // Blended with alpha 1, so these replace what is there: gInfo's roughness 1 is the
      // "pass-through" marker (see SSR). No base colour or environment light: three.js clears
      // every target to the background, and with alpha 0 (as these were) the ground kept it.
      // The composite takes gEnvSpec out of the colour, so at an edge pixel over the ground's
      // shadow it took out the unshadowed background from the shadowed one: the pixel went
      // black on a light background but not on black, and a transparent export (drawn on
      // black and on grey) got dark edges wrong.
      .replace(
        "void main() {",
        "void main() {\n\tgInfo = vec4(0.5, 0.5, 0.0, 1.0);\n\tgAlbedo = vec4(0.0, 0.0, 0.0, 1.0);\n\tgEnvSpec = vec4(0.0, 0.0, 0.0, 1.0);",
      );
  };
  return m;
}

/**
 * Depth bias: where two faces lie in the same plane (a transparent part
 * standing on a brick, two bricks overlapping), nothing decides which is in
 * front, and rounding picks a different one from pixel to pixel and frame to
 * frame: they flicker. So some copies are drawn a little nearer the camera,
 * in units of the depth buffer's resolution (2^-23 in clip space, like
 * polygonOffset's units), more for a face seen at a glancing angle (where
 * rounding moves depth most):
 *
 *   tie          per tie level (0..TIE_LEVELS-1): copies that overlap get
 *                different levels (Viewer's overlap pass), so one of them
 *                always wins, the same one every frame;
 *   transparent  every transparent face, so it shows over the brick it sits
 *                on, whatever its level;
 *   selected     selected copies (their faces and lines), over everything they
 *                share a plane with, so a part being placed never flickers.
 *
 * Far too little to show anywhere else. PartBatch writes a copy's depth level
 * (tie level, plus TIE_LEVELS if selected) into its instance alpha (icol.a),
 * as LEVEL_STEP times the level added (ghosting uses alpha 2, below a step).
 */
export const DEPTH_BIAS = { tie: 3, transparent: 12, selected: 24 };
export const TIE_LEVELS = 4;
export const LEVEL_STEP = 4;
const DEPTH_UNIT = 2 ** -23;
/** A face seen this nearly edge on, or more, gets the most bias (1 / this times as much). */
const MIN_FACING = 0.1;

/** GLSL: the depth bias (units) of depth level `n` (see DEPTH_BIAS). */
const LEVEL_BIAS_GLSL = /* glsl */ `
float levelBias(float n) {
  float selected = step(${(TIE_LEVELS - 0.5).toFixed(1)}, n);
  return selected * ${DEPTH_BIAS.selected.toFixed(1)} + (n - selected * ${TIE_LEVELS.toFixed(1)}) * ${DEPTH_BIAS.tie.toFixed(1)};
}
// The depth level carried in an instance alpha (see DEPTH_BIAS).
float levelOf(float a) {
  return floor((a + 1.0) / ${LEVEL_STEP.toFixed(1)});
}
`;

/** three.js's normal_fragment_begin, with faceDirection turned for a mirrored copy (see injectBrick). */
const MIRRORED_NORMAL_BEGIN = (() => {
  const from = "float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;";
  if (!ShaderChunk.normal_fragment_begin.includes(from)) throw new Error("three.js's normal_fragment_begin has changed");
  return ShaderChunk.normal_fragment_begin.replace(from, "float faceDirection = (gl_FrontFacing ? 1.0 : - 1.0) * vMirror;");
})();

/**
 * Bending (see bend.ts): a copy may have an entry in the
 * bend table: a second matrix, as a difference from its own, and the
 * part-space Y range it blends over. A vertex is placed by the copy's matrix
 * blended towards the second by how far along Y it is, as two-bone skinning
 * does: the stretched pieces of a flexible part, each given the frame at the
 * joint at either end, then meet with the same positions and normals at the
 * joint. Entry 0 is none: unbent, and the table isn't read.
 */
export const BEND_GLSL = /* glsl */ `
#ifdef BEND
uniform highp sampler2D uBendTable;
vec4 bendTexel(int t) {
  return texelFetch(uBendTable, ivec2(t % ${BEND_WIDTH}, t / ${BEND_WIDTH}), 0);
}
// Matrix m of a copy with bend table entry "entry", bent for part-space point p.
mat4 bentMatrix(mat4 m, float entry, vec3 p) {
  if (entry < 0.5) return m;
  int t = int(entry + 0.5) * 5;
  vec4 range = bendTexel(t + 4);
  float w = clamp((p.y - range.x) * range.y, 0.0, 1.0);
  return m + w * mat4(bendTexel(t), bendTexel(t + 1), bendTexel(t + 2), bendTexel(t + 3));
}
#endif`;

/** The materials that bend (see setBending). */
const bendable = new Set<Material>();
let bending = true;

/** A material made to bend, with BEND defined while bending is on. */
function bends<T extends Material>(m: T): T {
  bendable.add(m);
  if (bending) m.defines = { ...m.defines, BEND: "" };
  return m;
}

/** Bending on or off in every material that bends (to compare the two). */
export function setBending(on: boolean) {
  bending = on;
  for (const m of bendable) {
    const d = { ...m.defines };
    if (on) d.BEND = "";
    else delete d.BEND;
    m.defines = d;
    m.needsUpdate = true;
  }
}

/** The start of a vertex shader's main: instanceMatrix bent for this vertex (its entry in ifin.z; see BEND_GLSL). */
const BEND_MAIN_GLSL = /* glsl */ `
#if defined(BEND) && defined(USE_INSTANCING)
  mat4 bentInstanceMatrix = bentMatrix(instanceMatrix, ifin.z, position);
  #define instanceMatrix bentInstanceMatrix
#endif`;

/**
 * A material that draws the parts for something else (their depth for the
 * sun's shadow map, or for sky occlusion) made to bend them as their own
 * materials do, so what it sees is what is drawn.
 */
export function bendingPass<T extends Material>(m: T): T {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uBendTable = bendTable.uniform;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n#ifdef USE_INSTANCING\nattribute vec3 ifin;\n#endif\n${BEND_GLSL}`)
      .replace("void main() {", `void main() {${BEND_MAIN_GLSL}`);
  };
  m.customProgramCacheKey = () => "bending";
  return bends(m);
}

/** The parts' depth for the sun's shadow map (their meshes' customDepthMaterial), bent. */
export const shadowDepthMaterial = bendingPass(new MeshDepthMaterial());

/**
 * Brick surface material: three.js MeshStandardMaterial (PBR, environment
 * lighting, shadows) with small injections for colour and finish:
 *
 *   vcol / vfin  per-vertex rgba and [metalness, roughness] from the part
 *                geometry. Negative alpha / metalness means "use the
 *                instance's" (LDraw colour 16).
 *   icol / ifin  per-instance values (instanced attributes), or uniforms for
 *                the one-mesh-per-placement transparent path.
 *
 * So one draw call can mix plastic, chrome, metallic and pearl copies.
 *
 * Faces are drawn from both sides, and three.js tells which side is seen by
 * the winding on screen (gl_FrontFacing), turning the normal round for the
 * back. It allows for a mesh whose transform mirrors, but not for one copy
 * of many that does: so vMirror (-1 for such a copy) turns faceDirection back.
 * Studs need it most: every tube under a brick or plate (stud3, stud4) is
 * placed mirrored, and without it their normals point into the plastic, so
 * they light as if from inside and mirror the sky.
 */
function injectBrick(
  material: MeshStandardMaterial,
  instanced: boolean,
  single: { colour: Vector4; finish: Vector2 } = { colour: new Vector4(), finish: new Vector2() },
  realistic = false,
  /** The part's own occlusion (see partOcclusion.ts); by default none. */
  occlusion: PartOcclusionUniforms = partOcclusionUniforms(),
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uIcol = { value: single.colour };
    shader.uniforms.uIfin = { value: single.finish };
    if (instanced) shader.uniforms.uBendTable = bendTable.uniform;
    if (realistic) Object.assign(shader.uniforms, realisticUniforms);
    Object.assign(shader.uniforms, gbufferUniforms, texmapUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec4 vcol;
attribute vec4 vfin; // finish (metalness, roughness); realistic: and two rounded edges' along (see realisticShared)
attribute vec3 vtex; // texmap: u, v, layer + 1 (0: none; see texmaps.ts)
varying vec3 vTex;
${instanced ? "attribute vec4 icol;\nattribute vec3 ifin; // finish (metalness, roughness), bend table entry" : "uniform vec4 uIcol;\nuniform vec2 uIfin;\n#define icol uIcol\n#define ifin uIfin"}
varying vec4 vRgba;
varying vec2 vFinish;
varying float vMirror;
${LEVEL_BIAS_GLSL}
${instanced ? BEND_GLSL : ""}`,
      )
      .replace("void main() {", `void main() {${instanced ? BEND_MAIN_GLSL : ""}`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
#ifdef USE_INSTANCING
vMirror = determinant(mat3(instanceMatrix)) < 0.0 ? -1.0 : 1.0;
#else
vMirror = 1.0;
#endif
// The copy's depth level, carried in its alpha (see DEPTH_BIAS).
vec4 iRgba = icol;
float level = levelOf(iRgba.a);
iRgba.a -= level * ${LEVEL_STEP.toFixed(1)};
vRgba = vcol.a < 0.0 ? iRgba : vcol;
vFinish = vfin.x < 0.0 ? ifin.xy : vfin.xy;
vTex = vtex;
// Instance alpha 2 marks an opaque copy outside the submodel being edited
// (PartBatch): faded, faces with their own colour included, and plain
// plastic (GHOST_FINISH), so chrome and metal fade too.
if (iRgba.a > 1.5) {
  vRgba = vec4(mix(vRgba.rgb, vec3(${GHOST.toFixed(3)}), ${GHOST_MIX.toFixed(3)}), vcol.a < 0.0 ? 1.0 : vRgba.a);
  vFinish = vec2(${GHOST_FINISH[0].toFixed(3)}, ${GHOST_FINISH[1].toFixed(3)});
}`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
{
  // Nearer the camera, for faces that share a plane with others (see DEPTH_BIAS).
  float bias = levelBias(level)${material.transparent || material.userData.ink ? ` + ${DEPTH_BIAS.transparent.toFixed(1)}` : ""};
  if (bias > 0.0) {
    vec3 toEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-mvPosition.xyz);
    float facing = max(abs(dot(normalize(transformedNormal), toEye)), ${MIN_FACING.toFixed(2)});
    gl_Position.z -= bias / facing * ${DEPTH_UNIT.toExponential(6)} * gl_Position.w;
  }
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying vec4 vRgba;\nvarying vec2 vFinish;\nvarying float vMirror;\n${TEXMAP_GLSL}\n${GBUFFER_GLSL}`,
      )
      .replace("#include <normal_fragment_begin>", MIRRORED_NORMAL_BEGIN)
      .replace("void main() {", "void main() {\n\tgInfo = vec4(0.0);\n\tgAlbedo = vec4(0.0);\n\tgEnvSpec = vec4(0.0);")
      .replace(
        "#include <dithering_fragment>",
        material.transparent
          ? "#include <dithering_fragment>"
          : `#include <dithering_fragment>
#ifdef ROUND_SILHOUETTES
gl_FragColor.a = silhouetteCoverage; // alpha to coverage
// With one sample a pixel, coverage can only be all or none: a clean cut at half (else it dithers into dashes).
if (uGHardEdges > 0.5) {
  if (silhouetteCoverage < 0.5) discard;
  gl_FragColor.a = 1.0;
}
#endif
gInfo = vec4(octEncode(normalize(normal)), metalnessFactor, roughnessFactor);
gAlbedo = vec4(diffuseColor.rgb, 1.0);
{
  // Reflected environment light, as it ends up in outgoingLight (see gEnvSpec).
  vec3 envSpec = reflectedLight.indirectSpecular;
#ifdef USE_CLEARCOAT
  vec3 ccF = F_Schlick(material.clearcoatF0, material.clearcoatF90, saturate(dot(geometryClearcoatNormal, geometryViewDir)));
  envSpec = envSpec * (1.0 - material.clearcoat * ccF) + clearcoatSpecularIndirect * material.clearcoat;
#endif
  vec3 envDiffuse = reflectedLight.indirectDiffuse;
#ifdef USE_CLEARCOAT
  envDiffuse *= 1.0 - material.clearcoat * ccF;
#endif
  const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  float rest = dot(max(gl_FragColor.rgb - envSpec, 0.0), luma);
  gEnvSpec = vec4(envSpec, clamp(dot(envDiffuse, luma) / max(rest, 1e-5), 0.0, 1.0));
  if (uGPacked > 0.5) {
    // Three targets (see GBUFFER_GLSL): gEnvSpec folded into the other two.
    gInfo.b = dot(envSpec, luma);
    gAlbedo.a = metalnessFactor > 0.01 ? 0.5 - 0.5 * metalnessFactor : 0.5 + 0.5 * gEnvSpec.a;
  }
}`,
      )
      .replace(
        "vec4 diffuseColor = vec4( diffuse, opacity );",
        // (Where a print covers transparent plastic, the ink is opaque: see texmapInk.)
        "vec4 diffuseColor = vRgba;\ndiffuseColor.rgb = texmapped(diffuseColor.rgb);\ndiffuseColor.a += texmapInk * (1.0 - diffuseColor.a);" +
          (material.userData.ink ? "\nif (texmapInk < 0.5) discard;" : ""),
      )
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = vFinish.y;")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = vFinish.x;");
    if (realistic) {
      injectRealistic(shader);
      Object.assign(shader.uniforms, sunShadowUniforms, occlusion);
      if (material.transparent) Object.assign(shader.uniforms, probeUniforms);
      shader.fragmentShader = withSoftSun(shader.fragmentShader)
        .replace("void main() {", `${PART_OCCLUSION_GLSL}\n${material.transparent ? TRANSPARENT_SKY_GLSL : ""}\nvoid main() {`)
        .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>\n${material.transparent ? TRANSPARENT_SKY_APPLY : ""}`)
        .replace(
          "#include <aomap_fragment>",
          `#include <aomap_fragment>
{
  // The part's own occlusion (see partOcclusion.ts). Where the part hides the light from around,
  // the point sees the part itself instead: the same plastic, lit by the same light from around
  // and by the sun, which falls on a surface turned any which way with a quarter of its strength
  // on average (the mean of the clamped cosine over the sphere). So the hidden share is not dark
  // but that surface's light: one bounce off the part, whose colour is known exactly.
  float own = partOcclusion(normalize(vPartNormal));
  vec3 albedo = diffuseColor.rgb;
  vec3 around = reflectedLight.indirectDiffuse;
#if NUM_DIR_LIGHTS > 0
  vec3 sunAround = 0.25 * directionalLights[0].color;
#else
  vec3 sunAround = vec3(0.0);
#endif
  vec3 bounce = albedo * (around + albedo * RECIPROCAL_PI * sunAround);
  reflectedLight.indirectDiffuse = around * own + bounce * (1.0 - own);
  reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), own, material.roughness);
}`,
        );
    }
  };
  // (Parts without texmaps have no vtex: it reads 0, no image.)
  // (three.js reads defaultAttributeValues on any material, though only ShaderMaterial declares it.)
  (material as unknown as { defaultAttributeValues: Record<string, number[]> }).defaultAttributeValues = { vtex: [0, 0, 0] };
  const pass = material.defines?.TRANSPARENT_PASS ?? "";
  const key = `brick-${instanced ? "instanced" : "single"}-${material.transparent ? "blend" : "solid"}${realistic ? "-real" : ""}${pass}`;
  material.customProgramCacheKey = () => key;
}

/**
 * The sky's light on transparent plastic, in the pass that adds its light (see transparentPair):
 * drawn after the composite has shaded everything else, it would otherwise take the whole studio,
 * even where the sky is hidden from it. Inside a brick, where every way out crosses plastic, the
 * light it scatters (its haze) and the light its far wall reflects come in dimmed, and in the
 * plastic's colour, as the sky probes (SkyProbes) find it.
 */
const TRANSPARENT_SKY_GLSL = /* glsl */ `
#if defined(TRANSPARENT_PASS) && TRANSPARENT_PASS == 2
uniform float uProbesOn;
${PROBE_SKY_GLSL}
#endif`;
const TRANSPARENT_SKY_APPLY = /* glsl */ `
#if defined(TRANSPARENT_PASS) && TRANSPARENT_PASS == 2
if (uProbesOn > 0.5) {
  mat3 toWorld = transpose(mat3(viewMatrix));
  vec3 skyW = toWorld * (-vViewPosition - viewMatrix[3].xyz);
  vec3 skyN = toWorld * geometryNormal;
  vec2 skySeen = skyVisibilityProbes(skyW, skyN);
  vec3 sky = skyColourProbes(skyW, skyN, skySeen.x / max(skySeen.y, 1e-5));
  irradiance *= sky;
  iblIrradiance *= sky;
  radiance *= sky;
}
#endif`;

export function createOpaqueMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    roughness: 0.28,
    metalness: 0,
    side: DoubleSide,
    // Push faces back slightly so edge lines win the depth test.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  injectBrick(m, true);
  return bends(m);
}

/**
 * Transparent parts: alpha-blended, no depth write, DoubleSide, in one pass
 * with their triangles back to front (triangleOrder.ts). three.js sorts
 * transparent objects back-to-front each frame.
 */
export function createTransparentMaterial(c: ColorDef): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    roughness: 0.06,
    metalness: 0,
    side: DoubleSide,
    // Both sides in one pass, in the part's triangle order, not back faces then front faces
    // (three.js's way): a wall's inside, nearer than what is behind it, went under it.
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  injectBrick(m, false, {
    colour: new Vector4(c.rgb[0], c.rgb[1], c.rgb[2], c.alpha),
    finish: new Vector2(...finishOf(c)),
  });
  return m;
}

/**
 * The depth of a print's ink on a transparent part, drawn with the opaque
 * parts (before any transparent face), and nothing else: where the ink
 * covers the plastic, faces behind it fail the depth test, so the part's
 * own walls (drawn in an order fixed per direction, not by depth: see
 * triangleOrder.ts) can't tint the print, and anything in front still
 * covers it. It is placed as the transparent pass places the face (the same
 * depth bias and offset), so the print itself passes there. Only where the
 * ink is at least half: its soft edge stays see-through.
 */
function inkDepth(m: MeshStandardMaterial): MeshStandardMaterial {
  m.colorWrite = false;
  m.userData.ink = true;
  return m;
}

/** A print's ink depth (see inkDepth), for a transparent copy drawn as its own mesh (its colour: its depth level). */
export function createTransparentInkMaterial(c: ColorDef): MeshStandardMaterial {
  const m = inkDepth(new MeshStandardMaterial({ side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  injectBrick(m, false, { colour: new Vector4(c.rgb[0], c.rgb[1], c.rgb[2], c.alpha), finish: new Vector2(...finishOf(c)) });
  return m;
}

/** A print's ink depth (see inkDepth), for transparent copies drawn as one InstancedMesh. */
export function createTransparentInkInstancedMaterial(): MeshStandardMaterial {
  const m = inkDepth(new MeshStandardMaterial({ side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  injectBrick(m, true);
  return m;
}

/** Many transparent copies of one part in a single InstancedMesh; alpha comes from icol. */
export function createTransparentInstancedMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    roughness: 0.06,
    metalness: 0,
    side: DoubleSide,
    // Both sides in one pass, in the part's triangle order, not back faces then front faces
    // (three.js's way): a wall's inside, nearer than what is behind it, went under it.
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  injectBrick(m, true);
  return m;
}

// ---------------------------------------------------------------------------
// Realistic renderer

/** Shared by every realistic brick material. */
export const realisticUniforms = {
  /** Radius of the rounded edges, LDU (1 LDU = 0.4 mm). */
  uBevelRadius: { value: 0.45 },
  /** Round the edges at silhouettes too (1), by tracing the fillet per pixel; 0 = sharp outlines. */
  uRoundSilhouettes: { value: 1 },
  /** Strength of the surface variation (smudges, moulding texture). */
  uSurface: { value: 1 },
  /** Strength of subsurface scattering in light-coloured plastic. */
  uSubsurface: { value: 1 },
  /** How cloudy transparent plastic is: 0 = perfectly clear; its haze grows with the path through the wall. */
  uCloudiness: { value: 0.2 },
  /** Strength of back-lit transmission through thin walls. */
  uTransmission: { value: 1 },
  /** Absorption per LDU inside light plastic (transmission falls off as exp(-sigma * thickness)). */
  uTransSigma: { value: 0.55 },
  /** The sun's shadow camera depth range (far - near), LDU: shadow-map depth -> distance. Set by the Viewer. */
  uShadowRange: { value: 1 },
  /** The sun's shadow camera width, LDU: shadow-map uv -> distance. Set by the Viewer. */
  uShadowWidth: { value: 1 },
  /** The sun's shadow normal bias, LDU (the shadow lookup position is pushed out by this much). */
  uShadowNormalBias: { value: 0 },
};

/**
 * Adds to the brick shader (see injectBrick), for the realistic renderer:
 *
 * Rounded edges. The geometry is non-indexed (one vertex per corner) and
 * carries per-triangle bevel data (MeshData.bevel): for up to 7 edges (its
 * own 3, plus up to 4 rounded edges of the same flat face that meet its
 * corners, borrowed from other triangles of that face: a quad split along
 * its diagonal, a polygon split into a fan), each corner's distance to that
 * edge's line and |v| = sin(half the bend angle). Distance is linear over a
 * triangle, so the interpolated value is the exact distance to each edge,
 * and its screen-space gradient gives the direction to the edge (so v
 * needs no attribute of its own). Within uBevelRadius of
 * an edge the normal tilts towards the edge's rounded normal, as on a real
 * moulded brick, so edges catch highlights instead of being knife-sharp.
 * Fades out where the bevel is under a pixel (no shimmer at a distance).
 *
 * Plastic. A clear-coat lobe on top of the base gives ABS its two-layer
 * look: a tight, bright highlight over a softer sheen. Off for metals and
 * matte (rubber) finishes.
 *
 * Surface. Low-frequency value noise in the part's own space varies the
 * roughness (handling smudges, different per copy), and a fine bump gives
 * the slight unevenness of moulded plastic.
 *
 * Subsurface scattering. Light-coloured ABS (white, yellow, light grey,
 * pastels) lets light into the plastic, where it spreads before coming out,
 * so those bricks look soft and luminous; dark colours absorb it first.
 * A real-time approximation, weighted by the colour's luminance and off
 * for metals, rubber and transparent parts:
 *   - wrap lighting: direct light reaches past the terminator, and the
 *     light that comes out there, having travelled furthest through the
 *     plastic, is a deeper version of the colour;
 *   - light bleeds into shadow: part of the sunlight a shadow blocks comes
 *     back as a deeper-coloured glow (shadows on light plastic are soft
 *     and saturated, never grey);
 *   - the diffuse light uses a softened normal, so bump and bevel detail
 *     show mostly in the highlights (as on real plastic);
 *   - gAlbedo.a tells the ambient occlusion pass to darken crevices less;
 *   - back-lit transmission: on faces turned away from the sun, sunlight
 *     that entered the plastic on the other side comes through, absorbed
 *     as exp(-sigma * thickness). The thickness comes from the sun's
 *     shadow map: the light-space depth between where the light entered
 *     (the depth stored in the map) and this point. It includes everything
 *     in between, so only genuinely thin walls and edges glow, never a
 *     brick behind another brick. The map is a depth-compare sampler,
 *     which can only answer "is the entry within t of here?", so it is
 *     asked for t = 1, 2, 4, 8, 16 LDU, which integrates the exponential
 *     in five bands.
 */
/** The 7 rounded edges' arguments: code, distance, along, their derivatives, borrowed, gradient basis (see PartBatch for the packing). */
function bevelCalls(call: string) {
  const edges: [string, string, string, string][] = [
    // code, distance (and its derivatives' suffix), along (and its derivatives)
    ["vBevelS0.x", "0.x", "", ""],
    ["vBevelS0.y", "0.y", "", ""],
    ["vBevelS0.z", "0.z", "", ""],
    ["vBevelS0.w", "0.w", "vBevelD1.w", "bevelGX1.w, bevelGY1.w"],
    ["vBevelS1.x", "1.x", "vBevelS1.w", "bevelGXS.w, bevelGYS.w"],
    ["vBevelS1.y", "1.y", "vBevelA.x", "bevelGXA.x, bevelGYA.x"],
    ["vBevelS1.z", "1.z", "vBevelA.y", "bevelGXA.y, bevelGYA.y"],
  ];
  return edges
    .map(([code, d, along, ad], k) => {
      const args = `${code}, vBevelD${d}, bevelGX${d}, bevelGY${d}, ${along || "-1e4"}, ${ad || "0.0, 0.0"}, ${k >= 3}, bevelR1, bevelR2, bevelDetSign`;
      return "    " + call.replace("$EDGE", args);
    })
    .join("\n");
}

/**
 * One rounded edge (see MeshData.bevel), for the realistic fragment shader.
 * code holds |v| = sin(half the bend angle) and how the bending is known:
 * "trusted": this triangle's winding faces outwards (BFC); "assumed": convex
 * from whichever side is seen (no neighbouring face); otherwise it bends as
 * the code's sign says in this face's winding (convex if positive): flip
 * for back faces. d is the distance to the edge's line; the direction
 * towards it is down d's gradient (surface gradient from screen-space
 * derivatives: gx r1 + gy r2, over a determinant of sign detSign).
 */
const BEVEL_FUNCTIONS = /* glsl */ `
// Distance to the edge (x) and its screen derivatives (yz), or x = -1 if it
// is out of reach. d is the distance to the edge's line, along how far past
// its end this point is: there (a corner of the face that bends inwards)
// the nearest point is the end itself, so the rounding turns round it like
// a cone. (Own edges can be slightly negative where MSAA shades a pixel
// centre just outside the triangle: those count as on the edge; beyond a
// borrowed edge's line is not this fragment's edge.)
vec3 bevelDistance(float d, float dx, float dy, float along, float ax, float ay, bool borrowed) {
  if (along > 0.0) {
    float r = length(vec2(d, along));
    if (r >= uBevelRadius) return vec3(-1.0);
    float inv = 1.0 / max(r, 1e-4);
    return vec3(r, (d * dx + along * ax) * inv, (d * dy + along * ay) * inv);
  }
  if (borrowed && d < -0.05) return vec3(-1.0);
  d = max(d, 0.0);
  return d < uBevelRadius ? vec3(d, dx, dy) : vec3(-1.0);
}
// x = |v|, y = trusted, z = assumed.
vec3 bevelDecode(float code) {
  float a = abs(code);
  float trusted = step(3.5, a);
  a -= 4.0 * trusted;
  float assumed = step(1.5, a);
  return vec3(a - 2.0 * assumed, trusted, assumed);
}
// Unit direction from this fragment towards the edge, in the face's plane.
vec3 bevelToward(float gx, float gy, vec3 r1, vec3 r2, float detSign) {
  vec3 g = gx * r1 + gy * r2;
  float l2 = dot(g, g);
  return l2 > 1e-30 ? g * (-detSign * inversesqrt(l2)) : vec3(0.0);
}
// Adds one edge's tilt c to the total t. Edges at right angles (a box
// corner) add up; where they point the same way (round an inward-bending
// corner, both edges' roundings meet) only the larger counts, so the
// rounding doesn't bulge there.
vec3 bevelUnion(vec3 t, vec3 c) {
  float tl = length(t);
  if (tl < 1e-6) return t + c;
  vec3 u = t / tl;
  float p = dot(c, u);
  return t + c - u * clamp(p, 0.0, tl);
}
void bevelTilt(inout vec3 tilt, float code, float dist, float gx, float gy, float along, float ax, float ay,
    bool borrowed, vec3 r1, vec3 r2, float detSign, float faceDir) {
  vec3 dd = bevelDistance(dist, gx, gy, along, ax, ay, borrowed);
  float d = dd.x;
  if (d < 0.0) return;
  vec3 e = bevelDecode(code);
  float side = e.z > 0.5 ? 1.0 : faceDir;
  // v = toward * |v|, flipped for a concave edge.
  tilt = bevelUnion(tilt, bevelToward(dd.y, dd.z, r1, r2, detSign) * (e.x * sign(code) * (1.0 - d / uBevelRadius) * side));
}
// Rounded silhouettes. The mesh keeps sharp edges, so near a convex edge
// trace the view ray against the fillet itself: a cylinder of radius rho
// tangent to both faces, uBevelRadius back from the edge. In the
// cross-section perpendicular to the edge, x runs along this face towards
// the edge and y is the face's outward normal; this fragment is the origin.
//  - Seen from outside, at a silhouette (the other face turned away): a ray
//    that misses the cylinder passes through the corner the rounding cuts
//    away and is dropped through MSAA coverage (alpha to coverage,
//    anti-aliased over a pixel); one that hits is shaded with the
//    cylinder's normal there.
//  - Seen from inside (parts are drawn double-sided): the far wall would
//    show through that gap and fill the corner back in, so it is dropped
//    for the same rays. Only on triangles whose winding is trusted to face
//    outwards: elsewhere inside and outside can't be told apart, and a
//    concave corner seen from outside would get holes.
void bevelSilhouette(inout float coverage, inout float nearest, inout vec3 normal,
    float code, float dist, float gx, float gy, float along, float ax, float ay, bool borrowed,
    vec3 r1, vec3 r2, float detSign, float faceDir, vec3 faceN, vec3 rd, float rayPixel) {
  vec3 dd = bevelDistance(dist, gx, gy, along, ax, ay, borrowed);
  float d = dd.x;
  if (d < 0.0) return;
  vec3 e = bevelDecode(code);
  float s = e.x;
  if (s < 0.05) return;
  bool windingConvex = code > 0.0; // convex on this face's winding side
  bool front = faceDir > 0.0;
  bool outside, inside;
  if (e.y > 0.5) {
    outside = windingConvex && front;
    inside = windingConvex && !front;
  } else {
    outside = e.z > 0.5 || windingConvex == front;
    inside = false;
  }
  if (!outside && !inside) return;
  vec3 u = bevelToward(dd.y, dd.z, r1, r2, detSign); // towards the edge
  vec3 outN = inside ? -faceN : faceN;
  float c = sqrt(max(1.0 - s * s, 0.0));
  // The other face's outward normal: the faces meet at angle theta, sin(theta/2) = s.
  vec2 other = vec2(2.0 * s * c, 1.0 - 2.0 * s * s);
  vec2 ray = vec2(dot(rd, u), dot(rd, outN));
  if (dot(ray, ray) < 1e-8) return;
  float facing = dot(other, ray); // > 0: the other face is turned away
  if (outside ? facing <= 0.0 : facing >= 0.0) return;
  ray = normalize(ray);
  float rho = uBevelRadius * c / s;
  vec2 centre = vec2(d - uBevelRadius, -rho);
  float miss = abs(ray.x * centre.y - ray.y * centre.x) - rho;
  coverage = min(coverage, clamp(0.5 - miss / rayPixel, 0.0, 1.0));
  if (outside && d < nearest) {
    nearest = d;
    float along = dot(centre, ray);
    vec2 hit = (along - sqrt(max(-miss * (miss + 2.0 * rho), 0.0))) * ray;
    vec2 n2 = normalize(hit - centre);
    normal = normalize(n2.x * u + n2.y * faceN);
  }
}
`;

function injectRealistic(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
attribute vec4 bevelD0;
attribute vec4 bevelD1;
attribute vec4 bevelS0;
attribute vec4 bevelS1;
varying vec4 vBevelD0;
varying vec4 vBevelD1;
varying vec4 vBevelS0;
varying vec4 vBevelS1;
varying vec2 vBevelA;
varying vec3 vPartPos;
varying vec3 vPartNormal;
varying vec3 vSeed;`,
    )
    .replace(
      "#include <defaultnormal_vertex>",
      `#include <defaultnormal_vertex>
// Distances from this corner to each rounded edge (see MeshData.bevel), interpolated exactly,
// and the edges' codes (the same at all three corners).
vBevelD0 = bevelD0;
vBevelD1 = bevelD1;
vBevelS0 = bevelS0;
vBevelS1 = bevelS1;
vBevelA = vfin.zw; // (packed there: see realisticShared)
vPartPos = position;
vPartNormal = objectNormal;
#ifdef USE_INSTANCING
vSeed = instanceMatrix[3].xyz * 0.0137;
#else
vSeed = (modelMatrix[3].xyz) * 0.0137;
#endif`,
    );

  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
uniform float uBevelRadius;
uniform float uRoundSilhouettes;
uniform float uSurface;
uniform float uSubsurface;
uniform float uCloudiness;
varying vec4 vBevelD0;
varying vec4 vBevelD1;
varying vec4 vBevelS0;
varying vec4 vBevelS1;
varying vec2 vBevelA;
varying vec3 vPartPos;
varying vec3 vPartNormal;
varying vec3 vSeed;

// Transparent plastic: what one surface lets through of the light crossing it, at cos
// cosV to its normal (see createRealisticTransparentMaterial), and its haze.
//   reflected  at the surface (Schlick, ABS's F0): lost to what passes through;
//   haze       cloudiness scatters a little of the light, more the longer its path through
//              the wall (1 / cos), so walls seen aslant, and edges, are milkier: a quarter of
//              the cloudiness per surface, as looking into a brick crosses ten or so;
//   absorbed   by the plastic's colour, deeper along a longer path: through a wall (two
//              surfaces) face on, light comes out in the colour itself at the usual alpha
//              (0.5), so the alpha is the plastic's density.
float plasticHaze(float cosV) {
  return 1.0 - exp(-0.25 * uCloudiness / max(cosV, 0.2));
}
vec3 plasticThrough(vec3 colour, float density, float cosV) {
  float reflected = 0.045 + 0.955 * pow(1.0 - cosV, 5.0);
  vec3 tint = pow(max(colour, vec3(1e-4)), vec3(density / max(cosV, 0.2)));
  return (1.0 - reflected) * (1.0 - plasticHaze(cosV)) * tint;
}

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float valueNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x),
                 mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x),
                 mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
${BEVEL_FUNCTIONS}`,
    )
    .replace(
      "#include <normal_fragment_maps>",
      `#include <normal_fragment_maps>
// Size of one pixel at this fragment, in LDU.
float pixelSize = max(length(fwidth(vViewPosition)), 1e-4);
// The face's normal (towards the camera), from derivatives.
vec3 dPdx = dFdx(-vViewPosition), dPdy = dFdy(-vViewPosition);
vec3 faceN = normalize(cross(dPdx, dPdy));
// Towards the camera (straight back along -Z for an orthographic one).
vec3 toCamera = isOrthographic ? vec3(0.0, 0.0, 1.0) : vViewPosition;
if (dot(faceN, toCamera) < 0.0) faceN = -faceN;
// The rounded edges around this fragment (see MeshData.bevel), each handled
// by its own call (see BEVEL_FUNCTIONS): no arrays, which GPUs handle badly
// in loops. Derivatives are taken here, before any branching.
vec3 bevelR1 = cross(dPdy, faceN), bevelR2 = cross(faceN, dPdx);
float bevelDetSign = dot(dPdx, bevelR1) < 0.0 ? -1.0 : 1.0;
vec4 bevelGX0 = dFdx(vBevelD0), bevelGY0 = dFdy(vBevelD0), bevelGX1 = dFdx(vBevelD1), bevelGY1 = dFdy(vBevelD1);
vec4 bevelGXS = dFdx(vBevelS1), bevelGYS = dFdy(vBevelS1);
vec2 bevelGXA = dFdx(vBevelA), bevelGYA = dFdy(vBevelA);
{
  // Rounded edges (circular fillet profile, see injectRealistic).
  vec3 tilt = vec3(0.0);
  if (uBevelRadius > 0.3 * pixelSize) {
${bevelCalls("bevelTilt(tilt, $EDGE, faceDirection);")}
  }
  tilt *= smoothstep(0.3, 1.0, uBevelRadius / pixelSize);
  float t2 = min(dot(tilt, tilt), 0.95);
  normal = normalize(normal * sqrt(1.0 - t2) + tilt);
}
// Rounded silhouettes (see bevelSilhouette).
float silhouetteCoverage = 1.0;
#ifdef ROUND_SILHOUETTES
vec3 rd = -normalize(toCamera);
// Size of a pixel at this distance, perpendicular to the ray.
float rayPixel = (isOrthographic ? length(dFdx(vViewPosition.xy)) : length(vViewPosition) * length(dFdx(rd))) + 1e-6;
// Rounding under half a pixel can't change coverage: skip (most of a big model).
if (uRoundSilhouettes > 0.0 && uBevelRadius > 0.5 * rayPixel) {
  float nearest = uBevelRadius;
${bevelCalls("bevelSilhouette(silhouetteCoverage, nearest, normal, $EDGE, faceDirection, faceN, rd, rayPixel);")}
}
#endif
{
  // Specular anti-aliasing (Kaplanyan et al., "Stable specular highlights",
  // 2016): where the normal turns within a pixel (a rounded edge only a pixel
  // or two wide), widen the highlight by raising the roughness by the
  // normal's variance over the pixel. Otherwise such a thin, sharp glint is
  // hit or missed pixel by pixel and breaks up into dashes.
  vec3 dnx = dFdx(normal), dny = dFdy(normal);
  float variance = 0.25 * (dot(dnx, dnx) + dot(dny, dny));
  roughnessFactor = sqrt(min(roughnessFactor * roughnessFactor + min(2.0 * variance, 0.18), 1.0));
}
vec3 bevelNormal = normal;
{
  // Fine moulding unevenness: a gentle bump, faded out before it aliases.
  float scale = 0.6;
  float fade = uSurface * (1.0 - smoothstep(0.15, 0.6, pixelSize * scale));
  if (fade > 0.0) {
    float h = valueNoise(vPartPos * scale + vSeed * 31.0) * 0.5 + valueNoise(vPartPos * scale * 2.7 + 7.0) * 0.25;
    // Bump mapping without tangents (as three.js perturbNormalArb); slope = height change per LDU.
    vec3 sx = normalize(dFdx(-vViewPosition)), sy = normalize(dFdy(-vViewPosition));
    vec2 slope = vec2(dFdx(h), dFdy(h)) / pixelSize * 0.006 * fade;
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1) * faceDirection;
    vec3 grad = sign(det) * (slope.x * r1 + slope.y * r2);
    normal = normalize(abs(det) * normal - grad);
  }
}`,
    )
    .replace(
      "#include <roughnessmap_fragment>\nroughnessFactor = vFinish.y;",
      `#include <roughnessmap_fragment>
roughnessFactor = vFinish.y;
{
  // Smudges: slow roughness variation, different on every copy.
  float smudge = valueNoise(vPartPos * 0.07 + vSeed * 13.0) * 0.65 + valueNoise(vPartPos * 0.21 + vSeed * 5.0) * 0.35;
  roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.65 + 0.8 * smudge, uSurface), 0.03, 1.0);
}`,
    )
    .replace("gAlbedo = vec4(diffuseColor.rgb, 1.0);", "gAlbedo = vec4(diffuseColor.rgb, 1.0 - 0.3 * sssAmount);")
    .replace(
      "#include <shadowmap_pars_fragment>",
      `#include <shadowmap_pars_fragment>
uniform float uTransmission;
uniform float uTransSigma;
uniform float uShadowRange;
uniform float uShadowWidth;
uniform float uShadowNormalBias;
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0 && defined(SHADOWMAP_TYPE_PCF)
#define USE_TRANSMISSION_SSS
// Fraction of sunlight that reaches this point through the plastic (see injectRealistic).
float sunTransmittance() {
  vec4 sc = vDirectionalShadowCoord[0];
  sc.xyz /= sc.w;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 0.0;
  // The shadow map gives depth tests, not depths: test whether the light
  // entered within t LDU of here, for t log-spaced from 1 to ~18 LDU, and
  // weight each shell by how much light it lets through, exp(-sigma t).
  // Light spreads sideways as it scatters, so the taps at depth t spread
  // over a disc of radius ~t/2: a hard occluder edge in the map (a stud's
  // outline seen from the sun) becomes a gradient instead of a sharp copy.
  float transmitted = 0.0;
  float previous = 1.0;
  for (int k = 0; k < 8; k++) {
    float t = exp2(float(k) * 0.6);
    float e = exp(-uTransSigma * t);
    float z = sc.z - (t + uShadowNormalBias) / uShadowRange;
    float a = float(k) * 2.39996; // golden angle
    vec2 spread = vec2(cos(a), sin(a)) * (0.5 * t / uShadowWidth);
    float lit = texture(directionalShadowMap[0], vec3(sc.xy + spread, z))
              + texture(directionalShadowMap[0], vec3(sc.xy - spread, z));
    transmitted += 0.5 * lit * (previous - e);
    previous = e;
  }
  return transmitted;
}
#endif
// Subsurface scattering (see injectRealistic); set in main before the lights.
float sssAmount = 0.0;
vec3 sssNormal = vec3(0.0, 0.0, 1.0);
void RE_Direct_Brick(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal,
                     const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal,
                     const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  if (sssAmount <= 0.0) return;
  vec3 albedo = material.diffuseContribution;
  float lambert = saturate(dot(geometryNormal, directLight.direction));
  float nl = dot(sssNormal, directLight.direction);
  // Squared wrap: matches Lambert on lit faces (no added energy there) and adds
  // only a soft tail past the terminator. (Plain wrap, (n.l + w) / (1 + w),
  // brightens every face at a grazing angle and flattens the bricks' shape.)
  const float wrap = 0.5;
  float wrapped = saturate((nl + wrap) / (1.0 + wrap));
  wrapped *= wrapped;
  // Deeper colour where the light has travelled furthest (near and past the terminator).
  vec3 deep = albedo * albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 1e-3);
  vec3 scatter = mix(albedo, deep, saturate(1.0 - 2.0 * nl));
  // Replace (blend) the sharp Lambert diffuse with the scattered one.
  vec3 delta = wrapped * scatter - lambert * albedo;
  reflectedLight.directDiffuse += directLight.color * delta * RECIPROCAL_PI * sssAmount;
#if NUM_DIR_LIGHTS > 0
  // Light bleeding into shadow: some of the light the shadow blocks still
  // arrives, scattered through the plastic from lit surfaces nearby, so
  // shadows on light bricks are softer and a deeper, more saturated colour.
  // (directLight.color is already shadowed; the scene's one sun is unshadowed.)
  vec3 blocked = max(directionalLights[0].color - directLight.color, 0.0);
  reflectedLight.directDiffuse += blocked * wrapped * deep * RECIPROCAL_PI * sssAmount * 0.15;
#endif
#ifdef USE_TRANSMISSION_SSS
  // Back-lit transmission: only on faces turned away from the sun.
  if (uTransmission > 0.0 && receiveShadow && dot(geometryNormal, directLight.direction) < 0.0) {
    float through = sunTransmittance();
    if (through > 0.0) {
      vec3 L = directLight.direction;
      // Diffuse transmission, plus a forward-scattering lobe when looking towards the sun.
      float back = saturate(-dot(sssNormal, L));
      float forward = pow(saturate(dot(geometryViewDir, -L)), 8.0);
      reflectedLight.directDiffuse += directionalLights[0].color * deep * through * (back + forward)
                                    * RECIPROCAL_PI * sssAmount * uTransmission;
    }
  }
#endif
}
#undef RE_Direct
#define RE_Direct RE_Direct_Brick`,
    )
    .replace(
      "#include <clearcoat_normal_fragment_begin>",
      `#if defined(TRANSPARENT_PASS) && TRANSPARENT_PASS == 3
  // The sun's filter (see transparentPair): what the surface lets through of the sunlight
  // crossing it (the sun's camera is orthographic, looking down its -z), and its depth from
  // the sun. Nothing else is needed: the rest of the shader is left out.
  gl_FragColor = vec4(plasticThrough(diffuseColor.rgb, vRgba.a, abs(normalize(normal).z)) * (1.0 - texmapInk), gl_FragCoord.z);
  return;
#endif
#ifdef USE_CLEARCOAT
  vec3 clearcoatNormal = bevelNormal;
#endif`,
    )
    .replace(
      "#include <lights_physical_fragment>",
      `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
  // ABS plastic only: no lacquer on metals, rubber or matte finishes.
  material.clearcoat *= (1.0 - metalnessFactor) * (1.0 - smoothstep(0.4, 0.7, roughnessFactor));
#endif
{
  // Subsurface scattering: light, opaque, non-metal, non-rubber plastic only.
  float luma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  sssAmount = uSubsurface * smoothstep(0.12, 0.6, luma) * (1.0 - metalnessFactor)
            * (1.0 - smoothstep(0.6, 0.85, roughnessFactor)) * step(0.99, diffuseColor.a);
  sssNormal = normalize(mix(normal, nonPerturbedNormal, 0.5));
}`,
    )
    .replace(
      "#include <opaque_fragment>",
      `#if defined(TRANSPARENT_PASS) && TRANSPARENT_PASS < 3
{
  // Transparent plastic (see createRealisticTransparentMaterial), as two passes:
  // what a surface lets through of what is behind it, and the light it adds.
  float cosV = abs(dot(normal, geometryViewDir));
#if TRANSPARENT_PASS == 1
  // What it lets through: multiplies what is behind it (the reflected environment light
  // in the G-buffer too, which the composite takes back out where the sky is hidden).
  // (Nothing through a print's ink: see texmapInk.)
  vec3 through = plasticThrough(diffuseColor.rgb, vRgba.a, cosV) * (1.0 - texmapInk);
  gl_FragColor = vec4(through, 1.0 - dot(through, vec3(1.0 / 3.0)));
  // Packed, gInfo.b is the reflected environment light behind: let through too.
  gInfo = vec4(1.0, 1.0, uGPacked > 0.5 ? dot(through, vec3(0.2126, 0.7152, 0.0722)) : 1.0, 0.0);
  gAlbedo = vec4(1.0, 1.0, 1.0, 0.0);
  gEnvSpec = vec4(through, 0.0);
#else
  // What it adds: its reflections, and the light its haze scatters (lit as the plastic is), or a print's ink.
  gl_FragColor = vec4(totalSpecular + totalDiffuse * mix(plasticHaze(cosV), 1.0, texmapInk), 0.0);
  // A surface seen from inside the part (its winding trusted to face outwards, see bevelDecode)
  // has at least the wall it bounds between it and the eye: its light comes out through that
  // wall's other surface, which takes its share, as it does of anything behind.
  if (faceDirection < 0.0 && bevelDecode(vBevelS0.x).y > 0.5) gl_FragColor.rgb *= plasticThrough(diffuseColor.rgb, vRgba.a, cosV);
#endif
}
#else
#include <opaque_fragment>
#endif`,
    );
}

function realisticMaterial(transparent: boolean): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    roughness: 0.3,
    metalness: 0,
    ior: 1.54, // ABS
    clearcoat: transparent ? 0 : 0.6,
    clearcoatRoughness: 0.08,
    side: DoubleSide,
    transparent,
    forceSinglePass: transparent, // see createTransparentMaterial
    depthWrite: !transparent,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

/** `occlusion`: the part's own occlusion, for a material drawing one part (see partOcclusion.ts). */
export function createRealisticOpaqueMaterial(occlusion?: PartOcclusionUniforms): MeshPhysicalMaterial {
  const m = realisticMaterial(false);
  injectBrick(m, true, undefined, true, occlusion);
  // Rounded silhouettes: the shader's coverage goes to the MSAA sample mask.
  m.defines = { ...m.defines, ROUND_SILHOUETTES: "" };
  m.alphaToCoverage = true;
  return bends(m);
}

/**
 * Transparent plastic, realistic: three materials over the same triangles
 * (the geometry's three groups, see triangleOrder.ts). The first two draw it,
 * one after the other:
 *
 *   1  what each surface lets through of what is behind it: multiplies it
 *      (blending dst * src), by what isn't reflected at the surface,
 *      scattered by its haze, or absorbed by its colour (plasticThrough);
 *   2  what it adds: its reflections, and the light its haze scatters
 *      (blending dst + src).
 *
 * The third is for the sun (hidden but while the Viewer draws the sun's
 * filter, see sunShadow.ts): what the surfaces let through of the sunlight
 * (multiplied, as 1), and the depth from the sun of the nearest of them
 * (the smallest, in alpha).
 *
 * Not the usual blend of the surface's lit colour over what is behind by its
 * alpha: that let a lit transparent surface lighten whatever was behind it, by
 * half, however clear the plastic: a clear brick's pin seen across the brick's
 * shaded rim made the rim lighter, where light passing through more plastic
 * comes out darker. Multiplying and adding don't depend on the order they are
 * drawn in, so the surfaces of a part, and the parts, cover each other
 * correctly in any order (except that light added by a far surface isn't
 * dimmed by the nearer ones drawn before it: little, in nearly clear plastic).
 *
 * The G-buffer outputs are neutral in each: 1 and alpha 0 when multiplying
 * (gEnvSpec, the reflected environment light, is let through like the
 * colour), 0 when adding.
 */
function transparentPair(make: () => MeshPhysicalMaterial): MeshPhysicalMaterial[] {
  const sun = make();
  sun.defines = { ...sun.defines, TRANSPARENT_PASS: 3 };
  Object.assign(sun, {
    visible: false,
    depthTest: false,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    blendEquationAlpha: MinEquation,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneFactor,
  });
  const through = make();
  through.defines = { ...through.defines, TRANSPARENT_PASS: 1 };
  Object.assign(through, {
    blending: CustomBlending,
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    // Coverage, for a transparent export: alpha over alpha.
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
  });
  const adds = make();
  adds.defines = { ...adds.defines, TRANSPARENT_PASS: 2 };
  Object.assign(adds, {
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  });
  return [through, adds, sun];
}

export function createRealisticTransparentMaterial(c: ColorDef): MeshPhysicalMaterial[] {
  return transparentPair(() => {
    const m = realisticMaterial(true);
    injectBrick(m, false, { colour: new Vector4(c.rgb[0], c.rgb[1], c.rgb[2], c.alpha), finish: new Vector2(...finishOf(c)) }, true);
    return m;
  });
}

export function createRealisticTransparentInstancedMaterial(): MeshPhysicalMaterial[] {
  return transparentPair(() => {
    const m = realisticMaterial(true);
    injectBrick(m, true, undefined, true);
    return m;
  });
}

/**
 * Uniforms shared by both line materials. Edge lines fade out as the model
 * gets small on screen, measured in pixels per stud (20 LDU) at the line's
 * depth: fully visible at uFadeNear px/stud and above, gone at uFadeFar.
 */
export const lineUniforms = {
  uFade: { value: 1 },
  uFadeNear: { value: 14 },
  uFadeFar: { value: 4 },
  uViewportHeight: { value: 1 },
};

const LINE_FRAG = /* glsl */ `
varying vec4 vRgba;
varying float vHide;
varying float vFade;
${GBUFFER_GLSL}
void main() {
  if (vHide > 0.5 || vFade < 0.01) discard;
  // Blended with alpha 0: leaves the surface underneath in the G-buffer, so
  // lines never block reflections or tone mapping.
  gInfo = vec4(0.0);
  gAlbedo = vec4(0.0);
  gEnvSpec = vec4(0.0);
  gl_FragColor = vec4(vRgba.rgb, vFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const LINE_COMMON = /* glsl */ `
attribute vec4 vcol;
attribute vec4 icol;
attribute vec4 iedge;
attribute mat4 iMatrix;
attribute float ibendEntry;
${BEND_GLSL}
// A point of the part placed by its copy's matrix, bent (see BEND_GLSL).
vec4 placed(vec3 p) {
#ifdef BEND
  return bentMatrix(iMatrix, ibendEntry, p) * vec4(p, 1.0);
#else
  return iMatrix * vec4(p, 1.0);
#endif
}
uniform float uFade;
uniform float uFadeNear;
uniform float uFadeFar;
uniform float uViewportHeight;
varying vec4 vRgba;
varying float vHide;
varying float vFade;
vec4 pickColour() {
  return vcol.a < -1.5 ? iedge : (vcol.a < 0.0 ? icol : vcol);
}
${LEVEL_BIAS_GLSL}
// A copy's lines (its depth level in icol's alpha) come nearer as far as its
// faces can (see DEPTH_BIAS), so they stay in front of them.
float frontBias() {
  return levelBias(levelOf(icol.a)) / ${MIN_FACING.toFixed(2)} * ${DEPTH_UNIT.toExponential(6)};
}
// Opacity from how many pixels one stud (20 LDU) covers at this depth.
float edgeFade(vec4 clip) {
  if (uFade < 0.5) return 1.0;
  float pixelsPerStud = 20.0 * 0.5 * uViewportHeight * projectionMatrix[1][1] / max(clip.w, 1e-3);
  return smoothstep(uFadeFar, uFadeNear, pixelsPerStud);
}`;

/**
 * Lines stay in the opaque pass (so transparent parts still draw over them)
 * but blend, and are drawn after all opaque meshes (renderOrder 1 in
 * PartBatch) so a faded line never hides the surface it sits on.
 */
function lineMaterial(vertexShader: string): ShaderMaterial {
  return bends(
    new ShaderMaterial({
      uniforms: { ...lineUniforms, uBendTable: bendTable.uniform },
      vertexShader,
      fragmentShader: LINE_FRAG,
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
    }),
  );
}

/** LDraw type-2 edge lines, instanced with the same placements as the part. */
export function createLineMaterial(): ShaderMaterial {
  return lineMaterial(/* glsl */ `
${LINE_COMMON}
void main() {
  vRgba = pickColour();
  vHide = 0.0;
  gl_Position = projectionMatrix * modelViewMatrix * placed(position);
  gl_Position.z -= frontBias() * gl_Position.w;
  vFade = edgeFade(gl_Position);
}`);
}

/**
 * LDraw type-5 conditional lines: drawn only when both control points
 * project to the same side of the line, i.e. when the line is on the
 * silhouette of a curved surface (http://www.ldraw.org/article/218.html).
 */
export function createConditionalLineMaterial(): ShaderMaterial {
  return lineMaterial(/* glsl */ `
${LINE_COMMON}
attribute vec3 otherEnd;
attribute vec3 control1;
attribute vec3 control2;
void main() {
  mat4 pv = projectionMatrix * modelViewMatrix;
  vec4 p1 = pv * placed(position);
  vec4 p2 = pv * placed(otherEnd);
  vec4 q1 = pv * placed(control1);
  vec4 q2 = pv * placed(control2);
  vec2 s1 = p1.xy / p1.w;
  vec2 d = p2.xy / p2.w - s1;
  vec2 n = vec2(-d.y, d.x);
  float a = dot(n, q1.xy / q1.w - s1);
  float b = dot(n, q2.xy / q2.w - s1);
  vHide = a * b > 0.0 ? 0.0 : 1.0;
  vRgba = pickColour();
  gl_Position = p1;
  gl_Position.z -= frontBias() * gl_Position.w;
  vFade = edgeFade(p1);
}`);
}
