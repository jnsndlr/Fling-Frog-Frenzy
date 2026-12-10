"""Build the stylized 3D 'Fling Frog Frenzy' wooden pond slot machine in Blender.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build-slot-machine.py

Outputs:
  art/slot-machine.blend       (clean editable scene, packed wheel textures)
  art/slot-machine.glb         (game-ready glTF with separate animatable wheels & lever)
  art/slot-machine-preview.png (4-panel multi-angle & animation proof render)
"""

import bpy
import bmesh
import json
import math
import os
import numpy as np
from mathutils import Vector, Matrix, Euler

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT_DIR, "art")
FONT_ARIAL_ROUNDED = "/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf"
FONT_SUPER_FROG = os.path.join(ROOT_DIR, "public", "fonts", "super-frog.ttf")


# ==============================================================================
# UTILITIES
# ==============================================================================

def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h, alpha=1.0):
    h = h.lstrip("#")
    r = srgb_to_lin(int(h[0:2], 16) / 255.0)
    g = srgb_to_lin(int(h[2:4], 16) / 255.0)
    b = srgb_to_lin(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def hex_srgb(h):
    h = h.lstrip("#")
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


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


def add_bevel(obj, bevel_width=0.012, segments=2):
    if bevel_width > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_width
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(32)
        mod.harden_normals = False
    set_smooth(obj)


def apply_modifiers(obj):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    for mod in list(obj.modifiers):
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception:
            pass
    obj.select_set(False)


def join_objects(objs, name, col, parent=None, origin=None):
    """Bake world transforms, join mesh objects cleanly preserving materials, and set exact origin."""
    if not objs:
        return None
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        apply_modifiers(o)
        # Bake world transform directly into mesh vertices so no sub-object rotation/scale leaks into joined mesh
        mw = o.matrix_world.copy()
        if mw != Matrix.Identity(4):
            o.data.transform(mw)
            o.matrix_world = Matrix.Identity(4)
            o.data.update()
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = name
    res.data.name = name
    link_obj(res, col)
    if origin is not None:
        orig = Vector(origin)
        res.data.transform(Matrix.Translation(-orig))
        res.data.update()
        res.location = orig
    if parent is not None:
        res.parent = parent
    set_smooth(res)
    bpy.ops.object.select_all(action="DESELECT")
    return res


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


# ==============================================================================
# MATERIALS
# ==============================================================================

def make_principled_mat(
    name,
    color_hex,
    roughness=0.45,
    metallic=0.0,
    coat=0.0,
    coat_roughness=0.1,
    specular=0.5,
    wood_grain=False,
    color_hex2=None,
    grain_scale=6.0,
    bump_strength=0.08,
    vertical_gradient=None,
):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")

    c1 = hex_rgba(color_hex)
    bsdf.inputs["Base Color"].default_value = c1
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness

    if wood_grain and color_hex2:
        tex_coord = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (grain_scale * 0.35, grain_scale * 0.35, grain_scale * 1.9)
        wave = nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "Z"
        wave.inputs["Scale"].default_value = 3.4
        wave.inputs["Distortion"].default_value = 5.8
        wave.inputs["Detail"].default_value = 3.0
        wave.inputs["Detail Scale"].default_value = 1.6

        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 14.0
        noise.inputs["Detail"].default_value = 4.0

        mix_fac = nodes.new("ShaderNodeMix")
        mix_fac.data_type = "FLOAT"
        mix_fac.inputs["Factor"].default_value = 0.25

        mix_col = nodes.new("ShaderNodeMix")
        mix_col.data_type = "RGBA"
        mix_col.inputs["A"].default_value = c1
        mix_col.inputs["B"].default_value = hex_rgba(color_hex2)

        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.014

        links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])
        links.new(mapping.outputs["Vector"], wave.inputs["Vector"])
        links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
        links.new(wave.outputs["Fac"], mix_fac.inputs["A"])
        links.new(noise.outputs["Fac"], mix_fac.inputs["B"])
        links.new(mix_fac.outputs["Result"], mix_col.inputs["Factor"])
        links.new(mix_col.outputs["Result"], bsdf.inputs["Base Color"])
        links.new(mix_fac.outputs["Result"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    elif vertical_gradient:
        bot_hex, top_hex, z0, z1 = vertical_gradient
        tex_coord = nodes.new("ShaderNodeTexCoord")
        sep = nodes.new("ShaderNodeSeparateXYZ")
        map_r = nodes.new("ShaderNodeMapRange")
        map_r.clamp = True
        map_r.inputs["From Min"].default_value = z0
        map_r.inputs["From Max"].default_value = z1
        mix_col = nodes.new("ShaderNodeMix")
        mix_col.data_type = "RGBA"
        mix_col.inputs["A"].default_value = hex_rgba(bot_hex)
        mix_col.inputs["B"].default_value = hex_rgba(top_hex)

        links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])
        links.new(sep.outputs["Z"], map_r.inputs["Value"])
        links.new(map_r.outputs["Result"], mix_col.inputs["Factor"])
        links.new(mix_col.outputs["Result"], bsdf.inputs["Base Color"])

    return mat


def create_materials():
    m = {}
    # Deep, cozy, warm storybook wood palette matching the reference!
    m["wood_main"] = make_principled_mat(
        "Mat_Wood_Main", "#8E481D", roughness=0.44, wood_grain=True, color_hex2="#602C0E", grain_scale=4.5, bump_strength=0.09
    )
    m["wood_light"] = make_principled_mat(
        "Mat_Wood_Light", "#B3632B", roughness=0.40, wood_grain=True, color_hex2="#834219", grain_scale=5.0, bump_strength=0.07
    )
    m["wood_dark"] = make_principled_mat(
        "Mat_Wood_Dark", "#4A210D", roughness=0.50, wood_grain=True, color_hex2="#2E1206", grain_scale=5.5, bump_strength=0.08
    )
    m["cavity_dark"] = make_principled_mat("Mat_Cavity_Dark", "#160F0A", roughness=0.88)

    m["bezel_teal"] = make_principled_mat(
        "Mat_Bezel_Teal", "#2E6A7D", roughness=0.32, metallic=0.30, coat=0.22
    )
    m["bezel_gold"] = make_principled_mat(
        "Mat_Bezel_Gold", "#E89B18", roughness=0.25, metallic=0.60, coat=0.28
    )
    m["pointer_orange"] = make_principled_mat(
        "Mat_Pointer_Orange", "#FFAA14", roughness=0.22, metallic=0.18, coat=0.40
    )
    m["metal_pewter"] = make_principled_mat(
        "Mat_Metal_Pewter", "#5F6474", roughness=0.32, metallic=0.72
    )
    m["metal_dark"] = make_principled_mat(
        "Mat_Metal_Dark", "#333742", roughness=0.40, metallic=0.75
    )
    m["lever_metal"] = make_principled_mat(
        "Mat_Lever_Metal", "#C6CEDB", roughness=0.18, metallic=0.92, coat=0.35, coat_roughness=0.08
    )
    m["lever_knob"] = make_principled_mat(
        "Mat_Lever_Knob", "#DB241B", roughness=0.12, metallic=0.04, coat=0.90, coat_roughness=0.05
    )

    # Vintage arcade marquee bulb socket (antique brass) & glass globe (emissive-ready for code!)
    m["bulb_socket"] = make_principled_mat(
        "Mat_Bulb_Socket", "#9A7028", roughness=0.30, metallic=0.78, coat=0.20
    )
    bulb_mat = make_principled_mat(
        "Mat_Bulb_Glass", "#FFF4D8", roughness=0.16, metallic=0.0, coat=0.85, coat_roughness=0.05
    )
    bsdf_b = next(n for n in bulb_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    if "Emission Color" in bsdf_b.inputs:
        bsdf_b.inputs["Emission Color"].default_value = hex_rgba("#FFD25A")
        bsdf_b.inputs["Emission Strength"].default_value = 0.35
    m["bulb_glass"] = bulb_mat

    m["text_green"] = make_principled_mat(
        "Mat_Text_Green", "#9FE020", roughness=0.26, coat=0.28,
        vertical_gradient=("#6EC214", "#E2F742", 0.0, 1.0)
    )
    m["text_cream"] = make_principled_mat(
        "Mat_Text_Cream", "#FFEBA4", roughness=0.28, coat=0.22,
        vertical_gradient=("#ECC268", "#FFF9DA", 0.0, 1.0)
    )
    m["text_outline"] = make_principled_mat(
        "Mat_Text_Outline", "#2E1508", roughness=0.52
    )

    m["lily_green"] = make_principled_mat(
        "Mat_Lily_Green", "#70AF22", roughness=0.36, coat=0.18
    )
    return m


# ==============================================================================
# PROCEDURAL WHEEL STRIP TEXTURE GENERATOR (9 SLOTS PER WHEEL -> SLOT 4 AT V=0.5)
# ==============================================================================

def draw_circle(img, cx, cy, r, col, outline=None, outline_w=3.0):
    h, w, _ = img.shape
    x0 = max(0, int(cx - r - outline_w - 2))
    x1 = min(w, int(cx + r + outline_w + 3))
    y0 = max(0, int(cy - r - outline_w - 2))
    y1 = min(h, int(cy + r + outline_w + 3))
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1]
    d = np.hypot(xx - cx, yy - cy)
    if outline is not None:
        a = np.clip((r + outline_w - d) * 0.8 + 0.5, 0.0, 1.0)[..., None]
        img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.array(outline) * a
    a = np.clip((r - d) * 0.8 + 0.5, 0.0, 1.0)[..., None]
    img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.array(col) * a


def draw_ellipse(img, cx, cy, rx, ry, col, angle=0.0, outline=None, outline_w=3.0):
    h, w, _ = img.shape
    rmax = max(rx, ry) + outline_w + 3
    x0 = max(0, int(cx - rmax))
    x1 = min(w, int(cx + rmax + 1))
    y0 = max(0, int(cy - rmax))
    y1 = min(h, int(cy + rmax + 1))
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1]
    dx = xx - cx
    dy = yy - cy
    ca, sa = math.cos(angle), math.sin(angle)
    ux = dx * ca + dy * sa
    uy = -dx * sa + dy * ca
    q = np.hypot(ux / max(rx, 1e-3), uy / max(ry, 1e-3))
    scale = (rx + ry) * 0.5
    dist = (q - 1.0) * scale
    if outline is not None:
        a = np.clip((outline_w - dist) * 0.8 + 0.5, 0.0, 1.0)[..., None]
        img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.array(outline) * a
    a = np.clip((-dist) * 0.8 + 0.5, 0.0, 1.0)[..., None]
    img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.array(col) * a


