"""Build the stylized 3D 'Fling Frog Frenzy' Play icon & 'Play' text label in Blender.

Modular Kit Hierarchy (under `PlayLabel` root at origin (0,0,0), flat Z-up for direct
placement on top of the center lily pad -> Y-up in glTF/Three.js, bottom grounded at z=0):
  - Play_Icon : Chunky softly-rounded 3D right-pointing play triangle (`Mat_Play_Icon`)
  - Play_Text : Crisp chunky Fredoka Bold 3D 'Play' lettering (`Mat_Play_Text`)

Both meshes use clean solid PBR materials (no base-color texture) defaulting to the reference
deep pond-forest green (#1F4A08), so `material.color.set(...)` cleanly recolors either piece
individually or together via `PlayLabel` in Three.js!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build-play-label.py

Outputs:
  art/play-label.blend       (clean editable scene)
  art/play-label.glb         (game-ready glTF, Y-up, bottom at y=0, separate icon & text)
  art/play-label-preview.png (4-panel multi-angle studio preview render)
"""

import bpy
import bmesh
import ctypes
import ctypes.util
import math
import os
import numpy as np
from mathutils import Vector, Matrix, Euler

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT_DIR, "art")
FONT_FREDOKA = os.path.join(ROOT_DIR, "public", "fonts", "fredoka.ttf")


# ==============================================================================
# UTILITIES (SHARED WITH title-sign, shop-kit, trophy-kit & friends-log)
# ==============================================================================

