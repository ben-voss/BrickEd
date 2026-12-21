// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Soft sun shadows, sized by the sun. The sun is not a point: seen from the
 * ground it is a disc (SUN_RADIUS across), so a shadow is sharp where the
 * part that casts it touches the surface and blurs the further away the
 * part is: the penumbra is the distance to the blocker times tan(SUN_RADIUS).
 *
 * The shadow map gives depth tests, not depths, so the usual way to find
 * that distance (PCSS: Fernando, "Percentage-closer soft shadows", 2005,
 * averaging the depths found in the map near the point) is not open to us.
 * The brick-grid volume is: from each point a cone is walked towards the
 * sun through the volume (and its mipmaps, as the sky probes do), twice as
 * wide as the sun so it finds blockers beside the point too (a point just
 * outside a shadow is in its penumbra), and the distances at which it meets
 * plastic are averaged, each by how much of the cone's light that plastic
 * takes. The shadow map is then filtered over a disc of the penumbra's
 * width: the outline stays the map's (exact), only its softness comes from
 * the volume (cells of 10 LDU are plenty for a distance).
 *
 * Every pixel's taps are turned by a fixed pattern on the screen: nothing
 * changes from frame to frame, so there is nothing to settle.
 *
 * Transparent parts don't cast into the shadow map: the sunlight through
 * them is coloured and dimmed instead. The Viewer draws them from the sun
 * (their meshes on SUN_FILTER_LAYER, with their sun material: see
 * transparentPair in materials.ts) into tSunFilter: rgb is what all of them
 * together let through (each surface multiplying it), alpha the depth from
 * the sun of the nearest. A point further from the sun than that takes the
 * sunlight times rgb (sunFilter). One depth for all the transparent surfaces
 * over a point: a transparent surface behind another takes the light through
 * both, including its own (a little too dark), which is rarely seen.
 */

import {
  AddEquation,
  CustomBlending,
  Matrix4,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderChunk,
  SrcColorFactor,
  Vector3,
  ZeroFactor,
  type Texture,
} from "three";

/** The sun's angular radius, radians (a studio lamp: larger than the real sun's 0.27°). */
export const SUN_RADIUS = (1.5 * Math.PI) / 180;
/** Shadow-map taps per pixel (each a hardware 2 x 2 comparison). */
const TAPS = 16;
/** Most the penumbra may spread, in shadow-map texels. */
const MAX_TEXELS = 48;

/** Transparent meshes, drawn from the sun into its filter. */
export const SUN_FILTER_LAYER = 6;

/** Shared by every material that takes the soft sun (set by the Viewer). */
export const sunShadowUniforms = {
  /** What the transparent parts let through of the sunlight, and the nearest one's depth (alpha). */
  tSunFilter: { value: null as Texture | null },
  /** 1 while tSunFilter holds the transparent parts (there are some, in the realistic style). */
  uSunFilterOn: { value: 0 },
  tSunVolume: { value: null as Texture | null },
  uSunVolumeOrigin: { value: new Vector3() },
  uSunVolumeInvExtent: { value: new Vector3(1, 1, 1) },
  uSunCell: { value: new Vector3(10, 4, 10) },
  uSunWorldToModel: { value: new Matrix4() },
  /** tan(SUN_RADIUS); 0: the shadows as three.js draws them. */
  uSunTan: { value: 0 },
  /** The sun's shadow camera: width (LDU across the map) and depth range (LDU). */
  uSunShadowWidth: { value: 1 },
  uSunShadowRange: { value: 1 },
};

