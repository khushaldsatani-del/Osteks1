import { describeFace } from './faceText.js'
import { partColor } from './partColors.js'

// A long Ctrl+click list stays readable; the sum still covers every face
const MAX_ROWS = 40

export default function FacePanel({ selection, bodies, fmt, t, onClear }) {
  const picked = selection
    .map(({ b, f }) => ({ b, body: bodies[b], face: bodies[b]?.mesh.faces[f] }))
    .filter((p) => p.face)
  const sum = picked.reduce((acc, p) => acc + p.face.area_mm2, 0)

  if (!picked.length) {
    return <p className="pick-empty">{t('selNone')}</p>
  }

  return (
    <div className="pick-panel">
      <div className="pick-head">
        <strong>{t('selTitle', { count: picked.length })}</strong>
        <span>
          {t('selSum')}: <strong>{fmt(sum, 2)} mm²</strong> = {fmt(sum / 100, 2)} cm²
        </span>
        <button type="button" onClick={onClear}>
          {t('selClear')}
        </button>
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>{t('colBody')}</th>
            <th>{t('colType')}</th>
            <th>{t('colArea')}</th>
            <th title={t('localTHint')}>{t('colLocalT')}</th>
            <th>{t('colColor')}</th>
          </tr>
        </thead>
        <tbody>
          {picked.slice(0, MAX_ROWS).map(({ b, body, face }, i) => (
            <tr key={i}>
              <td>
                <span className="dot" style={{ background: partColor(b) }} />
                {b + 1}
                {!body.counted && ` (${t('notCountedShort')})`}
              </td>
              <td>{describeFace(face, t, fmt)}</td>
              <td>{fmt(face.area_mm2, 2)}</td>
              <td>{face.thickness_mm != null ? fmt(face.thickness_mm, 2) : '–'}</td>
              <td>
                {face.color ? (
                  <>
                    <span className="swatch" style={{ background: face.color }} />
                    {face.color}
                  </>
                ) : (
                  t('noColor')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {picked.length > MAX_ROWS && (
        <p className="pick-more">{t('selMore', { count: picked.length - MAX_ROWS })}</p>
      )}
      <p className="pick-hint">{t('localTHint')}</p>
    </div>
  )
}
