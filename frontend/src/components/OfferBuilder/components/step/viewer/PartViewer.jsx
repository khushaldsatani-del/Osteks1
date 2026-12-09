import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'

const EDGE_COLOR = '#0f8a7c'
const PICK_COLOR = '#14b8a6'
const DIM_COLOR = '#334155'
// Edge extraction gets slow on huge meshes; the shaded part is enough there
const MAX_TRIANGLES_FOR_EDGES = 200_000
// A press that moves less than this is a click (select), more is a drag (rotate)
const CLICK_TOLERANCE_PX = 5
const VIEW_ANIMATION_MS = 450
// Where the camera sits, seen from the part, in CAD axes (Z up, like most CAD
// programs: front looks along +Y). Top/bottom lean a hair off vertical so the
// Z-up camera keeps a defined "up" on screen.
const VIEWS = {
  iso: [1, -1.2, 0.9],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, -0.001, 1],
  bottom: [0, -0.001, -1],
}
const VIEW_ORDER = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom']

// mode: 'cad' = colours from the file, 'body' = one colour per body,
// 'thickness' = item.tColor(face) from the measured thickness
function colorArray(item, mode) {
  const count = item.mesh.positions.length / 3
  const out = new Float32Array(count * 3)
  const fallback = new THREE.Color(item.color)
  const c = new THREE.Color()
  for (const face of item.mesh.faces) {
    if (mode === 'thickness') c.set(item.tColor(face))
    else if (mode === 'cad' && face.color) c.set(face.color)
    else c.copy(fallback)
    for (let v = face.v_start; v < face.v_start + face.v_count; v++) {
      out[v * 3] = c.r
      out[v * 3 + 1] = c.g
      out[v * 3 + 2] = c.b
    }
  }
  return new THREE.BufferAttribute(out, 3)
}

// Which face a picked triangle belongs to (faces are stored in triangle order)
function faceOfTriangle(faces, triangle) {
  let lo = 0
  let hi = faces.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const f = faces[mid]
    if (f.t_count === 0) {
      // Faces without triangles break the ordering check - fall back to a scan
      return faces.findIndex((x) => triangle >= x.t_start && triangle < x.t_start + x.t_count)
    }
    if (triangle < f.t_start) hi = mid - 1
    else if (triangle >= f.t_start + f.t_count) lo = mid + 1
    else return mid
  }
  return -1
}

function makeLabel(text, className) {
  const el = document.createElement('div')
  el.className = className
  el.textContent = text
  return new CSS2DObject(el)
}

function disposeTree(root) {
  root.traverse((obj) => {
    obj.geometry?.dispose()
    obj.material?.dispose()
    if (obj.isCSS2DObject) obj.element.remove()
  })
}

/*
 * Shows all bodies of the file together, like a CAD viewer.
 * items      [{ mesh: { positions, indices, faces }, color, faded }] - memoised!
 *            A new array rebuilds the whole scene.
 * box        smallest box { center, axes, length, width, height } for the arrows
 * selection  [{ b, f }] body / face index of the picked faces
 */
