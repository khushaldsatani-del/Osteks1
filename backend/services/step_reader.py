"""Read a STEP file with OpenCascade and compute the values the Osteks offer
form needs. Everything is computed from the geometry - no AI involved."""

import re

from OCP.BRep import BRep_Builder, BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.Bnd import Bnd_Box, Bnd_OBB
from OCP.GeomAbs import (
    GeomAbs_BSplineSurface,
    GeomAbs_BezierSurface,
    GeomAbs_Cone,
    GeomAbs_Cylinder,
    GeomAbs_Plane,
    GeomAbs_Sphere,
    GeomAbs_SurfaceOfExtrusion,
    GeomAbs_SurfaceOfRevolution,
    GeomAbs_Torus,
)
from OCP.gp import gp_Dir, gp_Lin, gp_Pnt
from OCP.BRepTools import BRepTools
from OCP.GeomAPI import GeomAPI_ProjectPointOnSurf
from OCP.GeomLProp import GeomLProp_SLProps
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.Quantity import Quantity_Color
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label
from OCP.collections import Sequence_TDF_Label as TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.collections import IndexedMap_TopoDS_Shape
from OCP.TopAbs import (
    TopAbs_EDGE,
    TopAbs_FACE,
    TopAbs_REVERSED,
    TopAbs_SHELL,
    TopAbs_SOLID,
)
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Compound
from OCP.XCAFDoc import (
    XCAFDoc_ColorGen,
    XCAFDoc_ColorSurf,
    XCAFDoc_DocumentTool,
    XCAFDoc_ShapeTool,
)

# g/cm³ - the list the offer team asked for. Names are translated in the page.
MATERIALS = {
    "steel": {"density": 7.85},
    "stainless": {"density": 7.9},
    "aluminium": {"density": 2.7},
    "cast_iron": {"density": 7.2},
    "zinc": {"density": 6.6},
}

# Above this many planar faces the pair search (n²) gets slow and a part that
# complex is not a simple sheet anyway.
MAX_PLANAR_FACES = 2500


# ---------------------------------------------------------------- geometry

def _surface_area(shape):
    props = GProp_GProps()
    BRepGProp.SurfaceProperties_s(shape, props)
    return props.Mass()


def _volume(shape):
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, props)
    # A solid with reversed orientation reports a negative volume
    return abs(props.Mass())


def _axis_box(shape):
    box = Bnd_Box()
    # "Optimal" uses the exact geometry instead of the loose control-point box
    BRepBndLib.AddOptimal_s(shape, box, False, False)
    lo, hi = box.CornerMin(), box.CornerMax()
    return {
        "x": hi.X() - lo.X(),
        "y": hi.Y() - lo.Y(),
        "z": hi.Z() - lo.Z(),
    }


def _oriented_box(shape):
    """Smallest box around the part in any rotation - a part drawn at an angle
    in CAD still gets its real length."""
    obb = Bnd_OBB()
    try:
        BRepBndLib.AddOBB_s(shape, obb, False, True, False)
    except Exception:
        return None
    if obb.IsVoid():
        return None
    xyz = lambda v: [v.X(), v.Y(), v.Z()]  # noqa: E731
    sides = sorted(
        [
            (2 * obb.XHSize(), xyz(obb.XDirection())),
            (2 * obb.YHSize(), xyz(obb.YDirection())),
            (2 * obb.ZHSize(), xyz(obb.ZDirection())),
        ],
        key=lambda side: side[0],
        reverse=True,
    )
    return {
        "length": sides[0][0],
        "width": sides[1][0],
        "height": sides[2][0],
        # centre + one unit axis per side, longest first - for the 3D arrows
        "center": xyz(obb.Center()),
        "axes": [side[1] for side in sides],
    }


def _faces(shape):
    exp = TopExp_Explorer(shape, TopAbs_FACE)
    while exp.More():
        yield TopoDS.Face(exp.Current())
        exp.Next()


