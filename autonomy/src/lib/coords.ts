import type { Vec3 } from "../types.ts";

export function distance(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function offset(origin: Vec3, dx: number, dy: number, dz: number): Vec3 {
  return {
    x: origin.x + dx,
    y: origin.y + dy,
    z: origin.z + dz
  };
}