export const SUN_SHADOW_GLSL = /* glsl */ `
uniform highp sampler2D tSunFilter;
uniform float uSunFilterOn;
uniform highp sampler3D tSunVolume;
uniform vec3 uSunVolumeOrigin;
uniform vec3 uSunVolumeInvExtent;
uniform vec3 uSunCell;
uniform mat4 uSunWorldToModel;
uniform float uSunTan;
uniform float uSunShadowWidth;
uniform float uSunShadowRange;

// The average distance (LDU) from P to the plastic between it and the sun,
// within a cone twice the sun's width, each distance weighted by the light
// the plastic there takes; 0 if there is none (all view space).
float sunBlockerDistance(vec3 viewP, vec3 viewN, vec3 viewL) {
  mat3 toWorld = transpose(mat3(viewMatrix));
  vec3 W = toWorld * (viewP - viewMatrix[3].xyz);
  vec3 P = (uSunWorldToModel * vec4(W, 1.0)).xyz;
  vec3 n = normalize(mat3(uSunWorldToModel) * (toWorld * viewN));
  vec3 l = normalize(mat3(uSunWorldToModel) * (toWorld * viewL));
  // Out of the cells of the surface's own part.
  P += n * 0.5 * uSunCell;
  vec3 hi = uSunVolumeOrigin + 1.0 / uSunVolumeInvExtent;
  vec3 inv = 1.0 / l;
  vec3 a = min((uSunVolumeOrigin - P) * inv, (hi - P) * inv);
  vec3 b = max((uSunVolumeOrigin - P) * inv, (hi - P) * inv);
  float tIn = max(max(a.x, a.y), a.z);
  float tOut = min(min(b.x, b.y), b.z);
  float minStep = min(uSunCell.x, uSunCell.y) * 0.5;
  float t = max(minStep, tIn);
  float light = 1.0;
  float sum = 0.0;
  float weight = 0.0;
  for (int i = 0; i < 32; i++) {
    if (t > tOut || light < 0.05) break;
    float width = max(4.0 * t * uSunTan, uSunCell.x);
    vec3 q = P + l * t;
    vec3 inBox = clamp(min(q + 0.5 * width, hi) - max(q - 0.5 * width, uSunVolumeOrigin), 0.0, width) / width;
    float f = textureLod(tSunVolume, (q - uSunVolumeOrigin) * uSunVolumeInvExtent, max(log2(width / uSunCell.x), 0.0)).r
            * inBox.x * inBox.y * inBox.z;
    sum += t * f * light;
    weight += f * light;
    light *= 1.0 - f;
    t += max(width * 0.5, minStep);
  }
  return weight > 0.01 ? sum / weight : 0.0;
}

// What the transparent parts between a point and the sun let through of its light (see tSunFilter).
vec3 sunFilter(vec4 shadowCoord, float shadowBias) {
  if (uSunFilterOn < 0.5) return vec3(1.0);
  vec3 c = shadowCoord.xyz / shadowCoord.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return vec3(1.0);
  vec4 f = texture(tSunFilter, c.xy);
  return c.z + shadowBias > f.a ? f.rgb : vec3(1.0);
}

// As three.js's getShadow (PCF), over a disc as wide as the sun's penumbra here.
float sunShadow(sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias,
                float shadowRadius, vec4 shadowCoord, vec3 viewP, vec3 viewN, vec3 viewL) {
  if (uSunTan <= 0.0) return getShadow(shadowMap, shadowMapSize, shadowIntensity, shadowBias, shadowRadius, shadowCoord);
  shadowCoord.xyz /= shadowCoord.w;
  shadowCoord.z += shadowBias;
  if (shadowCoord.x < 0.0 || shadowCoord.x > 1.0 || shadowCoord.y < 0.0 || shadowCoord.y > 1.0 || shadowCoord.z > 1.0) return 1.0;
  // A tap a penumbra away samples the surface that far off, which may stand
  // higher towards the sun (a curved stud, a slope): test that much nearer.
  float perTexel = uSunShadowWidth / (shadowMapSize.x * uSunShadowRange);
  float phi = interleavedGradientNoise(gl_FragCoord.xy) * PI2;
  // Most points are well inside the light or the shadow: if a ring as wide
  // as the widest penumbra agrees with the middle, the volume isn't needed.
  float widest = min(${MAX_TEXELS}.0, uSunShadowRange * uSunTan / uSunShadowWidth * shadowMapSize.x);
  float middle = texture(shadowMap, shadowCoord.xyz);
  bool same = true;
  for (int i = 0; i < 6; i++) {
    float a = phi + float(i) * 1.0471976;
    vec2 o = vec2(cos(a), sin(a));
    float tap = texture(shadowMap, vec3(shadowCoord.xy + o * widest / shadowMapSize, shadowCoord.z - widest * perTexel));
    same = same && abs(tap - middle) < 0.01;
  }
  if (same) return mix(1.0, middle, shadowIntensity);
  float spread = sunBlockerDistance(viewP, viewN, viewL) * uSunTan;  // LDU
  float texels = clamp(spread / uSunShadowWidth * shadowMapSize.x, 1.0, ${MAX_TEXELS}.0);
  vec2 radius = texels / shadowMapSize;
  float slope = texels * perTexel;
  float lit = 0.0;
  for (int i = 0; i < ${TAPS}; i++) {
    vec2 o = vogelDiskSample(i, ${TAPS}, phi);
    lit += texture(shadowMap, vec3(shadowCoord.xy + o * radius, shadowCoord.z - slope * length(o)));
  }
  return mix(1.0, lit / ${TAPS}.0, shadowIntensity);
}`;