def _thickness_from_planes(shape, total_area):
    """Sheet parts have big flat faces in opposite pairs; their distance is the
    sheet thickness. Returns the distance whose pairs cover the most area."""
    planes = []
    for face in _faces(shape):
        surf = BRepAdaptor_Surface(face)
        if surf.GetType() != GeomAbs_Plane:
            continue
        pln = surf.Plane()
        d = pln.Axis().Direction()
        n = [d.X(), d.Y(), d.Z()]
        if face.Orientation() == TopAbs_REVERSED:
            n = [-v for v in n]
        p = pln.Location()
        planes.append((n, (p.X(), p.Y(), p.Z()), _surface_area(face)))
        if len(planes) > MAX_PLANAR_FACES:
            return None

    buckets = {}
    for i in range(len(planes)):
        n1, p1, a1 = planes[i]
        for j in range(i + 1, len(planes)):
            n2, p2, a2 = planes[j]
            dot = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]
            if dot > -0.9999:  # only faces that look in opposite directions
                continue
            dist = abs(
                (p2[0] - p1[0]) * n1[0]
                + (p2[1] - p1[1]) * n1[1]
                + (p2[2] - p1[2]) * n1[2]
            )
            if dist < 1e-6:
                continue
            key = round(dist, 2)
            buckets[key] = buckets.get(key, 0.0) + min(a1, a2)

    if not buckets:
        return None
    best = max(buckets, key=buckets.get)
    coverage = 2 * buckets[best] / total_area if total_area else 0
    return {"value": best, "coverage": min(coverage, 1.0)}


def _thickness_estimate(shape, area, volume):
    simple = 2 * volume / area if area else None  # exact for an endless flat sheet
    planes = _thickness_from_planes(shape, area)

    result = {
        "value": None,
        "reliable": False,
        "from_faces": planes["value"] if planes else None,
        "face_coverage": planes["coverage"] if planes else None,
        "from_volume": simple,
        # A code, not text: the page shows it in the chosen language
        "note": "",
    }
    if planes and simple:
        agree = abs(planes["value"] - simple) / planes["value"] <= 0.2
        if planes["coverage"] >= 0.6 and agree:
            result["value"] = planes["value"]
            result["reliable"] = True
            result["note"] = "sheet"
        else:
            result["value"] = planes["value"]
            result["note"] = "unsure"
    elif simple:
        result["value"] = simple
        result["note"] = "volume_only"
    return result


def _bodies(shape):
    """Solids if the file has them; otherwise shells (surface-only models)."""
    for kind in (TopAbs_SOLID, TopAbs_SHELL):
        found = []
        exp = TopExp_Explorer(shape, kind)
        while exp.More():
            found.append(exp.Current())
            exp.Next()
        if found:
            return found, kind == TopAbs_SOLID
    return [shape], False


def _measure(body, is_solid):
    area = _surface_area(body)
    volume = _volume(body) if is_solid else 0.0
    face_count = sum(1 for _ in _faces(body))
    return {
        "surface_mm2": area,
        "volume_mm3": volume,
        "bbox_mm": _axis_box(body),
        "oriented_bbox_mm": _oriented_box(body),
        "face_count": face_count,
        "thickness_mm": _thickness_estimate(body, area, volume) if is_solid else None,
    }


# ---------------------------------------------------------------- 3D preview

# Upper bound for the browser: beyond this the JSON gets heavy and the view slow
MAX_TRIANGLES = 400_000
# A ray that travels further than this through the part is not "sheet thickness"
MAX_LOCAL_THICKNESS = 60.0

_SURFACE_TYPES = {
    GeomAbs_Plane: "plane",
    GeomAbs_Cylinder: "cylinder",
    GeomAbs_Cone: "cone",
    GeomAbs_Sphere: "sphere",
    GeomAbs_Torus: "torus",
    GeomAbs_BezierSurface: "freeform",
    GeomAbs_BSplineSurface: "freeform",
    GeomAbs_SurfaceOfRevolution: "revolution",
    GeomAbs_SurfaceOfExtrusion: "extrusion",
}


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _face_shape_info(face, point, normal):
    """What kind of face it is, with the numbers you can check on a drawing
    (hole diameter, bend radius)."""
    surf = BRepAdaptor_Surface(face)
    kind = surf.GetType()
    info = {"type": _SURFACE_TYPES.get(kind, "other")}
    if kind == GeomAbs_Cylinder:
        cyl = surf.Cylinder()
        axis = cyl.Axis()
        loc, d = axis.Location(), axis.Direction()
        o, u = (loc.X(), loc.Y(), loc.Z()), (d.X(), d.Y(), d.Z())
        rel = _sub(point, o)
        along = _dot(rel, u)
        radial = (rel[0] - along * u[0], rel[1] - along * u[1], rel[2] - along * u[2])
        sweep = surf.LastUParameter() - surf.FirstUParameter()
        info.update(
            radius=cyl.Radius(),
            axis_origin=o,
            axis_dir=u,
            # Outward normal pointing at the axis = material around it: a hole
            inner=_dot(normal, radial) < 0,
            full=sweep > 6.27,
            sweep_deg=round(sweep * 57.29578, 1),
        )
    elif kind == GeomAbs_Torus:
        tor = surf.Torus()
        info.update(radius=tor.MinorRadius(), major_radius=tor.MajorRadius())
    elif kind == GeomAbs_Sphere:
        info.update(radius=surf.Sphere().Radius())
    elif kind == GeomAbs_Cone:
        cone = surf.Cone()
        info.update(radius=cone.RefRadius(), half_angle_deg=round(cone.SemiAngle() * 57.29578, 2))
    return info