def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h, alpha=1.0):
    h = h.lstrip("#")
    r = srgb_to_lin(int(h[0:2], 16) / 255.0)
    g = srgb_to_lin(int(h[2:4], 16) / 255.0)
    b = srgb_to_lin(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def ensure_collection(name, parent=None):
    col = bpy.data.collections.get(name)
    if not col:
        col = bpy.data.collections.new(name)
        if parent is None:
            bpy.context.scene.collection.children.link(col)
        else:
            parent.children.link(col)
    return col


def link_obj(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def set_smooth(obj):
    if obj.type != "MESH":
        return
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def make_mat(name, color_hex, roughness=0.34, coat=0.14, coat_roughness=0.12, specular=0.38):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = hex_rgba(color_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    return mat


# ==============================================================================
# CORETEXT VARIABLE FONT EXTRACTOR (FREDOKA BOLD)
# ==============================================================================

class _CoreTextFontExtractor:
    """Instantiate variable Fredoka at bold weight via native macOS CoreText."""

    def __init__(self, font_path, wght=700.0, wdth=98.0):
        cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))
        ct = ctypes.CDLL(ctypes.util.find_library("CoreText"))
        cg = ctypes.CDLL(ctypes.util.find_library("CoreGraphics"))
        self.cf, self.ct, self.cg = cf, ct, cg

        c_void_p, c_double, c_int32, c_uint16, c_long = (
            ctypes.c_void_p, ctypes.c_double, ctypes.c_int32, ctypes.c_uint16, ctypes.c_long
        )

        class CGPoint(ctypes.Structure):
            _fields_ = [("x", c_double), ("y", c_double)]

        class CGSize(ctypes.Structure):
            _fields_ = [("width", c_double), ("height", c_double)]

        class CGPathElement(ctypes.Structure):
            _fields_ = [("type", c_int32), ("points", ctypes.POINTER(CGPoint))]

        self.CGPoint, self.CGSize, self.CGPathElement = CGPoint, CGSize, CGPathElement
        self.APPLY_FUNC = ctypes.CFUNCTYPE(None, c_void_p, ctypes.POINTER(CGPathElement))

        cf.CFURLCreateFromFileSystemRepresentation.argtypes = [c_void_p, ctypes.c_char_p, c_long, ctypes.c_bool]
        cf.CFURLCreateFromFileSystemRepresentation.restype = c_void_p
        ct.CTFontManagerCreateFontDescriptorsFromURL.argtypes = [c_void_p]
        ct.CTFontManagerCreateFontDescriptorsFromURL.restype = c_void_p
        cf.CFArrayGetValueAtIndex.argtypes = [c_void_p, c_long]
        cf.CFArrayGetValueAtIndex.restype = c_void_p
        ct.CTFontCreateWithFontDescriptor.argtypes = [c_void_p, c_double, c_void_p]
        ct.CTFontCreateWithFontDescriptor.restype = c_void_p
        cf.CFNumberCreate.argtypes = [c_void_p, c_long, c_void_p]
        cf.CFNumberCreate.restype = c_void_p
        cf.CFDictionaryCreate.argtypes = [
            c_void_p, ctypes.POINTER(c_void_p), ctypes.POINTER(c_void_p), c_long, c_void_p, c_void_p
        ]
        cf.CFDictionaryCreate.restype = c_void_p
        ct.CTFontDescriptorCreateCopyWithAttributes.argtypes = [c_void_p, c_void_p]
        ct.CTFontDescriptorCreateCopyWithAttributes.restype = c_void_p
        ct.CTFontGetGlyphsForCharacters.argtypes = [c_void_p, ctypes.POINTER(c_uint16), ctypes.POINTER(c_uint16), c_long]
        ct.CTFontGetGlyphsForCharacters.restype = ctypes.c_bool
        ct.CTFontCreatePathForGlyph.argtypes = [c_void_p, c_uint16, c_void_p]
        ct.CTFontCreatePathForGlyph.restype = c_void_p
        ct.CTFontGetAdvancesForGlyphs.argtypes = [
            c_void_p, c_int32, ctypes.POINTER(c_uint16), ctypes.POINTER(CGSize), c_long
        ]
        ct.CTFontGetAdvancesForGlyphs.restype = c_double
        cg.CGPathApply.argtypes = [c_void_p, c_void_p, self.APPLY_FUNC]
        cg.CGPathApply.restype = None
        cg.CGPathCreateCopyByNormalizing.argtypes = [c_void_p, ctypes.c_bool]
        cg.CGPathCreateCopyByNormalizing.restype = c_void_p

        kKeyCB = ctypes.addressof(c_void_p.in_dll(cf, "kCFTypeDictionaryKeyCallBacks"))
        kValCB = ctypes.addressof(c_void_p.in_dll(cf, "kCFTypeDictionaryValueCallBacks"))
        kVarAttr = c_void_p.in_dll(ct, "kCTFontVariationAttribute")

        def cf_i32(val):
            v = c_int32(val)
            return cf.CFNumberCreate(None, 3, ctypes.byref(v))

        def cf_f64(val):
            v = c_double(val)
            return cf.CFNumberCreate(None, 6, ctypes.byref(v))

        path_b = os.path.abspath(font_path).encode("utf-8")
        url = cf.CFURLCreateFromFileSystemRepresentation(None, path_b, len(path_b), False)
        desc0 = cf.CFArrayGetValueAtIndex(ct.CTFontManagerCreateFontDescriptorsFromURL(url), 0)
        var_dict = cf.CFDictionaryCreate(
            None,
            (c_void_p * 2)(cf_i32(0x77676874), cf_i32(0x77647468)),
            (c_void_p * 2)(cf_f64(wght), cf_f64(wdth)),
            2, kKeyCB, kValCB,
        )
        attr_dict = cf.CFDictionaryCreate(None, (c_void_p * 1)(kVarAttr), (c_void_p * 1)(var_dict), 1, kKeyCB, kValCB)
        self.ct_font = ct.CTFontCreateWithFontDescriptor(ct.CTFontDescriptorCreateCopyWithAttributes(desc0, attr_dict), 1.0, None)

    def get_glyph_contours(self, char, curve_steps=5):
        ch = (ctypes.c_uint16 * 1)(ord(char))
        gl = (ctypes.c_uint16 * 1)(0)
        self.ct.CTFontGetGlyphsForCharacters(self.ct_font, ch, gl, 1)
        adv_sz = (self.CGSize * 1)()
        adv = self.ct.CTFontGetAdvancesForGlyphs(self.ct_font, 0, gl, adv_sz, 1)
        cg_path = self.ct.CTFontCreatePathForGlyph(self.ct_font, gl[0], None)
        if not cg_path:
            return [], float(adv)
        norm_path = self.cg.CGPathCreateCopyByNormalizing(cg_path, False)
        if norm_path:
            cg_path = norm_path

        contours, cur, cur_pt = [], [], (0.0, 0.0)

        def _cb(_info, elem_ptr):
            nonlocal cur, cur_pt
            el = elem_ptr.contents
            et, pts = el.type, el.points
            if et == 0:
                if len(cur) >= 3:
                    contours.append(cur)
                cur_pt = (pts[0].x, pts[0].y)
                cur = [cur_pt]
            elif et == 1:
                p1 = (pts[0].x, pts[0].y)
                if math.hypot(p1[0] - cur_pt[0], p1[1] - cur_pt[1]) > 1e-5:
                    cur.append(p1)
                cur_pt = p1
            elif et == 2:
                p0, p1, p2 = cur_pt, (pts[0].x, pts[0].y), (pts[1].x, pts[1].y)
                for k in range(1, curve_steps + 1):
                    t = k / float(curve_steps)
                    mt = 1.0 - t
                    qx = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0]
                    qy = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1]
                    if math.hypot(qx - cur[-1][0], qy - cur[-1][1]) > 1e-5:
                        cur.append((qx, qy))
                cur_pt = p2
            elif et == 3:
                p0, p1, p2, p3 = cur_pt, (pts[0].x, pts[0].y), (pts[1].x, pts[1].y), (pts[2].x, pts[2].y)
                for k in range(1, curve_steps + 1):
                    t = k / float(curve_steps)
                    mt = 1.0 - t
                    cx = (mt ** 3) * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + (t ** 3) * p3[0]
                    cy = (mt ** 3) * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + (t ** 3) * p3[1]
                    if math.hypot(cx - cur[-1][0], cy - cur[-1][1]) > 1e-5:
                        cur.append((cx, cy))
                cur_pt = p3
            elif et == 4:
                if len(cur) >= 3:
                    if math.hypot(cur[-1][0] - cur[0][0], cur[-1][1] - cur[0][1]) < 1e-5:
                        cur.pop()
                    if len(cur) >= 3:
                        contours.append(cur)
                cur = []

        cb = self.APPLY_FUNC(_cb)
        self.cg.CGPathApply(cg_path, None, cb)
        if len(cur) >= 3:
            contours.append(cur)
        return contours, float(adv)


