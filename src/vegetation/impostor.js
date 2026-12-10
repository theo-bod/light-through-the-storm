// Photographs every near prototype from eight headings at load, so far trees are the same trees.
// Albedo atlas stores (leaf luminance / 2, yellowness, bark flag) so each instance can still be tinted;
// the normal atlas stores tree-space normals for sun-lit and shaded sides.
import * as THREE from 'three/webgpu';
import { texture, uv, attribute, vec4, float, mix, step, normalGeometry, normalize } from 'three/tsl';
import { makeCoverageTexture } from './atlas.js';

export const VIEWS = 8;
export const CELL_W = 128;
export const CELL_H = 192;
const ELEVATION = THREE.MathUtils.degToRad(9);
const SS = 2;

function captureMaterials(foliage, bark) {
  const data = attribute('aData', 'vec4');
  const col = attribute('aColor', 'vec3');
  const make = (colorNode, maskNode) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    m.colorNode = colorNode;
    if (maskNode) m.maskNode = maskNode;
    m.fog = false;
    return m;
  };
  const tex = texture(foliage, uv());
  const isBark = data.w;
  const ao = mix(float(0.5), float(1), data.x);
  const twig = step(float(0.5), tex.b).max(isBark);
  const lum = mix(tex.r.mul(1.55).add(0.14), tex.r.mul(0.9).add(0.45), isBark).mul(ao).add(col.y.mul(0.07).mul(isBark.oneMinus()));
  const yellow = tex.g.add(col.x.mul(0.2)).saturate().mul(isBark.oneMinus());
  const leafAlbedo = make(vec4(lum.mul(0.5), yellow, twig, 1), tex.a.greaterThan(0.45));
  const leafNormal = make(vec4(normalize(normalGeometry).mul(0.5).add(0.5), 1), tex.a.greaterThan(0.45));
  const barkTex = texture(bark, uv());
  const woodLum = barkTex.r.mul(1.1).add(0.3).mul(mix(float(0.45), float(1), data.x));
  const woodAlbedo = make(vec4(woodLum.mul(0.5), 0, 1, 1));
  const woodNormal = make(vec4(normalize(normalGeometry).mul(0.5).add(0.5), 1));
  return { leafAlbedo, leafNormal, woodAlbedo, woodNormal };
}

/** Returns { albedo, normal, frames: [{halfW, halfH, centreY}] }. */
export async function captureImpostors(renderer, protos, foliage, bark) {
  const rows = protos.length;
  const W = CELL_W * VIEWS * SS, H = CELL_H * rows * SS;
  const target = new THREE.RenderTarget(W, H, { type: THREE.UnsignedByteType, depthBuffer: true, samples: 0 });
  target.texture.colorSpace = THREE.NoColorSpace;
  const materials = captureMaterials(foliage, bark);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const frames = protos.map((p) => {
    const halfW = p.radius * 1.03;
    const halfH = (p.height * 0.5) * Math.cos(ELEVATION) + p.radius * Math.sin(ELEVATION) * 0.8 + 0.15;
    return { halfW, halfH, centreY: p.height * 0.5 };
  });

  const previousTarget = renderer.getRenderTarget();
  const previousClear = new THREE.Color();
  renderer.getClearColor(previousClear);
  const previousAlpha = renderer.getClearAlpha();
  const previousAuto = renderer.autoClear;

  const shoot = async (leafMaterial, woodMaterial) => {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    target.scissorTest = false;
    target.viewport.set(0, 0, W, H);
    renderer.clear();
    renderer.autoClear = false;
    for (let row = 0; row < rows; row++) {
      const proto = protos[row];
      const frame = frames[row];
      const scene = new THREE.Scene();
      const leaf = new THREE.Mesh(proto.geometries.leaf, leafMaterial);
      const wood = new THREE.Mesh(proto.geometries.wood, woodMaterial);
      leaf.frustumCulled = wood.frustumCulled = false;
      scene.add(leaf, wood);
      camera.left = -frame.halfW; camera.right = frame.halfW;
      camera.top = frame.halfH; camera.bottom = -frame.halfH;
      camera.updateProjectionMatrix();
      for (let view = 0; view < VIEWS; view++) {
        const a = (view / VIEWS) * Math.PI * 2;
        camera.position.set(Math.sin(a) * Math.cos(ELEVATION), Math.sin(ELEVATION), Math.cos(a) * Math.cos(ELEVATION)).multiplyScalar(80);
        camera.position.y += frame.centreY;
        camera.lookAt(0, frame.centreY, 0);
        camera.updateMatrixWorld();
        target.viewport.set(view * CELL_W * SS, row * CELL_H * SS, CELL_W * SS, CELL_H * SS);
        target.scissor.copy(target.viewport);
        target.scissorTest = true;
        renderer.render(scene, camera);
      }
      leaf.dispose?.(); wood.dispose?.();
    }
    const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
    return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  };

  const albedoBig = await shoot(materials.leafAlbedo, materials.woodAlbedo);
  const normalBig = await shoot(materials.leafNormal, materials.woodNormal);

  renderer.setRenderTarget(previousTarget);
  renderer.setClearColor(previousClear, previousAlpha);
  renderer.autoClear = previousAuto;
  target.dispose();
  Object.values(materials).forEach((m) => m.dispose());

  // Box-filter the supersampled shots; alpha becomes true coverage.
  const w = W / SS, h = H / SS;
  const albedo = new Uint8Array(w * h * 4), normal = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let n = 0;
      const sum = [0, 0, 0, 0, 0, 0];
      for (let k = 0; k < SS * SS; k++) {
        const o = ((y * SS + ((k / SS) | 0)) * W + x * SS + (k % SS)) * 4;
        if (albedoBig[o + 3] < 128) continue;
        n++;
        sum[0] += albedoBig[o]; sum[1] += albedoBig[o + 1]; sum[2] += albedoBig[o + 2];
        sum[3] += normalBig[o]; sum[4] += normalBig[o + 1]; sum[5] += normalBig[o + 2];
      }
      const o = (y * w + x) * 4;
      if (n) {
        albedo[o] = sum[0] / n; albedo[o + 1] = sum[1] / n; albedo[o + 2] = sum[2] / n;
        normal[o] = sum[3] / n; normal[o + 1] = sum[4] / n; normal[o + 2] = sum[5] / n;
      } else {
        normal[o] = 128; normal[o + 1] = 200; normal[o + 2] = 128;
      }
      albedo[o + 3] = (n / (SS * SS)) * 255;
      normal[o + 3] = albedo[o + 3];
    }
  }
  const cells = [];
  for (let row = 0; row < rows; row++) for (let view = 0; view < VIEWS; view++) cells.push({ x: view * CELL_W, y: row * CELL_H, w: CELL_W, h: CELL_H });
  return {
    albedo: makeCoverageTexture(albedo, w, h, cells, { levels: 6, cutoff: 0.45, anisotropy: 2 }),
    normal: makeCoverageTexture(normal, w, h, cells, { levels: 6, cutoff: 0.45, anisotropy: 2 }),
    frames,
    rows,
  };
}