def _exact_point(face, near, tri_normal):
    """Point and outward normal on the true surface. A mesh triangle sits a
    little off a curved face, which would spoil the thickness probe."""
    surface = BRep_Tool.Surface_s(face)
    if near is not None:
        proj = GeomAPI_ProjectPointOnSurf(gp_Pnt(*near), surface)
        if proj.NbPoints() == 0:
            return near, tri_normal
        u, v = proj.LowerDistanceParameters()
    else:
        # Face without mesh triangles: take the middle of its parameter range
        u0, u1, v0, v1 = BRepTools.UVBounds_s(face)
        u, v = (u0 + u1) / 2, (v0 + v1) / 2
    props = GeomLProp_SLProps(surface, u, v, 1, 1e-7)
    p = surface.Value(u, v)
    point = (p.X(), p.Y(), p.Z())
    if not props.IsNormalDefined():
        return point, tri_normal
    d = props.Normal()
    normal = (d.X(), d.Y(), d.Z())
    if tri_normal is not None:
        # The mesh triangle already faces out of the material - follow it
        if _dot(normal, tri_normal) < 0:
            normal = (-normal[0], -normal[1], -normal[2])
    elif face.Orientation() == TopAbs_REVERSED:
        normal = (-normal[0], -normal[1], -normal[2])
    return point, normal


def _local_thickness(intersector, point, normal):
    """Shoot a ray from the face straight into the material; where it comes out
    again is the wall/sheet thickness at that spot."""
    length = (normal[0] ** 2 + normal[1] ** 2 + normal[2] ** 2) ** 0.5
    if length < 1e-12:
        return None
    inward = gp_Dir(-normal[0] / length, -normal[1] / length, -normal[2] / length)
    # The start face itself is hit at ~0, so the search starts at 0.01 mm.
    # Only the nearest hit counts, and asking for just that one is about twice
    # as fast on real parts as listing every hit along the ray
    intersector.PerformNearest(gp_Lin(gp_Pnt(*point), inward), 0.01, MAX_LOCAL_THICKNESS)
    if not intersector.IsDone() or intersector.NbPnt() == 0:
        return None
    return intersector.WParameter(1)


# Points measured per part for the thickness map, spread by area
THICKNESS_SAMPLES = 2000
# Measured values closer than this count as the same thickness
THICKNESS_BIN = 0.01


def _pick_by_area(tris, k):
    """k triangles spread evenly over the face by area (no randomness, so the
    same file always gives the same numbers)."""
    total = sum(t[3] for t in tris)
    picks, acc, j = [], 0.0, 0
    targets = [(i + 0.5) / k * total for i in range(k)]
    for t in tris:
        acc += t[3]
        while j < k and targets[j] <= acc:
            picks.append(t)
            j += 1
    return picks or tris[:1]