def draw_segment(img, x0, y0, x1, y1, radius, col):
    h, w, _ = img.shape
    pad = int(radius + 3)
    bx0 = max(0, int(min(x0, x1)) - pad)
    bx1 = min(w, int(max(x0, x1)) + pad + 1)
    by0 = max(0, int(min(y0, y1)) - pad)
    by1 = min(h, int(max(y0, y1)) + pad + 1)
    if bx0 >= bx1 or by0 >= by1:
        return
    yy, xx = np.mgrid[by0:by1, bx0:bx1]
    vx, vy = x1 - x0, y1 - y0
    l2 = vx * vx + vy * vy + 1e-6
    t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / l2, 0.0, 1.0)
    px = x0 + t * vx
    py = y0 + t * vy
    d = np.hypot(xx - px, yy - py)
    a = np.clip((radius - d) * 0.8 + 0.5, 0.0, 1.0)[..., None]
    img[by0:by1, bx0:bx1] = img[by0:by1, bx0:bx1] * (1 - a) + np.array(col) * a


def draw_star(img, cx, cy, r_outer, r_inner, points, col, outline=None, outline_w=5.0):
    h, w, _ = img.shape
    pad = int(r_outer + outline_w + 4)
    x0, x1 = max(0, int(cx - pad)), min(w, int(cx + pad + 1))
    y0, y1 = max(0, int(cy - pad)), min(h, int(cy + pad + 1))
    yy, xx = np.mgrid[y0:y1, x0:x1]
    dx = xx - cx
    dy = yy - cy
    r = np.hypot(dx, dy)
    ang = np.arctan2(dy, dx) - math.pi / 2.0
    sector = 2.0 * math.pi / points
    a_mod = np.abs(((ang + sector * 0.5) % sector) - sector * 0.5) / (sector * 0.5)
    r_bound = r_outer * (1.0 - a_mod) + r_inner * a_mod
    dist = r - r_bound
    if outline is not None:
        a = np.clip((outline_w - dist) * 0.7 + 0.5, 0.0, 1.0)[..., None]
        img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.array(outline) * a
    a = np.clip((-dist) * 0.7 + 0.5, 0.0, 1.0)[..., None]
    img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + np.array(col) * a


def draw_symbol(img, sym_name, cx, cy, s=1.0):
    """Draw a bold stylized pond symbol centered at (cx, cy) in image coords (+Y is UP)."""
    dark = hex_srgb("#331C0E")
    if sym_name == "frog":
        orange = hex_srgb("#FA9A14")
        for side in (-1, 1):
            draw_segment(img, cx + side * 124 * s, cy + 20 * s, cx + side * 156 * s, cy + 38 * s, 7 * s, orange)
            draw_segment(img, cx + side * 130 * s, cy - 8 * s, cx + side * 156 * s, cy - 12 * s, 6 * s, orange)
        draw_ellipse(img, cx, cy - 8 * s, 114 * s, 72 * s, hex_srgb("#75C21E"), outline=dark, outline_w=8 * s)
        draw_ellipse(img, cx, cy - 42 * s, 76 * s, 30 * s, hex_srgb("#DCE78E"))
        for side in (-1, 1):
            ex, ey = cx + side * 54 * s, cy + 48 * s
            draw_circle(img, ex, ey, 35 * s, hex_srgb("#75C21E"), outline=dark, outline_w=7 * s)
            draw_circle(img, ex, ey + 2 * s, 22 * s, hex_srgb("#1E120A"), outline=hex_srgb("#EEF5B8"), outline_w=4.5 * s)
            draw_circle(img, ex - 6 * s, ey + 9 * s, 7 * s, (1.0, 1.0, 1.0))
        draw_ellipse(img, cx, cy - 12 * s, 68 * s, 36 * s, hex_srgb("#681410"), outline=dark, outline_w=6 * s)
        draw_ellipse(img, cx, cy - 28 * s, 46 * s, 20 * s, hex_srgb("#F05242"))
        draw_ellipse(img, cx, cy + 16 * s, 78 * s, 22 * s, hex_srgb("#75C21E"))

    elif sym_name == "lotus":
        for ang, dx, dy, rx, ry, c in [
            (-0.75, -78, -6, 52, 24, "#C23D6D"),
            (0.75, 78, -6, 52, 24, "#C23D6D"),
            (-0.38, -50, 18, 48, 26, "#E35E8D"),
            (0.38, 50, 18, 48, 26, "#E35E8D"),
            (0.0, 0, 28, 30, 56, "#FA92B6"),
            (-0.24, -26, -10, 38, 24, "#F279A2"),
            (0.24, 26, -10, 38, 24, "#F279A2"),
        ]:
            draw_ellipse(img, cx + dx * s, cy + dy * s, rx * s, ry * s, hex_srgb(c), angle=ang, outline=dark, outline_w=6 * s)
        draw_ellipse(img, cx, cy - 18 * s, 58 * s, 20 * s, hex_srgb("#C43E6C"), outline=dark, outline_w=6 * s)
        draw_circle(img, cx, cy + 2 * s, 18 * s, hex_srgb("#FFD238"))

    elif sym_name == "clover":
        leaf_c = hex_srgb("#5CAA1C")
        leaf_hi = hex_srgb("#79C92A")
        for dx, dy in [(-44, 34), (44, 34), (-44, -32), (44, -32)]:
            draw_circle(img, cx + dx * s, cy + dy * s, 48 * s, leaf_c, outline=dark, outline_w=7 * s)
        for dx, dy in [(-40, 36), (40, 36), (-40, -28), (40, -28)]:
            draw_circle(img, cx + dx * s, cy + dy * s, 34 * s, leaf_hi)
        draw_circle(img, cx, cy + 2 * s, 22 * s, leaf_c)
        for dx, dy in [(-45, 35), (45, 35), (-45, -32), (45, -32)]:
            draw_segment(img, cx, cy + 2 * s, cx + dx * s * 0.75, cy + dy * s * 0.75, 4.0 * s, hex_srgb("#336010"))

    elif sym_name == "dragonfly":
        wing_c = hex_srgb("#88CEF8")
        body_c = hex_srgb("#2272B2")
        for ang, dx, dy in [(-0.22, -68, 22), (0.22, 68, 22), (0.25, -58, -10), (-0.25, 58, -10)]:
            draw_ellipse(img, cx + dx * s, cy + dy * s, 60 * s, 18 * s, wing_c, angle=ang, outline=dark, outline_w=6 * s)
        draw_segment(img, cx, cy + 18 * s, cx + 24 * s, cy - 72 * s, 12 * s, dark)
        draw_segment(img, cx, cy + 18 * s, cx + 24 * s, cy - 72 * s, 7.5 * s, body_c)
        draw_circle(img, cx - 2 * s, cy + 26 * s, 18 * s, body_c, outline=dark, outline_w=6 * s)

    elif sym_name == "fish":
        draw_ellipse(img, cx + 80 * s, cy + 16 * s, 30 * s, 16 * s, hex_srgb("#4EAFA8"), angle=-0.5, outline=dark, outline_w=6 * s)
        draw_ellipse(img, cx + 80 * s, cy - 16 * s, 30 * s, 16 * s, hex_srgb("#4EAFA8"), angle=0.5, outline=dark, outline_w=6 * s)
        draw_ellipse(img, cx + 8 * s, cy + 46 * s, 34 * s, 15 * s, hex_srgb("#3F94A2"), angle=0.25, outline=dark, outline_w=6 * s)
        draw_ellipse(img, cx - 10 * s, cy, 86 * s, 46 * s, hex_srgb("#5ABEC4"), outline=dark, outline_w=7 * s)
        draw_ellipse(img, cx - 12 * s, cy - 14 * s, 64 * s, 24 * s, hex_srgb("#BEE892"))
        draw_circle(img, cx - 56 * s, cy + 8 * s, 14 * s, (1, 1, 1), outline=dark, outline_w=4.5 * s)
        draw_circle(img, cx - 58 * s, cy + 8 * s, 6.5 * s, dark)

    elif sym_name == "star":
        draw_star(img, cx, cy - 4 * s, 96 * s, 48 * s, 5, hex_srgb("#FFC41C"), outline=hex_srgb("#944E0A"), outline_w=10 * s)
        draw_star(img, cx, cy - 4 * s, 66 * s, 32 * s, 5, hex_srgb("#FFEB66"))

    elif sym_name == "beetle":
        for side in (-1, 1):
            for ly, dy in [(28, 44), (0, 2), (-28, -44)]:
                draw_segment(img, cx + side * 46 * s, cy + ly * s, cx + side * 92 * s, cy + dy * s, 7 * s, dark)
        for side in (-1, 1):
            draw_segment(img, cx + side * 14 * s, cy + 54 * s, cx + side * 36 * s, cy + 80 * s, 5.5 * s, dark)
        draw_ellipse(img, cx, cy - 4 * s, 62 * s, 58 * s, hex_srgb("#883C9C"), outline=dark, outline_w=8 * s)
        draw_ellipse(img, cx - 15 * s, cy + 12 * s, 26 * s, 28 * s, hex_srgb("#B464CA"))
        draw_segment(img, cx, cy + 50 * s, cx, cy - 60 * s, 5 * s, dark)


def build_wheel_strip_image(name, symbols):
    """Create a 512x2304 packed RGBA strip image (9 vertical symbol slots, V=0..1, slot 4 centered at V=0.50)."""
    W, H = 512, 2304  # 9 * 256 px per slot!
    img = np.zeros((H, W, 3), dtype=np.float32)

    # Warm cream/parchment drum background with gentle barrel edge vignette
    x_norm = np.linspace(-1.0, 1.0, W, dtype=np.float32)[None, :, None]
    edge_shade = 1.0 - 0.16 * (x_norm ** 4)
    base_col = np.array(hex_srgb("#F8E4BE"), dtype=np.float32)[None, None, :]
    img[:] = base_col * edge_shade

    n = len(symbols)
    slot_h = H / n
    for i, sym in enumerate(symbols):
        cy = (i + 0.5) * slot_h
        draw_symbol(img, sym, W * 0.5, cy, s=1.08)

    rgba = np.ones((H, W, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(img, 0.0, 1.0)

    bimg = bpy.data.images.new(name, width=W, height=H, alpha=False, float_buffer=False)
    bimg.pixels.foreach_set(rgba.ravel())
    bimg.pack()
    return bimg


def make_wheel_material(name, img, face_count=9, slots_per_rev=9, center_index=0):
    """Create a wheel material mapped with uniform tile scale (slots_per_rev / face_count).

    Centers tile `center_index` (0 = top tile of PNG) at V_mesh = 0.50 (front payline at rotation.x = 0).
    """
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.34
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.10

    tex_coord = nodes.new("ShaderNodeTexCoord")
    mapping = nodes.new("ShaderNodeMapping")
    mapping.vector_type = "POINT"
    scale_y = float(slots_per_rev) / float(face_count)
    # In Blender UV space (V=0 bottom, V=1 top), tile `center_index` from top of PNG sits at:
    #   V_target = 1.0 - (center_index + 0.5) / face_count
    # Solve 0.50 * scale_y + loc_y = V_target:
    loc_y = (1.0 - (center_index + 0.5) / float(face_count)) - 0.50 * scale_y
    mapping.inputs["Scale"].default_value = (1.0, scale_y, 1.0)
    mapping.inputs["Location"].default_value = (0.0, loc_y, 0.0)

    tex = nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "REPEAT"

    links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])
    links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