# ==============================================================================
# FLAT Z-UP EMBOSSED 3D RELIEF BUILDER (GROUNDED AT z=0, LEAN TRI COUNT!)
# ==============================================================================

def _contours_to_flat_emboss_mesh(name, contours_xy, extrude, bevel_depth, bevel_res, mat, col):
    """Convert 2D (x, y) closed contours into a crisp embossed 3D mesh lying flat on XY
    with top face pointing +Z (Y-up in glTF!), bottom grounded flush at z=0, and unseen
    underside cap & bottom bevel stripped for lean game-ready triangle counts!"""
    curve = bpy.data.curves.new(name=f"{name}_Curve", type="CURVE")
    curve.dimensions = "2D"
    curve.fill_mode = "BOTH"
    curve.extrude = extrude
    curve.bevel_depth = bevel_depth
    curve.bevel_resolution = bevel_res
    curve.offset = 0.0
    curve.resolution_u = 1

    for pts in contours_xy:
        sp = curve.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for i, (px, py) in enumerate(pts):
            sp.points[i].co = (px, py, 0.0, 1.0)
        sp.use_cyclic_u = True

    obj = bpy.data.objects.new(name, curve)
    link_obj(obj, col)
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    m_obj = bpy.context.view_layer.objects.active

    bm = bmesh.new()
    bm.from_mesh(m_obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0004)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Strip unseen underside cap AND lower bevel faces pointing downward (-Z) into the lily pad!
    bottom_faces = [f for f in bm.faces if f.normal.z < -0.25]
    if bottom_faces:
        bmesh.ops.delete(bm, geom=bottom_faces, context="FACES")

    # Ground bottom rim cleanly at z = 0.000!
    min_z = min(v.co.z for v in bm.verts)
    if abs(min_z) > 1e-6:
        bmesh.ops.translate(bm, verts=bm.verts, vec=(0.0, 0.0, -min_z))

    bm.to_mesh(m_obj.data)
    bm.free()
    m_obj.data.update()

    m_obj.data.name = name
    m_obj.data.materials.clear()
    m_obj.data.materials.append(mat)
    # Keep bevels & curved vertical walls silky smooth, while giving the flat top cap
    # exact planar (0, 0, 1) shading so there are ZERO diagonal triangulation streaks!
    mesh = m_obj.data
    for poly in mesh.polygons:
        poly.use_smooth = (poly.normal.z < 0.985)
    mesh.update()
    bpy.ops.object.select_all(action="DESELECT")
    return m_obj


