export function laneD(z){
  const u=(z-1697)*.042;
  return 68+3.46*Math.sin(u)**3-.57*Math.sin(u*1.75);
}