# ==============================================================================
# GEOMETRY PRIMITIVE HELPERS
# ==============================================================================

def make_rounded_rect_loop(w, h, r, segs=6):
    r = min(r, w * 0.49, h * 0.49)
    hw, hh = w * 0.5, h * 0.5
    corners = [
        (hw - r, hh - r, 0.0, math.pi * 0.5),
        (-hw + r, hh - r, math.pi * 0.5, math.pi),
        (-hw + r, -hh + r, math.pi, math.pi * 1.5),
        (hw - r, -hh + r, math.pi * 1.5, math.pi * 2.0),
    ]
    pts = []
    for cx, cy, a0, a1 in corners:
        for i in range(segs + 1):
            a = a0 + (a1 - a0) * (i / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def create_extruded_profile(name, pts_2d, y0, y1, z_center=0.0, x_center=0.0, mat=None, col=None, bevel=0.015, bevel_segs=3):
    bm = bmesh.new()
    front_verts = [bm.verts.new((x_center + x, y0, z_center + z)) for x, z in pts_2d]
    back_verts = [bm.verts.new((x_center + x, y1, z_center + z)) for x, z in pts_2d]
    n = len(pts_2d)
    bm.faces.new(front_verts[::-1])
    bm.faces.new(back_verts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front_verts[i], front_verts[j], back_verts[j], back_verts[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    if bevel > 0:
        add_bevel(obj, bevel_width=bevel, segments=bevel_segs)
    else:
        set_smooth(obj)
    return obj


def create_hollow_frame(name, outer_pts, inner_pts, y0, y1, z_center=0.0, x_center=0.0, mat=None, col=None, bevel=0.015, bevel_segs=3):
    assert len(outer_pts) == len(inner_pts)
    n = len(outer_pts)
    bm = bmesh.new()
    of = [bm.verts.new((x_center + x, y0, z_center + z)) for x, z in outer_pts]
    ob = [bm.verts.new((x_center + x, y1, z_center + z)) for x, z in outer_pts]
    inf = [bm.verts.new((x_center + x, y0, z_center + z)) for x, z in inner_pts]
    inb = [bm.verts.new((x_center + x, y1, z_center + z)) for x, z in inner_pts]

    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((of[i], inf[i], inf[j], of[j]))
        bm.faces.new((ob[i], ob[j], inb[j], inb[i]))
        bm.faces.new((of[i], of[j], ob[j], ob[i]))
        bm.faces.new((inf[i], inb[i], inb[j], inf[j]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    if bevel > 0:
        add_bevel(obj, bevel_width=bevel, segments=bevel_segs)
    else:
        set_smooth(obj)
    return obj


def create_rivet(name, loc, radius=0.026, depth=0.024, mat=None, col=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=radius)
    for v in bm.verts:
        if v.co.y > 0:
            v.co.y *= 0.25
        else:
            v.co.y *= (depth / max(radius, 1e-4))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def create_ellipsoid(name, loc, radii, rot=(0, 0, 0), mat=None, col=None, u_seg=28, v_seg=18):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_seg, v_segments=v_seg, radius=1.0)
    rx, ry, rz = radii
    for v in bm.verts:
        v.co.x *= rx
        v.co.y *= ry
        v.co.z *= rz
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot, "XYZ")
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def create_curved_blade(name, base_loc, height=0.65, width=0.085, bend_x=-0.12, bend_y=-0.05, twist=0.0, mat=None, col=None):
    segs = 10
    bm = bmesh.new()
    rings = []
    for i in range(segs + 1):
        t = i / segs
        w = width * math.sin(t * math.pi * 0.85 + 0.15) * (1.0 - 0.88 * (t ** 1.7))
        thick = 0.013 * (1.0 - 0.75 * t)
        cx = bend_x * (t ** 1.8)
        cy = bend_y * (t ** 1.6)
        cz = height * t
        ang = twist * t
        ca, sa = math.cos(ang), math.sin(ang)

        pts = [(-w * 0.5, 0.0), (0.0, -thick), (w * 0.5, 0.0), (0.0, thick)]
        ring = []
        for px, py in pts:
            rx = px * ca - py * sa
            ry = px * sa + py * ca
            ring.append(bm.verts.new((cx + rx, cy + ry, cz)))
        rings.append(ring)

    for i in range(segs):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(base_loc)
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def create_lily_pad(name, loc, radius=0.16, thickness=0.028, notch_angle=0.0, notch_width=0.45, rot=(0, 0, 0), mat=None, col=None):
    segs = 28
    bm = bmesh.new()
    top_center = bm.verts.new((0.0, 0.0, thickness * 0.72))
    bot_center = bm.verts.new((0.0, 0.0, 0.0))

    top_ring, mid_ring, bot_ring = [], [], []
    a_start = notch_angle + notch_width * 0.5
    a_span = 2.0 * math.pi - notch_width
    for i in range(segs + 1):
        t = i / segs
        a = a_start + a_span * t
        r = radius * (1.0 + 0.03 * math.sin(a * 3.0))
        tip_fade = 0.92 if (i == 0 or i == segs) else 1.0
        x, y = r * tip_fade * math.cos(a), r * tip_fade * math.sin(a)
        top_ring.append(bm.verts.new((x * 0.94, y * 0.94, thickness * 1.05)))
        mid_ring.append(bm.verts.new((x, y, thickness * 0.52)))
        bot_ring.append(bm.verts.new((x * 0.94, y * 0.94, 0.0)))

    nx = radius * 0.18 * math.cos(notch_angle)
    ny = radius * 0.18 * math.sin(notch_angle)
    n_top = bm.verts.new((nx, ny, thickness * 0.75))
    n_mid = bm.verts.new((nx, ny, thickness * 0.45))
    n_bot = bm.verts.new((nx, ny, 0.0))

    for i in range(segs):
        bm.faces.new((top_center, top_ring[i], top_ring[i + 1]))
        bm.faces.new((bot_center, bot_ring[i + 1], bot_ring[i]))
        bm.faces.new((top_ring[i], mid_ring[i], mid_ring[i + 1], top_ring[i + 1]))
        bm.faces.new((mid_ring[i], bot_ring[i], bot_ring[i + 1], mid_ring[i + 1]))

    bm.faces.new((top_center, n_top, top_ring[0]))
    bm.faces.new((top_center, top_ring[-1], n_top))
    bm.faces.new((bot_center, bot_ring[0], n_bot))
    bm.faces.new((bot_center, n_bot, bot_ring[-1]))

    bm.faces.new((top_ring[0], n_top, n_mid, mid_ring[0]))
    bm.faces.new((mid_ring[0], n_mid, n_bot, bot_ring[0]))
    bm.faces.new((n_top, top_ring[-1], mid_ring[-1], n_mid))
    bm.faces.new((n_mid, mid_ring[-1], bot_ring[-1], n_bot))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot, "XYZ")
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


# ==============================================================================
# PART 1: ANIMATABLE WHEELS (CLEAN CYLINDRICAL UV + BARREL PROFILE)
# ==============================================================================

def create_wheel(name, center_loc, radius, width, mat, col, parent):
    """Create one independently animatable reel drum with origin at its exact spin center.

    - Animate local `rotation_euler.x` (+X spins front face smoothly downward).
    - Distortion-free cylindrical UV across outer drum:
        U in [0, 1] left-to-right across drum width
        V in [0, 1] continuously around 360° circumference (clean back seam at +Y)
        with V = 0.50 facing dead center forward (-Y) at rotation.x == 0.
    """
    n_theta = 72
    hw = width * 0.5
    profile = [
        (-hw, 0.90, 0.01),
        (-hw + 0.014, 0.975, 0.03),
        (-hw + 0.032, 0.996, 0.07),
        (0.0, 1.006, 0.50),
        (hw - 0.032, 0.996, 0.93),
        (hw - 0.014, 0.975, 0.97),
        (hw, 0.90, 0.99),
    ]

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    rings = []
    for s_idx in range(n_theta + 1):
        v_coord = s_idx / n_theta
        a = v_coord * 2.0 * math.pi
        cy = math.cos(a)
        cz = -math.sin(a)
        ring = []
        for x_pos, r_sc, u_coord in profile:
            v = bm.verts.new((x_pos, radius * r_sc * cy, radius * r_sc * cz))
            ring.append((v, u_coord, v_coord))
        rings.append(ring)

    n_p = len(profile)
    for s_idx in range(n_theta):
        r0 = rings[s_idx]
        r1 = rings[s_idx + 1]
        for p_idx in range(n_p - 1):
            v00, u00, v0 = r0[p_idx]
            v01, u01, _ = r0[p_idx + 1]
            v11, u11, v1 = r1[p_idx + 1]
            v10, u10, _ = r1[p_idx]
            f = bm.faces.new((v00, v01, v11, v10))
            for loop, uv in zip(f.loops, [(u00, v0), (u01, v0), (u11, v1), (u10, v1)]):
                loop[uv_layer].uv = uv

    left_center = bm.verts.new((-hw, 0.0, 0.0))
    right_center = bm.verts.new((hw, 0.0, 0.0))
    for s_idx in range(n_theta):
        fl = bm.faces.new((left_center, rings[s_idx + 1][0][0], rings[s_idx][0][0]))
        for loop in fl.loops:
            loop[uv_layer].uv = (0.015, 0.015)
        fr = bm.faces.new((right_center, rings[s_idx][-1][0], rings[s_idx + 1][-1][0]))
        for loop in fr.loops:
            loop[uv_layer].uv = (0.985, 0.015)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(center_loc)
    obj.parent = parent
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


# ==============================================================================
# PART 2: CABINET, BEZEL, AND LEVER HOUSING
# ==============================================================================

def build_cabinet_and_bezel(mats, col, root):
    objs_out = {}

    # --- A. Lower Base Cabinet & Flared Side Cheeks ---
    base_parts = []
    pts_base = make_rounded_rect_loop(1.70, 0.48, 0.06, segs=5)
    base_parts.append(create_extruded_profile(
        "Base_Core", pts_base, y0=-0.41, y1=0.36, z_center=0.25, mat=mats["wood_main"], col=col, bevel=0.022, bevel_segs=3
    ))

    pts_plinth = make_rounded_rect_loop(1.80, 0.09, 0.03, segs=4)
    base_parts.append(create_extruded_profile(
        "Base_Plinth", pts_plinth, y0=-0.43, y1=0.38, z_center=0.045, mat=mats["wood_dark"], col=col, bevel=0.012, bevel_segs=2
    ))

    for side in (-1, 1):
        sx = side
        cheek_pts = [
            (sx * 0.76, 0.02),
            (sx * 0.94, 0.02),
            (sx * 0.93, 0.14),
            (sx * 0.89, 0.28),
            (sx * 0.85, 0.43),
            (sx * 0.78, 0.55),
            (sx * 0.72, 0.53),
            (sx * 0.74, 0.30),
        ]
        if side == -1:
            cheek_pts = cheek_pts[::-1]
        base_parts.append(create_extruded_profile(
            f"Base_Cheek_{side}", cheek_pts, y0=-0.445, y1=0.365, z_center=0.0, mat=mats["wood_light"], col=col, bevel=0.018, bevel_segs=3
        ))

    outer_panel = make_rounded_rect_loop(1.42, 0.31, 0.145, segs=8)
    inner_panel = make_rounded_rect_loop(1.26, 0.20, 0.095, segs=8)
    base_parts.append(create_hollow_frame(
        "Base_FrontFrame", outer_panel, inner_panel, y0=-0.445, y1=-0.39, z_center=0.245, mat=mats["wood_light"], col=col, bevel=0.014, bevel_segs=3
    ))
    base_parts.append(create_extruded_profile(
        "Base_FrontInset", inner_panel, y0=-0.422, y1=-0.38, z_center=0.245, mat=mats["wood_main"], col=col, bevel=0.008, bevel_segs=2
    ))

    pts_ledge = make_rounded_rect_loop(1.66, 0.065, 0.022, segs=4)
    base_parts.append(create_extruded_profile(
        "Base_Ledge", pts_ledge, y0=-0.44, y1=0.37, z_center=0.475, mat=mats["wood_light"], col=col, bevel=0.012, bevel_segs=2
    ))

    objs_out["Cabinet_Base"] = join_objects(base_parts, "Cabinet_Base", col, parent=root, origin=(0, 0, 0))

    # --- B. Main Upper Wooden Cabinet, Side Pillars, Backbox & Top Cornice ---
    upper_parts = []
    pts_back = make_rounded_rect_loop(1.68, 0.96, 0.08, segs=6)
    upper_parts.append(create_extruded_profile(
        "Cabinet_BackBox", pts_back, y0=-0.16, y1=0.38, z_center=0.94, mat=mats["wood_main"], col=col, bevel=0.025, bevel_segs=3
    ))

    for side in (-1, 1):
        sx = side
        pillar_pts = [
            (sx * 0.72, 0.48),
            (sx * 0.85, 0.48),
            (sx * 0.90, 1.38),
            (sx * 0.72, 1.38),
        ]
        if side == -1:
            pillar_pts = pillar_pts[::-1]
        upper_parts.append(create_extruded_profile(
            f"Cabinet_Pillar_{side}", pillar_pts, y0=-0.41, y1=0.35, z_center=0.0, mat=mats["wood_main"], col=col, bevel=0.020, bevel_segs=3
        ))

    cornice_pts = make_rounded_rect_loop(1.98, 0.165, 0.065, segs=6)
    upper_parts.append(create_extruded_profile(
        "Cabinet_Cornice", cornice_pts, y0=-0.435, y1=0.39, z_center=1.415, mat=mats["wood_light"], col=col, bevel=0.020, bevel_segs=3
    ))

    trim_pts = make_rounded_rect_loop(1.86, 0.045, 0.015, segs=4)
    upper_parts.append(create_extruded_profile(
        "Cabinet_CorniceTrim", trim_pts, y0=-0.425, y1=0.37, z_center=1.33, mat=mats["wood_dark"], col=col, bevel=0.008, bevel_segs=2
    ))

    for side in (-1, 1):
        upper_parts.append(create_rivet(f"Cornice_RivetRing_{side}", (side * 0.89, -0.432, 1.425), radius=0.042, depth=0.014, mat=mats["metal_dark"], col=col))
        upper_parts.append(create_rivet(f"Cornice_Rivet_{side}", (side * 0.89, -0.440, 1.425), radius=0.030, depth=0.022, mat=mats["metal_pewter"], col=col))

    objs_out["Cabinet_Upper"] = join_objects(upper_parts, "Cabinet_Upper", col, parent=root, origin=(0, 0, 0))

    # --- C. Teal Metal Bezel Plate (wide uniform border for vintage marquee light bulbs!) ---
    bezel_teal_parts = []
    teal_outer = make_rounded_rect_loop(1.58, 0.88, 0.10, segs=8)
    teal_inner = make_rounded_rect_loop(1.30, 0.65, 0.08, segs=8)
    bezel_teal_parts.append(create_hollow_frame(
        "Bezel_TealPlate", teal_outer, teal_inner, y0=-0.432, y1=-0.34, z_center=0.89, mat=mats["bezel_teal"], col=col, bevel=0.016, bevel_segs=3
    ))

    objs_out["Bezel_Teal"] = join_objects(bezel_teal_parts, "Bezel_Teal", col, parent=root, origin=(0, 0, 0))

    # --- D. Gold Inner Window Frame, Payline Pointers & Dark Interior Cavity ---
    gold_parts = []
    gold_outer = make_rounded_rect_loop(1.35, 0.69, 0.085, segs=8)
    gold_inner = make_rounded_rect_loop(1.24, 0.60, 0.068, segs=8)
    gold_parts.append(create_hollow_frame(
        "Bezel_GoldRim", gold_outer, gold_inner, y0=-0.452, y1=-0.26, z_center=0.89, mat=mats["bezel_gold"], col=col, bevel=0.016, bevel_segs=3
    ))

    gold_parts.append(create_extruded_profile(
        "Interior_DarkBack", make_rounded_rect_loop(1.34, 0.78, 0.05, segs=4),
        y0=0.355, y1=0.375, z_center=0.89, mat=mats["cavity_dark"], col=col, bevel=0.0
    ))

    for div_x in (-0.2075, 0.2075):
        div_pts = [(-0.008, -0.34), (0.008, -0.34), (0.008, 0.34), (-0.008, 0.34)]
        gold_parts.append(create_extruded_profile(
            f"Reel_Divider_{div_x:.2f}", div_pts, y0=-0.37, y1=0.35, z_center=0.89, x_center=div_x, mat=mats["cavity_dark"], col=col, bevel=0.0
        ))

    # Bold golden-orange payline pointer triangles at mid-height (Z = 0.89)
    for side in (-1, 1):
        tip_x = side * 0.562
        base_x = side * 0.678
        tri_pts = [
            (base_x, 0.89 - 0.075),
            (base_x, 0.89 + 0.075),
            (tip_x, 0.89),
        ]
        if side == 1:
            tri_pts = tri_pts[::-1]
        gold_parts.append(create_extruded_profile(
            f"Payline_Pointer_{side}", tri_pts, y0=-0.474, y1=-0.415, z_center=0.0, mat=mats["pointer_orange"], col=col, bevel=0.016, bevel_segs=3
        ))

    objs_out["Bezel_Gold"] = join_objects(gold_parts, "Bezel_Gold", col, parent=root, origin=(0, 0, 0))

    # --- E. Static Front-Facing Lever Housing on Front-Right Edge ---
    # Vertical slot faces straight forward (-Y) so the lever pulls cleanly forward & down
    # with zero clipping across the full 0..95 deg pull arc!
    housing_parts = []
    # Pivot sits inside housing at (0.89, -0.34, 0.86)
    # Housing X spans [0.805, 0.975] (width 0.17), slot X spans [0.855, 0.925] (width 0.070)
    # Housing Z spans [0.62, 1.10] (height 0.48), slot Z spans [0.67, 1.05] (height 0.38)
    # Housing Y spans [-0.460, -0.26] (front face at -0.460, bolts solidly onto right pillar)
    hx = 0.89
    hz = 0.86

    # Back solid cast-metal body block mounting onto the front-right edge of the wooden pillar
    h_back_pts = make_rounded_rect_loop(0.175, 0.48, 0.042, segs=6)
    housing_parts.append(create_extruded_profile(
        "LeverHousing_BackBlock", h_back_pts, y0=-0.39, y1=-0.24, z_center=hz, x_center=hx,
        mat=mats["metal_pewter"], col=col, bevel=0.014, bevel_segs=3
    ))

    # Recessed dark metal slot interior behind the front frame
    h_recess_pts = make_rounded_rect_loop(0.088, 0.40, 0.032, segs=6)
    housing_parts.append(create_extruded_profile(
        "LeverHousing_SlotRecess", h_recess_pts, y0=-0.405, y1=-0.35, z_center=hz, x_center=hx,
        mat=mats["metal_dark"], col=col, bevel=0.004, bevel_segs=1
    ))

    # Front-facing hollow slotted bezel frame (opening faces -Y straight toward the player!)
    slot_outer = make_rounded_rect_loop(0.168, 0.48, 0.038, segs=6)
    slot_inner = make_rounded_rect_loop(0.076, 0.40, 0.032, segs=6)
    housing_parts.append(create_hollow_frame(
        "LeverHousing_FrontSlotFrame", slot_outer, slot_inner, y0=-0.465, y1=-0.375, z_center=hz, x_center=hx,
        mat=mats["metal_pewter"], col=col, bevel=0.012, bevel_segs=3
    ))

    # 2 small mounting rivets at top & bottom of the front face of the lever housing
    for sz in (-1, 1):
        housing_parts.append(create_rivet(
            f"LeverHousing_Rivet_{sz}", (hx, -0.468, hz + sz * 0.220), radius=0.013, depth=0.010,
            mat=mats["metal_dark"], col=col
        ))

    objs_out["Lever_Housing"] = join_objects(housing_parts, "Lever_Housing", col, parent=root, origin=(0, 0, 0))
    return objs_out


# ==============================================================================
# PART 3: INDEPENDENTLY ANIMATABLE FRONT-FACING LEVER
# ==============================================================================

def create_lever(mats, col, root):
    """Create the independently animatable front-facing lever with origin at pivot (0.89, -0.34, 0.86).

    - Emerges straight forward (-Y) and upward (+Z) through the front-facing vertical slot.
    - Stays dead-center in X inside the slot (width 0.046 inside 0.072 slot) so rotating
      Lever.rotation_euler.x positively from 0 deg (up) through +90 deg (pulled down)
      travels cleanly down the vertical slot with ZERO clipping!
    """
    pivot = Vector((0.89, -0.34, 0.86))
    parts = []

    # 1. Cylindrical metal pivot knuckle inside the slot housing
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=24, radius1=0.048, radius2=0.048, depth=0.056)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, "Y"))
    mesh_hub = bpy.data.meshes.new("Lever_Hub")
    bm.to_mesh(mesh_hub)
    bm.free()
    hub = bpy.data.objects.new("Lever_Hub", mesh_hub)
    hub.location = pivot
    link_obj(hub, col)
    assign_material(hub, mats["metal_pewter"])
    add_bevel(hub, bevel_width=0.006, segments=2)
    parts.append(hub)

    # 2. Straight polished metal lever rod (centered dead-center at X_local = 0):
    #    Points straight forward (-Y) and upward (+Z) at 42 deg above horizontal at rest (rotation.x = 0).
    #    Completely straight cylindrical metal shaft with a slight classic taper & machined collar under the knob,
    #    staying cleanly centered inside the 0.076-wide front vertical slot across 0..84 deg pull!
    elev = math.radians(42.0)
    dy_u = -math.cos(elev)
    dz_u = math.sin(elev)

    # (r_along_axis, radius)
    rod_stations = [
        (0.000, 0.022),
        (0.180, 0.022),
        (0.320, 0.024),
        (0.425, 0.026),
        (0.438, 0.036),  # subtle machined collar step right under the red knob
        (0.468, 0.036),
        (0.482, 0.028),
        (0.515, 0.024),
    ]
    bm_arm = bmesh.new()
    n_seg = 24
    axis_dir = Vector((0.0, dy_u, dz_u)).normalized()
    right = Vector((1.0, 0.0, 0.0))
    perp = right.cross(axis_dir).normalized()

    rings = []
    for r, rad in rod_stations:
        c = pivot + axis_dir * r
        ring = []
        for k in range(n_seg):
            a = (k / n_seg) * 2.0 * math.pi
            p = c + right * (rad * math.cos(a)) + perp * (rad * math.sin(a))
            ring.append(bm_arm.verts.new(p))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            bm_arm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    bm_arm.faces.new(rings[0][::-1])
    bm_arm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm_arm, faces=bm_arm.faces)
    mesh_arm = bpy.data.meshes.new("Lever_Arm")
    bm_arm.to_mesh(mesh_arm)
    bm_arm.free()
    arm = bpy.data.objects.new("Lever_Arm", mesh_arm)
    link_obj(arm, col)
    assign_material(arm, mats["lever_metal"])
    set_smooth(arm)
    parts.append(arm)

    # 3. Glossy Cherry-Red Ball Knob centered straight on the tip of the metal rod
    knob_center = pivot + axis_dir * 0.555
    parts.append(create_ellipsoid(
        "Lever_Knob", knob_center, (0.118, 0.118, 0.116), mat=mats["lever_knob"], col=col, u_seg=32, v_seg=20
    ))

    return join_objects(parts, "Lever", col, parent=root, origin=pivot)


