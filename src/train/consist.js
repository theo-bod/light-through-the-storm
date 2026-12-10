// The train as geometry and motion only. The visual model, the cameras, the smoke and the sound all
// read from here, so they can never disagree about where anything is.
//
// Vehicle local frame: origin at rail-head level at the middle of the vehicle's body,
// +Z forward (direction of travel), +Y up, +X to the left when facing forward (the sun side).
import * as THREE from 'three/webgpu';

export const GAP = 0.5;
export const VEHICLE_SPECS = {
  loco: { length: 13.6, pivotFront: 2.9, pivotRear: 10.2 },
  tender: { length: 7.4, pivotFront: 1.6, pivotRear: 5.8 },
  coach: { length: 20.0, pivotFront: 3.4, pivotRear: 16.6 },
};
export const CONSIST = ['loco', 'tender', 'coach', 'coach', 'coach', 'coach', 'coach'];
/** Which vehicle carries the fully furnished saloon and the window-seat camera. */
export const CAMERA_COACH = 3;

// Points on the engine, in the locomotive's local frame (its length is 13.6 m, so z runs -6.8..6.8).
// The model must put its chimney, valves, whistle and cylinders exactly here; steam and sound use them.
export const LOCO_ANCHORS = {
  chimney: [0, 4.12, 4.85],          // top lip of the chimney
  safetyValves: [0, 3.98, -0.9],
  whistle: [0.3, 3.95, -2.35],
  cylinderCocks: [[1.12, 0.55, 5.3], [-1.12, 0.55, 5.3]],
  headlamp: [0, 1.95, 6.85],
  cabGlow: [0, 2.45, -4.9],          // firebox light inside the cab
};

// Driving wheel radius sets the exhaust beat (4 chuffs per revolution on a two-cylinder engine).
export const DRIVER_RADIUS = 0.97;
export const BOGIE_WHEEL_RADIUS = 0.48;
export const TENDER_WHEEL_RADIUS = 0.62;
export const COACH_WHEEL_RADIUS = 0.5;
/** Distance between rail joints: the source of the clickety-clack. */
export const RAIL_JOINT = 18.3;

// Coach interior, shared by the interior model and the window-seat camera.
export const COACH = {
  halfWidth: 1.40,          // outer body half-width
  innerHalf: 1.31,          // inside face of the walls
  floorY: 1.28,
  sillY: 2.04,              // window opening bottom
  headY: 2.98,              // window opening top
  cantrailY: 3.34,          // where the walls turn into the roof
  roofY: 3.92,
  saloonHalfLength: 7.55,   // saloon spans z in [-7.55, 7.55]; vestibules beyond
  bodyHalfLength: 9.85,
  windowWidth: 1.5,
  windowCentres: [-6.3, -4.2, -2.1, 0, 2.1, 4.2, 6.3],
  tableHalfDepth: 0.3,
  seatOffsetZ: 0.76,        // seats sit this far either side of each window centre
  seatCentreX: 0.86,        // armchairs either side of the aisle
};

export const TRAIN_LENGTH = CONSIST.reduce((sum, type) => sum + VEHICLE_SPECS[type].length + GAP, -GAP);

export function createConsist(track) {
  let offset = 0;
  const vehicles = CONSIST.map((type, index) => {
    const spec = VEHICLE_SPECS[type];
    const v = {
      index, type, front: offset, ...spec,
      centre: offset + spec.length / 2,
      position: new THREE.Vector3(),      // true world coordinates (no floating-origin shift)
      quaternion: new THREE.Quaternion(),
      forward: new THREE.Vector3(),
      curvature: 0,
    };
    offset += spec.length + GAP;
    return v;
  });

  const a = {}, b = {};
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const rollAxis = new THREE.Vector3(0, 0, 1);

  /** Place every vehicle for a train whose front buffer is at arc length `sFront`. */
  function update(sFront, time, speed) {
    const life = Math.min(1, speed / 14);
    for (const v of vehicles) {
      track.frameAt(sFront - v.front - v.pivotFront, a);
      track.frameAt(sFront - v.front - v.pivotRear, b);
      const t = (v.length / 2 - v.pivotFront) / (v.pivotRear - v.pivotFront);
      v.position.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
      z.set(a.x - b.x, a.y - b.y, a.z - b.z).normalize();
      x.crossVectors(up, z).normalize();
      y.crossVectors(z, x);
      m.makeBasis(x, y, z);
      v.quaternion.setFromRotationMatrix(m);
      v.forward.copy(z);
      v.curvature = (a.curvature + b.curvature) / 2;
      // Carriages never ride perfectly still: a slow roll, a quicker shudder and a little bounce.
      const phase = v.index * 2.37;
      const roll = life * (0.0042 * Math.sin(time * 2.1 + phase) + 0.0017 * Math.sin(time * 7.3 + phase * 3))
        - v.curvature * Math.min(speed * speed, 600) * 0.012;
      q.setFromAxisAngle(rollAxis, roll);
      v.quaternion.multiply(q);
      v.position.y += life * (0.007 * Math.sin(time * 9.4 + phase) + 0.004 * Math.sin(time * 15.7 + phase * 5));
    }
  }

  /** World position of a point given in a vehicle's local frame. */
  function localToWorld(index, lx, ly, lz, out = new THREE.Vector3()) {
    const v = vehicles[index];
    return out.set(lx, ly, lz).applyQuaternion(v.quaternion).add(v.position);
  }

  const f = {};
  /** World position `back` metres behind the front buffer, offset sideways (+x side) and up from the rail. */
  function pointAlong(sFront, back, lateral, height, out = new THREE.Vector3()) {
    track.frameAt(sFront - back, f);
    return out.set(f.x + f.sx * lateral, f.y + height, f.z + f.sz * lateral);
  }

  return { vehicles, update, localToWorld, pointAlong, length: TRAIN_LENGTH };
}
