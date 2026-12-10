"""Build the stylized 3D 'Fling Frog Frenzy' Victory Banner modular kit in Blender.

Modular Kit Hierarchy (under `WinBanner` root at origin (0,0,0), facing -Y, Z-up):
  - Banner_Ribbon       : Curved celebratory 3D ribbon banner with arched dark-emerald satin front
                          band, raised bright lime-green piping trim along top/bottom edges,
                          realistic 3D side U-folds, deep underside fold creases, and outward-flaring
                          swallowtail V-notch tails (front left clean for dynamic UI/3D text)
  - Banner_Trophy_Pivot : Clean pivot at the trophy foot center for independent wiggle/hide/scale
      - Banner_Trophy   : Exact shrunk-down reuse of the golden star chalice trophy from
                          `art/build-trophy-kit.py` (minted champagne gold, rolled rim, hollow bowl,
                          C-scroll handles, embossed 5-point star), perched on the right of the ribbon
  - Banner_LilyPad      : Separate sculpted 3D lily pad with classic front-right V-cleft notch,
                          gently upturned wavy rim, dimpled center frog seat, sculpted radial veins,
                          and packed hand-painted lily-pad textures (level in local space; gentle
                          display tilt on object transform)
  - Banner_Laurels      : Dedicated parent Empty grouping the two separate celebratory laurel sprigs:
      - Banner_Laurel_L : Separate left sculpted laurel sprig (curved tapered stem + 5 bold cupped
                          almond leaves with sunlit lime-gold to emerald veining; origin at stem base)
      - Banner_Laurel_R : Separate right sculpted laurel sprig (mirrored; origin at stem base)

Run:
  /Applications/Blender.app/Contents/MacOS/blender -b --python art/build-win-banner.py

Outputs:
  art/win-banner.blend       (clean editable scene, packed textures)
  art/win-banner.glb         (game-ready glTF, Y-up, separate modular pieces)
  art/win-banner-preview.png (4-panel multi-angle studio preview render)
"""

import bpy
import bmesh
import math
import os
import numpy as np
from mathutils import Vector, Matrix, Euler

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT_DIR, "art")


# ==============================================================================
# SHARED UTILITIES (MATCHING title-sign, shop-kit & trophy-kit)
# ==============================================================================

def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h, alpha=1.0):
    h = h.lstrip("#")
    r = srgb_to_lin(int(h[0:2], 16) / 255.0)
    g = srgb_to_lin(int(h[2:4], 16) / 255.0)
    b = srgb_to_lin(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def hex_srgb_arr(h):
    h = h.lstrip("#")
    return np.array(
        [int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0],
        dtype=np.float32,
    )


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
    if not objs:
        return None
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        apply_modifiers(o)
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


def make_packed_image(name, rgb_srgb, is_data=False):
    h, w, _ = rgb_srgb.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(rgb_srgb, 0.0, 1.0)
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=False, float_buffer=False)
    if is_data:
        try:
            img.colorspace_settings.name = "Non-Color"
        except Exception:
            pass
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    img.pack()
    return img


def _fbm_2d(u, v, seed=0, octaves=4):
    rng = np.random.default_rng(seed)
    out = np.zeros_like(u, dtype=np.float32)
    amp = 0.5
    freq = 1.0
    for _ in range(octaves):
        p1 = rng.uniform(0, 2 * math.pi)
        p2 = rng.uniform(0, 2 * math.pi)
        ang = rng.uniform(0, math.pi)
        ca, sa = math.cos(ang), math.sin(ang)
        ru = (u * ca - v * sa) * freq
        rv = (u * sa + v * ca) * freq
        n = (
            np.sin(ru * 6.283 + p1) * np.cos(rv * 6.283 + p2)
            + 0.5 * np.sin((ru + rv) * 9.1 + p2)
            + 0.35 * np.cos((ru * 1.7 - rv * 1.3) * 11.3 + p1)
        )
        out += amp * (n / 1.85)
        amp *= 0.5
        freq *= 2.07
    return out


# ==============================================================================
# PROCEDURAL PACKED TEXTURES
# ==============================================================================

def generate_ribbon_body_textures(name_prefix, w=1024, h=512):
    """Rich deep forest-emerald satin ribbon texture with subtle woven sheen,
    gentle vertical dome shading, and darker fold-edge vignette."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)  # 0..1 along ribbon length
    v = yy / float(h)  # 0..1 bottom..top across ribbon height

    # Subtle woven satin micro-twill + soft organic color variation
    twill = 0.5 + 0.5 * np.sin((u * 260.0 + v * 90.0) * math.pi)
    mottle = _fbm_2d(u * 2.5, v * 1.8, seed=31, octaves=3)

    # Rich saturated dark emerald-teal gradient matching reference banner (deep forest base, crisp contrast vs lime trim!)
    c_deep = hex_srgb_arr("#051E16")
    c_mid  = hex_srgb_arr("#0B3826")
    c_hi   = hex_srgb_arr("#124E34")

    vert_dome = np.sin(np.clip(v, 0.0, 1.0) * math.pi) ** 0.72
    top_glow = np.clip((v - 0.30) / 0.70, 0.0, 1.0)
    # Soft side-edge shading where the ribbon begins to curve into the folds
    edge_u = np.minimum(u, 1.0 - u)
    side_shade = 0.62 + 0.38 * np.clip(edge_u / 0.16, 0.0, 1.0) ** 0.65
    # Subtle dark inset groove right next to the top/bottom lime trim for crisp separation
    edge_v = np.minimum(v, 1.0 - v)
    trim_ao = 0.62 + 0.38 * np.clip(edge_v / 0.09, 0.0, 1.0)

    t1 = np.clip(vert_dome * 0.72 + top_glow * 0.28 + 0.04 * mottle, 0.0, 1.0)[..., None]
    t2 = np.clip((vert_dome * top_glow - 0.22) / 0.78, 0.0, 1.0)[..., None]

    col = c_deep * (1.0 - t1) + c_mid * t1
    col = col * (1.0 - 0.58 * t2) + c_hi * (0.58 * t2)
    col = col * (side_shade * trim_ao)[..., None] * (0.985 + 0.015 * twill[..., None])

    rough = np.clip(0.46 - 0.06 * vert_dome + 0.03 * twill + 0.02 * mottle, 0.34, 0.58)
    bump = np.clip(0.50 + 0.12 * twill + 0.06 * mottle, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
    )


def generate_ribbon_tail_textures(name_prefix, w=512, h=512):
    """Vibrant emerald-to-sunlit-lime gradient texture for the outward-flaring swallowtail ribbon tails:
    u=0 is deep tucked shadow behind the main band, u=1 is bright lime-emerald outer swallowtail tips!"""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)  # 0 = inner fold root, 1 = outer swallowtail tips
    v = yy / float(h)  # 0..1 bottom..top

    twill = 0.5 + 0.5 * np.sin((u * 140.0 + v * 70.0) * math.pi)
    mottle = _fbm_2d(u * 2.0, v * 2.0, seed=47, octaves=3)

    c_shadow = hex_srgb_arr("#062216")
    c_mid    = hex_srgb_arr("#18701E")
    c_bright = hex_srgb_arr("#46B81A")
    c_tip    = hex_srgb_arr("#72D822")

    # Smooth illumination sweep as the tail emerges from behind the banner
    t1 = np.clip((u - 0.10) / 0.42, 0.0, 1.0)[..., None]
    t2 = np.clip((u - 0.44) / 0.44, 0.0, 1.0)[..., None]
    t3 = np.clip((u - 0.78) / 0.22, 0.0, 1.0)[..., None]

    col = c_shadow * (1.0 - t1) + c_mid * t1
    col = col * (1.0 - t2) + c_bright * t2
    col = col * (1.0 - 0.48 * t3) + c_tip * (0.48 * t3)

    # Subtle vertical belly sheen & crisp trim-edge shadow
    vert_dome = 0.84 + 0.16 * (np.sin(np.clip(v, 0.0, 1.0) * math.pi) ** 0.6)
    col = col * vert_dome[..., None] * (0.985 + 0.015 * twill[..., None])

    rough = np.clip(0.46 - 0.05 * u + 0.03 * twill + 0.02 * mottle, 0.34, 0.56)
    bump = np.clip(0.50 + 0.12 * twill, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
    )


def generate_gold_textures(name_prefix, w=1024, h=1024):
    """EXACT minted bullion champagne-royal gold matched to art/build-trophy-kit.py!"""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    mottle = _fbm_2d(u * 3.0, v * 3.0, seed=55, octaves=4)
    fine_n = _fbm_2d(u * 14.0, v * 14.0, seed=103, octaves=3)

    rng = np.random.default_rng(777)
    scratches = np.zeros((h, w), dtype=np.float32)
    for _ in range(42):
        x0, y0 = rng.uniform(0.0, 1.0), rng.uniform(0.0, 1.0)
        ang = rng.uniform(0.0, math.pi)
        ln = rng.uniform(0.04, 0.18)
        dx, dy = math.cos(ang), math.sin(ang)
        px = u - x0
        py = v - y0
        proj = px * dx + py * dy
        perp = np.abs(-px * dy + py * dx)
        m_seg = (proj >= 0.0) & (proj <= ln) & (perp < 0.0022)
        if m_seg.any():
            scratches[m_seg] = np.maximum(
                scratches[m_seg], (1.0 - perp[m_seg] / 0.0022) * rng.uniform(0.35, 0.85)
            )

    pits = np.zeros((h, w), dtype=np.float32)
    for _ in range(65):
        px0, py0 = rng.uniform(0.0, 1.0), rng.uniform(0.0, 1.0)
        pr = rng.uniform(0.002, 0.0055)
        d = np.hypot(u - px0, v - py0)
        m_p = d < pr
        if m_p.any():
            pits[m_p] = np.maximum(pits[m_p], (1.0 - d[m_p] / pr) * 0.7)

    wear = np.clip(scratches * 0.55 + pits * 0.45, 0.0, 1.0)

    c_bot = hex_srgb_arr("#DEB044")
    c_mid = hex_srgb_arr("#F0CC68")
    c_top = hex_srgb_arr("#FAE08C")
    c_pat = hex_srgb_arr("#9A7120")

    t1 = np.clip(v * 1.5, 0.0, 1.0)[..., None]
    t2 = np.clip((v - 0.50) / 0.50, 0.0, 1.0)[..., None]
    col = c_bot * (1.0 - t1) + c_mid * t1
    col = col * (1.0 - t2) + c_top * t2
    col = col * (0.96 + 0.04 * mottle[..., None])
    col = col * (1.0 - 0.24 * wear[..., None]) + c_pat * (0.24 * wear[..., None])

    rough = np.clip(0.155 + 0.035 * mottle + 0.020 * fine_n + 0.22 * wear, 0.11, 0.42)
    bump = np.clip(0.55 + 0.06 * fine_n - 0.35 * scratches - 0.42 * pits, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
    )


def generate_lilypad_textures(name_prefix, w=1024, h=1024):
    """Stylized hand-painted pond lilypad radial albedo, roughness & vein bump textures!
    UV is centered at (0.5, 0.5) with radius 0.48 corresponding to the outer rim."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    du = (xx / float(w) - 0.5) / 0.48
    dv = (yy / float(h) - 0.5) / 0.48
    r = np.clip(np.hypot(du, dv), 0.0, 1.2)
    ang = np.arctan2(dv, du)

    mottle = _fbm_2d(du * 1.8 + 0.5, dv * 1.8 + 0.5, seed=88, octaves=4)

    # 13 primary radiating veins + subtle secondary forks near outer half
    n_veins = 13.0
    ang_warp = ang + 0.045 * np.sin(r * 5.0 + ang * 3.0) + 0.035 * mottle
    v_primary = np.abs(np.sin(ang_warp * n_veins * 0.5))
    vein_main = np.exp(-((v_primary / 0.075) ** 2)) * np.clip((r - 0.05) / 0.12, 0.0, 1.0) * (1.0 - 0.35 * np.clip((r - 0.72) / 0.28, 0.0, 1.0))

    # Secondary forked veins branching out for r > 0.42
    v_fork = np.abs(np.sin((ang_warp * n_veins + 0.5 * math.pi) * 1.0))
    vein_sec = np.exp(-((v_fork / 0.09) ** 2)) * np.clip((r - 0.42) / 0.16, 0.0, 1.0) * (1.0 - 0.45 * np.clip((r - 0.80) / 0.20, 0.0, 1.0)) * 0.55

    vein_all = np.clip(np.maximum(vein_main, vein_sec), 0.0, 1.0)

    # Lush saturated frog-pond lilypad palette (stays rich & juicy even facing overhead studio key light!)
    c_center    = hex_srgb_arr("#0B3E06")
    c_mid       = hex_srgb_arr("#1D7A0B")
    c_rim       = hex_srgb_arr("#4CC012")
    c_vein      = hex_srgb_arr("#7AE620")
    c_edge_dark = hex_srgb_arr("#135208")

    t1 = np.clip(r / 0.56, 0.0, 1.0)[..., None]
    t2 = np.clip((r - 0.50) / 0.46, 0.0, 1.0)[..., None]
    col = c_center * (1.0 - t1) + c_mid * t1
    col = col * (1.0 - t2) + c_rim * t2

    center_ao = 0.74 + 0.26 * np.clip(r / 0.24, 0.0, 1.0)
    col = col * center_ao[..., None] * (0.94 + 0.08 * mottle[..., None])

    col = col * (1.0 - 0.36 * vein_all[..., None]) + c_vein * (0.36 * vein_all[..., None])
    outer_wrap = np.clip((r - 0.94) / 0.14, 0.0, 1.0)[..., None]
    col = col * (1.0 - 0.45 * outer_wrap) + c_edge_dark * (0.45 * outer_wrap)

    rough = np.clip(0.62 - 0.08 * vein_all - 0.04 * np.clip(r, 0, 1) + 0.04 * mottle, 0.48, 0.72)
    bump = np.clip(0.46 + 0.40 * vein_main + 0.20 * vein_sec + 0.06 * mottle, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
    )


