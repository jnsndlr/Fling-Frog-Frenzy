"""Build the stylized 3D 'Fling Frog Frenzy' rustic wood title sign in Blender.

Elements included:
  - Rustic 3-plank hand-hewn wooden sign with carved bevels, subtle notches,
    packed painted wood-grain textures, and rear structural battens + pegs
  - Chunky playful beveled 3D lettering ('Fling Frog' in glossy lime-green,
    'Frenzy' in glossy tangerine-gold) with thick dark 3D backing rims
  - Variety of sculpted marsh leaves behind the sign (broad arched pond leaves,
    heart/spade water-plant leaves, and slender marsh reed blades)
  - Velvety 3D cattail reeds (curved stalks, fuzzy brown heads, spire tips,
    and sheathing leaves) behind the sign
  - No water splashes and no frog (frog is a separate element; top center left clear)

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build-title-sign.py

Outputs:
  art/title-sign.blend       (clean editable scene with packed textures)
  art/title-sign.glb         (game-ready glTF, Y-up, packed textures)
  art/title-sign-preview.png (4-panel multi-angle studio preview render)
"""

import bpy
import bmesh
import ctypes
import ctypes.util
import math
import os
import numpy as np
from mathutils import Vector, Matrix, Euler
from mathutils.geometry import delaunay_2d_cdt

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT_DIR, "art")
LOGO_OUTLINE_PNG = os.path.join(ART_DIR, "title-logo-outline.png")
FONT_FREDOKA = os.path.join(ROOT_DIR, "public", "fonts", "fredoka.ttf")
FONT_ARIAL_ROUNDED = "/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf"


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


def hex_srgb_arr(h):
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0], dtype=np.float32)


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
    """Bake world transforms, join mesh objects preserving materials & UVs, set origin."""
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
    """Create a packed Blender Image from an (H, W, 3) float32 array in [0, 1].
    IMPORTANT: Set colorspace BEFORE writing pixels so Blender 5.2 doesn't clear the buffer!"""
    h, w, c = rgb_srgb.shape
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


# ==============================================================================
# PROCEDURAL PACKED TEXTURES (EXPORT 100% CLEANLY TO BOTH .BLEND AND .GLB!)
# ==============================================================================

def _fbm_2d(u, v, seed=0, octaves=4):
    """Fast smooth multi-octave trigonometric value noise on 2D grids u, v."""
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


def generate_wood_textures(name_prefix, base_hex, dark_hex, light_hex, seed=42, w=1024, h=512):
    """Generate rich painted rustic wood albedo, roughness, and bump packed textures."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    # Organic grain warp + subtle cathedral knots
    warp = _fbm_2d(u * 1.4, v * 2.2, seed=seed, octaves=4) * 0.14
    fine = _fbm_2d(u * 5.0, v * 16.0, seed=seed + 17, octaves=3)

    # 2 subtle stylized wood knots
    rng = np.random.default_rng(seed + 99)
    knot_warp = np.zeros_like(u)
    knot_dark = np.zeros_like(u)
    for _ in range(2):
        ku = rng.uniform(0.18, 0.82)
        kv = rng.uniform(0.24, 0.76)
        du = (u - ku) * 2.2
        dv = (v - kv) * 4.5
        dist = np.sqrt(du * du + dv * dv + 1e-4)
        knot_warp += 0.20 * np.exp(-dist * 3.8) * np.sin(dist * 14.0)
        knot_dark += 0.32 * np.exp(-dist * 7.0)

    # Horizontal flowing wood rings (softer storybook hand-painted contrast!)
    grain_coord = (v * 9.5 + warp * 5.0 + knot_warp * 2.8) * math.pi
    bands = 0.5 + 0.5 * np.sin(grain_coord + 0.55 * np.sin(grain_coord * 0.5))
    bands = 0.22 + 0.78 * np.power(bands, 1.15)

    # Fine horizontal wood fiber striations
    fibers = 0.5 + 0.5 * np.sin((v * 72.0 + warp * 10.0 + fine * 1.2) * math.pi)
    groove = np.clip(0.76 * bands + 0.24 * fibers - knot_dark, 0.0, 1.0)

    # Subtle rustic plank cracks (2 thin dark horizontal hairline splits near ends)
    crack = np.zeros_like(u)
    for cu0, cu1, cv0 in [(0.0, 0.20, 0.62), (0.82, 1.0, 0.36)]:
        m_u = np.clip((u - cu0) / 0.02, 0, 1) * np.clip((cu1 - u) / 0.06, 0, 1)
        cv = cv0 + 0.015 * np.sin(u * 26.0 + seed)
        d_c = np.abs(v - cv)
        crack = np.maximum(crack, m_u * np.exp(-(d_c / 0.008) ** 2))

    # Warm edge-bevel shading & subtle center warmth (gives storybook hand-painted depth!)
    edge_v = np.minimum(v, 1.0 - v)
    edge_u = np.minimum(u, 1.0 - u)
    ao_v = np.clip(edge_v / 0.18, 0.0, 1.0)
    ao_u = np.clip(edge_u / 0.10, 0.0, 1.0)
    edge_ao = 0.56 + 0.44 * (ao_v ** 0.55) * (ao_u ** 0.45)

    # Subtle warm sunlit bevel catch near top edge of plank
    top_hi = 0.14 * np.exp(-((v - 0.88) / 0.08) ** 2) * ao_u

    c_base = hex_srgb_arr(base_hex)
    c_dark = hex_srgb_arr(dark_hex)
    c_light = hex_srgb_arr(light_hex)

    # Blend dark -> base -> light along grain
    t_low = np.clip(groove * 1.35, 0.0, 1.0)[..., None]
    t_hi = np.clip((groove - 0.58) / 0.42, 0.0, 1.0)[..., None]
    col = c_dark * (1.0 - t_low) + c_base * t_low
    col = col * (1.0 - t_hi * 0.55) + c_light * (t_hi * 0.55)
    col = col * edge_ao[..., None] + c_light * top_hi[..., None]
    col = col * (1.0 - 0.70 * crack[..., None]) + c_dark * 0.30 * crack[..., None]

    # Matte-satin rustic weathered wood roughness (warm tactile timber, subtle bevel sheen!)
    rough_val = np.clip(0.84 - 0.18 * groove + 0.10 * crack + 0.06 * (1.0 - edge_ao), 0.62, 0.94)
    rough_rgb = np.repeat(rough_val[..., None], 3, axis=2)

    # Height/Bump map
    bump_val = np.clip(0.32 + 0.55 * groove - 0.55 * crack, 0.0, 1.0)
    bump_rgb = np.repeat(bump_val[..., None], 3, axis=2)

    img_col = make_packed_image(f"{name_prefix}_Albedo", col, is_data=False)
    img_rgh = make_packed_image(f"{name_prefix}_Roughness", rough_rgb, is_data=True)
    img_bmp = make_packed_image(f"{name_prefix}_Bump", bump_rgb, is_data=True)
    return img_col, img_rgh, img_bmp


def generate_gradient_texture(name, hex_bottom, hex_mid, hex_top, h=256, w=64):
    """Smooth vertical 3-stop gradient texture for vibrant 3D lettering (glTF-safe!)."""
    v = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    cb = hex_srgb_arr(hex_bottom)
    cm = hex_srgb_arr(hex_mid)
    ct = hex_srgb_arr(hex_top)
    t1 = np.clip(v * 2.0, 0.0, 1.0)
    t2 = np.clip((v - 0.5) * 2.0, 0.0, 1.0)
    col_low = cb * (1.0 - t1) + cm * t1
    col_hi = cm * (1.0 - t2) + ct * t2
    col = np.where(v < 0.5, col_low, col_hi)
    col = np.repeat(col, w, axis=1)
    return make_packed_image(name, col, is_data=False)


def generate_leaf_texture(name, hex_base, hex_mid, hex_tip, hex_vein, w=512, h=512):
    """Lush stylized leaf albedo + bump texture with central midrib & angled lateral veins."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)   # 0..1 across width (0.5 = midrib)
    v = yy / float(h)   # 0..1 base to tip

    cb = hex_srgb_arr(hex_base)
    cm = hex_srgb_arr(hex_mid)
    ct = hex_srgb_arr(hex_tip)
    cv = hex_srgb_arr(hex_vein)

    # Smooth sunlit gradient from deep base -> vibrant mid -> bright warm tip
    t1 = np.clip(v / 0.55, 0.0, 1.0)[..., None]
    t2 = np.clip((v - 0.45) / 0.55, 0.0, 1.0)[..., None]
    col = cb * (1.0 - t1) + cm * t1
    col = col * (1.0 - t2) + ct * t2

    # Brighter central midrib & subtle side highlight
    du = np.abs(u - 0.5)
    midrib = np.exp(-(du / 0.032) ** 2) * (1.0 - 0.55 * v)
    # Subtle chevron lateral veins
    vein_wave = np.sin((v * 14.0 - du * 9.5) * math.pi)
    veins = np.clip((vein_wave - 0.65) / 0.35, 0.0, 1.0) * (1.0 - np.exp(-(du / 0.06) ** 2)) * (1.0 - v * 0.5)
    # Slight darker edge margin for storybook richness
    margin_shade = 1.0 - 0.16 * np.clip((du - 0.30) / 0.20, 0.0, 1.0)

    col = col * margin_shade[..., None]
    col = col * (1.0 - 0.45 * midrib[..., None]) + cv * (0.45 * midrib[..., None])
    col = col * (1.0 - 0.16 * veins[..., None]) + cv * (0.16 * veins[..., None])

    bump = np.clip(0.5 + 0.38 * midrib + 0.16 * veins, 0.0, 1.0)
    bump_rgb = np.repeat(bump[..., None], 3, axis=2)
    return (
        make_packed_image(f"{name}_Albedo", col, is_data=False),
        make_packed_image(f"{name}_Bump", bump_rgb, is_data=True),
    )


