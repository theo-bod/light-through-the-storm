// Where the ears are, and how a source sounds from there. All positions are true world coordinates.

export function createListener() {
  const L = {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 1, ry: 0, rz: 0, fx: 0, fy: 0, fz: 1, speed: 0, primed: false,
    /** Forget the velocity: the camera is about to be somewhere else. */
    cut() { L.primed = false; L.vx = L.vy = L.vz = L.speed = 0; },
    update(frame) {
      const p = frame.cameraTrue;
      const dt = frame.dt;
      if (L.primed && dt > 1e-4) {
        const k = 1 - Math.exp(-dt / 0.12);
        const vx = (p.x - L.x) / dt, vy = (p.y - L.y) / dt, vz = (p.z - L.z) / dt;
        // A move faster than any camera can fly is a cut we were not told about.
        if (Math.hypot(vx, vy, vz) < 90) {
          L.vx += (vx - L.vx) * k; L.vy += (vy - L.vy) * k; L.vz += (vz - L.vz) * k;
        } else L.vx = L.vy = L.vz = 0;
      }
      L.x = p.x; L.y = p.y; L.z = p.z;
      if (dt > 1e-4) L.primed = true;
      L.speed = Math.hypot(L.vx, L.vy, L.vz);
      const q = frame.camera.quaternion;
      // First and (negated) third columns of the rotation matrix: right and forward.
      L.rx = 1 - 2 * (q.y * q.y + q.z * q.z); L.ry = 2 * (q.x * q.y + q.w * q.z); L.rz = 2 * (q.x * q.z - q.w * q.y);
      L.fx = -2 * (q.x * q.z + q.w * q.y); L.fy = -2 * (q.y * q.z - q.w * q.x); L.fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    },
  };
  return L;
}

/**
 * Distance, stereo position and "in front" factor of a point. `lead` predicts where the listener will be
 * that many seconds from now (for sounds scheduled ahead of time).
 */
export function relate(L, x, y, z, out, lead = 0) {
  const dx = x - (L.x + L.vx * lead), dy = y - (L.y + L.vy * lead), dz = z - (L.z + L.vz * lead);
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const inv = 1 / Math.max(d, 0.001);
  out.d = d;
  out.ux = dx * inv; out.uy = dy * inv; out.uz = dz * inv;
  // Sources right beside the head still keep a little of both ears.
  out.pan = (dx * L.rx + dy * L.ry + dz * L.rz) / Math.max(d, 2.5) * 0.88;
  out.front = (dx * L.fx + dy * L.fy + dz * L.fz) * inv;
  return out;
}

/** 1 at the source, 0.5 at `ref` metres, then falling as distance^-power. */
export const attenuate = (d, ref, power) => 1 / (1 + (d / ref) ** power);

/** Air and ground soak up the highs: the low-pass cut-off for a source `d` metres away. */
export function airCutoff(d, front = 1, half = 48, floor = 650) {
  const f = 17000 / (1 + d / half);
  return Math.max(floor, f * (0.78 + 0.22 * Math.max(0, Math.min(1, front + 0.6))));
}

/** Low-pass for a source that is partly behind rock: `h` runs from 1 (in the open) down to about 0.22. */
export const occlusionCutoff = (h) => 600 * (17000 / 600) ** Math.max(0, Math.min(1, (h - 0.24) / 0.76));

/** Pitch factor for a source closing on the listener at `approach` m/s. */
export const dopplerFactor = (approach) => 343 / (343 - Math.max(-30, Math.min(30, approach)));

/** Ramp an AudioParam towards a value, skipping changes too small to hear. */
export function ramp(param, value, now, tau = 0.06) {
  const last = param.heldTarget;
  if (last !== undefined && Math.abs(value - last) <= Math.max(2e-4, Math.abs(last) * 0.012)) return;
  param.heldTarget = value;
  param.setTargetAtTime(value, now, tau);
}
