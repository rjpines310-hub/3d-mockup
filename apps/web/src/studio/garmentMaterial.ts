/**
 * Garment surface material.
 *
 * A MeshPhysicalMaterial (sheen = fabric look) patched so that its base colour is composed per
 * fragment from:
 *   1. the garment colour (uniform → instant colour changes, no texture work),
 *   2. `map`      — baked atlas of design layers *below* the active layer,
 *   3. the active layer, evaluated analytically in UV space from uniforms + its own texture
 *      (moving/resizing/rotating = uniform updates only: no canvas redraw, no texture upload),
 *   4. `uAbove`   — baked atlas of layers above the active layer (keeps z-order correct),
 *   5. selection outline, resize handles, rotation knob and print-zone highlight, drawn in UV
 *      space with screen-space line widths (fwidth) so they hug the fabric.
 *
 * Because everything is resolved through the pattern UVs, artwork is *on* the fabric: it wraps
 * around curvature, is clipped at seams, and never floats in front of the garment.
 */
import * as THREE from 'three';

export interface GarmentUniforms {
  uBaseColor: { value: THREE.Color };
  uAbove: { value: THREE.Texture | null };
  uAtlasSize: { value: number };
  uSelOn: { value: number };
  uSelTex: { value: THREE.Texture | null };
  uSelCenter: { value: THREE.Vector2 };
  uSelSize: { value: THREE.Vector2 };
  uSelRot: { value: number };
  uSelOpacity: { value: number };
  uSelIsland: { value: THREE.Vector4 };
  uSelTechnique: { value: number };
  uShowHandles: { value: number };
  uHandleHalf: { value: number };
  uRotOffset: { value: number };
  uRotSide: { value: number };
  uOutlineColor: { value: THREE.Color };
  uZoneOn: { value: number };
  uZoneRect: { value: THREE.Vector4 };
  uZoneColor: { value: THREE.Color };
  /** Heathered-yarn colour variation (tileable, grayscale around 1.0). */
  uHeather: { value: THREE.Texture | null };
  /** Strength 0..1 of the fabric colour texture. */
  uHeatherAmt: { value: number };
  /** Knit scale multiplier (1 = true scale; larger = more visible knit). */
  uKnitScale: { value: number };
  /** Baked print surface (R gloss, G relief, B coverage) of the non-active layers. */
  uSurface: { value: THREE.Texture | null };
  /** Print relief height (world units) at relief = 1. */
  uReliefScale: { value: number };
  /** Sewing detail atlas: R thread, G needle groove. */
  uStitch: { value: THREE.Texture | null };
}

export const TECHNIQUE_INDEX = { 'screen-print': 0, dtg: 1, embroidery: 2, 'heat-transfer': 3, sublimation: 4, dtf: 5 } as const;

const EMPTY = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
EMPTY.needsUpdate = true;

export function createGarmentUniforms(): GarmentUniforms {
  return {
    uBaseColor: { value: new THREE.Color('#f2f2f0') },
    uAbove: { value: EMPTY },
    uAtlasSize: { value: 100 },
    uSelOn: { value: 0 },
    uSelTex: { value: EMPTY },
    uSelCenter: { value: new THREE.Vector2() },
    uSelSize: { value: new THREE.Vector2(1, 1) },
    uSelRot: { value: 0 },
    uSelOpacity: { value: 1 },
    uSelIsland: { value: new THREE.Vector4() },
    uSelTechnique: { value: 0 },
    uShowHandles: { value: 0 },
    uHandleHalf: { value: 0.6 },
    uRotOffset: { value: 2 },
    uRotSide: { value: -1 },
    uOutlineColor: { value: new THREE.Color('#a3c2b0') },
    uZoneOn: { value: 0 },
    uZoneRect: { value: new THREE.Vector4() },
    uZoneColor: { value: new THREE.Color('#a3c2b0') },
    uHeather: { value: EMPTY },
    uSurface: { value: EMPTY },
    uReliefScale: { value: 0.00045 },
    uStitch: { value: EMPTY },
    uHeatherAmt: { value: 0.6 },
    uKnitScale: { value: 2.5 },
  };
}