# ==============================================================================
# PART 4: ARCHED HEADER, CARVED SIGNBOARD & 3D DEPTH TEXT
# ==============================================================================

def build_header_and_text(mats, col, root):
    objs_out = {}

    # --- A. Arched Wooden Headboard & Layered Sign Plaque ---
    # Raised +0.06m so the full top marquee bulb row on the teal bezel has clean breathing room,
    # and the arched rim above the sign has a generous band for 7 arched arcade marquee bulbs!
    dz_hdr = 0.060
    arch_parts = []
    arch_pts = []
    n_arc = 28
    for i in range(n_arc + 1):
        a = (i / n_arc) * math.pi
        x = 0.66 * math.cos(a)
        z = (1.40 + dz_hdr) + 0.455 * math.sin(a)
        arch_pts.append((x, z))
    arch_pts.append((-0.66, 1.38))
    arch_pts.append((0.66, 1.38))

    arch_parts.append(create_extruded_profile(
        "Header_ArchBoard", arch_pts, y0=-0.42, y1=0.14, z_center=0.0, mat=mats["wood_main"], col=col, bevel=0.022, bevel_segs=3
    ))

    rim_outer, rim_inner = [], []
    for i in range(n_arc + 1):
        a = (i / n_arc) * math.pi
        x = 0.64 * math.cos(a)
        z = (1.41 + dz_hdr) + 0.445 * math.sin(a)
        rim_outer.append((x, z))
    for i in range(n_arc, -1, -1):
        a = (i / n_arc) * math.pi
        x = 0.54 * math.cos(a)
        z = (1.40 + dz_hdr) + 0.345 * math.sin(a)
        rim_inner.append((x, z))
    arch_parts.append(create_extruded_profile(
        "Header_ArchRim", rim_outer + rim_inner, y0=-0.445, y1=-0.38, z_center=0.0, mat=mats["wood_light"], col=col, bevel=0.012, bevel_segs=2
    ))

    # Front carved signboard outer wooden plaque
    sign_pts = []
    for i in range(13):
        t = i / 12.0
        x = -0.58 + 1.16 * t
        z = (1.292 + dz_hdr) - 0.010 * math.cos(math.pi * (t - 0.5) * 2.0)
        sign_pts.append((x, z))
    sign_pts.extend([
        (0.660, 1.33 + dz_hdr),
        (0.680, 1.42 + dz_hdr),
        (0.665, 1.51 + dz_hdr),
        (0.585, 1.55 + dz_hdr),
    ])
    for i in range(17):
        t = i / 16.0
        x = 0.55 - 1.10 * t
        z = (1.610 + dz_hdr) + 0.115 * math.cos(math.pi * (t - 0.5))
        sign_pts.append((x, z))
    sign_pts.extend([
        (-0.585, 1.55 + dz_hdr),
        (-0.665, 1.51 + dz_hdr),
        (-0.680, 1.42 + dz_hdr),
        (-0.660, 1.33 + dz_hdr),
    ])
    arch_parts.append(create_extruded_profile(
        "Header_SignOuter", sign_pts, y0=-0.482, y1=-0.40, z_center=0.0, mat=mats["wood_light"], col=col, bevel=0.016, bevel_segs=3
    ))

    dark_sign_pts = []
    for i in range(11):
        t = i / 10.0
        x = -0.51 + 1.02 * t
        dark_sign_pts.append((x, 1.330 + dz_hdr))
    dark_sign_pts.extend([(0.545, 1.39 + dz_hdr), (0.545, 1.52 + dz_hdr)])
    for i in range(15):
        t = i / 14.0
        x = 0.51 - 1.02 * t
        z = (1.585 + dz_hdr) + 0.100 * math.cos(math.pi * (t - 0.5))
        dark_sign_pts.append((x, z))
    dark_sign_pts.extend([(-0.545, 1.52 + dz_hdr), (-0.545, 1.39 + dz_hdr)])
    arch_parts.append(create_extruded_profile(
        "Header_SignInner", dark_sign_pts, y0=-0.495, y1=-0.44, z_center=0.0, mat=mats["wood_dark"], col=col, bevel=0.008, bevel_segs=2
    ))

    for side in (-1, 1):
        arch_parts.append(create_rivet(f"Sign_RivetRing_{side}", (side * 0.610, -0.484, 1.43 + dz_hdr), radius=0.034, depth=0.010, mat=mats["metal_dark"], col=col))
        arch_parts.append(create_rivet(f"Sign_Rivet_{side}", (side * 0.610, -0.490, 1.43 + dz_hdr), radius=0.023, depth=0.018, mat=mats["metal_pewter"], col=col))

    objs_out["Header_Arch"] = join_objects(arch_parts, "Header_Arch", col, parent=root, origin=(0, 0, 0))

    # --- B. Crisp Rounded-Bold 3D Depth Text ("FROG" & "SLOTS") ---
    font_path = FONT_ARIAL_ROUNDED if os.path.exists(FONT_ARIAL_ROUNDED) else FONT_SUPER_FROG
    font = bpy.data.fonts.load(font_path)

    def make_3d_text_mesh(
        name, text_str, size, extrude, bevel_depth, offset, y_pos, z_pos, mat,
        curve_radius=0.0, space_char=1.02, space_word=0.85,
    ):
        curve = bpy.data.curves.new(name=name + "_Curve", type="FONT")
        curve.body = text_str
        curve.font = font
        curve.size = size
        curve.align_x = "CENTER"
        curve.align_y = "CENTER"
        curve.space_character = space_char
        curve.space_word = space_word
        curve.extrude = extrude
        curve.bevel_depth = bevel_depth
        curve.bevel_resolution = 2
        curve.offset = offset
        curve.resolution_u = 4

        obj = bpy.data.objects.new(name, curve)
        link_obj(obj, col)
        obj.rotation_euler = Euler((math.pi * 0.5, 0.0, 0.0), "XYZ")
        obj.location = Vector((0.0, y_pos, z_pos))
        bpy.context.view_layer.update()

        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.convert(target="MESH")
        mesh_obj = bpy.context.view_layer.objects.active
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

        if curve_radius > 0:
            zs = [v.co.z for v in mesh_obj.data.vertices]
            zc = 0.5 * (min(zs) + max(zs))
            for v in mesh_obj.data.vertices:
                x = v.co.x
                dz = v.co.z - zc
                ang = x / curve_radius
                r_local = curve_radius + dz
                v.co.x = r_local * math.sin(ang)
                v.co.z = zc + (r_local * math.cos(ang) - curve_radius)
            mesh_obj.data.update()

        assign_material(mesh_obj, mat)
        set_smooth(mesh_obj)
        bpy.ops.object.select_all(action="DESELECT")
        return mesh_obj

    # "FROG" — chunky arched lime-green 3D letters + thick dark espresso 3D outline backing!
    ff_front = make_3d_text_mesh(
        "Text_Frog_Front", "FROG", size=0.195, extrude=0.026, bevel_depth=0.006, offset=0.003,
        y_pos=-0.540, z_pos=1.592 + dz_hdr, mat=mats["text_green"], curve_radius=1.65, space_char=1.06
    )
    ff_back = make_3d_text_mesh(
        "Text_Frog_Back", "FROG", size=0.195, extrude=0.030, bevel_depth=0.005, offset=0.013,
        y_pos=-0.514, z_pos=1.592 + dz_hdr, mat=mats["text_outline"], curve_radius=1.65, space_char=1.06
    )
    objs_out["Text_Frog"] = join_objects([ff_front, ff_back], "Text_Frog", col, parent=root, origin=(0, -0.52, 1.59 + dz_hdr))

    # "SLOTS" — warm cream chunky beveled 3D letters + dark brown 3D backing + 4 leaf droplets!
    fr_front = make_3d_text_mesh(
        "Text_Slots_Front", "SLOTS", size=0.132, extrude=0.022, bevel_depth=0.005, offset=0.0025,
        y_pos=-0.534, z_pos=1.412 + dz_hdr, mat=mats["text_cream"], curve_radius=2.8, space_char=1.08
    )
    fr_back = make_3d_text_mesh(
        "Text_Slots_Back", "SLOTS", size=0.132, extrude=0.026, bevel_depth=0.004, offset=0.011,
        y_pos=-0.510, z_pos=1.412 + dz_hdr, mat=mats["text_outline"], curve_radius=2.8, space_char=1.08
    )
    slots_parts = [fr_front, fr_back]

    for side in (-1, 1):
        slots_parts.append(create_ellipsoid(
            f"SignLeaf_A_{side}", (side * 0.375, -0.516, 1.434 + dz_hdr),
            (0.048, 0.020, 0.018), rot=(0, side * 0.58, 0), mat=mats["text_green"], col=col, u_seg=16, v_seg=12
        ))
        slots_parts.append(create_ellipsoid(
            f"SignLeaf_B_{side}", (side * 0.398, -0.516, 1.392 + dz_hdr),
            (0.058, 0.020, 0.016), rot=(0, side * -0.15, 0), mat=mats["lily_green"], col=col, u_seg=16, v_seg=12
        ))

    objs_out["Text_Slots"] = join_objects(slots_parts, "Text_Slots", col, parent=root, origin=(0, -0.52, 1.41 + dz_hdr))
    return objs_out