def _rounded_play_triangle_contour(x_left, y_bot, width, height, corner_r=0.048, segs_corner=7):
    """Build a crisp, chunky softly-rounded right-pointing Play triangle matching the reference."""
    # Vertices in CCW order: bottom-left -> right-tip -> top-left
    raw = [
        Vector((x_left, y_bot)),
        Vector((x_left + width, y_bot + height * 0.5)),
        Vector((x_left, y_bot + height)),
    ]
    pts = []
    n = len(raw)
    for i in range(n):
        p_prev = raw[(i - 1) % n]
        p_cur = raw[i]
        p_next = raw[(i + 1) % n]

        v1 = (p_prev - p_cur).normalized()
        v2 = (p_next - p_cur).normalized()
        # Exact circular fillet tangent distance along each edge
        half_ang = 0.5 * math.acos(max(-1.0, min(1.0, v1.dot(v2))))
        tan_dist = corner_r / max(math.tan(half_ang), 1e-4)
        # Clamp fillet distance safely
        max_d = 0.42 * min((p_prev - p_cur).length, (p_next - p_cur).length)
        if tan_dist > max_d:
            tan_dist = max_d
            eff_r = tan_dist * math.tan(half_ang)
        else:
            eff_r = corner_r

        t1 = p_cur + v1 * tan_dist
        t2 = p_cur + v2 * tan_dist
        bis = (v1 + v2).normalized()
        center = p_cur + bis * (eff_r / max(math.sin(half_ang), 1e-4))

        a1 = math.atan2(t1.y - center.y, t1.x - center.x)
        a2 = math.atan2(t2.y - center.y, t2.x - center.x)
        # Shortest CCW sweep from t1 -> t2
        da = (a2 - a1) % (2.0 * math.pi)
        if da > math.pi:
            da -= 2.0 * math.pi

        for s in range(segs_corner + 1):
            a = a1 + da * (s / float(segs_corner))
            pts.append((center.x + eff_r * math.cos(a), center.y + eff_r * math.sin(a)))
    return pts


