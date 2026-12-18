// How the hour colours the steam. Steam hangs above the ground, so it catches the sun a little longer
// than the land does, and at dusk it takes the colour of the sky around it.
import * as THREE from 'three/webgpu';
import { lerp, smoothstep } from '../core/math.js';

const white = new THREE.Color();
const tmp = new THREE.Color();

function desaturate(c, k) {
  const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  c.r = lerp(c.r, l, k); c.g = lerp(c.g, l, k); c.b = lerp(c.b, l, k);
  return c;
}

export function lightSmoke(u, params, atmosphere) {
  const t = params.t;
  const sunUp = smoothstep(-2.4, 2.2, params.sunElevation);
  const evening = smoothstep(0.16, 0.46, t);
  const dusk = smoothstep(0.5, 0.74, t);

  u.lightDir.value.copy(atmosphere.uniforms.lightDir.value);

  // Key light: the low sun, whitened a little because dense steam scatters many times.
  const peak = Math.max(params.sunColor.r, params.sunColor.g, params.sunColor.b);
  white.setRGB(peak * 0.96, peak * 0.87, peak * 0.74);
  u.sun.value.copy(params.sunColor).lerp(white, lerp(0.4, 0.07, evening))
    .multiplyScalar(params.sunIntensity * lerp(0.23, 0.33, evening) * sunUp);

  // Fill from above: the blue of the sky.
  u.sky.value.copy(params.skyMid).lerp(params.skyZenith, 0.35);
  desaturate(u.sky.value, lerp(0.24, 0.24, dusk)).multiplyScalar(lerp(lerp(0.64, 0.5, evening), 1.16, dusk));

  // Fill from the horizon: warm grey all round.
  u.side.value.copy(params.skyHorizonAway).lerp(params.skyHorizonSun, 0.38);
  desaturate(u.side.value, 0.22).multiplyScalar(lerp(lerp(0.36, 0.27, evening), 0.48, dusk));

  // Bounce from the golden land below.
  u.ground.value.copy(params.hemiGround).multiplyScalar(0.72);
  tmp.copy(params.fogSun).multiplyScalar(0.07);
  u.ground.value.add(tmp);

  // Forward-scattered light through the thin silhouette: peach-gold, deepening to orange at sunset.
  white.setRGB(1.0, 0.7, 0.42);
  u.rim.value.copy(params.skyGlow).lerp(white, lerp(0.5, 0.2, evening))
    .multiplyScalar((params.sunIntensity * 0.34 * sunUp + params.glow * 0.38) * lerp(1, 0.4, dusk));

  // Looking into the sun, the thick of the plume stands darker than the sky, a warm brown-grey.
  u.core.value.setRGB(
    lerp(lerp(0.79, 0.66, evening), 0.92, dusk),
    lerp(lerp(0.755, 0.52, evening), 0.88, dusk),
    lerp(lerp(0.74, 0.5, evening), 0.9, dusk),
  );

  // The underside is a warm grey by day (it sees the gold land and the roofs); after sundown there is
  // no warm ground light left and it turns a cool, soft grey like the rest.
  u.belly.value.setRGB(
    lerp(lerp(0.635, 0.64, evening), 0.84, dusk),
    lerp(lerp(0.595, 0.56, evening), 0.85, dusk),
    lerp(lerp(0.55, 0.54, evening), 0.9, dusk),
  );

  const overcast=smoothstep(.64,3.8,params.sunIntensity);
  u.core.value.lerp(tmp.setRGB(.63,.68,.81),overcast*.64);
  u.belly.value.lerp(tmp.setRGB(.52,.56,.67),overcast*.68);
  u.rim.value.multiplyScalar(1-.21*overcast);
  u.glow.value.setRGB(1.0, 0.38, 0.08).multiplyScalar(0.55);
}