# ==============================================================================
# PART 4B: OLD-FASHIONED ARCADE MARQUEE LIGHT BULBS (INDIVIDUAL CODE-CONTROLLABLE NODES!)
# ==============================================================================

def build_arcade_bulbs(mats, col, root):
    """Build vintage round carnival/arcade bulbs in antique brass sockets around the front edge.

    Structure for easy code illumination (chasing lights, win strobe, jackpot):
      - `Marquee_Sockets` : single merged static mesh of antique brass sockets
      - `Marquee_Bulbs`   : Empty parent holding individual bulb glass meshes in exact perimeter order:
          Bulb_00 .. Bulb_21 : clockwise loop around the teal bezel perimeter (starting top-left)
          Bulb_22 .. Bulb_28 : left-to-right arc along the top wooden arch crest
        Each bulb's origin is at its glass sphere center so you can both animate
        `bulb.material.emissive` / `emissiveIntensity` AND attach glow sprites directly!
    """
    bulbs_root = bpy.data.objects.new("Marquee_Bulbs", None)
    bulbs_root.empty_display_type = "PLAIN_AXES"
    bulbs_root.empty_display_size = 0.08
    bulbs_root.parent = root
    link_obj(bulbs_root, col)

    # 1. Compute bulb positions: (x, y_surface, z)
    bulb_positions = []

    # --- Loop around the teal bezel border (clockwise starting top-left!) ---
    bx = 0.735
    z_top = 1.282
    z_bot = 0.498
    y_bezel = -0.432

    # Top edge: 8 bulbs left -> right (includes top-left & top-right corners)
    for i in range(8):
        t = i / 7.0
        bulb_positions.append((-bx + 2.0 * bx * t, y_bezel, z_top))
    # Right edge: 3 middle bulbs top -> bottom
    for i in range(1, 4):
        t = i / 4.0
        bulb_positions.append((bx, y_bezel, z_top - (z_top - z_bot) * t))
    # Bottom edge: 8 bulbs right -> left (includes bottom-right & bottom-left corners)
    for i in range(8):
        t = i / 7.0
        bulb_positions.append((bx - 2.0 * bx * t, y_bezel, z_bot))
    # Left edge: 3 middle bulbs bottom -> top
    for i in range(1, 4):
        t = i / 4.0
        bulb_positions.append((-bx, y_bezel, z_bot + (z_top - z_bot) * t))

    # --- 7 bulbs arching left -> right along the raised top wooden arch crest ---
    dz_hdr = 0.060
    y_arch = -0.445
    for i in range(7):
        # Angle from 158 deg (left) down to 22 deg (right)
        a = math.radians(156.0 - (132.0 * i / 6.0))
        ax = 0.592 * math.cos(a)
        az = (1.408 + dz_hdr) + 0.398 * math.sin(a)
        bulb_positions.append((ax, y_arch, az))

    socket_parts = []
    bulb_objs = []

    for idx, (px, py, pz) in enumerate(bulb_positions):
        # Antique brass stepped socket collar sitting flush against surface (facing -Y)
        bm_s = bmesh.new()
        bmesh.ops.create_cone(
            bm_s, cap_ends=True, cap_tris=False, segments=16,
            radius1=0.029, radius2=0.024, depth=0.018
        )
        # Rotate Z axis -> -Y axis
        bmesh.ops.rotate(bm_s, verts=bm_s.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, "X"))
        m_s = bpy.data.meshes.new(f"_Socket_{idx:02d}")
        bm_s.to_mesh(m_s)
        bm_s.free()
        sock = bpy.data.objects.new(f"_Socket_{idx:02d}", m_s)
        sock.location = Vector((px, py - 0.008, pz))
        link_obj(sock, col)
        assign_material(sock, mats["bulb_socket"])
        add_bevel(sock, bevel_width=0.003, segments=2)
        socket_parts.append(sock)

        # Vintage round frosted marquee glass globe (origin centered at globe center!)
        globe_loc = Vector((px, py - 0.032, pz))
        bm_g = bmesh.new()
        bmesh.ops.create_uvsphere(bm_g, u_segments=16, v_segments=12, radius=0.0235)
        # Subtle classic G40 bulb elongation toward -Y (front)
        for v in bm_g.verts:
            if v.co.y < 0:
                v.co.y *= 1.15
            else:
                v.co.y *= 0.92
        m_g = bpy.data.meshes.new(f"Bulb_{idx:02d}")
        bm_g.to_mesh(m_g)
        bm_g.free()
        bulb = bpy.data.objects.new(f"Bulb_{idx:02d}", m_g)
        bulb.location = globe_loc
        bulb.parent = bulbs_root
        link_obj(bulb, col)
        assign_material(bulb, mats["bulb_glass"])
        set_smooth(bulb)
        bulb_objs.append(bulb)

    sockets_mesh = join_objects(socket_parts, "Marquee_Sockets", col, parent=root, origin=(0, 0, 0))
    return bulbs_root, bulb_objs, sockets_mesh