const HEADER = /* glsl */ `
uniform vec3 uBaseColor;
uniform sampler2D uAbove;
uniform float uAtlasSize;
uniform float uSelOn;
uniform sampler2D uSelTex;
uniform vec2 uSelCenter;
uniform vec2 uSelSize;
uniform float uSelRot;
uniform float uSelOpacity;
uniform vec4 uSelIsland;
uniform float uSelTechnique;
uniform float uShowHandles;
uniform float uHandleHalf;
uniform float uRotOffset;
uniform float uRotSide;
uniform vec3 uOutlineColor;
uniform float uZoneOn;
uniform vec4 uZoneRect;
uniform vec3 uZoneColor;
uniform sampler2D uHeather;
uniform sampler2D uSurface;
uniform float uReliefScale;
uniform sampler2D uStitch;
// Stitch relief (thread up, groove down), consumed by the normal chunk.
float lcStitchH = 0.0;
// Yarn relief: slub / crinkle of the knit (height, 0-centred), hidden where ink covers the fabric.
float lcCrinkle = 0.0;
// Print surface at this fragment: x gloss, y relief, z coverage (set in map_fragment, used by
// the roughness and normal chunks further down the shader).
vec3 lcSurf = vec3(0.0);
// Fabric colour at this fragment (tints the sheen: dyed fibres scatter their own colour, not white).
vec3 lcBase = vec3(1.0);

vec3 lcTechSurface(float t) {
  if (t < 0.5) return vec3(0.35, 0.35, 0.55);   // screen print (plastisol)
  if (t < 1.5) return vec3(0.0, 0.03, 0.08);    // DTG
  if (t < 2.5) return vec3(0.4, 1.0, 1.0);      // embroidery
  if (t < 3.5) return vec3(0.85, 0.5, 0.97);    // vinyl
  if (t < 4.5) return vec3(0.0);                // sublimation
  return vec3(0.6, 0.3, 0.85);                  // DTF
}
uniform float uHeatherAmt;
uniform float uKnitScale;

vec3 lcApplyInk(vec3 base, vec4 ink, float opacity, float technique, vec2 q) {
  float a = ink.a * opacity;
  vec3 c = ink.rgb;
  if (technique > 1.5 && technique < 2.5) {
    // embroidery: satin-stitch ridges + thread sheen variation
    float ridge = 0.5 + 0.5 * sin((q.x * 0.7 + q.y * 0.7) * 26.0);
    c *= 0.78 + 0.32 * ridge;
  } else if (technique > 3.5 && technique < 4.5) {
    // sublimation: dye multiplies into the fabric
    c = base * c;
  } else if (technique > 0.5 && technique < 1.5) {
    // DTG: ink absorbs slightly into the knit
    c = mix(c, c * base, 0.18);
    a *= 0.96;
  }
  return mix(base, c, a);
}
`;

const MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
{
  vec2 auv = vMapUv;
  vec3 col = vPanelColor;
  vec4 below = texture2D(map, auv);
  col = mix(col, below.rgb, below.a);
  vec4 surf = texture2D(uSurface, auv);
  lcSurf = surf.rgb * surf.a;

  vec2 acm = vec2(auv.x, 1.0 - auv.y) * uAtlasSize;
  vec2 q = vec2(0.0);
  float inIsland = 0.0;
  if (uSelOn > 0.5) {
    inIsland = step(uSelIsland.x, acm.x) * step(acm.x, uSelIsland.x + uSelIsland.z) * step(uSelIsland.y, acm.y) * step(acm.y, uSelIsland.y + uSelIsland.w);
    vec2 d = acm - uSelCenter;
    float c = cos(-uSelRot);
    float s = sin(-uSelRot);
    q = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
    vec2 n = q / uSelSize + 0.5;
    if (inIsland > 0.5 && n.x >= 0.0 && n.x <= 1.0 && n.y >= 0.0 && n.y <= 1.0) {
      vec4 ink = texture2D(uSelTex, vec2(n.x, 1.0 - n.y));
      col = lcApplyInk(col, ink, uSelOpacity, uSelTechnique, q);
      vec3 ts = lcTechSurface(uSelTechnique) * ink.a * uSelOpacity;
      if (uSelTechnique > 1.5 && uSelTechnique < 2.5) ts.y *= 0.75 + 0.25 * sin((q.x * 0.7 + q.y * 0.7) * 26.0);
      lcSurf = max(lcSurf, ts);
    }
  }

  vec4 above = texture2D(uAbove, auv);
  col = mix(col, above.rgb, above.a);

  // Sewing: the groove darkens slightly (fabric pulled in), the thread is a touch darker and catches
  // light differently from the knit; relief goes to the normal chunk.
  {
    vec3 st = texture2D(uStitch, auv).rgb;
    col *= 1.0 - 0.38 * st.y;
    col = mix(col, col * 0.52, st.x * 0.9);
    lcStitchH = st.x * 0.9 - st.y * 0.8 + st.z * 0.7;
  }

  // Heathered yarn: soft mottling (cm-scale) + fine fibre grain, stretched along the wales (vertical).
  // Applied to fabric and ink alike — print sits on the fibres, so it shares their texture.
  {
    vec2 cm = acm / uKnitScale;
    float mottle = texture2D(uHeather, cm * vec2(0.09, 0.05)).r;
    float grain = texture2D(uHeather, cm * vec2(1.6, 0.7)).g;
    float h = (mottle - 0.5) * 0.16 + (grain - 0.5) * 0.12;
    col *= 1.0 + h * uHeatherAmt * 1.6 * (1.0 - lcSurf.z);
    // Crinkle: irregular 1–3 cm relief like washed cotton jersey, plus finer yarn grain.
    float cr = texture2D(uHeather, cm * vec2(0.42, 0.33) + vec2(0.31, 0.77)).r;
    float cr2 = texture2D(uHeather, cm * vec2(1.1, 0.9) + vec2(0.53, 0.11)).r;
    lcCrinkle = ((cr - 0.5) * 0.75 + (cr2 - 0.5) * 0.35 + (grain - 0.5) * 0.25) * uHeatherAmt * (1.0 - lcSurf.z);
  }

  // Print zone highlight (drag & drop guidance)
  if (uZoneOn > 0.5) {
    float inside = step(uZoneRect.x, acm.x) * step(acm.x, uZoneRect.z) * step(uZoneRect.y, acm.y) * step(acm.y, uZoneRect.w);
    float edge = min(min(acm.x - uZoneRect.x, uZoneRect.z - acm.x), min(acm.y - uZoneRect.y, uZoneRect.w - acm.y));
    float fw = max(fwidth(edge), 1e-4);
    float dash = step(0.5, fract((acm.x + acm.y) * 0.5));
    float border = inside * (1.0 - smoothstep(fw * 1.0, fw * 2.0, edge)) * dash;
    col = mix(col, uZoneColor, inside * 0.07 + border * 0.85);
  }

  // Selection outline + handles, screen-space widths via derivatives.
  if (uSelOn > 0.5 && uShowHandles > 0.5 && inIsland > 0.5) {
    vec2 hs = uSelSize * 0.5;
    float e = max(abs(q.x) - hs.x, abs(q.y) - hs.y);
    float fw = max(fwidth(e), 1e-4);
    float line = 1.0 - smoothstep(fw * 0.8, fw * 1.8, abs(e));
    col = mix(col, uOutlineColor, line);

    if (uHandleHalf > 0.0) {
    // rotation stem + knob
    vec2 knob = vec2(0.0, uRotSide * (hs.y + uRotOffset));
    float stemY0 = min(uRotSide * hs.y, knob.y);
    float stemY1 = max(uRotSide * hs.y, knob.y);
    float stem = (1.0 - smoothstep(fw * 0.6, fw * 1.4, abs(q.x))) * step(stemY0, q.y) * step(q.y, stemY1);
    col = mix(col, uOutlineColor, stem * 0.9);
    float kd = length(q - knob) - uHandleHalf * 1.1;
    float kfw = max(fwidth(kd), 1e-4);
    col = mix(col, uOutlineColor, 1.0 - smoothstep(-kfw, kfw, kd));
    col = mix(col, vec3(1.0), 1.0 - smoothstep(-kfw, kfw, kd + kfw * 2.2));

    // corner handles
    for (int i = 0; i < 4; i++) {
      vec2 corner = vec2(i == 0 || i == 2 ? -hs.x : hs.x, i < 2 ? -hs.y : hs.y);
      vec2 dq = abs(q - corner);
      float hd = max(dq.x, dq.y) - uHandleHalf;
      float hfw = max(fwidth(hd), 1e-4);
      col = mix(col, uOutlineColor, 1.0 - smoothstep(-hfw, hfw, hd));
      col = mix(col, vec3(1.0), 1.0 - smoothstep(-hfw, hfw, hd + hfw * 2.2));
    }
    }
  }
  lcBase = col;
  diffuseColor.rgb *= col;
}
#endif
`;

/**
 * Print relief: raised ink/thread lit at its edges (screen-space bump from the relief height),
 * and covered areas hide the knit's normal-map texture.
 */
const NORMAL_PRINT = /* glsl */ `
#include <normal_fragment_maps>
{
  normal = normalize(mix(normal, nonPerturbedNormal, lcSurf.z * 0.85));
  float hgt = (lcSurf.y + lcStitchH * 0.6) * uReliefScale + lcCrinkle * 0.0011;
  vec2 dH = vec2(dFdx(hgt), dFdy(hgt));
  vec3 sx = dFdx(-vViewPosition);
  vec3 sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal);
  vec3 r2 = cross(normal, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
  normal = normalize(abs(det) * normal - grad);
}
`;

export function patchGarmentMaterial(material: THREE.MeshPhysicalMaterial, uniforms: GarmentUniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 panelColor;\nvarying vec3 vPanelColor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPanelColor = panelColor;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vPanelColor;\n${HEADER}`)
      .replace('#include <map_fragment>', MAP_FRAGMENT)
      // Ink films are smoother and glossier than the knit.
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.3, lcSurf.x);')
      .replace('#include <normal_fragment_maps>', NORMAL_PRINT)
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_SHEEN\nmaterial.sheenColor *= mix(vec3(1.0), lcBase, 0.85);\n#endif',
      );
  };
  material.customProgramCacheKey = () => 'loomcad-garment-v7';
}
