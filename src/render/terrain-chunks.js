// Turns worker terrain arrays into meshes. Three index ranges per chunk share one set of vertex buffers.
import * as THREE from 'three/webgpu';

export function createTerrainChunks({ scene, origin, material, trackY }) {
  const chunks = new Map();

  // A dark floor far below everything, so no gap at the edge of the world can ever show sky from underneath.
  const floorMaterial = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color(0x2a2c1c), roughness: 1 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(12000, 48).rotateX(-Math.PI / 2), floorMaterial);
  floor.name = 'floor';
  scene.add(floor);

  // A zero-area triangle that every pass always draws. Three frees a pipeline when its last mesh goes,
  // and a camera jump can swap out every chunk at once; without this the ground recompiles mid-ride.
  const keeper = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aWeights', 4], ['aExtra', 4], ['aField', 2]]) {
    keeper.setAttribute(name, new THREE.BufferAttribute(new Float32Array(3 * size), size));
  }
  keeper.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1));
  const pin = new THREE.Mesh(keeper, material);
  pin.name = 'terrain';
  pin.receiveShadow = true;
  pin.castShadow = true;
  pin.frustumCulled = false;
  pin.matrixAutoUpdate = false;
  scene.add(pin);

  return {
    follow(trueZ, originZ) {
      floor.position.set(0, trackY(trueZ) - 82, trueZ - originZ);
    },
    add(data) {
      const t = data.terrain;
      const attributes = {
        position: new THREE.BufferAttribute(t.position, 3),
        normal: new THREE.BufferAttribute(t.normal, 3),
        color: new THREE.BufferAttribute(t.color, 3),
        aWeights: new THREE.BufferAttribute(t.weights, 4),
        aExtra: new THREE.BufferAttribute(t.extra, 4),
        aField: new THREE.BufferAttribute(t.furrows, 2),
      };
      const meshes = t.parts.map((part, index) => {
        const geometry = new THREE.BufferGeometry();
        for (const [name, attribute] of Object.entries(attributes)) geometry.setAttribute(name, attribute);
        geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
        const b = part.box;
        geometry.boundingBox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
        geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = 'terrain';
        mesh.receiveShadow = true;
        mesh.castShadow = index === 1;
        mesh.matrixAutoUpdate = false;
        origin.anchor(mesh, data.z0);
        scene.add(mesh);
        return mesh;
      });
      chunks.set(data.index, meshes);
    },
    remove(index) {
      const meshes = chunks.get(index);
      if (!meshes) return;
      for (const mesh of meshes) {
        origin.release(mesh);
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.dispose?.();
      }
      chunks.delete(index);
    },
  };
}