# ==============================================================================
# PART 5: CUTE PEEKING FROG MASCOT (CLEANLY PERCHED ABOVE THE ARCH!)
# ==============================================================================

def build_mascot_frog(mats, col, root):
    """Build the cute peeking frog mascot resting cleanly atop the wooden arch (360° complete!)."""
    parts = []
    # Raised and brought slightly forward so the ENTIRE happy frog face & smile sit cleanly above/in front of the arch!
    hx, hy, hz = 0.0, -0.34, 1.855

    # Main rounded head dome
    parts.append(create_ellipsoid(
        "Frog_Head", (hx, hy, hz), (0.215, 0.172, 0.142), mat=mats["frog_green"], col=col, u_seg=32, v_seg=22
    ))

    # Plump cheek cushions
    for side in (-1, 1):
        parts.append(create_ellipsoid(
            f"Frog_Cheek_{side}", (side * 0.132, hy - 0.052, hz - 0.018),
            (0.098, 0.098, 0.084), mat=mats["frog_green"], col=col, u_seg=20, v_seg=14
        ))

    # Cream-yellow chin resting right atop the top curve of the wooden signboard!
    parts.append(create_ellipsoid(
        "Frog_Chin", (hx, hy - 0.062, hz - 0.088), (0.165, 0.120, 0.064), mat=mats["frog_belly"], col=col, u_seg=24, v_seg=16
    ))

    # Rounded green torso/back tucked neatly behind the wooden arch for full 360° views
    parts.append(create_ellipsoid(
        "Frog_BodyBack", (hx, hy + 0.16, hz - 0.11), (0.185, 0.155, 0.150), mat=mats["frog_green"], col=col, u_seg=24, v_seg=16
    ))

    # Two big expressive frog eye mounds on top of head
    for side in (-1, 1):
        ex = side * 0.112
        ey = hy - 0.052
        ez = hz + 0.128
        parts.append(create_ellipsoid(f"Frog_EyeLid_{side}", (ex, ey, ez), (0.075, 0.070, 0.072), mat=mats["frog_green"], col=col, u_seg=24, v_seg=16))
        parts.append(create_ellipsoid(f"Frog_EyeRim_{side}", (ex, ey - 0.026, ez + 0.004), (0.057, 0.048, 0.057), mat=mats["frog_belly"], col=col, u_seg=20, v_seg=14))
        parts.append(create_ellipsoid(f"Frog_Eye_{side}", (ex, ey - 0.038, ez + 0.005), (0.047, 0.044, 0.048), mat=mats["frog_eye_dark"], col=col, u_seg=22, v_seg=16))
        parts.append(create_ellipsoid(
            f"Frog_EyeHi_{side}", (ex - 0.016, ey - 0.076, ez + 0.022),
            (0.015, 0.010, 0.016), mat=mats["frog_eye_white"], col=col, u_seg=12, v_seg=10
        ))

    # Tiny nostrils
    for side in (-1, 1):
        parts.append(create_ellipsoid(
            f"Frog_Nostril_{side}", (side * 0.026, hy - 0.158, hz + 0.046),
            (0.009, 0.007, 0.007), mat=mats["frog_green_dark"], col=col, u_seg=10, v_seg=8
        ))

    # Wide Happy Open Smile (fully unobstructed above the signboard!)
    parts.append(create_ellipsoid(
        "Frog_MouthBG", (hx, hy - 0.122, hz - 0.020),
        (0.126, 0.068, 0.060), mat=mats["frog_mouth_dark"], col=col, u_seg=24, v_seg=16
    ))
    parts.append(create_ellipsoid(
        "Frog_Tongue", (hx, hy - 0.140, hz - 0.044),
        (0.094, 0.056, 0.036), mat=mats["frog_tongue"], col=col, u_seg=22, v_seg=14
    ))
    parts.append(create_ellipsoid(
        "Frog_UpperLip", (hx, hy - 0.116, hz + 0.036),
        (0.160, 0.088, 0.036), mat=mats["frog_green"], col=col, u_seg=24, v_seg=16
    ))
    parts.append(create_ellipsoid(
        "Frog_LowerLip", (hx, hy - 0.124, hz - 0.072),
        (0.122, 0.070, 0.023), mat=mats["frog_belly"], col=col, u_seg=20, v_seg=12
    ))

    # Two adorable 3-toed frog paws gripping snugly over the top front edge of the wooden arch!
    for side in (-1, 1):
        px = side * 0.232
        py = -0.440
        pz = 1.724
        parts.append(create_ellipsoid(
            f"Frog_Palm_{side}", (px, py + 0.028, pz + 0.010),
            (0.058, 0.056, 0.042), rot=(0.28, 0, side * -0.18), mat=mats["frog_green"], col=col, u_seg=18, v_seg=12
        ))
        for t_idx, (tx, tz, ang_z) in enumerate([(-0.038, -0.012, 0.24), (0.0, -0.018, 0.0), (0.038, -0.010, -0.24)]):
            parts.append(create_ellipsoid(
                f"Frog_Toe_{side}_{t_idx}", (px + tx, py - 0.024, pz + tz),
                (0.023, 0.040, 0.025), rot=(0.52, 0, ang_z), mat=mats["frog_green"], col=col, u_seg=14, v_seg=10
            ))

    return join_objects(parts, "Mascot_Frog", col, parent=root, origin=(0, hy, hz))


