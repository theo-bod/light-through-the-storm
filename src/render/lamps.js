
import {Vector3} from 'three/webgpu';
import {uniform,vec3,positionWorld,dot,exp,max,abs,smoothstep} from 'three/tsl';
export const front=uniform(new Vector3()), axis=uniform(new Vector3(0,0,1)), lightPower=uniform(0);
export const footprint=uniform(new Vector3(0,-10000,0)), wheelHalf=uniform(new Vector3(.6223,0,1.016));
export function chassisShade(){
  const q=positionWorld.sub(footprint);
  const x=abs(q.x.mul(axis.z).sub(q.z.mul(axis.x))), z=abs(dot(q.xz,axis.xz));
  const under=exp(x.div(.94).pow(4).add(z.div(1.75).pow(4)).negate()).mul(.62);
  const tyre=exp(abs(x.sub(wheelHalf.x)).div(.17).pow(2).add(abs(z.sub(wheelHalf.z)).div(.31).pow(2)).negate()).mul(.91);
  const height=smoothstep(.22,.96,abs(q.y)).oneMinus();
  return under.mul(height).oneMinus().mul(tyre.mul(height).oneMinus());
}
export function headlights(){
  const q=positionWorld.sub(front), d=dot(q,axis);
  const x=abs(q.x.mul(axis.z).sub(q.z.mul(axis.x))).sub(.4);
  const y=q.y.sub(d.mul(axis.y));
  const width=max(.1,d.mul(.28).add(.21));
  const height=max(.1,d.mul(.119).add(.17));
  const cone=exp(abs(x).div(width).pow(2).add(abs(y).div(height).pow(2)).negate());
  const road=smoothstep(.04,1,d).mul(smoothstep(24,56,d).oneMinus());
  return vec3(1,.74,.45).mul(lightPower).mul(road).mul(cone).mul(165).div(d.mul(d).add(20));
}