const DIRECTIONAL_SHADOW =
  "getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )";

/**
 * A lit material's fragment shader with the soft sun: SUN_SHADOW_GLSL after
 * three.js's shadow functions, and the directional lights' shadows taken
 * from it (in lights_fragment_begin, inlined).
 */
export function withSoftSun(fragmentShader: string): string {
  const lights = ShaderChunk.lights_fragment_begin;
  if (!lights.includes(`${DIRECTIONAL_SHADOW} : 1.0;`))
    throw new Error("three.js's lights_fragment_begin has changed: the soft sun can't be put in");
  return fragmentShader
    .replace(
      "#include <shadowmap_pars_fragment>",
      `#include <shadowmap_pars_fragment>\n#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0\n${SUN_SHADOW_GLSL}\n#endif`,
    )
    .replace(
      "#include <lights_fragment_begin>",
      lights.replace(
        `${DIRECTIONAL_SHADOW} : 1.0;`,
        `${DIRECTIONAL_SHADOW.replace("getShadow(", "sunShadow(").replace(
          / \)$/,
          ", geometryPosition, geometryNormal, directLight.direction )",
        )} : 1.0;
\t\t// Through transparent parts: coloured and dimmed.
\t\tdirectLight.color *= ( directLight.visible && receiveShadow ) ? sunFilter( vDirectionalShadowCoord[ i ], directionalLightShadow.shadowBias ) : vec3( 1.0 );`,
      ),
    );
}

const GROUND_SHADOW =
  "getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] )";

const GROUND_COLOUR = "gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );";

/**
 * ShadowMaterial (the shadow-catching ground) with the soft sun. The
 * ground is level: its normal is world up.
 *
 * Its shadow is coloured where the sun comes through transparent parts:
 * the material multiplies what is under it by what is left of the light,
 * per channel (1 - opacity where the sun is blocked, as the black shadow
 * blended over it at opacity was), so it must blend by multiplying (see
 * GROUND_BLENDING); its alpha is the shadow's strength, as before.
 */
export function groundWithSoftSun(shader: { vertexShader: string; fragmentShader: string }) {
  if (!shader.fragmentShader.includes(GROUND_COLOUR))
    throw new Error("three.js's ShadowMaterial has changed: the coloured shadow can't be put in");
  const mask = ShaderChunk.shadowmask_pars_fragment;
  if (!mask.includes(GROUND_SHADOW)) throw new Error("three.js's shadowmask_pars_fragment has changed: the soft sun can't be put in");
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vSunViewPosition;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvSunViewPosition = mvPosition.xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <shadowmask_pars_fragment>",
      `varying vec3 vSunViewPosition;
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
${SUN_SHADOW_GLSL}
#endif
${mask.replace(
  GROUND_SHADOW,
  GROUND_SHADOW.replace("getShadow(", "sunShadow(").replace(
    / \)$/,
    ", vSunViewPosition, normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0)), directionalLights[ i ].direction )",
  ),
)}
// What reaches the ground of the sunlight through transparent parts.
vec3 groundSunFilter() {
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  return sunFilter(vDirectionalShadowCoord[ 0 ], directionalLightShadows[ 0 ].shadowBias);
#else
  return vec3(1.0);
#endif
}`,
    )
    .replace(
      GROUND_COLOUR,
      `vec3 light = getShadowMask() * groundSunFilter();
\tgl_FragColor = vec4( 1.0 - opacity * ( 1.0 - light ), opacity * ( 1.0 - dot( light, vec3( 1.0 / 3.0 ) ) ) );`,
    );
}

/** The ground's blending (see groundWithSoftSun): colour multiplied, alpha over. */
export const GROUND_BLENDING = {
  blending: CustomBlending,
  blendEquation: AddEquation,
  blendSrc: ZeroFactor,
  blendDst: SrcColorFactor,
  blendEquationAlpha: AddEquation,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
} as const;