# ==============================================================================
# PART 6: LOTUS FLOWERS, CATTAILS, REEDS, LILY PADS & BASE EMBLEM
# ==============================================================================

def create_lotus_petal(name, loc, length=0.17, width=0.082, cup=0.025, rot=(0, 0, 0), tilt_x=0.35, mat=None, col=None):
    bm = bmesh.new()
    rows, cols = 6, 4
    grid_top, grid_bot = [], []
    for r in range(rows + 1):
        v = r / rows
        w = width * math.sin(v * math.pi) ** 0.78
        y = v * length
        z_curve = 0.052 * (v ** 1.6)
        thick = 0.014 * (1.0 - 0.55 * v)
        row_t, row_b = [], []
        for c in range(cols + 1):
            u = (c / cols) * 2.0 - 1.0
            x = u * w * 0.5
            z_cup = cup * (u * u) * math.sin(v * math.pi)
            row_t.append(bm.verts.new((x, y, z_curve + z_cup + thick * 0.5)))
            row_b.append(bm.verts.new((x, y, z_curve + z_cup - thick * 0.5)))
        grid_top.append(row_t)
        grid_bot.append(row_b)

    for r in range(rows):
        for c in range(cols):
            bm.faces.new((grid_top[r][c], grid_top[r][c + 1], grid_top[r + 1][c + 1], grid_top[r + 1][c]))
            bm.faces.new((grid_bot[r][c], grid_bot[r + 1][c], grid_bot[r + 1][c + 1], grid_bot[r][c + 1]))
    for r in range(rows):
        bm.faces.new((grid_top[r][0], grid_top[r + 1][0], grid_bot[r + 1][0], grid_bot[r][0]))
        bm.faces.new((grid_top[r][cols], grid_bot[r][cols], grid_bot[r + 1][cols], grid_top[r + 1][cols]))
    for c in range(cols):
        bm.faces.new((grid_top[0][c], grid_bot[0][c], grid_bot[0][c + 1], grid_top[0][c + 1]))
        bm.faces.new((grid_top[rows][c], grid_top[rows][c + 1], grid_bot[rows][c + 1], grid_bot[rows][c]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    # Apply local pitch tilt before placing/rotating around Z
    mesh.transform(Matrix.Rotation(tilt_x, 4, "X"))
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot, "XYZ")
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_base_emblem(mats, col, root):
    """Build only the uncircled carved foliage accents on the front cabinet (lower panel emblem + small pillar moss tufts)."""
    foliage_parts = []

    # Lower front panel emblem: centered round notched lily pad facing -Y + 4 flanking leaf droplets
    foliage_parts.append(create_lily_pad(
        "Emblem_LilyPad", (0.0, -0.425, 0.245),
        radius=0.095, thickness=0.034, notch_angle=math.pi * 0.5, notch_width=0.38,
        rot=(math.pi * 0.5, 0.0, 0.0), mat=mats["lily_green"], col=col
    ))
    for side in (-1, 1):
        foliage_parts.append(create_ellipsoid(
            f"Emblem_LeafA_{side}", (side * 0.170, -0.436, 0.268),
            (0.068, 0.020, 0.019), rot=(0, side * -0.52, 0), mat=mats["lily_green"], col=col, u_seg=16, v_seg=10
        ))
        foliage_parts.append(create_ellipsoid(
            f"Emblem_LeafB_{side}", (side * 0.215, -0.436, 0.228),
            (0.062, 0.018, 0.017), rot=(0, side * 0.18, 0), mat=mats["lily_dark"], col=col, u_seg=16, v_seg=10
        ))

    # Small mossy 4-leaf clover tufts perched on cabinet shoulders beside teal bezel (kept above front lever housing!)
    for side, mz in [(-1, 1.15), (1, 1.17)]:
        mx = side * 0.805
        my = -0.422
        for k in range(4):
            a = k * math.pi * 0.5 + 0.4
            foliage_parts.append(create_ellipsoid(
                f"MossTuft_{side}_{k}", (mx + 0.020 * math.cos(a), my, mz + 0.020 * math.sin(a)),
                (0.024, 0.016, 0.024), mat=mats["lily_green"], col=col, u_seg=12, v_seg=8
            ))

    return join_objects(foliage_parts, "Decor_Emblem", col, parent=root, origin=(0, 0, 0))


# ==============================================================================
# PART 5: ANIMATION SETUP (LOCKS, LIMITS, ACTIONS & NLA CLIPS)
# ==============================================================================

def _set_action_interpolation(act, interp="BEZIER"):
    """Set keyframe interpolation on all fcurves of a Blender 5.2 slotted Action."""
    for layer in act.layers:
        for strip in layer.strips:
            for slot in act.slots:
                cb = strip.channelbag(slot)
                if not cb:
                    continue
                for fc in cb.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = interp
                        if interp == "BEZIER":
                            kp.handle_left_type = "AUTO_CLAMPED"
                            kp.handle_right_type = "AUTO_CLAMPED"


def _make_rot_x_action(obj, action_name, keyframes_deg, interp="BEZIER"):
    """Create a standalone Action animating obj.rotation_euler.x over (frame, degrees) pairs."""
    if not obj.animation_data:
        obj.animation_data_create()
    act = bpy.data.actions.new(name=action_name)
    act.use_fake_user = True
    obj.animation_data.action = act
    for frame, deg in keyframes_deg:
        obj.rotation_euler.x = math.radians(deg)
        obj.keyframe_insert(data_path="rotation_euler", index=0, frame=frame)
    _set_action_interpolation(act, interp=interp)
    obj.rotation_euler.x = 0.0
    obj.animation_data.action = None
    return act


def _push_nla(obj, track_name, action, start_frame=1, mute=False):
    if not obj.animation_data:
        obj.animation_data_create()
    track = obj.animation_data.nla_tracks.new()
    track.name = track_name
    track.mute = mute
    strip = track.strips.new(action.name, start_frame, action)
    strip.name = action.name
    return track


def setup_animations(wheels, lever):
    """Lock mechanical axes, constrain lever pull limits, and author reusable animation clips.

    Clips created (exported to both .blend NLA and .glb AnimationClips):
      - Lever_Pull         : 1.0s tactile pull down (+82 deg) & spring return (frames 1-30)
      - Wheel_Left_Spin    : 0.53s seamless 360 deg loop (frames 1-17, linear 90 deg steps)
      - Wheel_Center_Spin  : 0.53s seamless 360 deg loop (frames 1-17, linear 90 deg steps)
      - Wheel_Right_Spin   : 0.53s seamless 360 deg loop (frames 1-17, linear 90 deg steps)
      - Full_Spin_Demo     : 3.8s coordinated lever pull + staggered reel stops w/ bounce (frames 1-115)
    """
    sc = bpy.context.scene
    sc.render.fps = 30
    sc.frame_start = 1
    sc.frame_end = 115

    # 1. Mechanical transform locks: only local X rotation is free on wheels & lever!
    for obj in list(wheels) + [lever]:
        obj.rotation_mode = "XYZ"
        obj.lock_location = (True, True, True)
        obj.lock_scale = (True, True, True)
        obj.lock_rotation = (False, True, True)

    # Physical slot travel limit on Lever so it can never clip top/bottom of Lever_Housing
    lim = lever.constraints.new(type="LIMIT_ROTATION")
    lim.name = "Lever_Slot_Limit"
    lim.use_limit_x = True
    lim.min_x = math.radians(-3.0)
    lim.max_x = math.radians(84.0)
    lim.use_limit_y = True
    lim.min_y = 0.0
    lim.max_y = 0.0
    lim.use_limit_z = True
    lim.min_z = 0.0
    lim.max_z = 0.0
    lim.owner_space = "LOCAL"
    lim.use_transform_limit = True

    # 2. Individual reusable Actions
    lever_pull_keys = [
        (1, 0.0),
        (4, -2.0),
        (13, 82.0),
        (16, 80.5),
        (25, -2.5),
        (30, 0.0),
    ]
    act_lever_pull = _make_rot_x_action(lever, "Lever_Pull", lever_pull_keys, interp="BEZIER")

    # Seamless 360-deg loops with 90-deg intermediate keys so glTF quaternion slerp spins cleanly!
    spin_loop_keys = [(1, 0.0), (5, 90.0), (9, 180.0), (13, 270.0), (17, 360.0)]
    act_wl_spin = _make_rot_x_action(wheels[0], "Wheel_Left_Spin", spin_loop_keys, interp="LINEAR")
    act_wc_spin = _make_rot_x_action(wheels[1], "Wheel_Center_Spin", spin_loop_keys, interp="LINEAR")
    act_wr_spin = _make_rot_x_action(wheels[2], "Wheel_Right_Spin", spin_loop_keys, interp="LINEAR")

    # 3. Coordinated Full_Spin_Demo Actions (same NLA track name merges them in Blender & glTF!)
    act_demo_lever = _make_rot_x_action(lever, "Demo_Lever", lever_pull_keys + [(115, 0.0)], interp="BEZIER")

    def make_staggered_wheel_keys(start_f, stop_f, revs):
        end_deg = revs * 360.0
        # Build smooth acceleration -> fast spin -> decelerate -> settle bounce
        keys = [(1, 0.0), (start_f, 0.0), (start_f + 4, -8.0)]
        spin_span = stop_f - (start_f + 8)
        steps = max(8, revs * 4)
        for i in range(1, steps):
            u = i / steps
            # S-curve ease-in-out with strong mid speed
            eased = 0.5 - 0.5 * math.cos(math.pi * (u ** 0.85))
            f = int(round((start_f + 6) + spin_span * u))
            keys.append((f, end_deg * eased))
        keys.extend([
            (stop_f - 4, end_deg + 10.0),
            (stop_f, end_deg - 2.5),
            (stop_f + 5, end_deg),
            (115, end_deg),
        ])
        # Deduplicate monotonic frames cleanly
        dedup = {}
        for f, d in keys:
            dedup[f] = d
        return sorted(dedup.items())

    act_demo_wl = _make_rot_x_action(wheels[0], "Demo_Wheel_Left", make_staggered_wheel_keys(10, 62, 3), interp="BEZIER")
    act_demo_wc = _make_rot_x_action(wheels[1], "Demo_Wheel_Center", make_staggered_wheel_keys(12, 84, 4), interp="BEZIER")
    act_demo_wr = _make_rot_x_action(wheels[2], "Demo_Wheel_Right", make_staggered_wheel_keys(14, 106, 5), interp="BEZIER")

    # Push NLA tracks:
    # - Individual tracks stay unmuted for glTF export, or wait: in Blender timeline,
    #   keep Full_Spin_Demo active (unmuted) and individual tracks muted so Spacebar plays the demo cleanly!
    #   (Before glTF export we briefly unmute all tracks or export NLA tracks cleanly.)
    individual_tracks = [
        _push_nla(lever, "Lever_Pull", act_lever_pull, 1, mute=True),
        _push_nla(wheels[0], "Wheel_Left_Spin", act_wl_spin, 1, mute=True),
        _push_nla(wheels[1], "Wheel_Center_Spin", act_wc_spin, 1, mute=True),
        _push_nla(wheels[2], "Wheel_Right_Spin", act_wr_spin, 1, mute=True),
    ]
    demo_tracks = [
        _push_nla(lever, "Full_Spin_Demo", act_demo_lever, 1, mute=False),
        _push_nla(wheels[0], "Full_Spin_Demo", act_demo_wl, 1, mute=False),
        _push_nla(wheels[1], "Full_Spin_Demo", act_demo_wc, 1, mute=False),
        _push_nla(wheels[2], "Full_Spin_Demo", act_demo_wr, 1, mute=False),
    ]

    sc.frame_set(1)
    bpy.context.view_layer.update()
    return individual_tracks, demo_tracks


# ==============================================================================
# LIGHTING, CAMERA & MULTI-ANGLE / ANIMATION VERIFICATION RENDERS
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
    sc.view_settings.exposure = 0.05

    world = bpy.data.worlds.new("SlotStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    w_bg.inputs["Color"].default_value = hex_rgba("#162B33")
    w_bg.inputs["Strength"].default_value = 0.50

    # Subtle dark studio floor plane for grounding shadows (excluded from .glb export!)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=10.0)
    m_floor = bpy.data.meshes.new("Studio_Floor")
    bm.to_mesh(m_floor)
    bm.free()
    floor = bpy.data.objects.new("Studio_Floor", m_floor)
    floor.location = Vector((0.0, 0.0, -0.001))
    link_obj(floor, col_studio)
    floor_mat = make_principled_mat("Mat_Studio_Floor", "#152830", roughness=0.72, specular=0.2)
    assign_material(floor, floor_mat)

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

    add_area("Key_Light", (-2.2, -3.4, 3.4), (50, 0, -32), energy=360, size=2.4, color_hex="#FFF3DE")
    add_area("Fill_Light", (2.6, -2.8, 1.8), (68, 0, 42), energy=150, size=2.8, color_hex="#B6E4F2")
    add_area("Rim_Light", (0.0, 2.3, 2.7), (-124, 0, 0), energy=190, size=2.2, color_hex="#FFE8A0")
    add_area("Bounce_Light", (0.0, -3.6, 0.65), (82, 0, 0), energy=65, size=2.6, color_hex="#FFF0D8")

    cam_data = bpy.data.cameras.new("Preview_Camera")
    cam_data.lens = 52
    cam = bpy.data.objects.new("Preview_Camera", cam_data)
    link_obj(cam, col_studio)
    sc.camera = cam
    return cam


def aim_camera(cam, loc, target):
    cam.location = Vector(loc)
    direction = Vector(target) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_preview_grid(cam, wheels, lever, out_path):
    """Render 4 diagnostic panels driven directly by the live Blender timeline animation!"""
    sc = bpy.context.scene
    sc.render.resolution_x = 680
    sc.render.resolution_y = 540
    sc.render.image_settings.file_format = "PNG"

    tmp_paths = []

    views = [
        # Frame 1: Rest pose (Front)
        ("front_f01", (0.02, -4.65, 0.96), Vector((0.02, -0.10, 0.92)), 1),
        # Frame 13: Peak Lever Pull (+82 deg) & reels starting to spin!
        ("pull_f13", (2.35, -3.65, 1.40), Vector((0.12, -0.16, 0.92)), 13),
        # Frame 38: Lever sprung back to rest, all 3 reels mid-spin at different angles!
        ("spin_f38", (1.95, -2.05, 1.12), Vector((0.88, -0.45, 0.94)), 38),
        # Frame 74: Left wheel already stopped, Center & Right still spinning!
        ("stagger_f74", (2.15, -3.55, 1.25), Vector((0.12, -0.18, 0.90)), 74),
    ]

    for tag, cloc, ctgt, frame_num in views:
        sc.frame_set(frame_num)
        bpy.context.view_layer.update()

        aim_camera(cam, cloc, ctgt)
        p = os.path.join(ART_DIR, f"_tmp_slot_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    # Reset cleanly to Frame 1 (rest pose)
    sc.frame_set(1)
    aim_camera(cam, (0.02, -4.65, 0.96), Vector((0.02, -0.10, 0.92)))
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
    grid[h:2*h, 0:w] = imgs[0]      # Top-Left: Front
    grid[h:2*h, w:2*w] = imgs[1]    # Top-Right: 3/4
    grid[0:h, 0:w] = imgs[2]        # Bottom-Left: Close-up Text & Frog
    grid[0:h, w:2*w] = imgs[3]      # Bottom-Right: Animated Lever + Independent Wheels

    out_img = bpy.data.images.new("SlotPreviewGrid", width=w * 2, height=h * 2, alpha=False)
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

    col_machine = ensure_collection("SlotMachine")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("SlotMachine", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_machine)

    mats = create_materials()

    # Load game-matched PNG reel strips generated by scripts/generate-reel-strips.mjs
    manifest_path = os.path.join(ART_DIR, "reel-strips.json")
    if os.path.exists(manifest_path):
        with open(manifest_path, "r") as f:
            manifest = json.load(f)
        slots_per_rev = manifest.get("slotsPerRevolution", 9)

        def load_strip(reel_key, img_name):
            info = manifest["reels"][reel_key]
            p = os.path.join(ART_DIR, info["file"])
            bimg = bpy.data.images.load(p, check_existing=True)
            bimg.name = img_name
            bimg.pack()
            return bimg, info["count"]

        img_l, cnt_l = load_strip("mode", "Wheel_Left_Tex")
        img_c, cnt_c = load_strip("sky", "Wheel_Center_Tex")
        img_r, cnt_r = load_strip("twist", "Wheel_Right_Tex")

        mat_wl = make_wheel_material("Mat_Wheel_Left",   img_l, face_count=cnt_l, slots_per_rev=slots_per_rev, center_index=0)
        mat_wc = make_wheel_material("Mat_Wheel_Center", img_c, face_count=cnt_c, slots_per_rev=slots_per_rev, center_index=0)
        mat_wr = make_wheel_material("Mat_Wheel_Right",  img_r, face_count=cnt_r, slots_per_rev=slots_per_rev, center_index=0)
    else:
        left_syms   = ["star", "fish", "dragonfly", "clover", "frog", "lotus", "beetle", "star", "fish"]
        center_syms = ["lotus", "beetle", "clover", "fish", "frog", "dragonfly", "star", "clover", "lotus"]
        right_syms  = ["dragonfly", "lotus", "fish", "beetle", "frog", "star", "clover", "dragonfly", "fish"]
        img_l = build_wheel_strip_image("Wheel_Left_Tex", left_syms)
        img_c = build_wheel_strip_image("Wheel_Center_Tex", center_syms)
        img_r = build_wheel_strip_image("Wheel_Right_Tex", right_syms)
        mat_wl = make_wheel_material("Mat_Wheel_Left", img_l)
        mat_wc = make_wheel_material("Mat_Wheel_Center", img_c)
        mat_wr = make_wheel_material("Mat_Wheel_Right", img_r)

    build_cabinet_and_bezel(mats, col_machine, root)

    wheel_r = 0.365
    wheel_w = 0.388
    wheel_y = -0.02
    wheel_z = 0.89
    w_left   = create_wheel("Wheel_Left",   (-0.415, wheel_y, wheel_z), wheel_r, wheel_w, mat_wl, col_machine, root)
    w_center = create_wheel("Wheel_Center", ( 0.000, wheel_y, wheel_z), wheel_r, wheel_w, mat_wc, col_machine, root)
    w_right  = create_wheel("Wheel_Right",  ( 0.415, wheel_y, wheel_z), wheel_r, wheel_w, mat_wr, col_machine, root)

    lever = create_lever(mats, col_machine, root)

    build_header_and_text(mats, col_machine, root)
    build_arcade_bulbs(mats, col_machine, root)

    individual_tracks, demo_tracks = setup_animations([w_left, w_center, w_right], lever)

    cam = setup_studio_scene(col_studio)

    preview_path = os.path.join(ART_DIR, "slot-machine-preview.png")
    render_preview_grid(cam, [w_left, w_center, w_right], lever, preview_path)

    blend_path = os.path.join(ART_DIR, "slot-machine.blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export all 5 NLA clips into the .glb (unmute individual tracks during export so glTF includes all 5 clips!)
    for tr in individual_tracks:
        tr.mute = False
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_machine.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "slot-machine.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_bake_animation=True,
        export_anim_slide_to_zero=True,
    )

    print("BUILD COMPLETE:")
    print("  BLEND:", blend_path)
    print("  GLB:  ", glb_path)
    print("  PREVIEW:", preview_path)
    print("  PACKED IMAGES:", [(im.name, im.size[:], im.packed_file is not None) for im in bpy.data.images])
    for o in col_machine.objects:
        verts = len(o.data.vertices) if o.type == "MESH" else 0
        mats_n = [m.name for m in o.data.materials] if o.type == "MESH" else []
        print(f"  - {o.name:18s} loc={tuple(round(v, 3) for v in o.location)} verts={verts:6d} mats={mats_n}")


if __name__ == "__main__":
    main()