def generate_cattail_texture(name, w=512, h=512):
    """Velvety fuzzy cinnamon-chestnut cattail head albedo + fine granular bump."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    rng = np.random.default_rng(77)
    fuzz = rng.normal(0.0, 1.0, (h, w)).astype(np.float32)
    # Soft 3x3 average for velvety micro-fibers
    fuzz_s = (
        fuzz
        + np.roll(fuzz, 1, 0) + np.roll(fuzz, -1, 0)
        + np.roll(fuzz, 1, 1) + np.roll(fuzz, -1, 1)
    ) / 5.0
    mottle = _fbm_2d(u * 4.0, v * 7.0, seed=13, octaves=3)

    c_dark = hex_srgb_arr("#3B1504")
    c_mid = hex_srgb_arr("#7E320B")
    c_hi = hex_srgb_arr("#B85016")

    # Darker at bottom/top rounded caps, warmer rich chestnut-cinnamon across upper-middle body
    cap_grad = np.sin(np.clip(v, 0.0, 1.0) * math.pi) ** 0.50
    top_warm = np.clip((v - 0.25) / 0.75, 0.0, 1.0)
    t_body = np.clip(cap_grad * 0.72 + top_warm * 0.28 + mottle * 0.14 + fuzz_s * 0.10, 0.0, 1.0)

    t1 = np.clip(t_body * 1.45, 0.0, 1.0)[..., None]
    t2 = np.clip((t_body - 0.60) / 0.40, 0.0, 1.0)[..., None]
    col = c_dark * (1.0 - t1) + c_mid * t1
    col = col * (1.0 - t2 * 0.68) + c_hi * (t2 * 0.68)

    bump = np.clip(0.5 + 0.28 * fuzz_s + 0.14 * mottle, 0.0, 1.0)
    bump_rgb = np.repeat(bump[..., None], 3, axis=2)
    return (
        make_packed_image(f"{name}_Albedo", col, is_data=False),
        make_packed_image(f"{name}_Bump", bump_rgb, is_data=True),
    )


# ==============================================================================
# MATERIALS
# ==============================================================================

def make_textured_mat(
    name,
    img_albedo=None,
    color_hex=None,
    img_rough=None,
    roughness=0.45,
    img_bump=None,
    bump_strength=0.14,
    bump_distance=0.015,
    metallic=0.0,
    coat=0.0,
    coat_roughness=0.12,
    specular=0.5,
    sheen=0.0,
    subsurface=0.0,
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

    # 3 subtle wood tones for the 3 stacked rustic planks + darker rear brace wood (warm weathered oak/cedar)
    w1_c, w1_r, w1_b = generate_wood_textures("Wood_Top", "#985525", "#5C2C0E", "#BD753A", seed=11)
    w2_c, w2_r, w2_b = generate_wood_textures("Wood_Mid", "#8A4A1E", "#50240A", "#B06830", seed=27)
    w3_c, w3_r, w3_b = generate_wood_textures("Wood_Bot", "#7C3F18", "#451E08", "#A05B28", seed=43)
    wb_c, wb_r, wb_b = generate_wood_textures("Wood_Brace", "#5A2B10", "#301305", "#7B3F1A", seed=61)

    m["wood_top"] = make_textured_mat("Mat_Wood_Top", img_albedo=w1_c, img_rough=w1_r, img_bump=w1_b, bump_strength=0.34, specular=0.32)
    m["wood_mid"] = make_textured_mat("Mat_Wood_Mid", img_albedo=w2_c, img_rough=w2_r, img_bump=w2_b, bump_strength=0.36, specular=0.32)
    m["wood_bot"] = make_textured_mat("Mat_Wood_Bot", img_albedo=w3_c, img_rough=w3_r, img_bump=w3_b, bump_strength=0.34, specular=0.30)
    m["wood_brace"] = make_textured_mat("Mat_Wood_Brace", img_albedo=wb_c, img_rough=wb_r, img_bump=wb_b, bump_strength=0.30, specular=0.28)
    m["wood_peg"] = make_textured_mat("Mat_Wood_Peg", color_hex="#341B0D", roughness=0.72, specular=0.22)

    # Chunky 3D Lettering materials — glossy convex jelly / water-droplet finish!
    # Because the front is a true convex dome, high clearcoat + low roughness creates crisp curved
    # liquid-highlight ribbons across the domes without washing out the saturated jelly color!
    tex_green_front  = generate_gradient_texture("Tex_Text_GreenFront",  "#1E9402", "#5CD604", "#A8F00A")
    tex_green_side   = generate_gradient_texture("Tex_Text_GreenSide",   "#0D4202", "#1B6B06", "#2E920C")
    tex_orange_front = generate_gradient_texture("Tex_Text_OrangeFront", "#C63200", "#F86800", "#FFA804")
    tex_orange_side  = generate_gradient_texture("Tex_Text_OrangeSide",  "#6E1B00", "#A63002", "#D04804")

    m["text_green"] = make_textured_mat(
        "Mat_Text_Green", img_albedo=tex_green_front,
        roughness=0.14, coat=0.92, coat_roughness=0.055, specular=0.58, subsurface=0.18
    )
    m["text_green_side"] = make_textured_mat(
        "Mat_Text_GreenSide", img_albedo=tex_green_side,
        roughness=0.24, coat=0.50, coat_roughness=0.08, specular=0.44, subsurface=0.10
    )
    m["text_orange"] = make_textured_mat(
        "Mat_Text_Orange", img_albedo=tex_orange_front,
        roughness=0.14, coat=0.92, coat_roughness=0.055, specular=0.58, subsurface=0.18
    )
    m["text_orange_side"] = make_textured_mat(
        "Mat_Text_OrangeSide", img_albedo=tex_orange_side,
        roughness=0.24, coat=0.50, coat_roughness=0.08, specular=0.44, subsurface=0.10
    )

    # Foliage materials — rich lush saturated pond greens with crisp midrib/vein bump!
    la_c, la_b = generate_leaf_texture("Leaf_Bright", "#134D0D", "#3E9C12", "#96DE14", "#C2F234")
    lb_c, lb_b = generate_leaf_texture("Leaf_Emerald", "#0E3C12", "#267816", "#64B418", "#8ED030")
    lc_c, lc_b = generate_leaf_texture("Leaf_Deep", "#0A2D12", "#1B5916", "#428A18", "#64AC26")

    m["leaf_bright"] = make_textured_mat(
        "Mat_Leaf_Bright", img_albedo=la_c, img_bump=la_b, bump_strength=0.24, roughness=0.42, coat=0.10, specular=0.34, subsurface=0.04
    )
    m["leaf_emerald"] = make_textured_mat(
        "Mat_Leaf_Emerald", img_albedo=lb_c, img_bump=lb_b, bump_strength=0.24, roughness=0.46, coat=0.08, specular=0.30, subsurface=0.03
    )
    m["leaf_deep"] = make_textured_mat(
        "Mat_Leaf_Deep", img_albedo=lc_c, img_bump=lc_b, bump_strength=0.24, roughness=0.50, coat=0.05, specular=0.26, subsurface=0.02
    )

    # Cattail materials
    ct_c, ct_b = generate_cattail_texture("Cattail_Head")
    m["cattail_head"] = make_textured_mat(
        "Mat_Cattail_Head", img_albedo=ct_c, img_bump=ct_b, bump_strength=0.38, bump_distance=0.010,
        roughness=0.90, specular=0.16, sheen=0.78
    )
    m["cattail_stem"] = make_textured_mat(
        "Mat_Cattail_Stem", color_hex="#468214", roughness=0.48, coat=0.08, specular=0.32
    )
    m["cattail_tip"] = make_textured_mat(
        "Mat_Cattail_Tip", color_hex="#7A5E22", roughness=0.68, specular=0.22
    )
    return m


# ==============================================================================
# PART 1: RUSTIC HAND-HEWN WOODEN PLANKS & REAR BRACES
# ==============================================================================

def create_rustic_plank(
    name,
    width,
    height,
    depth,
    center,
    mat,
    col,
    arch_z=0.0,
    taper_bottom=0.0,
    taper_top=0.0,
    tilt_y_deg=0.0,
    tilt_z_deg=0.0,
    notches=(),
    seed=1,
    skip_back=True,
):
    """Sculpt a chunky rustic wooden plank (front/3/4 game-optimized; drops unseen back cap)."""
    nx, nz, ny = 28, 8, 3
    bm = bmesh.new()
    v_map = {}

    def get_vert(ix, iy, iz):
        key = (ix, iy, iz)
        if key not in v_map:
            ux = (ix / nx) * 2.0 - 1.0
            uy = (iy / ny) * 2.0 - 1.0
            uz = (iz / nz) * 2.0 - 1.0
            v_map[key] = bm.verts.new((ux, uy, uz))
        return v_map[key]

    # Front (iy=0) and optional Back (iy=ny)
    for ix in range(nx):
        for iz in range(nz):
            bm.faces.new((
                get_vert(ix, 0, iz),
                get_vert(ix + 1, 0, iz),
                get_vert(ix + 1, 0, iz + 1),
                get_vert(ix, 0, iz + 1),
            ))
            if not skip_back:
                bm.faces.new((
                    get_vert(ix, ny, iz),
                    get_vert(ix, ny, iz + 1),
                    get_vert(ix + 1, ny, iz + 1),
                    get_vert(ix + 1, ny, iz),
                ))
    # Top (iz=nz) and Bottom (iz=0)
    for ix in range(nx):
        for iy in range(ny):
            bm.faces.new((
                get_vert(ix, iy, nz),
                get_vert(ix + 1, iy, nz),
                get_vert(ix + 1, iy + 1, nz),
                get_vert(ix, iy + 1, nz),
            ))
            bm.faces.new((
                get_vert(ix, iy, 0),
                get_vert(ix, iy + 1, 0),
                get_vert(ix + 1, iy + 1, 0),
                get_vert(ix + 1, iy, 0),
            ))
    # Left (ix=0) and Right (ix=nx)
    for iy in range(ny):
        for iz in range(nz):
            bm.faces.new((
                get_vert(0, iy, iz),
                get_vert(0, iy, iz + 1),
                get_vert(0, iy + 1, iz + 1),
                get_vert(0, iy + 1, iz),
            ))
            bm.faces.new((
                get_vert(nx, iy, iz),
                get_vert(nx, iy + 1, iz),
                get_vert(nx, iy + 1, iz + 1),
                get_vert(nx, iy, iz + 1),
            ))

    bm.verts.ensure_lookup_table()
    rng_p1 = seed * 1.73
    rng_p2 = seed * 3.19

    # Store original normalized coords for UV assignment before deforming
    orig_coords = {v: (v.co.x, v.co.y, v.co.z) for v in bm.verts}

    for v in bm.verts:
        ux, uy, uz = orig_coords[v]

        # 1. Rounded cartoon-rustic ends (superellipse corner rounding in XZ)
        # Keep the middle straight, gently round the outer 14% ends into thick pillowed timber ends
        ax, az = abs(ux), abs(uz)
        end_t = max(0.0, (ax - 0.84) / 0.16)  # 0 in middle, 1 at ends
        # Taper Z smoothly at the rounded corners
        corner_round_z = math.sqrt(max(0.18, 1.0 - 0.58 * (end_t ** 2.2) * (az ** 1.6)))
        # Round X slightly near top/bottom corners
        corner_round_x = 1.0 - 0.038 * (az ** 3.0) * (ax ** 2.0)

        # Width tapering (e.g. bottom plank narrower toward bottom, top plank slightly narrower at top)
        taper_fac = 1.0 - taper_bottom * max(0.0, -uz) - taper_top * max(0.0, uz)

        # Organic hand-hewn edge wobble (gentle rustic irregularity)
        wobble_z = (
            0.022 * math.sin(ux * 3.8 + rng_p1)
            + 0.011 * math.sin(ux * 9.5 + rng_p2)
        ) * (0.4 + 0.6 * az)
        wobble_x = 0.014 * math.sin(uz * 3.2 + rng_p1) * ax

        # Subtle rustic carved edge notches
        notch_dz = 0.0
        notch_dx = 0.0
        for nu, edge, ndepth, nwidth in notches:
            if edge == "top" and uz > 0.0:
                d = abs(ux - nu) / max(nwidth, 1e-3)
                if d < 1.0:
                    notch_dz -= ndepth * ((1.0 - d * d) ** 1.6) * (uz ** 2)
            elif edge == "bot" and uz < 0.0:
                d = abs(ux - nu) / max(nwidth, 1e-3)
                if d < 1.0:
                    notch_dz += ndepth * ((1.0 - d * d) ** 1.6) * ((-uz) ** 2)
            elif edge == "left" and ux < 0.0:
                d = abs(uz - nu) / max(nwidth, 1e-3)
                if d < 1.0:
                    notch_dx += ndepth * ((1.0 - d * d) ** 1.5) * ((-ux) ** 4)
            elif edge == "right" and ux > 0.0:
                d = abs(uz - nu) / max(nwidth, 1e-3)
                if d < 1.0:
                    notch_dx -= ndepth * ((1.0 - d * d) ** 1.5) * (ux ** 4)

        # Gentle vertical arch along length
        z_arch = arch_z * (1.0 - ux * ux)

        # 2. 3D Pillowed front/back bevel + subtle carved wood-grain flutes on front/back
        # Smooth bevel inward on Y near XZ perimeter, and slight XZ inset near front/back edges
        # Bevel factor: smooth round transition across the outer edge of Y and XZ
        edge_bevel_y = math.sqrt(max(0.20, 1.0 - 0.36 * (az ** 4.0) - 0.42 * (end_t ** 2.6)))
        # Subtle outward pillow bulge in center of plank face
        face_pillow = 1.0 + 0.10 * (1.0 - uz * uz) * (1.0 - 0.5 * ux * ux)
        # Subtle physical carved wood-grain ripples along the face
        grain_flute = (
            0.0042 * math.sin(uz * 13.0 + 1.8 * math.sin(ux * 3.1 + rng_p1))
            + 0.0022 * math.sin(uz * 27.0 + ux * 2.5 + rng_p2)
        ) * (1.0 - 0.7 * end_t)

        # Soft chamfer on the front/back edges so corners catch warm specular highlights
        chamfer_xz = 1.0 - 0.025 * (abs(uy) ** 3.5)

        x = (ux * (width * 0.5) * taper_fac * corner_round_x + wobble_x * width * 0.5 + notch_dx) * chamfer_xz
        z = (uz * (height * 0.5) * corner_round_z + wobble_z * height * 0.5 + notch_dz) * (1.0 - 0.055 * (abs(uy) ** 3.5)) + z_arch
        y = uy * (depth * 0.5) * edge_bevel_y * face_pillow
        # Apply grain flutes primarily to front/back faces
        if abs(uy) > 0.5:
            y += math.copysign(grain_flute, uy)

        v.co = Vector((x, y, z))

    # Assign clean UVs (planar mapped cleanly along plank length & height so wood grain wraps smoothly!)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            ux, uy, uz = orig_coords[loop.vert]
            # Wrap slightly around edges so bevels & ends stay seamlessly wood-grained
            u_tex = 0.5 + 0.46 * ux + 0.03 * uy * (1.0 if ux >= 0 else -1.0)
            v_tex = 0.5 + 0.44 * uz + 0.04 * uy * (1.0 if uz >= 0 else -1.0)
            loop[uv_layer].uv = (max(0.01, min(0.99, u_tex)), max(0.01, min(0.99, v_tex)))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(center)
    obj.rotation_euler = Euler((0.0, math.radians(tilt_y_deg), math.radians(tilt_z_deg)), "XYZ")
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_wood_sign(mats, col, root):
    """Build the 3 stacked rustic wooden planks + 2 rear support battens & dowel pegs."""
    # Plank specs carefully matched to the reference sign's chunky 3-plank shield silhouette!
    # Top center stays clean & gently crowned around z ≈ 1.24 so the separate frog can perch nicely.
    p_top = create_rustic_plank(
        name="Plank_Top",
        width=1.88,
        height=0.345,
        depth=0.132,
        center=(0.0, 0.004, 1.055),
        mat=mats["wood_top"],
        col=col,
        arch_z=0.028,
        taper_top=0.040,
        tilt_y_deg=-0.6,
        tilt_z_deg=0.3,
        notches=[
            (-0.76, "top", 0.020, 0.080),
            (0.72, "top", 0.018, 0.075),
            (0.98, "right", 0.018, 0.24),
        ],
        seed=11,
    )

    p_mid = create_rustic_plank(
        name="Plank_Mid",
        width=2.08,
        height=0.360,
        depth=0.144,
        center=(0.006, -0.006, 0.715),
        mat=mats["wood_mid"],
        col=col,
        arch_z=0.010,
        taper_bottom=0.020,
        tilt_y_deg=0.5,
        tilt_z_deg=-0.3,
        notches=[
            (-0.98, "left", 0.024, 0.28),
            (0.84, "bot", 0.018, 0.09),
            (-0.56, "top", 0.012, 0.07),
        ],
        seed=27,
    )

    p_bot = create_rustic_plank(
        name="Plank_Bot",
        width=1.66,
        height=0.355,
        depth=0.132,
        center=(-0.005, 0.005, 0.370),
        mat=mats["wood_bot"],
        col=col,
        arch_z=-0.020,
        taper_bottom=0.075,
        tilt_y_deg=-0.5,
        tilt_z_deg=0.4,
        notches=[
            (-0.66, "bot", 0.020, 0.09),
            (0.58, "bot", 0.018, 0.08),
            (-0.98, "left", 0.016, 0.25),
        ],
        seed=43,
    )

    planks_obj = join_objects([p_top, p_mid, p_bot], "Sign_WoodPlanks", col, parent=root, origin=(0.0, 0.0, 0.72))
    return planks_obj, None


# ==============================================================================
# PART 2: CHUNKY SCULPTED 3D LETTERING FROM EXACT USER LOGO OUTLINE
# Extracts sub-pixel anti-aliased contours via Marching Squares + Taubin
# smoothing + corner-aware Bezier splines from art/title-logo-outline.png!
# ==============================================================================

def _marching_squares_contours(field, iso=0.5):
    """Exact sub-pixel Marching Squares contour extraction returning closed 2D loops.
    field: (H, W) float32 scalar image in [0, 1] with zero-padded border.
    Edges of cell (r, c):
      0 (bottom): (c, r) -> (c+1, r)       key: ('h', r, c)
      1 (right) : (c+1, r) -> (c+1, r+1)   key: ('v', r, c+1)
      2 (top)   : (c, r+1) -> (c+1, r+1)   key: ('h', r+1, c)
      3 (left)  : (c, r) -> (c, r+1)       key: ('v', r, c)
    """
    h, w = field.shape
    # Standard Marching Squares segment table (bit0=BL, bit1=BR, bit2=TR, bit3=TL)
    # Segments oriented so inside (>= iso) is consistently on the left.
    MS_TABLE = {
        0: [],
        1: [(3, 0)],
        2: [(0, 1)],
        3: [(3, 1)],
        4: [(1, 2)],
        5: None,  # saddle
        6: [(0, 2)],
        7: [(3, 2)],
        8: [(2, 3)],
        9: [(2, 0)],
        10: None,  # saddle
        11: [(2, 1)],
        12: [(1, 3)],
        13: [(1, 0)],
        14: [(0, 3)],
        15: [],
    }

    edge_pts = {}
    next_map = {}

    def get_edge_pt(key, r, c, e):
        if key in edge_pts:
            return edge_pts[key]
        if e == 0:
            va, vb = float(field[r, c]), float(field[r, c + 1])
            t = (iso - va) / (vb - va) if abs(vb - va) > 1e-8 else 0.5
            pt = (c + max(0.0, min(1.0, t)), float(r))
        elif e == 1:
            va, vb = float(field[r, c + 1]), float(field[r + 1, c + 1])
            t = (iso - va) / (vb - va) if abs(vb - va) > 1e-8 else 0.5
            pt = (float(c + 1), r + max(0.0, min(1.0, t)))
        elif e == 2:
            va, vb = float(field[r + 1, c]), float(field[r + 1, c + 1])
            t = (iso - va) / (vb - va) if abs(vb - va) > 1e-8 else 0.5
            pt = (c + max(0.0, min(1.0, t)), float(r + 1))
        else:
            va, vb = float(field[r, c]), float(field[r + 1, c])
            t = (iso - va) / (vb - va) if abs(vb - va) > 1e-8 else 0.5
            pt = (float(c), r + max(0.0, min(1.0, t)))
        edge_pts[key] = pt
        return pt

    def edge_key(r, c, e):
        if e == 0:
            return ("h", r, c)
        elif e == 1:
            return ("v", r, c + 1)
        elif e == 2:
            return ("h", r + 1, c)
        else:
            return ("v", r, c)

    for r in range(h - 1):
        row0 = field[r]
        row1 = field[r + 1]
        for c in range(w - 1):
            v00 = row0[c]
            v10 = row0[c + 1]
            v11 = row1[c + 1]
            v01 = row1[c]
            idx = (1 if v00 >= iso else 0) | (2 if v10 >= iso else 0) | (4 if v11 >= iso else 0) | (8 if v01 >= iso else 0)
            if idx == 0 or idx == 15:
                continue
            if idx == 5:
                vc = 0.25 * (v00 + v10 + v11 + v01)
                segs = [(3, 2), (1, 0)] if vc >= iso else [(3, 0), (1, 2)]
            elif idx == 10:
                vc = 0.25 * (v00 + v10 + v11 + v01)
                segs = [(0, 3), (2, 1)] if vc >= iso else [(0, 1), (2, 3)]
            else:
                segs = MS_TABLE[idx]
            for ea, eb in segs:
                ka = edge_key(r, c, ea)
                kb = edge_key(r, c, eb)
                get_edge_pt(ka, r, c, ea)
                get_edge_pt(kb, r, c, eb)
                next_map[ka] = kb

    visited = set()
    loops = []
    for start in list(next_map.keys()):
        if start in visited:
            continue
        loop = []
        cur = start
        while cur is not None and cur not in visited:
            visited.add(cur)
            loop.append(edge_pts[cur])
            cur = next_map.get(cur)
            if cur == start:
                break
        if len(loop) >= 4:
            # Compute signed area to filter tiny noise specks
            area = 0.5 * sum(
                loop[i][0] * loop[(i + 1) % len(loop)][1] - loop[(i + 1) % len(loop)][0] * loop[i][1]
                for i in range(len(loop))
            )
            if abs(area) >= 6.0:
                loops.append(loop)
    return loops


def _taubin_smooth_loop(pts, iterations=5, lam=0.45, mu=-0.47):
    """Shrink-free Taubin smoothing on a closed 2D polygon loop."""
    arr = np.array(pts, dtype=np.float64)
    for _ in range(iterations):
        # Forward Laplacian pass
        avg = 0.5 * (np.roll(arr, -1, axis=0) + np.roll(arr, 1, axis=0))
        arr = arr + lam * (avg - arr)
        # Backward inflation pass (prevents shrinkage!)
        avg = 0.5 * (np.roll(arr, -1, axis=0) + np.roll(arr, 1, axis=0))
        arr = arr + mu * (avg - arr)
    return [(float(p[0]), float(p[1])) for p in arr]


def _rdp_open(pts, eps):
    """Ramer-Douglas-Peucker simplification on an open polyline."""
    if len(pts) <= 2:
        return pts
    x0, y0 = pts[0]
    x1, y1 = pts[-1]
    dx, dy = x1 - x0, y1 - y0
    denom = math.hypot(dx, dy)
    max_d = -1.0
    max_i = 0
    for i in range(1, len(pts) - 1):
        px, py = pts[i]
        if denom < 1e-8:
            d = math.hypot(px - x0, py - y0)
        else:
            d = abs(dy * px - dx * py + x1 * y0 - y1 * x0) / denom
        if d > max_d:
            max_d = d
            max_i = i
    if max_d > eps:
        left = _rdp_open(pts[:max_i + 1], eps)
        right = _rdp_open(pts[max_i:], eps)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def _simplify_closed_loop(pts, eps=0.35):
    """Simplify a closed 2D loop cleanly via split-at-farthest-pair RDP."""
    n = len(pts)
    if n <= 6:
        return pts
    # Split closed loop at the two vertices farthest from point 0
    p0 = pts[0]
    far_i = max(range(1, n), key=lambda i: (pts[i][0] - p0[0]) ** 2 + (pts[i][1] - p0[1]) ** 2)
    h1 = _rdp_open(pts[:far_i + 1], eps)
    h2 = _rdp_open(pts[far_i:] + [pts[0]], eps)
    res = h1[:-1] + h2[:-1]
    return res if len(res) >= 4 else pts


def _compute_bubble_heightfield(scalar_field, iso=0.5, iterations=320):
    """Solve the 2D soap-bubble / water-droplet Poisson PDE (Laplacian(u) = -1, u=0 outside mask)
    on the interior of the letter silhouette, then shape with a water-droplet meniscus profile
    h = (u_norm)^0.48 so the surface rises steeply & smoothly from every edge into a plump
    convex jelly dome with ZERO medial-axis ridges!"""
    mask = scalar_field >= iso
    h, w = mask.shape
    # Soft boundary weight near anti-aliased edge for sub-pixel smooth edge lift
    u = np.zeros((h, w), dtype=np.float32)
    # Red-black Gauss-Seidel / SOR (omega=1.72) converges 8x faster than Jacobi!
    omega = 1.72
    rr, cc = np.indices((h, w))
    red = ((rr + cc) & 1 == 0) & mask
    black = ((rr + cc) & 1 == 1) & mask
    # Exclude 1-pixel border from stencil
    red[0, :] = red[-1, :] = red[:, 0] = red[:, -1] = False
    black[0, :] = black[-1, :] = black[:, 0] = black[:, -1] = False

    for _ in range(iterations):
        nb = 0.25 * (
            np.roll(u, 1, 0) + np.roll(u, -1, 0) + np.roll(u, 1, 1) + np.roll(u, -1, 1) + 1.0
        )
        u[red] = (1.0 - omega) * u[red] + omega * nb[red]
        nb = 0.25 * (
            np.roll(u, 1, 0) + np.roll(u, -1, 0) + np.roll(u, 1, 1) + np.roll(u, -1, 1) + 1.0
        )
        u[black] = (1.0 - omega) * u[black] + omega * nb[black]

    # Normalize gently per connected letter stroke thickness using a soft knee (so thinner
    # strokes like 'i' dot or 'l' still puff up nicely alongside wider strokes like 'F' & 'g'!)
    u_max = float(np.percentile(u[mask], 98.5)) if mask.any() else 1.0
    u_norm = np.clip(u / max(u_max, 1e-5), 0.0, 1.12)
    # Water-droplet meniscus curve: steep convex rise at edges, smooth rounded jelly dome on top!
    # (1 - (1 - x)^2)^0.58 gives an exact water-droplet / semi-ellipsoid silhouette!
    x = np.clip(u_norm, 0.0, 1.0)
    dome = np.power(np.clip(2.0 * x - x * x, 0.0, 1.0), 0.56)
    # Extra gentle center puff for extra-wide strokes
    dome = dome + 0.06 * np.maximum(0.0, u_norm - 1.0)
    return dome.astype(np.float32)


def _sample_bilinear(field, x_px, y_px):
    h, w = field.shape
    xc = max(0.0, min(w - 1.001, x_px))
    yc = max(0.0, min(h - 1.001, y_px))
    x0, y0 = int(xc), int(yc)
    fx, fy = xc - x0, yc - y0
    v00 = field[y0, x0]
    v10 = field[y0, x0 + 1]
    v01 = field[y0 + 1, x0]
    v11 = field[y0 + 1, x0 + 1]
    return float((1 - fx) * (1 - fy) * v00 + fx * (1 - fy) * v10 + (1 - fx) * fy * v01 + fx * fy * v11)


def _sample_closed_bezier_loop(loop_px, res_per_seg=4):
    """Smooth a simplified pixel loop via Catmull-Rom / corner-preserving subdivision so
    boundary edges are silky-smooth and uniformly spaced for constrained Delaunay meshing."""
    sm = _taubin_smooth_loop(loop_px, iterations=5, lam=0.44, mu=-0.46)
    simp = _simplify_closed_loop(sm, eps=0.32)
    n = len(simp)
    if n < 3:
        return simp

    # Identify sharp corners (> 52 deg turn) so Catmull-Rom stays crisp there
    is_sharp = []
    for i in range(n):
        p_prev = simp[(i - 1) % n]
        p_cur = simp[i]
        p_next = simp[(i + 1) % n]
        v1 = Vector((p_cur[0] - p_prev[0], p_cur[1] - p_prev[1]))
        v2 = Vector((p_next[0] - p_cur[0], p_next[1] - p_cur[1]))
        sharp = False
        if v1.length > 1e-5 and v2.length > 1e-5:
            cos_a = max(-1.0, min(1.0, v1.normalized().dot(v2.normalized())))
            if math.degrees(math.acos(cos_a)) > 52.0:
                sharp = True
        is_sharp.append(sharp)

    dense = []
    for i in range(n):
        p0 = simp[(i - 1) % n]
        p1 = simp[i]
        p2 = simp[(i + 1) % n]
        p3 = simp[(i + 2) % n]
        seg_len = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
        steps = max(1, min(res_per_seg, int(round(seg_len / 1.4))))
        if is_sharp[i] or is_sharp[(i + 1) % n] or steps == 1:
            for k in range(steps):
                t = k / float(steps)
                dense.append((p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t))
        else:
            # Uniform Catmull-Rom interpolation
            for k in range(steps):
                t = k / float(steps)
                t2, t3 = t * t, t * t * t
                x = 0.5 * (
                    (2 * p1[0])
                    + (-p0[0] + p2[0]) * t
                    + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                    + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
                )
                y = 0.5 * (
                    (2 * p1[1])
                    + (-p0[1] + p2[1]) * t
                    + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                    + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
                )
                dense.append((x, y))
    return dense


def _build_3d_bubble_text_from_contours(
    name,
    contours_px,
    scalar_field,
    px_center,
    scale_m_per_px,
    world_center_xz,
    y_back,
    side_depth,
    dome_height,
    mat_front,
    mat_side,
    col,
    root,
):
    """Build a true convex water-droplet / gummy-jelly 3D text mesh from exact logo contours!

    Architecture:
      - Exact smooth boundary loops (outer letter outlines + inner counter holes)
      - Constrained Delaunay Triangulation (delaunay_2d_cdt) over a dense interior grid
        so the entire front surface of every letter is a silky-smooth, high-res mesh
      - Front vertices displaced forward (-Y) by the exact Poisson soap-bubble / water-droplet
        meniscus heightfield (steep smooth rounded roll-off at edges -> plump convex jelly dome!)
      - Rounded multi-ring edge skirt transitioning cleanly from the convex bubble rim into the
        3D extruded side walls + closed flat back face anchored firmly into the wood planks!
    """
    cx_px, cy_px = px_center
    wx0, wz0 = world_center_xz
    h_img, w_img = scalar_field.shape

    dome_field = _compute_bubble_heightfield(scalar_field, iso=0.5, iterations=340)

    # 1. Build clean dense boundary loops in pixel coordinates
    dense_loops = []
    for raw_loop in contours_px:
        dl = _sample_closed_bezier_loop(raw_loop, res_per_seg=4)
        # Filter micro-segments (< 0.45 px) for super clean triangulation
        clean = []
        for p in dl:
            if not clean or math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) >= 0.45:
                clean.append(p)
        if len(clean) > 3 and math.hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) < 0.45:
            clean.pop()
        if len(clean) >= 4:
            dense_loops.append(clean)

    # 2. Collect boundary verts/edges + dense staggered interior sample points for Constrained Delaunay
    cdt_verts = []
    cdt_edges = []
    loop_vert_indices = []
    for loop in dense_loops:
        start_idx = len(cdt_verts)
        n = len(loop)
        for px, py in loop:
            cdt_verts.append(Vector((px, py)))
        for i in range(n):
            cdt_edges.append((start_idx + i, start_idx + ((i + 1) % n)))
        loop_vert_indices.append(list(range(start_idx, start_idx + n)))

    n_boundary = len(cdt_verts)

    # Add uniform interior Steiner points (spacing ~1.65 px -> silky dome, lean WebGL budget!)
    step_px = 1.65
    y_vals = np.arange(2.0, h_img - 2.0, step_px)
    x_vals = np.arange(2.0, w_img - 2.0, step_px)
    for ri, py in enumerate(y_vals):
        x_off = (0.5 * step_px) if (ri & 1) else 0.0
        for px in x_vals:
            pxs = px + x_off
            if pxs >= w_img - 2.0:
                continue
            ix, iy = int(round(pxs)), int(round(py))
            if (
                scalar_field[iy, ix] > 0.85
                and scalar_field[iy - 1, ix] > 0.65
                and scalar_field[iy + 1, ix] > 0.65
                and scalar_field[iy, ix - 1] > 0.65
                and scalar_field[iy, ix + 1] > 0.65
            ):
                cdt_verts.append(Vector((float(pxs), float(py))))

    # Run native C++ Constrained Delaunay Triangulation (output_type=0 returns all triangles)
    res_verts, res_edges, res_faces, orig_v, orig_e, orig_f = delaunay_2d_cdt(
        cdt_verts, cdt_edges, [], 0, 1e-4
    )

    # Keep ONLY triangles whose centroid lies inside the letter silhouette (scalar_field >= 0.5)!
    inside_faces = []
    for f in res_faces:
        if len(f) < 3:
            continue
        cx = sum(res_verts[vi].x for vi in f) / len(f)
        cy = sum(res_verts[vi].y for vi in f) / len(f)
        if _sample_bilinear(scalar_field, cx, cy) >= 0.50:
            inside_faces.append(f)

    # Identify which output vertices lie on the exact boundary loops
    boundary_set = set()
    for out_vi, src_list in enumerate(orig_v):
        if any(si < n_boundary for si in src_list):
            boundary_set.add(out_vi)

    # Build the complete watertight 3D jelly/bubble mesh in bmesh:
    #   - Front convex water-droplet dome surface (mat 0: glossy jelly front)
    #   - 3-ring rounded rim roll-over skirt from the bubble edge into the side wall (mat 0 -> mat 1)
    #   - Extruded 3D side walls back to y_back (mat 1: rich deep same-hue jelly sides)
    #   - Clean back cap at y_back (mat 1)
    bm = bmesh.new()

    def px_to_world_xz(px, py):
        return (wx0 + (px - cx_px) * scale_m_per_px, wz0 + (py - cy_px) * scale_m_per_px)

    # Front rim plane sits at y_rim = y_back - side_depth; bubble bulges forward from y_rim to y_rim - dome_height!
    y_rim = y_back - side_depth

    # Create front dome vertices (skip hidden interior back cap buried inside wood!)
    used_vi = set(vi for f in inside_faces for vi in f)
    front_bm_v = {}
    for vi in used_vi:
        px, py = res_verts[vi].x, res_verts[vi].y
        wx, wz = px_to_world_xz(px, py)
        h_val = 0.0 if vi in boundary_set else _sample_bilinear(dome_field, px, py)
        y_front = y_rim - dome_height * h_val
        front_bm_v[vi] = bm.verts.new((wx, y_front, wz))

    # Add front dome faces ONLY (oriented facing -Y; unseen rear cap omitted to cut ~40% of text tris!)
    front_faces_bm = []
    for f in inside_faces:
        p0, p1, p2 = res_verts[f[0]], res_verts[f[1]], res_verts[f[2]]
        area2 = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y)
        verts_f = [front_bm_v[vi] for vi in f]
        vf_ord = verts_f if area2 > 0 else list(reversed(verts_f))
        try:
            ff = bm.faces.new(vf_ord)
            ff.material_index = 0
            front_faces_bm.append(ff)
        except ValueError:
            pass

    # Find directed boundary edges of the front dome so we can extrude a smooth rounded
    # droplet-lip skirt -> side wall -> back cap with 100% watertight stitching!
    bm.edges.ensure_lookup_table()
    # Map each front boundary directed edge (va -> vb) along the perimeter of front_faces_bm
    # Using half-edge counts: boundary half-edges appear in exactly 1 front face!
    half_edge_count = {}
    for ff in front_faces_bm:
        vs = ff.verts
        m = len(vs)
        for i in range(m):
            a, b = vs[i], vs[(i + 1) % m]
            half_edge_count[(a, b)] = half_edge_count.get((a, b), 0) + 1

    # Reverse map front_bm_v -> vi so we know the matching back_bm_v and pixel coords
    front_to_vi = {v: vi for vi, v in front_bm_v.items()}

    # Build a 3-ring rounded lip + side wall for every boundary edge!
    # Compute smooth outward 2D unit normal at each boundary vertex (from adjacent boundary edges)
    b_edges = []
    out_norm_accum = {}
    for (a, b), cnt in half_edge_count.items():
        if (b, a) not in half_edge_count:
            # (a -> b) is a true boundary half-edge of the front cap (CCW around solid in XZ)
            b_edges.append((a, b))
            dx = b.co.x - a.co.x
            dz = b.co.z - a.co.z
            ln = math.hypot(dx, dz)
            if ln > 1e-8:
                # Outward right-hand normal for CCW loop in XZ is (+dz, -dx)
                nx, nz = dz / ln, -dx / ln
                for v in (a, b):
                    prev = out_norm_accum.get(v, Vector((0.0, 0.0)))
                    out_norm_accum[v] = prev + Vector((nx, nz))

    # Create 2 intermediate rounded-lip rings around the perimeter so the convex water-droplet
    # rolls smoothly over its rim before heading straight back to the wood!
    lip_r = 0.0040
    ring_specs = [
        # (outward_expand, y_offset_from_y_rim)
        (lip_r * 0.65, lip_r * 0.38),   # Ring 1: rounded upper droplet shoulder
        (lip_r * 1.00, lip_r * 1.20),   # Ring 2: full rounded cheek where side wall begins
        (lip_r * 0.90, side_depth * 0.72),  # Ring 3: slight graceful inward tuck near wood
    ]
    ring_verts = [{} for _ in ring_specs]
    back_ring_v = {}
    for v_front, n_vec in out_norm_accum.items():
        if n_vec.length > 1e-6:
            n_unit = n_vec.normalized()
        else:
            n_unit = Vector((0.0, 0.0))
        for r_idx, (exp_r, dy_r) in enumerate(ring_specs):
            nx = v_front.co.x + n_unit.x * exp_r
            nz = v_front.co.z + n_unit.y * exp_r
            ny = y_rim + dy_r
            ring_verts[r_idx][v_front] = bm.verts.new((nx, ny, nz))
        back_ring_v[v_front] = bm.verts.new((v_front.co.x, y_back, v_front.co.z))

    # Stitch: front_boundary -> ring0 (mat 0: glossy front lip!) -> ring1 (mat 0) -> ring2 (mat 1) -> back (mat 1)
    for a, b in b_edges:
        r0a, r0b = ring_verts[0][a], ring_verts[0][b]
        r1a, r1b = ring_verts[1][a], ring_verts[1][b]
        r2a, r2b = ring_verts[2][a], ring_verts[2][b]
        ba, bb = back_ring_v[a], back_ring_v[b]

        # Winding: front face used (a -> b), so adjacent side quad uses (b, a, next_a, next_b)
        quads = [
            ((b, a, r0a, r0b), 0),
            ((r0b, r0a, r1a, r1b), 0),
            ((r1b, r1a, r2a, r2b), 1),
            ((r2b, r2a, ba, bb), 1),
        ]
        for qv, mat_i in quads:
            try:
                qf = bm.faces.new(qv)
                qf.material_index = mat_i
            except ValueError:
                pass

    # Gently Laplacian-smooth interior front dome vertices along Y ONLY (keeps exact XY outline,
    # guarantees 100% optical-lens smooth liquid highlights across every curve!)
    interior_front_verts = [front_bm_v[vi] for vi in used_vi if vi not in boundary_set]
    for _ in range(10):
        new_ys = {}
        for v in interior_front_verts:
            nbs = [e.other_vert(v) for e in v.link_edges if e.other_vert(v) in front_to_vi]
            if nbs:
                avg_y = sum(nb.co.y for nb in nbs) / len(nbs)
                new_ys[v] = v.co.y * 0.62 + avg_y * 0.38
        for v, ny in new_ys.items():
            v.co.y = ny

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Assign vertical gradient UVs cleanly across the mesh
    zs = [v.co.z for v in bm.verts]
    z_min, z_max = min(zs), max(zs)
    z_span = max(z_max - z_min, 1e-4)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            v_uv = (loop.vert.co.z - z_min) / z_span
            loop[uv_layer].uv = (0.5, max(0.01, min(0.99, v_uv)))

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    mesh.materials.append(mat_front)
    mesh.materials.append(mat_side)

    m_obj = bpy.data.objects.new(name, mesh)
    link_obj(m_obj, col)

    orig = Vector((wx0, y_rim, 0.5 * (z_min + z_max)))
    mesh.transform(Matrix.Translation(-orig))
    mesh.update()
    m_obj.location = orig
    m_obj.parent = root
    set_smooth(m_obj)
    return m_obj


def build_sign_lettering(mats, col, root):
    """Build exact 3D convex water-droplet / jelly-bubble 'Fling Frog' & 'Frenzy' lettering
    directly from art/title-logo-outline.png, strictly contained inside the rustic wooden planks."""
    im = bpy.data.images.load(LOGO_OUTLINE_PNG, check_existing=False)
    w, h = im.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(arr)
    arr = arr.reshape((h, w, 4))
    bpy.data.images.remove(im)

    r_ch = arr[:, :, 0]
    g_ch = arr[:, :, 1]
    a_ch = arr[:, :, 3]

    # Cleanly separate green ("Fling Frog") vs orange ("Frenzy") anti-aliased alpha masks
    pad = 6
    green_field = np.pad(np.where(g_ch >= r_ch, a_ch, 0.0).astype(np.float32), pad, mode="constant")
    orange_field = np.pad(np.where(r_ch > g_ch, a_ch, 0.0).astype(np.float32), pad, mode="constant")

    green_contours = _marching_squares_contours(green_field, iso=0.5)
    orange_contours = _marching_squares_contours(orange_field, iso=0.5)
    print(f"LOGO CONTOURS EXTRACTED: green={len(green_contours)} orange={len(orange_contours)}")

    all_pts = [p for loop in (green_contours + orange_contours) for p in loop]
    min_x = min(p[0] for p in all_pts)
    max_x = max(p[0] for p in all_pts)
    min_y = min(p[1] for p in all_pts)
    max_y = max(p[1] for p in all_pts)
    px_center = (0.5 * (min_x + max_x), 0.5 * (min_y + max_y))
    px_w = max_x - min_x

    # Scale so the ENTIRE logo fits strictly INSIDE the rustic wooden planks with clean wooden framing!
    target_total_w = 1.62
    scale_m_per_px = target_total_w / max(px_w, 1e-4)
    logo_center_xz = (0.0, 0.715)

    text_top = _build_3d_bubble_text_from_contours(
        name="Text_FlingFrog",
        contours_px=green_contours,
        scalar_field=green_field,
        px_center=px_center,
        scale_m_per_px=scale_m_per_px,
        world_center_xz=logo_center_xz,
        y_back=-0.064,
        side_depth=0.030,
        dome_height=0.044,
        mat_front=mats["text_green"],
        mat_side=mats["text_green_side"],
        col=col,
        root=root,
    )

    text_bot = _build_3d_bubble_text_from_contours(
        name="Text_Frenzy",
        contours_px=orange_contours,
        scalar_field=orange_field,
        px_center=px_center,
        scale_m_per_px=scale_m_per_px,
        world_center_xz=logo_center_xz,
        y_back=-0.066,
        side_depth=0.030,
        dome_height=0.044,
        mat_front=mats["text_orange"],
        mat_side=mats["text_orange_side"],
        col=col,
        root=root,
    )
    return text_top, text_bot


# ==============================================================================
# PART 3: VARIETY OF SCULPTED LEAVES & MARSH REED BLADES
# ==============================================================================

def create_sculpted_leaf(
    name,
    base_pos,
    length,
    max_width,
    thickness=0.022,
    shape="arched",     # "arched", "blade", "spade"
    bend_angle=0.55,    # outward arch bend (radians)
    s_curl=0.0,         # secondary S-wave near tip
    cup_depth=0.028,    # cross-section V-cupping / midrib crease
    yaw_z_deg=0.0,      # angle in XZ plane (0 = straight up +Z, + = right, - = left)
    lean_y_deg=0.0,     # forward/back lean (- = lean toward viewer -Y, + = lean back +Y)
    twist_deg=0.0,      # organic axial twist
    mat=None,
    col=None,
):
    """Build a solid, plump, smooth-shaded 3D botanical leaf with sculpted midrib,
    curved spine, and clean UV mapping (u=across width, v=base-to-tip)."""
    rows = 10
    cols = 4
    bm = bmesh.new()
    grid_front = []
    grid_back = []

    for r in range(rows + 1):
        v = r / float(rows)

        # Width profile depending on botanical leaf type!
        if shape == "arched":
            # Lush broad arched tropical/pond leaf (widest around 35%, graceful pointed tip)
            w = max_width * (math.sin(v * math.pi) ** 0.72) * (1.0 - 0.18 * (v ** 2.2))
            if v < 0.08:
                w = max(w, max_width * 0.24)
        elif shape == "blade":
            # Slender marsh reed / cattail grass blade (tapers smoothly from base to crisp pointed tip)
            w = max_width * ((1.0 - v * 0.96) ** 0.65) * (0.65 + 0.35 * math.sin(min(1.0, v * 3.2) * math.pi * 0.5))
        elif shape == "spade":
            # Broad plump arrowhead / heart-shaped pond leaf (wide lower belly, rounded shoulders, cute tip)
            belly = math.sin(min(1.0, v * 1.15) * math.pi) ** 0.62
            shoulder = 0.28 * math.exp(-((v - 0.26) / 0.18) ** 2)
            taper_tip = (1.0 - v) ** 0.45 if v > 0.65 else 1.0
            w = max_width * (0.76 * belly + shoulder) * taper_tip
            if v < 0.08:
                w = max(w, max_width * 0.20)
        else:
            w = max_width * math.sin(v * math.pi)

        # Spine curve in local (X=lateral bend, Z=height, Y=forward-back curl)
        # Integrate tangent along bend_angle so leaf sweeps gracefully!
        ang = bend_angle * (v ** 1.35) + s_curl * math.sin(v * math.pi * 1.2)
        # Approximate arc position smoothly
        s_x = length * (0.55 * v * math.sin(ang * 0.68) + 0.20 * (v ** 2) * math.sin(ang))
        s_z = length * (v * math.cos(ang * 0.52))
        s_y = -0.06 * length * math.sin(v * math.pi * 0.85)  # subtle natural forward embrace

        # Local tangent for perpendicular cross-section
        tx = math.sin(ang * 0.85)
        tz = math.cos(ang * 0.85)
        nx_lat = tz   # perpendicular in XZ
        nz_lat = -tx

        # Leaf thickness tapers cleanly to edges and tip
        t_v = thickness * (1.0 - 0.72 * (v ** 1.25))
        twist_rad = math.radians(twist_deg) * v

        row_f, row_b = [], []
        for c in range(cols + 1):
            u = (c / float(cols)) * 2.0 - 1.0  # -1..+1 across leaf width
            au = abs(u)
            half_w = w * 0.5
            lat = u * half_w

            # Sculpted V-cup cross-section + subtle central midrib ridge
            cup = cup_depth * (au ** 1.6) * math.sin(v * math.pi)
            midrib_bump = 0.008 * math.exp(-((au / 0.18) ** 2)) * (1.0 - 0.6 * v)
            # Soft rounded edge thickness
            local_t = t_v * math.sqrt(max(0.06, 1.0 - 0.92 * (au ** 2.2)))

            # Rotate cross-section by axial twist around spine
            ct, st = math.cos(twist_rad), math.sin(twist_rad)
            # Cross-section coords: (lat along width, depth_y perpendicular to blade)
            py_f = s_y - cup - local_t * 0.5 - midrib_bump
            py_b = s_y - cup + local_t * 0.5 + midrib_bump * 0.6

            # Apply twist in (lat, y) plane
            lat_f = lat * ct - (py_f - s_y) * st
            y_f = s_y + lat * st + (py_f - s_y) * ct

            lat_b = lat * ct - (py_b - s_y) * st
            y_b = s_y + lat * st + (py_b - s_y) * ct

            # Place along leaf local axes
            # Wait: let's keep leaf width aligned nicely in XZ (visible from front!)
            # Cross-section width is along local X-perp, thickness along Y
            vf = bm.verts.new((s_x + lat_f * nx_lat, y_f, s_z + lat_f * nz_lat))
            vb = bm.verts.new((s_x + lat_b * nx_lat, y_b, s_z + lat_b * nz_lat))
            row_f.append((vf, 0.5 + 0.5 * u, v))
            row_b.append((vb, 0.5 + 0.5 * u, v))

        grid_front.append(row_f)
        grid_back.append(row_b)

    uv_layer = bm.loops.layers.uv.new("UVMap")

    def add_quad(p0, p1, p2, p3):
        try:
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            for loop, pt in zip(f.loops, (p0, p1, p2, p3)):
                loop[uv_layer].uv = (pt[1], pt[2])
        except ValueError:
            pass

    for r in range(rows):
        for c in range(cols):
            add_quad(grid_front[r][c], grid_front[r][c + 1], grid_front[r + 1][c + 1], grid_front[r + 1][c])
            add_quad(grid_back[r][c], grid_back[r + 1][c], grid_back[r + 1][c + 1], grid_back[r][c + 1])
    # Stitch side edges + base/tip caps
    for r in range(rows):
        add_quad(grid_front[r][0], grid_front[r + 1][0], grid_back[r + 1][0], grid_back[r][0])
        add_quad(grid_front[r][cols], grid_back[r][cols], grid_back[r + 1][cols], grid_front[r + 1][cols])
    for c in range(cols):
        add_quad(grid_front[0][c], grid_back[0][c], grid_back[0][c + 1], grid_front[0][c + 1])
        add_quad(grid_front[rows][c], grid_front[rows][c + 1], grid_back[rows][c + 1], grid_back[rows][c])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(base_pos)
    # yaw_z_deg rotates around Y axis (leaning left/right in XZ front view!); lean_y_deg tilts around X!
    obj.rotation_euler = Euler((math.radians(lean_y_deg), math.radians(yaw_z_deg), 0.0), "XYZ")
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_foliage_leaves(mats, col, root):
    """Build a lush, asymmetrical variety of broad arched pond leaves, heart/spade leaves,
    and slender marsh reed blades fanning behind the wooden sign (keeping top-center clear for frog!)."""
    leaves = []

    # Spec tuples:
    # (name, base_pos, length, max_width, shape, bend, s_curl, cup, yaw_deg, lean_deg, twist_deg, mat_key)
    # Note: positive yaw_deg leans RIGHT (+X), negative yaw_deg leans LEFT (-X) when rotated around Y.
    leaf_specs = [
        # ---- LEFT HERO CLUSTER (bases tucked cleanly in the plank-batten pocket at y≈0.055..0.072!) ----
        # Big sweeping bright arched pond leaf fanning dramatically upper-left (signature silhouette!)
        ("Leaf_L_HeroArc",   (-0.56, 0.062, 0.86), 0.74, 0.25, "arched", -0.88,  0.10, 0.036, -34,  4, -12, "leaf_bright"),
        # Secondary lush arched leaf sweeping mid-left outward
        ("Leaf_L_MidArc",    (-0.62, 0.070, 0.70), 0.62, 0.22, "arched", -0.78, -0.08, 0.030, -64,  6, -10, "leaf_emerald"),
        # Broad plump spade/arrowhead pond leaf peeking mid-lower left for rich botanical variety!
        ("Leaf_L_SpadeMid",  (-0.58, 0.066, 0.56), 0.46, 0.26, "spade",  -0.42,  0.04, 0.028, -88,  3,  10, "leaf_bright"),
        # Cozy lower-left spade leaf curving gently outward-sideways
        ("Leaf_L_SpadeLow",  (-0.50, 0.072, 0.42), 0.40, 0.22, "spade",  -0.28,  0.04, 0.024, -104, 5,  -8, "leaf_deep"),
        # Tall slender marsh reed blade rising near left cattail
        ("Reed_L_TallInner", (-0.54, 0.072, 0.88), 0.66, 0.105,"blade",  -0.36,  0.16, 0.018, -14,  7,   8, "leaf_emerald"),
        # Cute short upright shoulder shoot left (framing left edge of frog's future perch!)
        ("Reed_L_Shoulder",  (-0.48, 0.060, 0.96), 0.34, 0.095,"blade",  -0.28,  0.08, 0.014,  -8,  3,   6, "leaf_bright"),
        # Slender curved grass blade sweeping out mid-upper left
        ("Reed_L_Sweeper",   (-0.64, 0.076, 0.78), 0.70, 0.10, "blade",  -0.72,  0.22, 0.016, -46,  9, -16, "leaf_deep"),
        # Extra lush broad back leaf peeking slightly above left hero arc for botanical fullness
        ("Leaf_L_UpperBack", (-0.58, 0.078, 0.92), 0.60, 0.21, "spade",  -0.55,  0.06, 0.024, -46,  9,  -8, "leaf_deep"),
        # Lower-left curved accent blades hugging the bottom-left plank corner gently outward
        ("Reed_L_LowA",      (-0.56, 0.066, 0.48), 0.46, 0.095,"blade",  -0.36,  0.24, 0.015, -96,  2,  12, "leaf_emerald"),
        ("Reed_L_LowB",      (-0.50, 0.072, 0.36), 0.36, 0.090,"blade",  -0.18,  0.20, 0.014, -112, 4,  -6, "leaf_bright"),

        # ---- RIGHT HERO CLUSTER (Richly varied & asymmetrical!) ----
        # Tall dramatic arched pond leaf sweeping upper-right
        ("Leaf_R_HeroArc",   ( 0.56, 0.062, 0.88), 0.78, 0.26, "arched",  0.86, -0.12, 0.038,  30,  4,  12, "leaf_bright"),
        # Secondary wide arched leaf fanning mid-right
        ("Leaf_R_MidArc",    ( 0.62, 0.070, 0.72), 0.66, 0.22, "arched",  0.80,  0.10, 0.030,  60,  6,  10, "leaf_emerald"),
        # Broad plump spade/arrowhead pond leaf peeking mid-lower right!
        ("Leaf_R_SpadeMid",  ( 0.58, 0.066, 0.56), 0.48, 0.27, "spade",   0.42, -0.04, 0.028,  86,  3, -10, "leaf_bright"),
        # Lower-right spade leaf framing bottom-right corner gracefully outward
        ("Leaf_R_SpadeLow",  ( 0.50, 0.072, 0.42), 0.40, 0.22, "spade",   0.26, -0.04, 0.024, 102,  5,   8, "leaf_deep"),
        # Tall elegant reed blade rising high beside right cattail
        ("Reed_R_TallInner", ( 0.54, 0.072, 0.90), 0.68, 0.11, "blade",   0.32, -0.16, 0.018,  12,  7,  -8, "leaf_emerald"),
        # Cute short upright shoulder shoot right (framing right edge of frog's future perch!)
        ("Reed_R_Shoulder",  ( 0.48, 0.060, 0.97), 0.33, 0.095,"blade",   0.26, -0.08, 0.014,   8,  3,  -6, "leaf_bright"),
        # Sweeping long back-layer marsh blade right
        ("Reed_R_Sweeper",   ( 0.64, 0.076, 0.80), 0.72, 0.105,"blade",   0.68, -0.22, 0.016,  42,  9,  16, "leaf_deep"),
        # Lower-right curved blades hugging bottom-right side outward
        ("Reed_R_LowA",      ( 0.56, 0.066, 0.48), 0.48, 0.095,"blade",   0.34, -0.24, 0.015,  95,  2, -12, "leaf_emerald"),
        ("Reed_R_LowB",      ( 0.50, 0.072, 0.36), 0.36, 0.090,"blade",   0.18, -0.20, 0.014, 110,  4,   6, "leaf_bright"),
    ]

    for spec in leaf_specs:
        nm, bp, ln, mw, sh, bend, scurl, cup, yaw, lean, tw, mkey = spec
        leaves.append(create_sculpted_leaf(
            name=nm, base_pos=bp, length=ln, max_width=mw,
            thickness=0.022 if sh != "blade" else 0.016,
            shape=sh, bend_angle=bend, s_curl=scurl, cup_depth=cup,
            yaw_z_deg=yaw, lean_y_deg=lean, twist_deg=tw,
            mat=mats[mkey], col=col,
        ))

    return join_objects(leaves, "Foliage_Leaves", col, parent=root, origin=(0.0, 0.12, 0.72))


# ==============================================================================
# PART 4: VELVETY 3D CATTAIL REEDS
# ==============================================================================

def _create_curved_tube(name, points, radii, segs=16, mat=None, col=None, cap_ends=True):
    """Build a smooth UV-mapped curved tube along a 3D polyline with variable radius."""
    bm = bmesh.new()
    rings = []
    n = len(points)
    for i, (pt, rad) in enumerate(zip(points, radii)):
        p = Vector(pt)
        if i == 0:
            tang = (Vector(points[1]) - p).normalized()
        elif i == n - 1:
            tang = (p - Vector(points[i - 1])).normalized()
        else:
            tang = (Vector(points[i + 1]) - Vector(points[i - 1])).normalized()

        ref = Vector((0, 1, 0)) if abs(tang.dot(Vector((0, 1, 0)))) < 0.92 else Vector((1, 0, 0))
        u_ax = tang.cross(ref).normalized()
        v_ax = tang.cross(u_ax).normalized()

        ring = []
        v_uv = i / float(max(1, n - 1))
        for s in range(segs):
            a = 2.0 * math.pi * s / float(segs)
            off = (u_ax * math.cos(a) + v_ax * math.sin(a)) * rad
            ring.append((bm.verts.new(p + off), s / float(segs), v_uv))
        rings.append(ring)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for i in range(n - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            p0, p1, p2, p3 = rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            for loop, pt in zip(f.loops, (p0, p1, p2, p3)):
                loop[uv_layer].uv = (pt[1], pt[2])

    if cap_ends and len(rings) >= 2:
        for r_idx, rev in [(0, True), (n - 1, False)]:
            c_vert = bm.verts.new(Vector(points[r_idx]))
            ring = rings[r_idx]
            for s in range(segs):
                sn = (s + 1) % segs
                verts = (c_vert, ring[sn][0], ring[s][0]) if rev else (c_vert, ring[s][0], ring[sn][0])
                f = bm.faces.new(verts)
                for loop in f.loops:
                    loop[uv_layer].uv = (0.5, 0.0 if rev else 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_cattail_reeds(mats, col, root):
    """Build 3 stylized 3D cattail reeds behind the sign (tall left, medium-tall right,
    and a smaller companion cattail tucked slightly further back on the right-outer side)."""
    parts = []

    # Each cattail spec (positioned with clean physical clearance behind all leaves — ZERO clipping!):
    # (tag, base_xyz, dir_angle_deg, lean_y_deg, stem_len, bend_x, head_t0, head_t1, head_rad, tip_len)
    cattail_specs = [
        # Hero Left Cattail (tall, plump, iconic angle matching reference!)
        ("Cattail_L_Hero",  (-0.54, 0.072, 0.82), -23.0,  4.0, 0.94, -0.07, 0.54, 0.90, 0.076, 0.068),
        # Hero Right Cattail (slightly shorter & different angle for lively asymmetry!)
        ("Cattail_R_Hero",  ( 0.54, 0.076, 0.82),  19.0,  4.5, 0.90,  0.05, 0.55, 0.90, 0.068, 0.062),
        # Secondary companion cattail cleanly tucked BEHIND Leaf_R_HeroArc with generous clearance!
        ("Cattail_R_Small", ( 0.62, 0.148, 0.86),  32.0, 11.0, 0.96,  0.07, 0.62, 0.92, 0.054, 0.054),
    ]

    for tag, base_xyz, ang_deg, lean_deg, stem_len, bend_x, ht0, ht1, h_rad, tip_len in cattail_specs:
        base = Vector(base_xyz)
        rot_m = Euler((math.radians(lean_deg), math.radians(ang_deg), 0.0), "XYZ").to_matrix()

        def sample_spine(t):
            # Smoothly curving stalk in local space -> world space
            lx = bend_x * (t ** 1.8)
            ly = 0.020 * math.sin(t * math.pi)
            lz = stem_len * t
            return base + rot_m @ Vector((lx, ly, lz))

        # 1. Green stalk from base up through head base
        n_stem = 14
        stem_pts = [sample_spine(i / float(n_stem - 1) * (ht0 + 0.06)) for i in range(n_stem)]
        stem_rads = [0.022 * (1.0 - 0.25 * (i / float(n_stem - 1))) for i in range(n_stem)]
        parts.append(_create_curved_tube(f"{tag}_Stem", stem_pts, stem_rads, segs=12, mat=mats["cattail_stem"], col=col))

        # 2. Velvety plump brown cattail head (smooth rounded sausage/capsule profile!)
        n_head = 18
        head_pts = []
        head_rads = []
        for i in range(n_head):
            u = i / float(n_head - 1)
            t = ht0 + (ht1 - ht0) * u
            head_pts.append(sample_spine(t))
            # Rounded capsule ends + very slight plump barrel swell in upper-mid
            cap = math.sin(u * math.pi) ** 0.30
            swell = 0.95 + 0.08 * math.sin(u * math.pi * 0.9)
            head_rads.append(max(0.010, h_rad * cap * swell))
        parts.append(_create_curved_tube(f"{tag}_Head", head_pts, head_rads, segs=18, mat=mats["cattail_head"], col=col))

        # 3. Stylized warm olive-tan cattail spire tip extending cleanly out the top
        p_top = sample_spine(ht1 - 0.012)
        p_dir = (sample_spine(ht1) - sample_spine(ht1 - 0.05)).normalized()
        tip_pts = [p_top + p_dir * (tip_len * (i / 5.0)) for i in range(6)]
        tip_rads = [0.015 * (1.0 - 0.72 * (i / 5.0)) for i in range(6)]
        parts.append(_create_curved_tube(f"{tag}_Tip", tip_pts, tip_rads, segs=10, mat=mats["cattail_tip"], col=col))

        # 4. Delicate sheathing reed leaf hugging & peeling off the lower stalk (tucked neatly behind planks)
        sheath_side = -1.0 if ang_deg < 0 else 1.0
        parts.append(create_sculpted_leaf(
            name=f"{tag}_Sheath",
            base_pos=tuple(sample_spine(0.14)),
            length=stem_len * 0.42,
            max_width=0.072,
            thickness=0.012,
            shape="blade",
            bend_angle=sheath_side * 0.30,
            s_curl=-sheath_side * 0.10,
            cup_depth=0.012,
            yaw_z_deg=ang_deg + sheath_side * 8.0,
            lean_y_deg=lean_deg - 2.0,
            twist_deg=sheath_side * 6.0,
            mat=mats["leaf_emerald"],
            col=col,
        ))

    return join_objects(parts, "Foliage_Cattails", col, parent=root, origin=(0.0, 0.13, 1.15))


# ==============================================================================
# STUDIO LIGHTING, CAMERA & MULTI-ANGLE PREVIEW RENDER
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

    world = bpy.data.worlds.new("SignStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    # Deep pond-teal studio backdrop that echoes the game's pond menu!
    w_bg.inputs["Color"].default_value = hex_rgba("#123942")
    w_bg.inputs["Strength"].default_value = 0.55

    # Subtle dark pond-teal ground plane (studio only, excluded from .glb!)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=12.0)
    m_floor = bpy.data.meshes.new("Studio_Floor")
    bm.to_mesh(m_floor)
    bm.free()
    floor = bpy.data.objects.new("Studio_Floor", m_floor)
    floor.location = Vector((0.0, 0.0, 0.0))
    link_obj(floor, col_studio)
    floor_mat = make_textured_mat("Mat_Studio_Floor", color_hex="#0F2D36", roughness=0.72, specular=0.20)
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

    # Warm sunlit key + cool pond fill + golden rim + gentle bottom bounce
    add_area("Key_Light",    (-2.0, -3.5, 3.2), (52, 0, -28), energy=360, size=2.4, color_hex="#FFF4DC")
    add_area("Fill_Light",   ( 2.6, -2.8, 1.9), (66, 0,  40), energy=155, size=2.8, color_hex="#B4E6F0")
    add_area("Rim_Light",    ( 0.0,  2.6, 2.8), (-125, 0, 0), energy=240, size=2.4, color_hex="#FFE89C")
    add_area("Bounce_Light", ( 0.0, -3.4, 0.5), (84, 0,   0), energy=70,  size=2.6, color_hex="#DFF6E8")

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
    """Render 4 diagnostic studio views: Front Hero, 3/4 Left-Front, 3/4 Right Close-up, Back 3/4."""
    sc = bpy.context.scene
    sc.render.resolution_x = 760
    sc.render.resolution_y = 560
    sc.render.image_settings.file_format = "PNG"

    views = [
        ("front",    ( 0.00, -4.30, 0.90), Vector((0.00, 0.00, 0.86))),
        ("left_34",  (-2.25, -3.65, 1.25), Vector((0.00, 0.02, 0.86))),
        ("right_cu", ( 1.85, -2.60, 1.08), Vector((0.28, -0.02, 0.90))),
        ("back_34",  ( 2.15,  3.75, 1.35), Vector((0.00, 0.06, 0.86))),
    ]

    tmp_paths = []
    for tag, cloc, ctgt in views:
        aim_camera(cam, cloc, ctgt)
        bpy.context.view_layer.update()
        p = os.path.join(ART_DIR, f"_tmp_sign_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    # Restore hero front camera in the saved .blend file
    aim_camera(cam, (0.00, -4.30, 0.90), Vector((0.00, 0.00, 0.86)))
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
    grid[h:2*h, 0:w] = imgs[0]      # Top-Left: Front Hero
    grid[h:2*h, w:2*w] = imgs[1]    # Top-Right: 3/4 Left-Front
    grid[0:h, 0:w] = imgs[2]        # Bottom-Left: 3/4 Right Close-Up (lettering + cattail + wood depth)
    grid[0:h, w:2*w] = imgs[3]      # Bottom-Right: Back 3/4 (rear battens + foliage stems)

    out_img = bpy.data.images.new("TitleSignPreviewGrid", width=w * 2, height=h * 2, alpha=False)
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

    col_sign = ensure_collection("TitleSign")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("TitleSign", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_sign)

    mats = create_materials()

    build_wood_sign(mats, col_sign, root)
    build_sign_lettering(mats, col_sign, root)
    build_foliage_leaves(mats, col_sign, root)
    build_cattail_reeds(mats, col_sign, root)

    cam = setup_studio_scene(col_studio)

    preview_path = os.path.join(ART_DIR, "title-sign-preview.png")
    render_preview_grid(cam, preview_path)

    blend_path = os.path.join(ART_DIR, "title-sign.blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export clean game-ready glTF (.glb) containing ONLY the TitleSign hierarchy!
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_sign.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "title-sign.glb")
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
    for o in col_sign.objects:
        verts = len(o.data.vertices) if o.type == "MESH" else 0
        mats_n = [m.name for m in o.data.materials] if o.type == "MESH" else []
        if o.type == "MESH":
            ws = [o.matrix_world @ v.co for v in o.data.vertices]
            bb = f"x=[{min(p.x for p in ws):.3f},{max(p.x for p in ws):.3f}] y=[{min(p.y for p in ws):.3f},{max(p.y for p in ws):.3f}] z=[{min(p.z for p in ws):.3f},{max(p.z for p in ws):.3f}]"
        else:
            bb = ""
        print(f"  - {o.name:18s} verts={verts:6d} {bb} mats={mats_n}")


if __name__ == "__main__":
    main()
