// Instanced copies of a prefab that all share its vertex buffers. Each mesh has its own per-instance
// vec4 (seed, horizon tangent, tunnel depth, tint) in an attribute rather than instanceColor, which three
// would multiply into the surface colour.
import * as THREE from 'three/webgpu';

export function instancedPrefab(prefab, material, capacity, { name = 'instances' } = {}) {
  const geometry = new THREE.BufferGeometry();
  for (const [key, attribute] of Object.entries(prefab.attributes)) geometry.setAttribute(key, attribute);
  geometry.setIndex(prefab.index);
  const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  geometry.setAttribute('iData', data);
  geometry.boundingBox = prefab.boundingBox.clone();
  geometry.boundingSphere = prefab.boundingSphere.clone();
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.count = 0;
  mesh.matrixAutoUpdate = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.userData.data = data;
  mesh.userData.capacity = capacity;
  return mesh;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

/** items: [{ x, y, z, yaw, pitch?, roll?, sx, sy, sz, d0, d1, d2, d3 }]; z is reduced by zOffset. */
export function fillInstances(mesh, items, count = items.length, zOffset = 0) {
  const n = Math.min(count, mesh.userData.capacity);
  const matrices = mesh.instanceMatrix.array;
  const data = mesh.userData.data.array;
  for (let i = 0; i < n; i++) {
    const it = items[i];
    _e.set(it.pitch || 0, it.yaw || 0, it.roll || 0);
    _q.setFromEuler(_e);
    _p.set(it.x, it.y, it.z - zOffset);
    _s.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
    _m.compose(_p, _q, _s);
    _m.toArray(matrices, i * 16);
    data[i * 4] = it.d0 || 0; data[i * 4 + 1] = it.d1 ?? -0.2; data[i * 4 + 2] = it.d2 || 0; data[i * 4 + 3] = it.d3 || 0;
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.userData.data.needsUpdate = true;
  if (n) mesh.computeBoundingSphere();
}