def _mesh_body(body, body_area, face_colors, sample_budget):
    """Mesh for the 3D view plus, when sample_budget > 0, the thickness
    measured at about that many points spread over the body by area.
    body_area comes from the measuring step - measuring it again here took
    seconds on big parts."""
    positions, indices, faces, samples = [], [], [], {}
    intersector = None
    if sample_budget:
        intersector = IntCurvesFace_ShapeIntersector()
        intersector.Load(body, 1e-6)
    carry = 0.0
    for face in _faces(body):
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        v_start = len(positions) // 3
        t_start = len(indices) // 3
        face_area = _surface_area(face)
        if tri is None:
            # Not drawable, but its area still belongs in the totals per colour
            point, normal = _exact_point(face, None, None)
            info = _face_shape_info(face, point, normal)
            info.update(
                area_mm2=face_area, t_start=t_start, t_count=0,
                v_start=v_start, v_count=0, color=face_colors(face), thickness_mm=None,
            )
            faces.append(info)
            continue
        trsf = loc.Transformation()
        nodes = []
        for i in range(1, tri.NbNodes() + 1):
            p = tri.Node(i).Transformed(trsf)
            nodes.append((p.X(), p.Y(), p.Z()))
            positions.extend((round(p.X(), 3), round(p.Y(), 3), round(p.Z(), 3)))
        # Reversed faces need flipped triangles, otherwise they light up
        # inside-out; after the flip every triangle faces out of the material
        flip = face.Orientation() == TopAbs_REVERSED
        tris = []
        for i in range(1, tri.NbTriangles() + 1):
            a, b, c = tri.Triangle(i).Get()
            if flip:
                b, c = c, b
            indices.extend((v_start + a - 1, v_start + b - 1, v_start + c - 1))
            pa, pb, pc = nodes[a - 1], nodes[b - 1], nodes[c - 1]
            n = _cross(_sub(pb, pa), _sub(pc, pa))
            centre = ((pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3)
            tris.append((centre, n, None, _dot(n, n) ** 0.5 / 2))

        biggest = max(tris, key=lambda t: t[3]) if tris else None
        point, normal = _exact_point(face, biggest[0], biggest[1]) if biggest else _exact_point(face, None, None)
        info = _face_shape_info(face, point, normal)

        thickness = None
        if intersector and tris:
            # Error diffusion: every face gets its fair share of the points,
            # small faces at least one so each face has its own value
            carry += sample_budget * face_area / body_area if body_area else 0
            k = max(1, int(carry))
            carry -= int(carry)
            values = []
            for centre, n, _unused, _area in _pick_by_area(tris, k):
                pt, nrm = _exact_point(face, centre, n)
                values.append(_local_thickness(intersector, pt, nrm))
            weight = face_area / len(values)
            for v in values:
                key = round(round(v / THICKNESS_BIN) * THICKNESS_BIN, 3) if v is not None else None
                samples[key] = samples.get(key, 0.0) + weight
            measured = sorted(v for v in values if v is not None)
            if measured:
                thickness = measured[len(measured) // 2]  # median of this face

        info.update(
            area_mm2=face_area,
            t_start=t_start,
            t_count=len(indices) // 3 - t_start,
            v_start=v_start,
            v_count=len(positions) // 3 - v_start,
            color=face_colors(face),
            thickness_mm=thickness,
        )
        faces.append(info)
    return {"positions": positions, "indices": indices, "faces": faces, "samples": samples}


def _bend_check(faces):
    """At a sheet bend the inner and outer faces are cylinders around the same
    axis: outer radius - inner radius = sheet thickness, exactly."""
    cyl = [f for f in faces if f["type"] == "cylinder" and "axis_dir" in f]
    pairs = {}
    for i, a in enumerate(cyl):
        for b in cyl[i + 1:]:
            if a["inner"] == b["inner"]:
                continue
            if abs(_dot(a["axis_dir"], b["axis_dir"])) < 0.9999:
                continue
            off = _sub(b["axis_origin"], a["axis_origin"])
            cr = _cross(off, a["axis_dir"])
            if _dot(cr, cr) > 1e-4:  # axes more than 0.01 mm apart
                continue
            inner, outer = (a, b) if a["inner"] else (b, a)
            diff = outer["radius"] - inner["radius"]
            if not 0.05 < diff < 10:
                continue
            key = round(round(diff / THICKNESS_BIN) * THICKNESS_BIN, 3)
            entry = pairs.setdefault(key, {"pairs": 0, "weight": 0.0})
            entry["pairs"] += 1
            entry["weight"] += min(a["area_mm2"], b["area_mm2"])
    if not pairs:
        return None
    best = max(pairs, key=lambda k: pairs[k]["weight"])
    return {
        "value": best,
        "pairs": pairs[best]["pairs"],
        "all_pairs": sum(e["pairs"] for e in pairs.values()),
    }


def _thickness_map(samples, faces, face_pairs):
    """Turn the measured points into a verdict: which thickness covers most of
    the surface, and do the independent checks give the same number?"""
    total = sum(samples.values())
    if not total:
        return None
    values = sorted(
        ({"t": k, "share": w / total} for k, w in samples.items() if k is not None),
        key=lambda e: -e["share"],
    )
    if not values:
        return None
    dominant = values[0]
    bend = _bend_check(faces)

    def agrees(other):
        return other is not None and abs(other - dominant["t"]) <= 0.02

    bend_ok = agrees(bend["value"]) if bend else None
    pairs_ok = agrees(face_pairs)
    # Sure = one thickness covers most of the part AND an independent method
    # (bend radii, otherwise opposite flat faces) lands on the same number
    confirmed = bend_ok if bend else pairs_ok
    if dominant["share"] >= 0.6 and confirmed:
        verdict = "sure"
    elif dominant["share"] >= 0.6:
        verdict = "likely"
    else:
        verdict = "unsure"
    return {
        "value": dominant["t"],
        "share": dominant["share"],
        "values": values[:8],
        "not_measured_share": samples.get(None, 0.0) / total,
        "bend": bend,
        "bend_ok": bend_ok,
        "face_pairs": face_pairs,
        "face_pairs_ok": pairs_ok,
        "verdict": verdict,
    }


def build_mesh(bodies, areas, whole, face_colors, with_thickness):
    """bodies: shapes; areas[i]: their measured surface;
    face_colors[i](face) -> '#rrggbb' or None."""
    box = _axis_box(whole)
    diag = (box["x"] ** 2 + box["y"] ** 2 + box["z"] ** 2) ** 0.5 or 1.0
    # Fine enough to see holes and bends, coarse enough for big assemblies
    for attempt, factor in enumerate((0.001, 0.004, 0.015)):
        deflection = max(diag * factor, 0.01)
        if attempt:
            # The mesher keeps a finer mesh that is already there, so without
            # this the coarser tries changed nothing: a big assembly stayed at
            # millions of triangles - a 70 MB answer the live server can't send
            BRepTools.Clean_s(whole)
        BRepMesh_IncrementalMesh(whole, deflection, False, 0.35, True)
        count = 0
        for b in bodies:
            exp = TopExp_Explorer(b, TopAbs_FACE)
            while exp.More():
                tri = BRep_Tool.Triangulation_s(TopoDS.Face(exp.Current()), TopLoc_Location())
                count += tri.NbTriangles() if tri is not None else 0
                exp.Next()
        if count <= MAX_TRIANGLES:
            break
    solid_area = sum(a for a, ok in zip(areas, with_thickness) if ok) or 1.0
    meshes = [
        _mesh_body(
            b,
            areas[i],
            face_colors[i],
            max(200, round(THICKNESS_SAMPLES * areas[i] / solid_area)) if with_thickness[i] else 0,
        )
        for i, b in enumerate(bodies)
    ]
    return {"bodies": meshes, "triangles": count, "deflection_mm": deflection}


# ---------------------------------------------------------------- header text

def _decode_step_string(raw):
    """STEP escapes non-ASCII text (umlauts!) as \\X2\\hex\\X0\\ etc."""
    s = raw.replace("''", "'")

    def x2(m):
        h = m.group(1)
        return "".join(chr(int(h[i:i + 4], 16)) for i in range(0, len(h), 4))

    def x4(m):
        h = m.group(1)
        return "".join(chr(int(h[i:i + 8], 16)) for i in range(0, len(h), 8))

    s = re.sub(r"\\X2\\([0-9A-Fa-f]*)\\X0\\", x2, s)
    s = re.sub(r"\\X4\\([0-9A-Fa-f]*)\\X0\\", x4, s)
    s = re.sub(r"\\X\\([0-9A-Fa-f]{2})", lambda m: chr(int(m.group(1), 16)), s)
    s = re.sub(r"\\S\\(.)", lambda m: chr(ord(m.group(1)) + 128), s)
    s = s.replace("\\\\", "\\")
    # Many CAD systems write raw UTF-8 bytes (or \X\hh per UTF-8 byte); the
    # file is read as latin-1, so turn such byte runs back into real text
    try:
        s = s.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass
    return s


def _parse_args(text, start):
    """Parse the parameter list that starts right after '(' at `start`.
    Returns a nested list of strings / tokens."""
    out, stack, i, token = [], [], start, ""
    current = out
    while i < len(text):
        c = text[i]
        if c == "'":
            j = i + 1
            while j < len(text):
                if text[j] == "'":
                    if j + 1 < len(text) and text[j + 1] == "'":
                        j += 2
                        continue
                    break
                j += 1
            current.append(_decode_step_string(text[i + 1:j]))
            i = j + 1
            token = ""
            continue
        if c == "(":
            new = []
            current.append(new)
            stack.append(current)
            current = new
        elif c == ")":
            if token.strip():
                current.append(token.strip())
            token = ""
            if not stack:
                return out
            current = stack.pop()
        elif c == ",":
            if token.strip():
                current.append(token.strip())
            token = ""
        else:
            token += c
        i += 1
    return out


def _entity_args(text, name):
    """All parameter lists of entity `name` (exact name, not PRODUCT_xyz)."""
    found = []
    for m in re.finditer(r"(?<![A-Z_])" + name + r"\s*\(", text):
        found.append(_parse_args(text, m.end()))
    return found


def _flat_strings(value):
    if isinstance(value, list):
        return [s for v in value for s in _flat_strings(v)]
    return [value] if isinstance(value, str) else []


def _clean(s):
    return s if isinstance(s, str) and s.strip() not in ("", "$", "*") else ""


def _squash(s):
    return " ".join(s.split())


def parse_header(raw_bytes):
    # latin-1 maps every byte 1:1, so nothing is lost; UTF-8 text is
    # repaired per string in _decode_step_string
    text = raw_bytes.decode("latin-1")

    header = {}
    head_match = re.search(r"HEADER\s*;(.*?)ENDSEC\s*;", text, re.S)
    head = head_match.group(1) if head_match else ""

    fn = _entity_args(head, "FILE_NAME")
    if fn and fn[0]:
        a = fn[0] + [""] * 7
        header["file_name"] = {
            "name": _clean(a[0]),
            "time_stamp": _clean(a[1]),
            "author": ", ".join(x for x in map(_clean, _flat_strings(a[2])) if x),
            "organization": ", ".join(x for x in map(_clean, _flat_strings(a[3])) if x),
            "preprocessor": _clean(a[4]),
            "originating_system": _clean(a[5]),
        }
    fd = _entity_args(head, "FILE_DESCRIPTION")
    if fd and fd[0]:
        header["file_description"] = [
            x for x in map(_clean, _flat_strings(fd[0][0] if fd[0] else [])) if x
        ]
    fs = _entity_args(head, "FILE_SCHEMA")
    if fs and fs[0]:
        header["file_schema"] = [x for x in map(_clean, _flat_strings(fs[0])) if x]

    body = text[head_match.end():] if head_match else text
    products = []
    for args in _entity_args(body, "PRODUCT"):
        a = args + [""] * 3
        # CAD systems pad part numbers with runs of blanks - one blank reads better
        p = {
            "id": _squash(_clean(a[0])),
            "name": _squash(_clean(a[1])),
            "description": _squash(_clean(a[2])),
        }
        if any(p.values()) and p not in products:
            products.append(p)

    # The length unit the CAD wrote the file in (OpenCascade converts to mm anyway)
    unit = None
    m = re.search(r"SI_UNIT\s*\(\s*(\.[A-Z]+\.|\$)\s*,\s*\.METRE\.\s*\)", body)
    if m:
        unit = {".MILLI.": "mm", ".CENTI.": "cm", "$": "m"}.get(m.group(1), m.group(1))
    elif re.search(r"CONVERSION_BASED_UNIT\s*\(\s*'INCH'", body, re.I):
        unit = "inch"

    return {"header": header, "products": products, "file_unit": unit}


# ---------------------------------------------------------------- main entry

def _label_name(label):
    attr = TDataStd_Name()
    if label.FindAttribute(TDataStd_Name.GetID_s(), attr):
        return attr.Get().ToExtString().strip()
    return ""


def _cad_color(color_tool, shape):
    c = Quantity_Color()
    for kind in (XCAFDoc_ColorSurf, XCAFDoc_ColorGen):
        if color_tool.GetColor(shape, kind, c):
            return Quantity_Color.ColorToHex_s(c).ToCString().lower()
    return None


def _color_lookup(color_tool, proto, placed):
    """CAD colours are stored on the un-placed part, the page shows the placed
    copy. Both list their faces in the same order, so they are paired by
    position. Face colour wins, then the solid's, then the whole part's."""
    face_map = IndexedMap_TopoDS_Shape()
    face_colors = []
    exp_p = TopExp_Explorer(proto, TopAbs_FACE)
    exp_m = TopExp_Explorer(placed, TopAbs_FACE)
    while exp_p.More() and exp_m.More():
        idx = face_map.Add(exp_m.Current())
        if idx > len(face_colors):
            face_colors.append(_cad_color(color_tool, exp_p.Current()))
        exp_p.Next()
        exp_m.Next()

    sol_p = TopExp_Explorer(proto, TopAbs_SOLID)
    sol_m = TopExp_Explorer(placed, TopAbs_SOLID)
    while sol_p.More() and sol_m.More():
        solid_color = _cad_color(color_tool, sol_p.Current())
        if solid_color:
            for face in _faces(sol_m.Current()):
                idx = face_map.FindIndex(face)
                if idx and not face_colors[idx - 1]:
                    face_colors[idx - 1] = solid_color
        sol_p.Next()
        sol_m.Next()

    part_color = _cad_color(color_tool, proto)

    def lookup(face):
        idx = face_map.FindIndex(face)
        return (face_colors[idx - 1] if idx else None) or part_color

    return lookup


def _read_named_shapes(path):
    """Walk the STEP assembly tree so every part keeps its own name and its
    position inside the assembly. Returns ([(name, shape, colour lookup)],
    [top-level names])."""
    doc = TDocStd_Document(TCollection_ExtendedString("XmlOcaf"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    reader.SetColorMode(True)
    if reader.ReadFile(str(path)) != IFSelect_RetDone:
        raise ValueError("not_readable")
    if not reader.Transfer(doc):
        raise ValueError("no_geometry")

    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    colors = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    roots = TDF_LabelSequence()
    tool.GetFreeShapes(roots)
    leaves = []

    def walk(label, loc, fallback_name):
        name = _label_name(label) or fallback_name
        if XCAFDoc_ShapeTool.IsAssembly_s(label):
            comps = TDF_LabelSequence()
            XCAFDoc_ShapeTool.GetComponents_s(label, comps, False)
            for i in range(1, comps.Length() + 1):
                comp = comps.Value(i)
                ref = TDF_Label()
                XCAFDoc_ShapeTool.GetReferredShape_s(comp, ref)
                comp_loc = loc.Multiplied(XCAFDoc_ShapeTool.GetLocation_s(comp))
                walk(ref, comp_loc, _label_name(comp) or name)
            return
        shape = XCAFDoc_ShapeTool.GetShape_s(label)
        if shape.IsNull():
            return
        placed = shape.Moved(loc) if not loc.IsIdentity() else shape
        leaves.append((name, placed, _color_lookup(colors, shape, placed)))

    root_names = []
    for i in range(1, roots.Length() + 1):
        root_names.append(_label_name(roots.Value(i)))
        walk(roots.Value(i), TopLoc_Location(), "")
    if not leaves:
        raise ValueError("no_geometry")
    return leaves, root_names


# Names OpenCascade makes up when the CAD part has none of its own
_GENERIC_NAMES = {"", "COMPOUND", "COMPSOLID", "SOLID", "SHELL", "FACE", "SHAPE"}


def _match_product(name, products):
    name = _squash(name)
    for p in products:
        if name and name in (p["name"], p["id"]):
            return p
    # No own name, but the file names just one product: that is this part
    if name.upper() in _GENERIC_NAMES and len(products) == 1:
        return products[0]
    return None


def _count(shape, kind):
    exp = TopExp_Explorer(shape, kind)
    n = 0
    while exp.More():
        n += 1
        exp.Next()
    return n


def _part_name(root_names, products):
    """Name of the whole delivered part: the top of the assembly tree."""
    for name in root_names:
        product = _match_product(name, products)
        if product:
            return product
    if products:
        return products[0]
    named = next((n for n in root_names if n.upper() not in _GENERIC_NAMES), "")
    return {"id": "", "name": _squash(named), "description": ""}


def analyse(path, raw_bytes):
    meta = parse_header(raw_bytes)
    leaves, root_names = _read_named_shapes(path)

    # The customer delivers - and Osteks coats - the complete part, so all
    # solid bodies (sheet, pressed-in nut, ...) count together as one part.
    # Each body is still listed so the sum can be checked.
    bodies, ignored = [], []
    for name, shape, color_of in leaves:
        # Lines/points only (construction or trim curves): nothing to coat
        if _count(shape, TopAbs_FACE) == 0:
            ignored.append({"name": _squash(name), "edges": _count(shape, TopAbs_EDGE)})
            continue
        found, is_solid = _bodies(shape)
        for body in found:
            m = _measure(body, is_solid)
            product = _match_product(name, meta["products"])
            m.update(
                name=(product["name"] if product and product["name"] else _squash(name)),
                is_solid=is_solid,
                shape=body,
                color_of=color_of,
            )
            bodies.append(m)
    if not bodies:
        raise ValueError("no_geometry")

    bodies.sort(key=lambda b: b["volume_mm3"] or b["surface_mm2"], reverse=True)
    has_solids = any(b["is_solid"] for b in bodies)
    for b in bodies:
        # A surface without thickness (e.g. a marking field lying on the sheet)
        # would count that area twice, so it is shown but not added - unless
        # the whole file is surfaces only, then the surfaces are all there is
        b["counted"] = b["is_solid"] or not has_solids

    counted = [b for b in bodies if b["counted"]]
    whole = TopoDS_Compound()
    builder = BRep_Builder()
    builder.MakeCompound(whole)
    for b in counted:
        builder.Add(whole, b["shape"])

    # Meshed only after measuring: the numbers above come from the exact
    # geometry, the triangles are just for the picture
    everything = TopoDS_Compound()
    builder.MakeCompound(everything)
    for b in bodies:
        builder.Add(everything, b["shape"])
    mesh = build_mesh(
        [b["shape"] for b in bodies],
        [b["surface_mm2"] for b in bodies],
        everything,
        [b["color_of"] for b in bodies],
        # The thickness probe needs a closed solid to come out of again
        [b["is_solid"] for b in bodies],
    )
    for b, body_mesh in zip(bodies, mesh.pop("bodies")):
        samples = body_mesh.pop("samples")
        b["mesh"] = body_mesh
        pairs = (b["thickness_mm"] or {}).get("from_faces")
        b["thickness_map"] = _thickness_map(samples, body_mesh["faces"], pairs) if b["is_solid"] else None
        tmap = b["thickness_map"]
        if tmap and b["thickness_mm"]:
            # The measured value replaces the old two-method estimate
            b["thickness_mm"].update(
                value=tmap["value"],
                reliable=tmap["verdict"] == "sure",
                note="measured_" + tmap["verdict"],
            )
        del b["shape"], b["color_of"]

    # Area per CAD colour over the counted bodies - e.g. how much is marked pink
    color_areas = {}
    for b in bodies:
        if not b["counted"]:
            continue
        for f in b["mesh"]["faces"]:
            key = f["color"] or ""
            entry = color_areas.setdefault(key, {"color": f["color"], "area_mm2": 0.0, "faces": 0})
            entry["area_mm2"] += f["area_mm2"]
            entry["faces"] += 1

    total_area = sum(b["surface_mm2"] for b in counted)
    total_volume = sum(b["volume_mm3"] for b in counted)
    main = counted[0]  # biggest body - the sheet, not the nut

    warnings = []
    if not has_solids:
        warnings.append({"code": "surfaces_only"})
    if len(counted) > 1:
        warnings.append({"code": "bodies_merged", "count": len(counted)})
    skipped = len(bodies) - len(counted)
    if skipped:
        warnings.append({"code": "surfaces_skipped", "count": skipped})

    product = _part_name(root_names, meta["products"])
    return {
        "is_solid": has_solids,
        "part_name": product["name"] or product["id"],
        "product_id": product["id"],
        "total": {
            "surface_mm2": total_area,
            "volume_mm3": total_volume,
            "bbox_mm": _axis_box(whole),
            "oriented_bbox_mm": _oriented_box(whole),
            "weight_g": {
                key: total_volume / 1000.0 * m["density"] for key, m in MATERIALS.items()
            },
            "thickness_mm": main["thickness_mm"],
            "thickness_map": main.get("thickness_map"),
        },
        "bodies": bodies,
        "color_areas": sorted(color_areas.values(), key=lambda e: -e["area_mm2"]),
        "has_cad_colors": any(e["color"] for e in color_areas.values()),
        "mesh_info": mesh,
        "materials": MATERIALS,
        "warnings": warnings,
        "ignored": ignored,
        **meta,
    }
