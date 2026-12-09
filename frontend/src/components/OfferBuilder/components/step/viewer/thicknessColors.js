// Colours for the "Materialstärke" view: the measured sheet thickness is green,
// anything else stands out, so one look shows whether the part is uniform
export const T_SHEET = '#22c55e'
export const T_OTHER = '#f59e0b'
export const T_ACROSS = '#94a3b8'
export const T_NONE = '#e2e8f0'
// Same tolerance the server uses to call two methods "the same thickness"
const SAME_MM = 0.02

export function thicknessColor(value, sheet) {
  if (value == null || sheet == null) return T_NONE
  if (Math.abs(value - sheet) <= SAME_MM) return T_SHEET
  // Far more than the sheet = the probe ran along the sheet (cut edges, hole
  // walls) - not a thickness, just how far the material goes in that direction
  if (value > sheet * 3) return T_ACROSS
  return T_OTHER
}
