import {knobs} from '../look.js';
// Vegetation: trees and bushes from the chunk data, plus grass, wheat, flowers and reeds near the camera.
import { createFoliageAtlas, createBarkTexture } from './textures.js';
import { PROTOS, buildPrototype } from './treegen.js';
import { captureImpostors } from './impostor.js';
import { createTreeSystem } from './trees.js';
import { createWind } from './shading.js';
import { createGrassAtlas } from './grass-textures.js';
import { createGrassSystem } from './grass.js';
import { createReeds } from './reeds.js';

export async function create(ctx) {
  const foliage = createFoliageAtlas();
  const bark = createBarkTexture();
  const protos = PROTOS.map(buildPrototype);
  const impostors = await captureImpostors(ctx.renderer, protos, foliage, bark);
  const wind = createWind(ctx);
  const trees = createTreeSystem(ctx, { protos, foliage, bark, impostors, wind });
  const grassAtlas = createGrassAtlas();
  const grass = createGrassSystem(ctx, { atlas: grassAtlas, wind });
  const reeds = createReeds(ctx, { atlas: grassAtlas, wind });

  const api = {
    update(frame) {
      wind.uniforms.time.value=knobs.windTime.value % 4096;wind.uniforms.strength.value=knobs.gale.value;
      trees.update(frame);
      grass.update(frame);
      reeds.update(frame);
    },
    addSegment(seg, water) { reeds.addSegment(seg, water); },
    removeSegment(seg) { reeds.removeSegment(seg); },
    warmup(on) { reeds.warmup(on); },
    addChunk(data) { trees.addChunk(data); grass.addChunk(data); },
    removeChunk(index) { trees.removeChunk(index); grass.removeChunk(index); },
    onJump() { grass.jumped(); },
    debug: { trees, grass, reeds, impostors, foliage, bark, protos },
  };
  return api;
}
