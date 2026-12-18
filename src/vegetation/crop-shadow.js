
import * as THREE from 'three/webgpu';
import {uniform} from 'three/tsl';
export const maskCentre=uniform(new THREE.Vector2());
export const maskStrength=uniform(1.0);
export const groundMask=new THREE.StorageTexture(...((globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?[384,384]:[1536,1536]));
groundMask.minFilter=groundMask.magFilter=THREE.LinearFilter;
groundMask.generateMipmaps=false;
window.jeepGrass={shadow:maskStrength, near:(globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?12:(window.jeepProfile==='phone')?35:60+5, end:(globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true)?22:(window.jeepProfile==='phone')?51:60+21};
