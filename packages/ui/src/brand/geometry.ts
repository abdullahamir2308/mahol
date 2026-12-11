/**
 * Geometry of the Mahol mark, measured from brand/app-icon.png (440px dark icon):
 * six positions on a regular hexagon (radius 99), five solid dots (radius 28.5) and one open
 * orange ring at the top-right (outer radius 29, stroke about 8): "there's a spot for you".
 *
 * Shared by the <Mark /> component and by apps/web/scripts/generate-icons.mjs (which re-renders the
 * PWA icons and checks them against the source PNG). Don't recolour the dots: only the ring is orange.
 */
export const MARK = {
  viewBox: 260,
  center: 130,
  hexRadius: 99,
  dotRadius: 28.5,
  ringOuterRadius: 29,
  ringStroke: 8,
} as const;

/** Clockwise from the top. `ring` marks the open spot (top-right). */
export const MARK_POSITIONS = [
  { angle: -90, ring: false },
  { angle: -30, ring: true },
  { angle: 30, ring: false },
  { angle: 90, ring: false },
  { angle: 150, ring: false },
  { angle: 210, ring: false },
] as const;

export function markPoint(angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: MARK.center + MARK.hexRadius * Math.cos(rad),
    y: MARK.center + MARK.hexRadius * Math.sin(rad),
  };
}
