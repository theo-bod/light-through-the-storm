import {uniform} from 'three/tsl';
import {Vector3} from 'three/webgpu';
export const flash=uniform(0),stormClock=uniform(0),stormRate=1.0;
export const sourceRay=uniform(new Vector3(0,0,1)),impact=uniform(new Vector3());
