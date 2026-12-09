// Turns the face data from the server into a line you can check on a drawing,
// e.g. "Bohrung Ø 8,00 mm" or "Innen-Rundung R 3,50 mm"
export function describeFace(face, t, fmt) {
  const r = face.radius
  const d = r != null ? r * 2 : null
  switch (face.type) {
    case 'plane':
      return t('face.plane')
    case 'cylinder':
      if (face.inner && face.full) return t('face.hole', { d: fmt(d, 2) })
      if (face.inner) return t('face.innerCyl', { r: fmt(r, 2), d: fmt(d, 2), deg: fmt(face.sweep_deg, 0) })
      if (face.full) return t('face.outerFull', { d: fmt(d, 2) })
      return t('face.outerCyl', { r: fmt(r, 2), deg: fmt(face.sweep_deg, 0) })
    case 'torus':
      return t('face.torus', { r: fmt(r, 2) })
    case 'sphere':
      return t('face.sphere', { r: fmt(r, 2) })
    case 'cone':
      return t('face.cone', { a: fmt(face.half_angle_deg, 1) })
    case 'freeform':
      return t('face.freeform')
    default:
      return t('face.other')
  }
}
