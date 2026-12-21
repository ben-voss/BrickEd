// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { ShaderLib } from "three";
import { describe, expect, it } from "vitest";
import { groundWithSoftSun, withSoftSun } from "../../src/render/volume/sunShadow";

describe("withSoftSun", () => {
  it("takes the directional lights' shadows from the soft sun", () => {
    const out = withSoftSun(ShaderLib.physical.fragmentShader);
    expect(out).not.toContain("#include <lights_fragment_begin>");
    expect(out).toContain("float sunShadow(");
    expect(out).toContain("sunShadow( directionalShadowMap[ i ]");
    expect(out).toContain("geometryPosition, geometryNormal, directLight.direction )");
    // Spot lights keep three.js's shadows.
    expect(out).toContain("getShadow( spotShadowMap[ i ]");
  });
});

describe("groundWithSoftSun", () => {
  it("gives the shadow-catching ground the soft sun, with its view position", () => {
    const shader = { vertexShader: ShaderLib.shadow.vertexShader, fragmentShader: ShaderLib.shadow.fragmentShader };
    groundWithSoftSun(shader);
    expect(shader.vertexShader).toContain("vSunViewPosition = mvPosition.xyz;");
    expect(shader.fragmentShader).not.toContain("#include <shadowmask_pars_fragment>");
    expect(shader.fragmentShader).toContain("sunShadow( directionalShadowMap[ i ]");
  });
});