def build_play_label(mats, col, root):
    """Build separate `Play_Icon` (rounded triangle) and `Play_Text` ('Play') centered cleanly
    around origin (0, 0, 0), lying flat on the XY plane (bottom at z=0, top facing +Z)."""
    extractor = _CoreTextFontExtractor(FONT_FREDOKA, wght=700.0, wdth=98.0)
    text = "Play"
    size = 0.500
    extrude = 0.022
    bevel_depth = 0.011
    bevel_res = 2

    glyph_data = [extractor.get_glyph_contours(ch, curve_steps=4) for ch in text]
    # Clean letter spacing so chunky bevels never kiss/overlap (matches reference!)
    advances = [adv * size * 1.035 for _, adv in glyph_data]

    # Measure exact glyph bounds (cap height of 'P'/'l' and full X span of 'Play')
    all_raw_x, cap_y = [], []
    cx = 0.0
    for idx, ((contours, _), adv) in enumerate(zip(glyph_data, advances)):
        for poly in contours:
            for px, py in poly:
                all_raw_x.append(cx + px * size)
                if idx in (0, 1):  # 'P' and 'l' for exact baseline & cap height!
                    cap_y.append(py * size)
        cx += adv

    text_x_min, text_x_max = min(all_raw_x), max(all_raw_x)
    text_w = text_x_max - text_x_min
    cap_y_min, cap_y_max = min(cap_y), max(cap_y)
    cap_h = cap_y_max - cap_y_min

    # Build rounded play triangle first, then normalize its ACTUAL rounded bbox height
    # to match cap_h exactly (so rounded top/bottom corners sit dead-level with 'P' and 'l'!)
    raw_tri = _rounded_play_triangle_contour(
        x_left=0.0, y_bot=0.0, width=0.90, height=1.0, corner_r=0.145, segs_corner=7,
    )
    r_xs = [p[0] for p in raw_tri]
    r_ys = [p[1] for p in raw_tri]
    r_min_x, r_max_x = min(r_xs), max(r_xs)
    r_min_y, r_max_y = min(r_ys), max(r_ys)
    tri_scale = (cap_h * 0.98) / max(r_max_y - r_min_y, 1e-4)
    tri_w = (r_max_x - r_min_x) * tri_scale
    tri_h = (r_max_y - r_min_y) * tri_scale

    gap = cap_h * 0.29
    total_w = tri_w + gap + text_w

    # Center horizontally around X=0, and center cap-height vertically around Y=0 (leaving 'y' descender natural!)
    x_tri_left = -total_w * 0.5
    x_text_offset = x_tri_left + tri_w + gap - text_x_min
    y_baseline = -0.5 * (cap_y_min + cap_y_max)
    y_tri_bot = y_baseline + cap_y_min + 0.01 * cap_h

    # --- 1. Build Play_Icon ---
    tri_pts = [
        (x_tri_left + (px - r_min_x) * tri_scale, y_tri_bot + (py - r_min_y) * tri_scale)
        for (px, py) in raw_tri
    ]
    icon_obj = _contours_to_flat_emboss_mesh(
        "Play_Icon", [tri_pts], extrude, bevel_depth, bevel_res, mats["play_icon"], col,
    )
    # Set clean local origin at icon bottom-center
    ixs = [v.co.x for v in icon_obj.data.vertices]
    iys = [v.co.y for v in icon_obj.data.vertices]
    icon_orig = Vector((0.5 * (min(ixs) + max(ixs)), 0.5 * (min(iys) + max(iys)), 0.0))
    icon_obj.data.transform(Matrix.Translation(-icon_orig))
    icon_obj.data.update()
    icon_obj.location = icon_orig
    icon_obj.parent = root

    # --- 2. Build Play_Text ('Play') ---
    text_contours = []
    cursor_x = x_text_offset
    for (contours, _), adv in zip(glyph_data, advances):
        for poly in contours:
            min_d = 0.026
            pts = []
            for p in poly:
                if not pts or math.hypot(p[0] - pts[-1][0], p[1] - pts[-1][1]) >= min_d:
                    pts.append(p)
            if len(pts) > 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < min_d:
                pts.pop()
            if len(pts) < 3:
                pts = poly
            text_contours.append([(cursor_x + px * size, y_baseline + py * size) for (px, py) in pts])
        cursor_x += adv

    text_obj = _contours_to_flat_emboss_mesh(
        "Play_Text", text_contours, extrude, bevel_depth, bevel_res, mats["play_text"], col,
    )
    txs = [v.co.x for v in text_obj.data.vertices]
    tys = [v.co.y for v in text_obj.data.vertices]
    text_orig = Vector((0.5 * (min(txs) + max(txs)), 0.5 * (min(tys) + max(tys)), 0.0))
    text_obj.data.transform(Matrix.Translation(-text_orig))
    text_obj.data.update()
    text_obj.location = text_orig
    text_obj.parent = root

    return icon_obj, text_obj