def generate_laurel_leaf_texture(name_prefix, w=512, h=512):
    """Crisp celebratory laurel leaf albedo + bump texture:
    deep olive-emerald base -> vibrant spring green -> bright sunlit golden-lime tip, with pale midrib."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)  # 0..1 across width (0.5 = midrib)
    v = yy / float(h)  # 0..1 base -> tip

    cb = hex_srgb_arr("#1A5E0E")
    cm = hex_srgb_arr("#4AB818")
    ct = hex_srgb_arr("#A8EE24")
    cv = hex_srgb_arr("#CEF84C")

    t1 = np.clip(v / 0.50, 0.0, 1.0)[..., None]
    t2 = np.clip((v - 0.42) / 0.58, 0.0, 1.0)[..., None]
    col = cb * (1.0 - t1) + cm * t1
    col = col * (1.0 - t2) + ct * t2

    du = np.abs(u - 0.5)
    midrib = np.exp(-((du / 0.036) ** 2)) * (1.0 - 0.52 * v)
    vein_wave = np.sin((v * 11.0 - du * 8.5) * math.pi)
    veins = np.clip((vein_wave - 0.62) / 0.38, 0.0, 1.0) * (1.0 - np.exp(-((du / 0.065) ** 2))) * (1.0 - v * 0.45)
    margin_shade = 1.0 - 0.14 * np.clip((du - 0.32) / 0.18, 0.0, 1.0)

    col = col * margin_shade[..., None]
    col = col * (1.0 - 0.48 * midrib[..., None]) + cv * (0.48 * midrib[..., None])
    col = col * (1.0 - 0.18 * veins[..., None]) + cv * (0.18 * veins[..., None])

    bump = np.clip(0.48 + 0.36 * midrib + 0.14 * veins, 0.0, 1.0)
    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
    )


# ==============================================================================
# MATERIALS
# ==============================================================================

def make_mat(
    name,
    img_albedo=None,
    color_hex=None,
    img_rough=None,
    roughness=0.45,
    img_bump=None,
    bump_strength=0.16,
    bump_distance=0.012,
    metallic=0.0,
    coat=0.0,
    coat_roughness=0.12,
    specular=0.42,
    subsurface=0.0,
    sheen=0.0,
):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")

    if color_hex is not None:
        bsdf.inputs["Base Color"].default_value = hex_rgba(color_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Sheen Weight" in bsdf.inputs and sheen > 0:
        bsdf.inputs["Sheen Weight"].default_value = sheen
    if "Subsurface Weight" in bsdf.inputs and subsurface > 0:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
        if "Subsurface Scale" in bsdf.inputs:
            bsdf.inputs["Subsurface Scale"].default_value = 0.02

    if img_albedo is not None:
        tex_c = nodes.new("ShaderNodeTexImage")
        tex_c.image = img_albedo
        tex_c.extension = "EXTEND"
        links.new(tex_c.outputs["Color"], bsdf.inputs["Base Color"])

    if img_rough is not None:
        tex_r = nodes.new("ShaderNodeTexImage")
        tex_r.image = img_rough
        tex_r.extension = "EXTEND"
        links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    if img_bump is not None:
        tex_b = nodes.new("ShaderNodeTexImage")
        tex_b.image = img_bump
        tex_b.extension = "EXTEND"
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = bump_distance
        links.new(tex_b.outputs["Color"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def create_materials():
    m = {}

    # 1. Banner Ribbon materials
    rb_c, rb_r, rb_b = generate_ribbon_body_textures("Banner_Body")
    rt_c, rt_r, rt_b = generate_ribbon_tail_textures("Banner_Tail")

    m["banner_body"] = make_mat(
        "Mat_Banner_Body", img_albedo=rb_c, img_rough=rb_r, img_bump=rb_b,
        bump_strength=0.08, bump_distance=0.005, coat=0.10, coat_roughness=0.28,
        specular=0.34, sheen=0.06,
    )
    m["banner_trim"] = make_mat(
        "Mat_Banner_Trim", color_hex="#7AE822",
        roughness=0.28, coat=0.32, coat_roughness=0.14, specular=0.44, subsurface=0.05,
    )
    m["banner_fold"] = make_mat(
        "Mat_Banner_Fold", color_hex="#051B12",
        roughness=0.60, coat=0.04, specular=0.24, sheen=0.08,
    )
    m["banner_tail"] = make_mat(
        "Mat_Banner_Tail", img_albedo=rt_c, img_rough=rt_r, img_bump=rt_b,
        bump_strength=0.08, bump_distance=0.005, coat=0.12, coat_roughness=0.24,
        specular=0.34, sheen=0.06,
    )

    # 2. Shrunk-down Trophy minted champagne-gold materials (exact match to trophy-kit.glb!)
    g_c, g_r, g_b = generate_gold_textures("BannerTrophy_Gold")
    m["gold_main"] = make_mat(
        "Mat_Trophy_Gold", img_albedo=g_c, img_rough=g_r, img_bump=g_b,
        bump_strength=0.06, bump_distance=0.004, metallic=0.98, specular=0.50,
    )
    m["gold_star"] = make_mat(
        "Mat_Trophy_Star", color_hex="#FBE394", roughness=0.13, metallic=1.00, specular=0.55,
    )
    m["gold_deep"] = make_mat(
        "Mat_Trophy_GoldDeep", color_hex="#B8882C", roughness=0.28, metallic=0.96, specular=0.50,
    )
    m["gold_trim"] = make_mat(
        "Mat_Trophy_GoldTrim", color_hex="#F4D374", roughness=0.15, metallic=1.00, specular=0.52,
    )

    # 3. Separate LilyPad materials
    lp_c, lp_r, lp_b = generate_lilypad_textures("Banner_LilyPad")
    m["lilypad_top"] = make_mat(
        "Mat_Banner_LilyPad", img_albedo=lp_c, img_rough=lp_r, img_bump=lp_b,
        bump_strength=0.30, bump_distance=0.010, coat=0.02, coat_roughness=0.30,
        specular=0.22, subsurface=0.04,
    )
    m["lilypad_under"] = make_mat(
        "Mat_Banner_LilyPad_Under", color_hex="#155210",
        roughness=0.56, coat=0.04, specular=0.24,
    )

    # 4. Separate Laurel sprig materials
    lr_c, lr_b = generate_laurel_leaf_texture("Banner_Laurel")
    m["laurel_leaf"] = make_mat(
        "Mat_Banner_Laurel", img_albedo=lr_c, img_bump=lr_b,
        bump_strength=0.24, bump_distance=0.008, roughness=0.40, coat=0.10,
        coat_roughness=0.18, specular=0.34, subsurface=0.04,
    )
    m["laurel_stem"] = make_mat(
        "Mat_Banner_LaurelStem", color_hex="#2E7C14",
        roughness=0.48, coat=0.06, specular=0.28,
    )

    return m


# ==============================================================================
# PART 1: BANNER_RIBBON (CURVED 3D RIBBON + RAISED LIME TRIM + FOLDS + TAILS)
# ==============================================================================

def _ribbon_profile_loop(half_h, body_half_t, trim_h, trim_proud):
    """Return a closed 2D cross-section loop [(local_y_normal, local_z, v_uv, mat_idx), ...]
    around the ribbon thickness:
      - local_y_normal < 0 is front face, > 0 is back face
      - mat_idx: 0 = main body/tail face, 1 = bright lime trim border
    Ordered counter-clockwise so sweeping along +tangent produces outward normals."""
    inner_h = half_h - trim_h
    r_trim = trim_h * 0.50
    t_trim = body_half_t + trim_proud

    # Trace around the cross-section:
    # 1. Front body face from bottom-trim-seam up to top-trim-seam
    pts = []
    n_body = 6
    for i in range(n_body + 1):
        f = i / float(n_body)  # 0 (bottom) -> 1 (top)
        z = -inner_h + f * (2.0 * inner_h)
        # Subtle outward pillow bulge in center of satin band
        bulge = 0.005 * math.sin(f * math.pi)
        pts.append((-(body_half_t + bulge), z, f, 0))

    # 2. Top raised rounded lime piping bead (front -> top crest -> back)
    # Center of top piping bead at z = inner_h + r_trim
    zc_top = inner_h + r_trim
    top_bead = [
        (-body_half_t * 1.02, inner_h + 0.002),
        (-t_trim,             inner_h + r_trim * 0.55),
        (-t_trim * 0.92,      zc_top + r_trim * 0.55),
        (-t_trim * 0.42,      half_h),
        ( 0.0,                half_h + 0.003),
        ( t_trim * 0.42,      half_h),
        ( t_trim * 0.92,      zc_top + r_trim * 0.55),
        ( t_trim,             inner_h + r_trim * 0.55),
        ( body_half_t * 1.02, inner_h + 0.002),
    ]
    for ny, nz in top_bead:
        pts.append((ny, nz, 1.0, 1))

    # 3. Back body face from top-trim-seam down to bottom-trim-seam
    for i in range(n_body + 1):
        f = 1.0 - i / float(n_body)
        z = -inner_h + f * (2.0 * inner_h)
        bulge = 0.004 * math.sin(f * math.pi)
        pts.append((body_half_t + bulge, z, f, 0))

    # 4. Bottom raised rounded lime piping bead (back -> bottom crest -> front)
    zc_bot = -(inner_h + r_trim)
    bot_bead = [
        ( body_half_t * 1.02, -(inner_h + 0.002)),
        ( t_trim,             -(inner_h + r_trim * 0.55)),
        ( t_trim * 0.92,      zc_bot - r_trim * 0.55),
        ( t_trim * 0.42,      -half_h),
        ( 0.0,                -(half_h + 0.003)),
        (-t_trim * 0.42,      -half_h),
        (-t_trim * 0.92,      zc_bot - r_trim * 0.55),
        (-t_trim,             -(inner_h + r_trim * 0.55)),
        (-body_half_t * 1.02, -(inner_h + 0.002)),
    ]
    for ny, nz in bot_bead:
        pts.append((ny, nz, 0.0, 1))

    return pts


def _sweep_ribbon_strip(
    name, spine_frames, profile, mats_list, col,
    cap_start=True, cap_end=True, end_notch_fn=None, u_world_x_range=None,
):
    """Sweep a closed cross-section profile along spine_frames = [(pos, tang, normal, up, u_uv, h_scale), ...].
    Optional end_notch_fn(s_frac, v_signed) returns an along-tangent offset for swallowtail V-notches!
    Optional u_world_x_range=(x0, x1) computes u_uv linearly from |world.x| so V-notch indentation
    never warps the texture gradient into a chevron!"""
    bm = bmesh.new()
    n_prof = len(profile)
    n_spine = len(spine_frames)
    rings = []

    for si, (pos, tang, nrm, up, u_uv, h_sc) in enumerate(spine_frames):
        s_frac = si / float(max(1, n_spine - 1))
        ring = []
        for py, pz, v_uv, mi in profile:
            v_signed = max(-1.0, min(1.0, pz / max(max(abs(p[1]) for p in profile), 1e-4)))
            p_world = pos + nrm * py + up * (pz * h_sc)
            if end_notch_fn is not None:
                dt = end_notch_fn(s_frac, v_signed)
                p_world = p_world + tang * dt
            u_use = u_uv
            if u_world_x_range is not None:
                x0, x1 = u_world_x_range
                u_use = max(0.01, min(0.99, (abs(p_world.x) - x0) / max(x1 - x0, 1e-4)))
            ring.append((bm.verts.new(p_world), u_use, v_uv, mi))
        rings.append(ring)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for si in range(n_spine - 1):
        for pi in range(n_prof):
            pn = (pi + 1) % n_prof
            p0 = rings[si][pi]
            p1 = rings[si + 1][pi]
            p2 = rings[si + 1][pn]
            p3 = rings[si][pn]
            # Assign trim material if either edge vertex is trim
            mi = 1 if (p0[3] == 1 and p3[3] == 1) else p0[3]
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            f.material_index = mi
            for lp, pt in zip(f.loops, (p0, p1, p2, p3)):
                lp[uv_layer].uv = (pt[1], pt[2])

    # Clean beveled quad/tri caps on open ends using exact front-to-back profile pairing
    # so the concave swallowtail V-notch stays 100% open & razor-crisp with zero spanning web!
    def add_end_cap(ring, tang_out, reverse, mat_idx, bevel_rim=False):
        target_ring = ring
        if bevel_rim:
            cap_ring_a = []
            for pi, (v_orig, u_uv, v_uv, _mi) in enumerate(ring):
                p_a = v_orig.co + tang_out * 0.006
                cap_ring_a.append((bm.verts.new(p_a), u_uv, v_uv, mat_idx))
            for pi in range(n_prof):
                pn = (pi + 1) % n_prof
                p0, p1, p2, p3 = ring[pi], cap_ring_a[pi], cap_ring_a[pn], ring[pn]
                f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
                f.material_index = mat_idx
                for lp, pt in zip(f.loops, (p0, p1, p2, p3)):
                    lp[uv_layer].uv = (pt[1], pt[2])
            target_ring = cap_ring_a

        # Profile layout from _ribbon_profile_loop (n_body = 6, 9 bead points top & bot -> 32 total):
        #   0..6   : front body (bottom -> top)
        #   7..15  : top bead   (front -> apex 11 -> back)
        #   16..22 : back body  (top -> bottom)
        #   23..31 : bot bead   (back -> apex 27 -> front)
        # Exact opposite across thickness: front_idx k (0..11) pairs with back_idx (22 - k) mod 32!
        # Let's verify:
        #   k=0  (bot-front) -> 22 (bot-back)
        #   k=6  (top-front) -> 16 (top-back)
        #   k=10 (near top apex) -> 12 (near top apex), closing triangle at k=11 (top apex)
        #   k=-1 (31, bot-front bead) -> 23 (bot-back bead), ..., k=-4 (28) -> 26, closing triangle at 27 (bot apex)!
        def add_cap_poly(v_list):
            uniq = []
            for v in v_list:
                if not uniq or v != uniq[-1]:
                    uniq.append(v)
            if len(uniq) > 1 and uniq[0] == uniq[-1]:
                uniq.pop()
            if len(uniq) >= 3:
                if reverse:
                    uniq = list(reversed(uniq))
                try:
                    f = bm.faces.new(uniq)
                    f.material_index = mat_idx
                    f.smooth = False
                    for lp in f.loops:
                        lp[uv_layer].uv = (0.98, 0.5)
                except ValueError:
                    pass

        # Sweep cleanly from bottom apex (27) up through front/back body to top apex (11)!
        # Front chain (bottom apex -> front body -> top apex): 27, 28, 29, 30, 31, 0, 1, ..., 10, 11
        # Back  chain (bottom apex -> back  body -> top apex): 27, 26, 25, 24, 23, 22, 21, ..., 12, 11
        front_chain = [27, 28, 29, 30, 31, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
        back_chain  = [27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11]
        for idx in range(len(front_chain) - 1):
            f0, f1 = front_chain[idx], front_chain[idx + 1]
            b0, b1 = back_chain[idx], back_chain[idx + 1]
            add_cap_poly([target_ring[f0][0], target_ring[f1][0], target_ring[b1][0], target_ring[b0][0]])

    if cap_start:
        add_end_cap(rings[0], -spine_frames[0][1], reverse=True, mat_idx=0, bevel_rim=False)
    if cap_end:
        add_end_cap(rings[-1], spine_frames[-1][1], reverse=False, mat_idx=1, bevel_rim=(end_notch_fn is not None))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mt in mats_list:
        mesh.materials.append(mt)
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    # Keep smooth shading on curved surfaces while preserving flat crisp end-cap normals!
    for poly in mesh.polygons:
        if poly.area > 0:
            pass
    # Only smooth faces that aren't explicit flat end caps
    mesh.update()
    return obj


def banner_front_center_yz(x):
    """Exact center-line (y, z) of the main arched front banner at horizontal coordinate x."""
    u = max(-1.0, min(1.0, x / 1.22))
    y = -0.155 + 0.115 * (u * u)
    z = 0.455 + 0.068 * (1.0 - u * u) - 0.068
    # Wait: simplify clearly:
    # At x=0 (u=0): y = -0.155, z = 0.465
    # At x=±1.22 (u=±1): y = -0.040, z = 0.395
    z = 0.395 + 0.070 * (1.0 - u * u)
    return y, z


def build_banner_ribbon(mats, col, root):
    """Build the complete curved 3D celebratory ribbon banner (`Banner_Ribbon`):
      1. Main gently-arched front ribbon band with rounded U-turn wrap at both left & right ends
         and sculpted raised bright lime-green top & bottom piping borders
      2. Recessed dark-emerald fold-return creases tucked neatly beneath both ends
      3. Outward-flaring left & right swallowtail V-notch ribbon tails with bright lime trim
    """
    parts = []
    half_h = 0.228       # Total main band height ≈ 0.456 m
    body_half_t = 0.017  # Solid chunky 3D satin thickness (~0.034 m)
    trim_h = 0.036       # Crisp vibrant lime border height along top & bottom
    trim_proud = 0.008   # Piping stands slightly proud of the dark green ribbon face

    profile_main = _ribbon_profile_loop(half_h, body_half_t, trim_h, trim_proud)
    profile_tail = _ribbon_profile_loop(half_h * 0.87, body_half_t * 0.90, trim_h * 0.92, trim_proud * 0.90)

    # --------------------------------------------------------------------------
    # 1. MAIN FRONT BAND + SMOOTH ROUNDED LEFT/RIGHT SIDE CURLS
    # Parameterize a smooth continuous path from left rear tuck -> left U-curl ->
    # arched front face (-1.18..+1.18) -> right U-curl -> right rear tuck!
    # --------------------------------------------------------------------------
    # Build dense spine points (x, y, z, u_tex, h_scale)
    raw_pts = []

    # Left wrap-around curl (from tucked back-left around to front-left edge x = -1.16)
    # U-turn arc in XY around center (-1.16, +0.018), radius = 0.058, angle from ~155 deg -> -90 deg
    curl_cx = 1.16
    curl_r = 0.056
    curl_cy = -0.040 + curl_r  # = +0.016, so at angle -90 deg, y = -0.040 (exact match to front end!)
    z_end = 0.395

    n_curl = 10
    # Left curl: starts tucked slightly inward behind left end, sweeps around outer left bend to front!
    for i in range(n_curl):
        t = i / float(n_curl)  # 0 -> <1
        ang = math.radians(115.0 + t * 155.0)  # 115 deg (back-inward) -> 180 deg (leftmost) -> 270 deg (-90 front)
        x = -curl_cx + curl_r * math.cos(ang)
        y = curl_cy + curl_r * math.sin(ang)
        # Drop slightly in Z as it curls behind into the fold
        z = z_end - 0.045 * ((1.0 - t) ** 1.6)
        raw_pts.append((Vector((x, y, z)), 0.02 * t, 0.96 + 0.04 * t))

    # Main arched front band: x from -1.16 to +1.16
    n_front = 44
    for i in range(n_front + 1):
        f = i / float(n_front)
        u = f * 2.0 - 1.0
        x = u * curl_cx
        y, z = banner_front_center_yz(x)
        # Very slight widening at the proud center arch
        h_sc = 1.0 + 0.03 * (1.0 - u * u)
        raw_pts.append((Vector((x, y, z)), 0.02 + 0.96 * f, h_sc))

    # Right curl: mirrors left curl (270 deg / -90 deg -> 0 deg rightmost -> 65 deg back-inward)
    for i in range(1, n_curl + 1):
        t = i / float(n_curl)
        ang = math.radians(-90.0 + t * 155.0)
        x = curl_cx + curl_r * math.cos(ang)
        y = curl_cy + curl_r * math.sin(ang)
        z = z_end - 0.045 * (t ** 1.6)
        raw_pts.append((Vector((x, y, z)), 0.98 + 0.02 * t, 1.0 - 0.04 * t))

    # Build smooth orthogonal frames along the spine (normal pointing outward/front!)
    spine_main = []
    n_raw = len(raw_pts)
    world_up = Vector((0.0, 0.0, 1.0))
    for i in range(n_raw):
        p = raw_pts[i][0]
        if i == 0:
            tang = (raw_pts[1][0] - p).normalized()
        elif i == n_raw - 1:
            tang = (p - raw_pts[i - 1][0]).normalized()
        else:
            tang = (raw_pts[i + 1][0] - raw_pts[i - 1][0]).normalized()
        # Horizontal tangent projected onto XY gives clean vertical banner walls!
        tang_xy = Vector((tang.x, tang.y, 0.0)).normalized()
        # Outward normal = right-hand perpendicular in XY pointing toward -Y along the front (+X tang)
        # For tang_xy = (1, 0, 0), tang_xy.cross(world_up) = (0, -1, 0) = FRONT (-Y)!
        # Wait: in our profile, local_y_normal < 0 is FRONT, so nrm should point BACK (+Y) along front!
        nrm = world_up.cross(tang_xy).normalized()  # For tang=(1,0,0): (0,0,1)x(1,0,0) = (0,1,0) = +Y (back)!
        up = world_up.copy()
        spine_main.append((p, tang, nrm, up, raw_pts[i][1], raw_pts[i][2]))

    parts.append(_sweep_ribbon_strip(
        "Banner_FrontBand", spine_main, profile_main,
        [mats["banner_body"], mats["banner_trim"]], col,
        cap_start=True, cap_end=True,
    ))

    # --------------------------------------------------------------------------
    # 2. DARK UNDERSIDE FOLD CREASES & OUTWARD SWALLOWTAIL TAILS (LEFT & RIGHT)
    # --------------------------------------------------------------------------
    for side, tag in [(-1.0, "L"), (1.0, "R")]:
        # 2a. Recessed dark fold bridge tucked seamlessly inside the U-curl & into the tail root!
        fold_ctrl = [
            Vector((side * 1.17,  0.048, 0.356)),  # Buried cleanly inside rear U-curl wall!
            Vector((side * 1.05,  0.086, 0.296)),  # Sweeping down-inward creating crisp dark triangle crease
            Vector((side * 0.90,  0.114, 0.246)),  # Buried cleanly inside swallowtail tail root!
        ]
        fold_frames = []
        n_f = 12
        for i in range(n_f + 1):
            t = i / float(n_f)
            mt = 1.0 - t
            p = (mt * mt) * fold_ctrl[0] + (2 * mt * t) * fold_ctrl[1] + (t * t) * fold_ctrl[2]
            dp = 2 * mt * (fold_ctrl[1] - fold_ctrl[0]) + 2 * t * (fold_ctrl[2] - fold_ctrl[1])
            tang = dp.normalized()
            tang_xy = Vector((tang.x, tang.y, 0.0)).normalized()
            nrm = (world_up.cross(tang_xy) * side).normalized()
            if nrm.y < 0:
                nrm = -nrm
            fold_frames.append((p, tang, nrm, world_up.copy(), t, 0.90))

        parts.append(_sweep_ribbon_strip(
            f"Banner_Fold_{tag}", fold_frames, profile_tail,
            [mats["banner_fold"], mats["banner_fold"]], col,
            cap_start=True, cap_end=True,
        ))

        # 2b. Outward-flaring Swallowtail Ribbon Tail (sweeps smoothly from behind the main band
        # outward with a graceful subtle drape & bold clean V-notch swallowtail cut!)
        tail_ctrl = [
            Vector((side * 0.90,  0.114, 0.246)),  # Root overlaps cleanly with Banner_Fold!
            Vector((side * 1.18,  0.108, 0.242)),  # Emerging gracefully beneath the side U-curl
            Vector((side * 1.42,  0.092, 0.232)),  # Gentle natural outward drape
            Vector((side * 1.62,  0.072, 0.238)),  # Outer swallowtail tip plane
        ]
        tail_frames = []
        n_t = 24
        for i in range(n_t + 1):
            t = i / float(n_t)
            mt = 1.0 - t
            p = (
                (mt ** 3) * tail_ctrl[0]
                + 3 * (mt ** 2) * t * tail_ctrl[1]
                + 3 * mt * (t ** 2) * tail_ctrl[2]
                + (t ** 3) * tail_ctrl[3]
            )
            dp = (
                3 * (mt ** 2) * (tail_ctrl[1] - tail_ctrl[0])
                + 6 * mt * t * (tail_ctrl[2] - tail_ctrl[1])
                + 3 * (t ** 2) * (tail_ctrl[3] - tail_ctrl[2])
            )
            tang = dp.normalized()
            tang_xy = Vector((tang.x, tang.y, 0.0)).normalized()
            nrm = world_up.cross(tang_xy).normalized()
            if nrm.y < 0:
                nrm = -nrm
            # Sleek natural ribbon proportion flaring slightly toward outer tips
            h_sc = 0.88 + 0.10 * (t ** 1.2)
            up_tilt = (world_up + Vector((side * 0.09 * t, 0.0, 0.0))).normalized()
            tail_frames.append((p, tang, nrm, up_tilt, t, h_sc))

        # Bold crisp swallowtail V-notch indented cleanly at the outer end (s_frac -> 1.0)
        def make_notch_fn():
            def notch_fn(s_frac, v_signed):
                if s_frac <= 0.44:
                    return 0.0
                w = (s_frac - 0.44) / 0.56
                w = w * w * (3.0 - 2.0 * w)
                v_abs = math.sqrt(v_signed * v_signed + 0.008) / math.sqrt(1.008)
                indent = -0.235 * (1.0 - v_abs)
                flare_asym = 0.024 * (-v_signed)
                return w * (indent + flare_asym)
            return notch_fn

        parts.append(_sweep_ribbon_strip(
            f"Banner_Tail_{tag}", tail_frames, profile_tail,
            [mats["banner_tail"], mats["banner_trim"]], col,
            cap_start=True, cap_end=True,
            end_notch_fn=make_notch_fn(),
            u_world_x_range=(0.90, 1.62),
        ))

    rib_obj = join_objects(parts, "Banner_Ribbon", col, parent=root, origin=(0.0, -0.05, 0.42))
    # Preserve crisp shading across sharp swallowtail V-notch end-cap edges using smooth-by-angle!
    bm_s = bmesh.new()
    bm_s.from_mesh(rib_obj.data)
    for f in bm_s.faces:
        f.smooth = True
    bm_s.to_mesh(rib_obj.data)
    bm_s.free()
    # Mark edges sharper than 48 deg sharp via split edges or auto-smooth normals
    rib_obj.data.update()
    mod_es = rib_obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
    mod_es.split_angle = math.radians(52.0)
    mod_es.use_edge_angle = True
    apply_modifiers(rib_obj)
    return rib_obj


# ==============================================================================
# PART 2: BANNER_TROPHY (EXACT SHRUNK-DOWN REUSE FROM art/build-trophy-kit.py!)
# ==============================================================================

def _create_lathe_uv(name, profile_rzm, segs, mats_list, col):
    """Lathe a smooth revolved surface from [(r, z, mat_idx), ...] with clean cylindrical UVs."""
    bm = bmesh.new()
    rings = []
    zs = [p[1] for p in profile_rzm]
    z_min, z_max = min(zs), max(zs)
    z_span = max(z_max - z_min, 1e-4)

    for r, z, mi in profile_rzm:
        v_uv = (z - z_min) / z_span
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append((bm.verts.new((r * math.cos(a), r * math.sin(a), z)), s / float(segs), v_uv, mi))
        rings.append(ring)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for i in range(len(rings) - 1):
        mi = profile_rzm[i][2]
        for s in range(segs):
            sn = (s + 1) % segs
            p0, p1, p2, p3 = rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            f.material_index = mi
            for lp, pt in zip(f.loops, (p0, p1, p2, p3)):
                lp[uv_layer].uv = (pt[1], pt[2])

    for r_idx, rev in [(0, True), (len(rings) - 1, False)]:
        r0, z0, mi0 = profile_rzm[r_idx]
        if r0 > 1e-4:
            c_v = bm.verts.new((0.0, 0.0, z0))
            ring = rings[r_idx]
            for s in range(segs):
                sn = (s + 1) % segs
                vs = (c_v, ring[sn][0], ring[s][0]) if rev else (c_v, ring[s][0], ring[sn][0])
                f = bm.faces.new(vs)
                f.material_index = mi0
                for lp in f.loops:
                    lp[uv_layer].uv = (0.5, (z0 - z_min) / z_span)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mt in mats_list:
        mesh.materials.append(mt)
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    set_smooth(obj)
    return obj


def _create_trophy_handle(name, side, mat, col):
    """Exact chunky C-scroll golden trophy handle from art/build-trophy-kit.py."""
    ctrl_pts = [
        (0.245, 0.675),
        (0.325, 0.680),
        (0.415, 0.635),
        (0.422, 0.525),
        (0.375, 0.425),
        (0.295, 0.370),
        (0.185, 0.375),
    ]
    n_ctrl = len(ctrl_pts)
    pts, rads = [], []
    segs_per = 4
    for i in range(n_ctrl - 1):
        p0 = ctrl_pts[max(0, i - 1)]
        p1 = ctrl_pts[i]
        p2 = ctrl_pts[i + 1]
        p3 = ctrl_pts[min(n_ctrl - 1, i + 2)]
        steps = segs_per if i < n_ctrl - 2 else segs_per + 1
        for k in range(steps):
            t = k / float(segs_per)
            t2, t3 = t * t, t * t * t
            x = 0.5 * (
                (2 * p1[0]) + (-p0[0] + p2[0]) * t
                + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
            )
            z = 0.5 * (
                (2 * p1[1]) + (-p0[1] + p2[1]) * t
                + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
            )
            u_glob = (i + t) / float(n_ctrl - 1)
            rad = 0.044 + 0.009 * math.sin(u_glob * math.pi)
            pts.append(Vector((side * x, 0.0, z)))
            rads.append(rad)

    bm = bmesh.new()
    segs = 12
    rings = []
    n = len(pts)
    for i in range(n):
        p = pts[i]
        if i == 0:
            tang = (pts[1] - p).normalized()
        elif i == n - 1:
            tang = (p - pts[i - 1]).normalized()
        else:
            tang = (pts[i + 1] - pts[i - 1]).normalized()
        ref = Vector((0, 1, 0))
        u_ax = tang.cross(ref).normalized()
        v_ax = ref
        ring = []
        v_uv = i / float(max(1, n - 1))
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            off = u_ax * (math.cos(a) * rads[i]) + v_ax * (math.sin(a) * rads[i] * 0.88)
            ring.append((bm.verts.new(p + off), s / float(segs), v_uv))
        rings.append(ring)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for i in range(n - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            p0, p1, p2, p3 = rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            for lp, pt in zip(f.loops, (p0, p1, p2, p3)):
                lp[uv_layer].uv = (pt[1], pt[2])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def _create_embossed_star(name, center_z, bowl_rad_fn, facing_sign, mat, col):
    """Exact embossed rounded 5-point star emblem from art/build-trophy-kit.py."""
    r_outer, r_inner = 0.145, 0.068
    raw = []
    for k in range(10):
        a = math.pi * 0.5 + k * (math.pi / 5.0)
        r = r_outer if (k % 2 == 0) else r_inner
        raw.append((r * math.cos(a), r * math.sin(a)))

    outline = []
    n_raw = len(raw)
    f_frac, sub = 0.24, 4
    for i in range(n_raw):
        p_prev, p_cur, p_next = raw[(i - 1) % n_raw], raw[i], raw[(i + 1) % n_raw]
        a_pt = (p_cur[0] + (p_prev[0] - p_cur[0]) * f_frac, p_cur[1] + (p_prev[1] - p_cur[1]) * f_frac)
        b_pt = (p_cur[0] + (p_next[0] - p_cur[0]) * f_frac, p_cur[1] + (p_next[1] - p_cur[1]) * f_frac)
        for s in range(sub + 1):
            t = s / float(sub)
            mt = 1.0 - t
            qx = mt * mt * a_pt[0] + 2 * mt * t * p_cur[0] + t * t * b_pt[0]
            qy = mt * mt * a_pt[1] + 2 * mt * t * p_cur[1] + t * t * b_pt[1]
            outline.append((qx, qy))
    n_samp = len(outline)

    bm = bmesh.new()
    ring_levels = [
        (0.35, 0.028),
        (0.70, 0.024),
        (0.92, 0.015),
        (1.00, 0.004),
        (1.02, -0.022),
    ]

    def map_to_cup(sx, sz, extra_y):
        z_w = center_z + sz
        r_cup = bowl_rad_fn(z_w)
        theta = sx / max(r_cup, 0.1)
        r_tot = r_cup + extra_y
        return Vector((r_tot * math.sin(theta), facing_sign * r_tot * math.cos(theta), z_w))

    center_v = bm.verts.new(map_to_cup(0.0, 0.0, 0.032))
    rings = []
    for sc, ey in ring_levels:
        rings.append([bm.verts.new(map_to_cup(ox * sc, oz * sc, ey)) for ox, oz in outline])

    for i in range(n_samp):
        inext = (i + 1) % n_samp
        verts = (center_v, rings[0][i], rings[0][inext]) if facing_sign < 0 else (center_v, rings[0][inext], rings[0][i])
        bm.faces.new(verts)
    for r_idx in range(len(rings) - 1):
        for i in range(n_samp):
            inext = (i + 1) % n_samp
            if facing_sign < 0:
                bm.faces.new((rings[r_idx][i], rings[r_idx + 1][i], rings[r_idx + 1][inext], rings[r_idx][inext]))
            else:
                bm.faces.new((rings[r_idx][i], rings[r_idx][inext], rings[r_idx + 1][inext], rings[r_idx + 1][i]))

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, max(0.05, min(0.95, (lp.vert.co.z - (center_z - r_outer)) / (2.0 * r_outer))))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_banner_trophy(mats, col, root, scale=0.45):
    """Build the shrunk-down golden trophy cup (exact geometry & materials from trophy-kit.glb)
    mounted proudly on the right side of the front ribbon inside its own `Banner_Trophy_Pivot`."""
    parts = []
    profile = [
        (0.215, 0.000, 1),
        (0.220, 0.012, 1),
        (0.218, 0.052, 1),
        (0.195, 0.068, 2),
        (0.168, 0.078, 0),
        (0.160, 0.112, 0),
        (0.125, 0.132, 2),
        (0.072, 0.155, 0),
        (0.068, 0.190, 0),
        (0.105, 0.210, 1),
        (0.112, 0.226, 1),
        (0.104, 0.242, 1),
        (0.072, 0.258, 2),
        (0.085, 0.285, 0),
        (0.145, 0.320, 0),
        (0.205, 0.375, 0),
        (0.244, 0.450, 0),
        (0.264, 0.535, 0),
        (0.274, 0.625, 0),
        (0.278, 0.700, 0),
        (0.292, 0.722, 1),
        (0.304, 0.746, 1),
        (0.298, 0.772, 1),
        (0.276, 0.788, 1),
        (0.248, 0.780, 1),
        (0.236, 0.752, 2),
        (0.226, 0.640, 2),
        (0.195, 0.520, 2),
        (0.125, 0.425, 2),
        (0.035, 0.395, 2),
    ]
    parts.append(_create_lathe_uv(
        "BannerTrophy_CupBody", profile, segs=26,
        mats_list=[mats["gold_main"], mats["gold_trim"], mats["gold_deep"]],
        col=col,
    ))

    outer_pts = [(z, r) for (r, z, _) in profile[13:20]]

    def bowl_rad_at(z):
        if z <= outer_pts[0][0]:
            return outer_pts[0][1]
        if z >= outer_pts[-1][0]:
            return outer_pts[-1][1]
        for i in range(len(outer_pts) - 1):
            z0, r0 = outer_pts[i]
            z1, r1 = outer_pts[i + 1]
            if z0 <= z <= z1:
                t = (z - z0) / max(z1 - z0, 1e-5)
                return r0 + (r1 - r0) * t
        return 0.265

    parts.append(_create_embossed_star("BannerTrophy_Star", 0.555, bowl_rad_at, -1, mats["gold_star"], col))
    parts.append(_create_trophy_handle("BannerTrophy_Handle_L", -1, mats["gold_trim"], col))
    parts.append(_create_trophy_handle("BannerTrophy_Handle_R",  1, mats["gold_trim"], col))

    cup_obj = join_objects(parts, "Banner_Trophy", col, origin=(0.0, 0.0, 0.0))
    # Bake the uniform shrink scale right into the mesh vertices so the node has clean (1,1,1) scale!
    cup_obj.data.transform(Matrix.Scale(scale, 4))
    cup_obj.data.update()

    # Position snugly on the right side of the arched front ribbon, cleanly proud of the ribbon surface
    # and tilted jauntily clockwise (+8 deg around Y) matching the reference badge layout!
    tx = 0.93
    rib_y, rib_z = banner_front_center_yz(tx)
    cup_pivot = bpy.data.objects.new("Banner_Trophy_Pivot", None)
    cup_pivot.empty_display_type = "PLAIN_AXES"
    cup_pivot.empty_display_size = 0.12
    cup_pivot.location = Vector((tx, rib_y - 0.172, rib_z - 0.136))
    cup_pivot.rotation_euler = Euler((math.radians(-3.0), math.radians(8.5), math.radians(-8.0)), "XYZ")
    cup_pivot.parent = root
    link_obj(cup_pivot, col)

    cup_obj.location = Vector((0.0, 0.0, 0.0))
    cup_obj.parent = cup_pivot
    return cup_pivot, cup_obj


# ==============================================================================
# PART 3: BANNER_LILYPAD (SEPARATE SCULPTED 3D LILY PAD WITH V-NOTCH & VEINS)
# ==============================================================================

def build_banner_lilypad(mats, col, root):
    """Build a standalone, plump, sculpted 3D pond lily pad (`Banner_LilyPad`) perched cleanly
    above the center crest of the banner arch so a 3D frog can sit right on top of it!
    Local mesh is completely level (Z=0 at bottom center) so it can also be detached and floated
    flat anywhere in the game; the object transform adds a subtle -8 deg pitch toward the viewer."""
    bm = bmesh.new()

    rx, ry = 0.42, 0.37     # Lush generously-proportioned oval-round pad (~0.84 m wide)
    n_ang = 56              # Smooth scalloped circular perimeter
    n_rad = 10              # Radial rings from center dimple to upturned outer rim

    # Classic V-cleft notch on the front-right (-32 deg from +X, total opening ~30 deg)
    notch_center = math.radians(-32.0)
    notch_half = math.radians(15.0)
    ang_start = notch_center + notch_half
    ang_span = 2.0 * math.pi - 2.0 * notch_half

    # Radial profile parameters:
    # r_frac from 0.0 (inner notch tip/center dimple) to 1.0 (outer rounded rim)
    r_fracs = [0.08, 0.18, 0.32, 0.48, 0.64, 0.78, 0.89, 0.96, 1.00]
    n_r = len(r_fracs)

    def pad_radius_mod(theta):
        # Gentle organic 7-lobe leaf margin undulation + smooth rounding right at the two notch lips
        d_start = abs(theta - ang_start)
        d_end = abs((ang_start + ang_span) - theta)
        lip_round = 1.0 - 0.10 * math.exp(-((min(d_start, d_end) / 0.16) ** 2))
        lobe = 1.0 + 0.026 * math.sin(theta * 7.0 + 0.6) + 0.012 * math.cos(theta * 13.0 - 0.4)
        return lip_round * lobe

    def pad_surface_z(r_f, theta, is_top):
        # Soft cozy center frog seat + gently upturned cushioned outer rim + subtle radial veins!
        rim_curl = 0.022 * (max(0.0, (r_f - 0.52) / 0.48) ** 2.0)
        ripple = 0.0065 * math.sin(theta * 5.0 + 0.8) * (r_f ** 1.8)
        dimple = -0.008 * math.exp(-((r_f / 0.30) ** 2))
        vein_ridge = 0.0038 * (math.cos(theta * 13.0) ** 6) * math.sin(r_f * math.pi) if is_top else 0.0

        base_z = 0.026 + rim_curl + ripple + dimple
        half_thick = 0.023 * (0.80 + 0.25 * math.sin(r_f * math.pi * 0.82))
        if r_f > 0.90:
            edge_t = (r_f - 0.90) / 0.10
            half_thick *= math.sqrt(max(0.05, 1.0 - 0.82 * (edge_t ** 2.0)))

        if is_top:
            return base_z + half_thick + vein_ridge
        return base_z - half_thick

    # Create top & bottom vertex grids + soft center hub (shifted very slightly opposite the notch
    # so the V-notch pinches naturally toward the true botanical petiole center!)
    hub_x, hub_y = 0.0, 0.0
    v_hub_top = bm.verts.new((hub_x, hub_y, pad_surface_z(0.0, 0.0, True)))
    v_hub_bot = bm.verts.new((hub_x, hub_y, pad_surface_z(0.0, 0.0, False)))

    top_grid = []  # [ri][ai]
    bot_grid = []
    rim_mid = []   # [ai] smooth rounded outer perimeter equator ring

    for ri, rf in enumerate(r_fracs):
        row_t, row_b = [], []
        for ai in range(n_ang + 1):
            t_a = ai / float(n_ang)
            theta = ang_start + t_a * ang_span
            rm = pad_radius_mod(theta)
            px = rx * rf * rm * math.cos(theta)
            py = ry * rf * rm * math.sin(theta)
            zt = pad_surface_z(rf, theta, True)
            zb = pad_surface_z(rf, theta, False)
            row_t.append(bm.verts.new((px, py, zt)))
            row_b.append(bm.verts.new((px, py, zb)))
        top_grid.append(row_t)
        bot_grid.append(row_b)

    # Outer rounded rim equator ring (pushes out +0.008 m for a plump cartoon-rounded leaf rim!)
    for ai in range(n_ang + 1):
        t_a = ai / float(n_ang)
        theta = ang_start + t_a * ang_span
        rm = pad_radius_mod(theta)
        px = (rx + 0.009) * rm * math.cos(theta)
        py = (ry + 0.009) * rm * math.sin(theta)
        zm = 0.5 * (pad_surface_z(1.0, theta, True) + pad_surface_z(1.0, theta, False))
        rim_mid.append(bm.verts.new((px, py, zm)))

    # Smooth rounded notch-wall equator ribs along both edges of the V-cleft (ai=0 and ai=n_ang)
    notch_mid_start = []
    notch_mid_end = []
    for ri in range(n_r):
        p_t0, p_b0 = top_grid[ri][0].co, bot_grid[ri][0].co
        m0 = 0.5 * (p_t0 + p_b0)
        # Push slightly into the notch normal for a plump rounded notch lip
        n_dir0 = Vector((math.sin(ang_start), -math.cos(ang_start), 0.0))
        notch_mid_start.append(bm.verts.new(m0 + n_dir0 * 0.006))

        p_t1, p_b1 = top_grid[ri][n_ang].co, bot_grid[ri][n_ang].co
        m1 = 0.5 * (p_t1 + p_b1)
        ang_end = ang_start + ang_span
        n_dir1 = Vector((-math.sin(ang_end), math.cos(ang_end), 0.0))
        notch_mid_end.append(bm.verts.new(m1 + n_dir1 * 0.006))

    uv_layer = bm.loops.layers.uv.new("UVMap")

    def set_radial_uv(face):
        for lp in face.loops:
            u = 0.5 + 0.48 * (lp.vert.co.x / rx)
            v = 0.5 + 0.48 * (lp.vert.co.y / ry)
            lp[uv_layer].uv = (max(0.01, min(0.99, u)), max(0.01, min(0.99, v)))

    # Hub fans (top & bottom)
    for ai in range(n_ang):
        ft = bm.faces.new((v_hub_top, top_grid[0][ai], top_grid[0][ai + 1]))
        ft.material_index = 0
        set_radial_uv(ft)

        fb = bm.faces.new((v_hub_bot, bot_grid[0][ai + 1], bot_grid[0][ai]))
        fb.material_index = 1
        set_radial_uv(fb)

    # Radial quads (top & bottom)
    for ri in range(n_r - 1):
        for ai in range(n_ang):
            ft = bm.faces.new((top_grid[ri][ai], top_grid[ri + 1][ai], top_grid[ri + 1][ai + 1], top_grid[ri][ai + 1]))
            ft.material_index = 0
            set_radial_uv(ft)

            fb = bm.faces.new((bot_grid[ri][ai], bot_grid[ri][ai + 1], bot_grid[ri + 1][ai + 1], bot_grid[ri + 1][ai]))
            fb.material_index = 1
            set_radial_uv(fb)

    # Plump rounded outer rim wall (top_grid[-1] -> rim_mid -> bot_grid[-1])
    for ai in range(n_ang):
        f1 = bm.faces.new((top_grid[-1][ai], rim_mid[ai], rim_mid[ai + 1], top_grid[-1][ai + 1]))
        f1.material_index = 0
        set_radial_uv(f1)

        f2 = bm.faces.new((rim_mid[ai], bot_grid[-1][ai], bot_grid[-1][ai + 1], rim_mid[ai + 1]))
        f2.material_index = 1
        set_radial_uv(f2)

    # Plump rounded V-notch side walls (both sides of the cleft + hub inner vertex cap!)
    # Hub notch cap (closes gap between v_hub_top, v_hub_bot, and ri=0 notch edges)
    v_hub_mid = bm.verts.new(0.5 * (v_hub_top.co + v_hub_bot.co) + Vector((math.cos(notch_center), math.sin(notch_center), 0.0)) * 0.005)
    for f_verts, mi in [
        ((v_hub_top, v_hub_mid, notch_mid_start[0], top_grid[0][0]), 0),
        ((v_hub_mid, v_hub_bot, bot_grid[0][0], notch_mid_start[0]), 1),
        ((v_hub_top, top_grid[0][n_ang], notch_mid_end[0], v_hub_mid), 0),
        ((v_hub_mid, notch_mid_end[0], bot_grid[0][n_ang], v_hub_bot), 1),
    ]:
        f = bm.faces.new(f_verts)
        f.material_index = mi
        set_radial_uv(f)

    for ri in range(n_r - 1):
        # Start edge of notch (ai = 0)
        f1 = bm.faces.new((top_grid[ri][0], notch_mid_start[ri], notch_mid_start[ri + 1], top_grid[ri + 1][0]))
        f1.material_index = 0
        set_radial_uv(f1)
        f2 = bm.faces.new((notch_mid_start[ri], bot_grid[ri][0], bot_grid[ri + 1][0], notch_mid_start[ri + 1]))
        f2.material_index = 1
        set_radial_uv(f2)

        # End edge of notch (ai = n_ang)
        f3 = bm.faces.new((top_grid[ri][n_ang], top_grid[ri + 1][n_ang], notch_mid_end[ri + 1], notch_mid_end[ri]))
        f3.material_index = 0
        set_radial_uv(f3)
        f4 = bm.faces.new((notch_mid_end[ri], notch_mid_end[ri + 1], bot_grid[ri + 1][n_ang], bot_grid[ri][n_ang]))
        f4.material_index = 1
        set_radial_uv(f4)

    # Close the two tiny corner triangles where outer rim meets the notch lips
    for f_verts, mi in [
        ((top_grid[-1][0], notch_mid_start[-1], rim_mid[0]), 0),
        ((notch_mid_start[-1], bot_grid[-1][0], rim_mid[0]), 1),
        ((top_grid[-1][n_ang], rim_mid[n_ang], notch_mid_end[-1]), 0),
        ((notch_mid_end[-1], rim_mid[n_ang], bot_grid[-1][n_ang]), 1),
    ]:
        f = bm.faces.new(f_verts)
        f.material_index = mi
        set_radial_uv(f)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Banner_LilyPad")
    bm.to_mesh(mesh)
    bm.free()

    # Ground bottom cleanly at local z = 0.0
    min_z = min(v.co.z for v in mesh.vertices)
    mesh.transform(Matrix.Translation((0.0, 0.0, -min_z)))
    mesh.update()

    mesh.materials.append(mats["lilypad_top"])
    mesh.materials.append(mats["lilypad_under"])

    obj = bpy.data.objects.new("Banner_LilyPad", mesh)
    # Rest snugly atop & just behind the center crest of the banner arch (zero clipping with top lime rim!)
    # Positive +13 deg X rotation tilts the lush veined top surface slightly toward the camera,
    # while keeping local mesh 100% flat/level if detached in Three.js!
    obj.location = Vector((0.0, 0.25, 0.742))
    obj.rotation_euler = Euler((math.radians(13.0), 0.0, 0.0), "XYZ")
    obj.parent = root
    link_obj(obj, col)
    set_smooth(obj)
    return obj


# ==============================================================================
# PART 4: BANNER_LAURELS (SEPARATE SCULPTED LEFT & RIGHT LAUREL SPRIGS)
# ==============================================================================

def _create_laurel_stem(name, pts, rad_start, rad_end, mat, col):
    """Build a smooth tapered curved botanical stem along 3D points."""
    bm = bmesh.new()
    segs = 8
    n = len(pts)
    rings = []
    for i, p in enumerate(pts):
        t = i / float(max(1, n - 1))
        rad = rad_start * (1.0 - t) + rad_end * t
        if i == 0:
            tang = (pts[1] - p).normalized()
        elif i == n - 1:
            tang = (p - pts[i - 1]).normalized()
        else:
            tang = (pts[i + 1] - pts[i - 1]).normalized()
        ref = Vector((0.0, 1.0, 0.0))
        if abs(tang.dot(ref)) > 0.9:
            ref = Vector((1.0, 0.0, 0.0))
        u_ax = tang.cross(ref).normalized()
        v_ax = tang.cross(u_ax).normalized()
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new(p + (u_ax * math.cos(a) + v_ax * math.sin(a)) * rad))
        rings.append(ring)

    for i in range(n - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))

    # Cap stem base & tip cleanly
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def _create_laurel_leaf(name, base_pos, dir_vec, length, max_width, thickness, cup_depth, bend, twist_deg, mat, col):
    """Sculpt a plump, graceful, almond-shaped 3D laurel leaf with crisp midrib & cupped volume."""
    rows, cols = 8, 4
    bm = bmesh.new()
    grid_f, grid_b = [], []

    # Build leaf along local +Z, width along local X, thickness/cup along local Y (-Y is front/sunlit!)
    for r in range(rows + 1):
        v = r / float(rows)
        # Classic plump almond/laurel leaf silhouette (narrow petiole base -> full belly at v≈0.42 -> pointed tip)
        if v < 0.08:
            w = max_width * (0.14 + 0.34 * (v / 0.08))
        else:
            w = max_width * (math.sin(v * math.pi) ** 0.78) * (1.08 - 0.22 * v)
        if r == rows:
            w = 0.002

        # Gentle graceful outward arch along length
        s_z = length * v
        s_y = -bend * length * (v ** 1.7)
        t_v = thickness * (0.55 + 0.45 * math.sin(v * math.pi))
        tw = math.radians(twist_deg) * v
        ct, st = math.cos(tw), math.sin(tw)

        row_f, row_b = [], []
        for c in range(cols + 1):
            u = (c / float(cols)) * 2.0 - 1.0
            au = abs(u)
            lat = u * w * 0.5
            # Classic folded V-cup + central midrib crease
            cup = cup_depth * (au ** 1.45) * math.sin(v * math.pi)
            midrib = 0.004 * math.exp(-((au / 0.22) ** 2)) * (1.0 - 0.65 * v)
            loc_t = t_v * math.sqrt(max(0.05, 1.0 - 0.92 * (au ** 2.0)))

            py_f = s_y - cup - loc_t * 0.5 - midrib * 0.4
            py_b = s_y - cup + loc_t * 0.5 + midrib * 0.9

            # Apply twist around Z
            xf = lat * ct - (py_f - s_y) * st
            yf = s_y + lat * st + (py_f - s_y) * ct
            xb = lat * ct - (py_b - s_y) * st
            yb = s_y + lat * st + (py_b - s_y) * ct

            row_f.append((bm.verts.new((xf, yf, s_z)), 0.5 + 0.5 * u, v))
            row_b.append((bm.verts.new((xb, yb, s_z)), 0.5 + 0.5 * u, v))
        grid_f.append(row_f)
        grid_b.append(row_b)

    uv_layer = bm.loops.layers.uv.new("UVMap")

    def add_quad(p0, p1, p2, p3):
        try:
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            for lp, pt in zip(f.loops, (p0, p1, p2, p3)):
                lp[uv_layer].uv = (pt[1], pt[2])
        except ValueError:
            pass

    for r in range(rows):
        for c in range(cols):
            add_quad(grid_f[r][c], grid_f[r][c + 1], grid_f[r + 1][c + 1], grid_f[r + 1][c])
            add_quad(grid_b[r][c], grid_b[r + 1][c], grid_b[r + 1][c + 1], grid_b[r][c + 1])
    for r in range(rows):
        add_quad(grid_f[r][0], grid_f[r + 1][0], grid_b[r + 1][0], grid_b[r][0])
        add_quad(grid_f[r][cols], grid_b[r][cols], grid_b[r + 1][cols], grid_f[r + 1][cols])
    for c in range(cols):
        add_quad(grid_f[0][c], grid_b[0][c], grid_b[0][c + 1], grid_f[0][c + 1])
        add_quad(grid_f[rows][c], grid_f[rows][c + 1], grid_b[rows][c + 1], grid_b[rows][c])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Orient local +Z along dir_vec and local -Y generally facing forward (-Y)
    z_ax = dir_vec.normalized()
    front_hint = Vector((0.0, -1.0, 0.15)).normalized()
    x_ax = front_hint.cross(z_ax)
    if x_ax.length < 1e-4:
        x_ax = Vector((1.0, 0.0, 0.0))
    else:
        x_ax.normalize()
    y_ax = z_ax.cross(x_ax).normalized()
    # Ensure y_ax points generally +Y so local -Y faces the viewer!
    if y_ax.y < 0:
        x_ax = -x_ax
        y_ax = -y_ax

    rot_mat = Matrix((
        (x_ax.x, y_ax.x, z_ax.x, 0.0),
        (x_ax.y, y_ax.y, z_ax.y, 0.0),
        (x_ax.z, y_ax.z, z_ax.z, 0.0),
        (0.0,    0.0,    0.0,    1.0),
    ))
    bmesh.ops.transform(bm, matrix=Matrix.Translation(base_pos) @ rot_mat, verts=bm.verts)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_banner_laurels(mats, col, root):
    """Build two separate celebratory 3D laurel sprigs (`Banner_Laurel_L` and `Banner_Laurel_R`)
    grouped under `Banner_Laurels` Empty, flanking the lily pad on left & right!"""
    laurels_group = bpy.data.objects.new("Banner_Laurels", None)
    laurels_group.empty_display_type = "PLAIN_AXES"
    laurels_group.empty_display_size = 0.14
    laurels_group.location = Vector((0.0, 0.0, 0.0))
    laurels_group.parent = root
    link_obj(laurels_group, col)

    built = []
    for side, tag in [(-1.0, "L"), (1.0, "R")]:
        parts = []
        # Stem base sits cleanly tucked right behind the upper banner arch beside the lily pad (zero floating gap!)
        stem_base = Vector((side * 0.43, 0.015, 0.625))
        # Graceful cradling victory-wreath curve (sweeps gently outward then curls proudly upward!)
        ctrl = [
            Vector((0.00,           0.00,  0.00)),
            Vector((side * 0.12,   -0.01,  0.07)),
            Vector((side * 0.18,   -0.02,  0.18)),
            Vector((side * 0.16,   -0.01,  0.30)),
        ]
        n_s = 14
        stem_pts = []
        for i in range(n_s + 1):
            t = i / float(n_s)
            mt = 1.0 - t
            p = (
                (mt ** 3) * ctrl[0]
                + 3 * (mt ** 2) * t * ctrl[1]
                + 3 * mt * (t ** 2) * ctrl[2]
                + (t ** 3) * ctrl[3]
            )
            stem_pts.append(stem_base + p)

        parts.append(_create_laurel_stem(
            f"LaurelStem_{tag}", stem_pts, rad_start=0.014, rad_end=0.0065,
            mat=mats["laurel_stem"], col=col,
        ))

        def sample_stem(t):
            idx = t * n_s
            i0 = min(n_s - 1, int(idx))
            f = idx - i0
            p = stem_pts[i0].lerp(stem_pts[i0 + 1], f)
            tang = (stem_pts[i0 + 1] - stem_pts[i0]).normalized()
            return p, tang

        # 5 bold, chunky celebratory laurel leaves per sprig (exact clean silhouette from reference!)
        # (t_stem, out_x, fwd_y, up_z, length, width, thickness, cup, bend, twist_deg)
        leaf_specs = [
            # Lower outer leaf sweeping gracefully left/right-up
            (0.26, side * 0.94, -0.14, 0.36, 0.165, 0.088, 0.016, 0.016, 0.14, -side * 12),
            # Lower inner leaf tucked warmly toward the lilypad/frog
            (0.36, -side * 0.32, -0.18, 0.94, 0.150, 0.082, 0.015, 0.015, 0.11,  side * 10),
            # Mid outer hero leaf
            (0.62, side * 0.78, -0.10, 0.62, 0.180, 0.094, 0.017, 0.017, 0.15, -side * 14),
            # Upper inner leaf reaching upward
            (0.72, -side * 0.24, -0.15, 0.96, 0.160, 0.084, 0.016, 0.016, 0.12,  side * 10),
            # Crowning apex tip leaf pointing gracefully up and slightly inward
            (0.98, -side * 0.06, -0.10, 0.99, 0.175, 0.088, 0.016, 0.016, 0.11,  side * 6),
        ]

        for li, (ts, dx, dy, dz, ln, mw, th, cup, bnd, tw) in enumerate(leaf_specs):
            pos, _ = sample_stem(ts)
            dvec = Vector((dx, dy, dz)).normalized()
            parts.append(_create_laurel_leaf(
                f"LaurelLeaf_{tag}_{li}", pos, dvec,
                length=ln, max_width=mw, thickness=th,
                cup_depth=cup, bend=bnd, twist_deg=tw,
                mat=mats["laurel_leaf"], col=col,
            ))

        sprig_obj = join_objects(
            parts, f"Banner_Laurel_{tag}", col,
            parent=laurels_group, origin=stem_base,
        )
        built.append(sprig_obj)

    return laurels_group, built


# ==============================================================================
# STUDIO LIGHTING, CAMERA & 4-ANGLE PREVIEW RENDER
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

    world = bpy.data.worlds.new("WinBannerStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_nodes = world.node_tree.nodes
    w_links = world.node_tree.links
    w_out = next(n for n in w_nodes if n.type == "OUTPUT_WORLD")
    w_bg_cam = next(n for n in w_nodes if n.type == "BACKGROUND")
    w_bg_cam.inputs["Color"].default_value = hex_rgba("#0D2F32")
    w_bg_cam.inputs["Strength"].default_value = 0.55

    # Studio softbox reflection dome so the metallic gold trophy gleams richly!
    lp = w_nodes.new("ShaderNodeLightPath")
    tc = w_nodes.new("ShaderNodeTexCoord")
    sep = w_nodes.new("ShaderNodeSeparateXYZ")
    ramp = w_nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = hex_rgba("#6E5C3E")
    el1 = ramp.color_ramp.elements.new(0.45)
    el1.color = hex_rgba("#FFF5E0")
    ramp.color_ramp.elements[2].position = 0.85
    ramp.color_ramp.elements[2].color = hex_rgba("#FFFFFF")

    w_bg_env = w_nodes.new("ShaderNodeBackground")
    w_bg_env.inputs["Strength"].default_value = 1.55

    mix_sh = w_nodes.new("ShaderNodeMixShader")
    w_links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    w_links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    w_links.new(ramp.outputs["Color"], w_bg_env.inputs["Color"])
    w_links.new(lp.outputs["Is Camera Ray"], mix_sh.inputs["Fac"])
    w_links.new(w_bg_env.outputs["Background"], mix_sh.inputs[1])
    w_links.new(w_bg_cam.outputs["Background"], mix_sh.inputs[2])
    w_links.new(mix_sh.outputs["Shader"], w_out.inputs["Surface"])

    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=14.0)
    m_floor = bpy.data.meshes.new("Studio_Floor")
    bm.to_mesh(m_floor)
    bm.free()
    floor = bpy.data.objects.new("Studio_Floor", m_floor)
    floor.location = Vector((0.0, 0.0, -0.02))
    link_obj(floor, col_studio)
    assign_material(floor, make_mat("Mat_Studio_Floor", color_hex="#0B252A", roughness=0.72, specular=0.20))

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

    add_area("Key_Light",    (-2.2, -3.5, 3.3), (50, 0, -28), energy=380, size=2.6, color_hex="#FFF6E2")
    add_area("Fill_Light",   ( 2.8, -2.6, 2.0), (66, 0,  42), energy=185, size=2.8, color_hex="#C6F0F4")
    add_area("Rim_Light",    ( 0.0,  2.8, 2.8), (-124, 0, 0), energy=260, size=2.6, color_hex="#E2FF9C")
    add_area("Bounce_Light", ( 0.0, -3.4, 0.5), (84, 0,   0), energy=85,  size=2.8, color_hex="#FFF4DC")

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
    """Render 4 diagnostic views:
      Top-Left     : Front Hero (how it reads on the victory banner header)
      Top-Right    : 3/4 Right-Front Hero (shows ribbon arch, fold, trophy, lilypad & laurels depth)
      Bottom-Left  : Close-up Top-Center & Right (lilypad veins/notch, laurels & shrunk trophy)
      Bottom-Right : Back 3/4 (proves clean 360° solid geometry on folds, tails, lilypad & stems)
    """
    sc = bpy.context.scene
    sc.render.resolution_x = 800
    sc.render.resolution_y = 560
    sc.render.image_settings.file_format = "PNG"

    views = [
        ("front",    ( 0.00, -4.45, 0.74), Vector((0.00, 0.00, 0.56))),
        ("three_q",  ( 2.35, -3.55, 1.38), Vector((0.05, 0.00, 0.54))),
        ("closeup",  ( 0.45, -2.55, 1.55), Vector((0.18, 0.02, 0.66))),
        ("back_34",  (-2.25,  3.65, 1.50), Vector((0.00, 0.02, 0.56))),
    ]

    tmp_paths = []
    for tag, cloc, ctgt in views:
        aim_camera(cam, cloc, ctgt)
        bpy.context.view_layer.update()
        p = os.path.join(ART_DIR, f"_tmp_banner_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    aim_camera(cam, (0.00, -4.40, 0.72), Vector((0.00, 0.00, 0.58)))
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
    grid[h:2 * h, 0:w]     = imgs[0]
    grid[h:2 * h, w:2 * w] = imgs[1]
    grid[0:h,     0:w]     = imgs[2]
    grid[0:h,     w:2 * w] = imgs[3]

    out_img = bpy.data.images.new("WinBannerPreviewGrid", width=w * 2, height=h * 2, alpha=False)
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

    col_kit = ensure_collection("WinBanner")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("WinBanner", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_kit)

    mats = create_materials()

    ribbon = build_banner_ribbon(mats, col_kit, root)
    trophy_pivot, trophy = build_banner_trophy(mats, col_kit, root, scale=0.45)
    lilypad = build_banner_lilypad(mats, col_kit, root)
    laurels_group, laurels = build_banner_laurels(mats, col_kit, root)

    bpy.context.view_layer.update()

    # Exact per-vertex clearance checks (zero clipping!)
    trophy_ws = [trophy.matrix_world @ v.co for v in trophy.data.vertices]
    min_gap = min((banner_front_center_yz(p.x)[0] - 0.024) - p.y for p in trophy_ws)
    pad_ws = [lilypad.matrix_world @ v.co for v in lilypad.data.vertices]
    pad_min_y = min(p.y for p in pad_ws)
    pad_min_z = min(p.z for p in pad_ws)
    print(f"CLEARANCE CHECK: Trophy min gap in front of curved ribbon = {min_gap:.4f} m")
    print(f"CLEARANCE CHECK: LilyPad min_y={pad_min_y:.4f}, min_z={pad_min_z:.4f} (ribbon crest y=-0.180..-0.130, z_top=0.703)")

    cam = setup_studio_scene(col_studio)
    preview_path = os.path.join(ART_DIR, "win-banner-preview.png")
    render_preview_grid(cam, preview_path)

    blend_path = os.path.join(ART_DIR, "win-banner.blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export clean modular game-ready glTF (.glb)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_kit.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "win-banner.glb")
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
    for o in col_kit.objects:
        verts = len(o.data.vertices) if o.type == "MESH" else 0
        mats_n = [m.name for m in o.data.materials] if o.type == "MESH" else []
        if o.type == "MESH":
            ws = [o.matrix_world @ v.co for v in o.data.vertices]
            bb = (
                f"x=[{min(p.x for p in ws):.3f},{max(p.x for p in ws):.3f}] "
                f"y=[{min(p.y for p in ws):.3f},{max(p.y for p in ws):.3f}] "
                f"z=[{min(p.z for p in ws):.3f},{max(p.z for p in ws):.3f}]"
            )
        else:
            bb = ""
        print(f"  - {o.name:20s} loc={tuple(round(v, 3) for v in o.location)} verts={verts:5d} {bb} mats={mats_n}")


if __name__ == "__main__":
    main()