export default function PartViewer({
  items,
  box,
  showDims,
  colorMode,
  selection,
  onSelect,
  fmt,
  t,
}) {
  const hostRef = useRef(null)
  const sceneRef = useRef(null)
  // Which named view the camera is in; null after turning the part by hand
  const [activeView, setActiveView] = useState('iso')
  const selectionRef = useRef(selection)
  const onSelectRef = useRef(onSelect)
  selectionRef.current = selection
  onSelectRef.current = onSelect

  // Scene, camera and meshes - rebuilt only for a new file
  useEffect(() => {
    const host = hostRef.current
    if (!host || !items?.length) return undefined

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.setClearColor('#f8fafc')
    host.appendChild(renderer.domElement)

    const labels = new CSS2DRenderer()
    labels.domElement.className = 'viewer-labels'
    host.appendChild(labels.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1e7)
    // CAD files are Z-up, three.js defaults to Y-up
    camera.up.set(0, 0, 1)
    scene.add(new THREE.HemisphereLight('#ffffff', '#8a9a98', 1.6))
    // Light rides with the camera so the side you look at is always lit
    const keyLight = new THREE.DirectionalLight('#ffffff', 1.4)
    keyLight.position.set(1, 1, 2)
    camera.add(keyLight)
    scene.add(camera)

    const group = new THREE.Group()
    const meshes = []
    const triangles = items.reduce((sum, item) => sum + item.mesh.indices.length / 3, 0)
    items.forEach((item, b) => {
      if (!item.mesh.indices.length) return
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', new THREE.Float32BufferAttribute(item.mesh.positions, 3))
      geom.setIndex(item.mesh.indices)
      geom.computeVertexNormals()
      // Colour sets are built on first use and kept, so switching is instant
      const attrs = { body: colorArray(item, 'body') }
      geom.setAttribute('color', attrs.body)
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        metalness: 0.15,
        roughness: 0.6,
        side: THREE.DoubleSide,
        transparent: item.faded,
        opacity: item.faded ? 0.35 : 1,
        // Pushes the faces back a little so edge lines and picks stay visible
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
      const mesh = new THREE.Mesh(geom, material)
      mesh.userData.body = b
      group.add(mesh)
      meshes.push({ mesh, geom, attrs, item })
      if (triangles <= MAX_TRIANGLES_FOR_EDGES) {
        const edges = new THREE.EdgesGeometry(geom, 25)
        group.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: EDGE_COLOR })))
      }
    })
    scene.add(group)

    const picks = new THREE.Group()
    scene.add(picks)

    const controls = new OrbitControls(camera, renderer.domElement)
    const render = () => {
      renderer.render(scene, camera)
      labels.render(scene, camera)
    }
    controls.addEventListener('change', render)

    const sphere = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere())
    const radius = sphere.radius || 1
    // Extra room so the dimension arrows outside the part stay in view
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.3
    camera.near = dist / 1000
    camera.far = dist * 100
    camera.updateProjectionMatrix()
    let animation = 0
    // Turn the camera to look from `view` at the whole part. Animated along a
    // circle around the part, so even front -> back never flies through it.
    const fit = (view = 'iso') => {
      cancelAnimationFrame(animation)
      const to = new THREE.Vector3(...VIEWS[view]).normalize()
      const current = camera.position.clone().sub(controls.target)
      const from = current.lengthSq() > 0 ? current.normalize() : to.clone()
      const turn = new THREE.Quaternion().setFromUnitVectors(from, to)
      const startTarget = controls.target.clone()
      const startDist = camera.position.distanceTo(controls.target) || dist
      const started = performance.now()
      const step = (now) => {
        const k = Math.min((now - started) / VIEW_ANIMATION_MS, 1)
        const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
        const q = new THREE.Quaternion().slerp(turn, ease)
        const d = startDist + (dist - startDist) * ease
        controls.target.lerpVectors(startTarget, sphere.center, ease)
        camera.position.copy(controls.target).addScaledVector(from.clone().applyQuaternion(q), d)
        controls.update()
        render()
        if (k < 1) animation = requestAnimationFrame(step)
      }
      animation = requestAnimationFrame(step)
    }
    // Rotating by hand leaves the named view
    controls.addEventListener('start', () => setActiveView(null))

    const resize = () => {
      const w = host.clientWidth
      const h = host.clientHeight
      renderer.setSize(w, h)
      labels.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      render()
    }

    // Click (not drag) = pick a face; Ctrl/Shift adds to or removes from the pick
    const raycaster = new THREE.Raycaster()
    let down = null
    const onDown = (e) => {
      down = { x: e.clientX, y: e.clientY }
    }
    const onUp = (e) => {
      if (!down || e.button !== 0) return
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down = null
      if (moved > CLICK_TOLERANCE_PX) return
      const rect = renderer.domElement.getBoundingClientRect()
      const pointer = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      )
      raycaster.setFromCamera(pointer, camera)
      const hit = raycaster.intersectObjects(meshes.map((m) => m.mesh), false)[0]
      const add = e.ctrlKey || e.shiftKey || e.metaKey
      const current = selectionRef.current ?? []
      if (!hit) {
        if (!add) onSelectRef.current([])
        return
      }
      const b = hit.object.userData.body
      const f = faceOfTriangle(items[b].mesh.faces, hit.faceIndex)
      if (f < 0) return
      const exists = current.some((s) => s.b === b && s.f === f)
      if (!add) onSelectRef.current([{ b, f }])
      else if (exists) onSelectRef.current(current.filter((s) => !(s.b === b && s.f === f)))
      else onSelectRef.current([...current, { b, f }])
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

    sceneRef.current = { scene, render, fit, meshes, picks, dims: null }

    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    // First view without animation
    camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(...VIEWS.iso).normalize(), dist)
    controls.target.copy(sphere.center)
    controls.update()
    render()
    setActiveView('iso')

    return () => {
      cancelAnimationFrame(animation)
      observer.disconnect()
      controls.dispose()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      disposeTree(scene)
      renderer.dispose()
      host.removeChild(renderer.domElement)
      host.removeChild(labels.domElement)
      sceneRef.current = null
    }
  }, [items])

  // Switch colours without rebuilding the scene
  useEffect(() => {
    const s = sceneRef.current
    if (!s) return
    for (const m of s.meshes) {
      if (!m.attrs[colorMode]) m.attrs[colorMode] = colorArray(m.item, colorMode)
      m.geom.setAttribute('color', m.attrs[colorMode])
    }
    s.render()
  }, [colorMode, items])

  // Picked faces drawn on top in teal
  useEffect(() => {
    const s = sceneRef.current
    if (!s) return
    s.picks.children.slice().forEach((child) => {
      // The position buffer is shared with the part mesh - only drop the index
      child.geometry.setIndex(null)
      child.material.dispose()
      s.picks.remove(child)
    })
    for (const { b, f } of selection ?? []) {
      const m = s.meshes.find((x) => x.mesh.userData.body === b)
      const face = items[b]?.mesh.faces[f]
      if (!m || !face || !face.t_count) continue
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', m.geom.getAttribute('position'))
      geom.setIndex(
        new THREE.BufferAttribute(
          m.geom.index.array.slice(face.t_start * 3, (face.t_start + face.t_count) * 3),
          1,
        ),
      )
      const material = new THREE.MeshBasicMaterial({
        color: PICK_COLOR,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
      s.picks.add(new THREE.Mesh(geom, material))
    }
    s.render()
  }, [selection, items])

  // Dimension arrows on the smallest box: length, width, height
  const dimText = box
    ? [
        `L ${fmt(box.length, 1)} mm`,
        `${t('dimWidth')} ${fmt(box.width, 1)} mm`,
        `H ${fmt(box.height, 1)} mm`,
      ].join('|')
    : ''
  useEffect(() => {
    const s = sceneRef.current
    if (!s) return
    if (s.dims) {
      s.scene.remove(s.dims)
      disposeTree(s.dims)
      s.dims = null
    }
    if (!showDims || !box?.axes) {
      s.render()
      return
    }
    const [lengthText, widthText, heightText] = dimText.split('|')

    const c = new THREE.Vector3(...box.center)
    const axes = box.axes.map((a) => new THREE.Vector3(...a).normalize())
    const half = [box.length / 2, box.width / 2, box.height / 2]
    const corner = (s0, s1, s2) =>
      c
        .clone()
        .addScaledVector(axes[0], s0 * half[0])
        .addScaledVector(axes[1], s1 * half[1])
        .addScaledVector(axes[2], s2 * half[2])

    const dims = new THREE.Group()
    const boxPoints = []
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        boxPoints.push(corner(-1, a, b), corner(1, a, b))
        boxPoints.push(corner(a, -1, b), corner(a, 1, b))
        boxPoints.push(corner(a, b, -1), corner(a, b, 1))
      }
    }
    const boxLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(boxPoints),
      new THREE.LineDashedMaterial({
        color: DIM_COLOR,
        dashSize: half[0] * 0.03,
        gapSize: half[0] * 0.02,
      }),
    )
    boxLines.computeLineDistances()
    dims.add(boxLines)

    const off = Math.max(half[0] * 0.12, 2)
    const line = (from, to) =>
      dims.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([from, to]),
          new THREE.LineBasicMaterial({ color: DIM_COLOR }),
        ),
      )
    const arrow = (from, to, label) => {
      const mid = from.clone().add(to).multiplyScalar(0.5)
      const length = from.distanceTo(to)
      const head = Math.min(length * 0.12, off * 0.8)
      for (const end of [from, to]) {
        const dir = end.clone().sub(mid).normalize()
        dims.add(new THREE.ArrowHelper(dir, mid, length / 2, DIM_COLOR, head, head * 0.45))
      }
      const text = makeLabel(label, 'dim-label')
      text.position.copy(mid)
      dims.add(text)
    }

    // Each dimension sits just outside the box, joined by short extension lines
    const lA = corner(-1, -1, -1).addScaledVector(axes[1], -off)
    const lB = corner(1, -1, -1).addScaledVector(axes[1], -off)
    line(corner(-1, -1, -1), lA)
    line(corner(1, -1, -1), lB)
    arrow(lA, lB, lengthText)

    const wA = corner(1, -1, -1).addScaledVector(axes[0], off)
    const wB = corner(1, 1, -1).addScaledVector(axes[0], off)
    line(corner(1, -1, -1), wA)
    line(corner(1, 1, -1), wB)
    arrow(wA, wB, widthText)

    const hA = corner(1, -1, -1).addScaledVector(axes[0], off).addScaledVector(axes[1], -off)
    const hB = corner(1, -1, 1).addScaledVector(axes[0], off).addScaledVector(axes[1], -off)
    line(corner(1, -1, 1), hB)
    arrow(hA, hB, heightText)

    s.scene.add(dims)
    s.dims = dims
    s.render()
  }, [showDims, box, items, dimText])

  return (
    <div className="viewer-wrap">
      <div ref={hostRef} className="viewer" />
      <div className="viewer-bar">
        <span>{t('viewerHelp')}</span>
        <div className="view-buttons" role="group" aria-label={t('viewsLabel')}>
          {VIEW_ORDER.map((view) => (
            <button
              key={view}
              type="button"
              className={activeView === view ? 'active' : ''}
              aria-pressed={activeView === view}
              onClick={() => {
                sceneRef.current?.fit(view)
                setActiveView(view)
              }}
            >
              {t(`view.${view}`)}
            </button>
          ))}
          <button
            type="button"
            className="reset"
            onClick={() => {
              sceneRef.current?.fit('iso')
              setActiveView('iso')
            }}
          >
            {t('viewerReset')}
          </button>
        </div>
      </div>
    </div>
  )
}