# ==============================================================================
# STUDIO LIGHTING, MOCK LILY-PAD BACKDROP (PREVIEW ONLY) & 4-ANGLE RENDER
# ==============================================================================

def setup_studio_scene(col_studio):
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = 1200
    sc.render.resolution_y = 900
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    try:
        sc.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    sc.view_settings.exposure = 0.08

    world = bpy.data.worlds.new("PlayLabelStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    w_bg.inputs["Color"].default_value = hex_rgba("#123942")
    w_bg.inputs["Strength"].default_value = 0.65

    # Preview-only sunlit lily-green studio stage disc (NOT exported in GLB!) so the deep green
    # Play icon & text contrast reads just like on the center lily pad!
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=48, radius1=1.18, radius2=1.18, depth=0.06)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0.0, -0.02, -0.031))
    m_pad = bpy.data.meshes.new("Studio_MockPad")
    bm.to_mesh(m_pad)
    bm.free()
    pad = bpy.data.objects.new("Studio_MockPad", m_pad)
    link_obj(pad, col_studio)
    assign_material(pad, make_mat("Mat_Studio_MockPad", "#A2E21C", roughness=0.46, coat=0.10, specular=0.30))
    set_smooth(pad)

    # Dark pond backdrop plane beneath the mock pad
    bm2 = bmesh.new()
    bmesh.ops.create_grid(bm2, x_segments=1, y_segments=1, size=14.0)
    m_floor = bpy.data.meshes.new("Studio_Pond")
    bm2.to_mesh(m_floor)
    bm2.free()
    floor = bpy.data.objects.new("Studio_Pond", m_floor)
    floor.location = Vector((0.0, 0.0, -0.065))
    link_obj(floor, col_studio)
    assign_material(floor, make_mat("Mat_Studio_Pond", "#0F2E37", roughness=0.55, coat=0.0, specular=0.25))

    def add_area(name, loc, rot_deg, energy, size, color_hex):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = hex_rgba(color_hex)[:3]
        lo = bpy.data.objects.new(name, ld)
        lo.location = Vector(loc)
        lo.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
        link_obj(lo, col_studio)
        return lo

    add_area("Key_Light",    (-1.6, -2.0, 2.8), (38, 0, -28), energy=260, size=2.4, color_hex="#FFF5DF")
    add_area("Fill_Light",   ( 2.2, -1.6, 1.9), (48, 0,  42), energy=130, size=2.6, color_hex="#D2F4FF")
    add_area("Rim_Light",    ( 0.0,  2.2, 2.0), (-132, 0, 0), energy=180, size=2.2, color_hex="#FFF2B8")

    cam_data = bpy.data.cameras.new("Preview_Camera")
    cam_data.lens = 50
    cam = bpy.data.objects.new("Preview_Camera", cam_data)
    link_obj(cam, col_studio)
    sc.camera = cam
    return cam


def aim_camera(cam, loc, target):
    cam.location = Vector(loc)
    direction = Vector(target) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_preview_grid(cam, out_path):
    """Render 4 diagnostic views: Menu-Angle Hero, Top-Down Orthographic-ish, 3/4 Right-Front
    Bevel Close-Up, and Low Glancing 3D Relief Angle."""
    sc = bpy.context.scene
    sc.render.resolution_x = 760
    sc.render.resolution_y = 540
    sc.render.image_settings.file_format = "PNG"

    views = [
        ("menu_hero", ( 0.00, -1.75, 1.45), Vector(( 0.00, -0.02, 0.02))),
        ("top_down",  ( 0.00, -0.18, 2.25), Vector(( 0.00, -0.02, 0.02))),
        ("right_cu",  ( 1.15, -1.15, 0.72), Vector(( 0.04, -0.02, 0.02))),
        ("low_3d",    (-0.95, -1.35, 0.42), Vector((-0.06, -0.02, 0.03))),
    ]

    tmp_paths = []
    for tag, cloc, ctgt in views:
        aim_camera(cam, cloc, ctgt)
        bpy.context.view_layer.update()
        p = os.path.join(ART_DIR, f"_tmp_play_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    aim_camera(cam, (0.00, -1.75, 1.45), Vector((0.00, -0.02, 0.02)))
    bpy.context.view_layer.update()

    imgs = []
    for p in tmp_paths:
        im = bpy.data.images.load(p)
        w, h = im.size
        arr = np.empty(w * h * 4, dtype=np.float32)
        im.pixels.foreach_get(arr)
        imgs.append(arr.reshape((h, w, 4)))
        bpy.data.images.remove(im)
        try:
            os.remove(p)
        except OSError:
            pass

    h, w, _ = imgs[0].shape
    grid = np.zeros((h * 2, w * 2, 4), dtype=np.float32)
    grid[h:2*h, 0:w] = imgs[0]
    grid[h:2*h, w:2*w] = imgs[1]
    grid[0:h, 0:w] = imgs[2]
    grid[0:h, w:2*w] = imgs[3]

    out_img = bpy.data.images.new("PlayLabelPreviewGrid", width=w * 2, height=h * 2, alpha=False)
    out_img.pixels.foreach_set(grid.ravel())
    out_img.filepath_raw = out_path
    out_img.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(out_img)


# ==============================================================================
# MAIN BUILD
# ==============================================================================

def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    col_kit = ensure_collection("PlayLabel")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("PlayLabel", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_kit)

    # Clean solid PBR materials (no base texture) — default deep forest green matching reference,
    # and 100% cleanly recolorable via `material.color.set(...)` in Three.js!
    mats = {
        "play_icon": make_mat("Mat_Play_Icon", "#1E4A07", roughness=0.34, coat=0.14, specular=0.38),
        "play_text": make_mat("Mat_Play_Text", "#1E4A07", roughness=0.34, coat=0.14, specular=0.38),
    }

    build_play_label(mats, col_kit, root)

    cam = setup_studio_scene(col_studio)

    preview_path = os.path.join(ART_DIR, "play-label-preview.png")
    render_preview_grid(cam, preview_path)

    blend_path = os.path.join(ART_DIR, "play-label.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export clean game-ready glTF (.glb) — ONLY PlayLabel collection (no studio mock pad!)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_kit.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "play-label.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )

    print("BUILD COMPLETE:")
    print("  BLEND:  ", blend_path)
    print("  GLB:    ", glb_path)
    print("  PREVIEW:", preview_path)
    bpy.context.view_layer.update()
    total_tris = 0
    for o in col_kit.objects:
        verts = len(o.data.vertices) if o.type == "MESH" else 0
        tris = sum(max(0, len(p.vertices) - 2) for p in o.data.polygons) if o.type == "MESH" else 0
        total_tris += tris
        mats_n = [m.name for m in o.data.materials] if o.type == "MESH" else []
        if o.type == "MESH":
            ws = [o.matrix_world @ v.co for v in o.data.vertices]
            bb = f"x=[{min(p.x for p in ws):.3f},{max(p.x for p in ws):.3f}] y=[{min(p.y for p in ws):.3f},{max(p.y for p in ws):.3f}] z=[{min(p.z for p in ws):.3f},{max(p.z for p in ws):.3f}]"
        else:
            bb = ""
        print(f"  - {o.name:16s} loc={tuple(round(v, 3) for v in o.location)} verts={verts:5d} tris={tris:5d} {bb} mats={mats_n}")
    print(f"  TOTAL TRIS: {total_tris}")


if __name__ == "__main__":
    main()
