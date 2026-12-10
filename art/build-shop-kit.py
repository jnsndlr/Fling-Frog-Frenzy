"""Build the stylized 3D 'Fling Frog Frenzy' modular Shop menu kit in Blender.

Modular Kit Hierarchy (under `ShopKit` root at origin (0,0,0), facing -Y, Z-up, no lily pad):
  - Shop_Board   : Chunky 2-plank rustic hand-hewn wooden signboard + rear battens & pegs
  - Shop_Text    : Separate plain Fredoka Bold 3D 'Shop' text label mounted on the upper plank
  - Shop_Shack   : Storybook pond market stall with timber posts, glowing mullioned side window,
                   cozy interior wooden display crates, alternating terracotta/cream scalloped
                   striped awning roof, and wrought-iron lantern bracket arm
  - Shop_Lantern : Separate animatable hanging lantern with exact pivot at the top hook ring,
                   complete with seamless looping `Lantern_Swing` NLA/glTF animation clip
  - Shop_Reeds   : Lush sculpted pond reeds & marsh leaves framing the back/sides of the shop

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build-shop-kit.py

Outputs:
  art/shop-kit.blend       (clean editable scene, packed textures, Lantern_Swing NLA)
  art/shop-kit.glb         (game-ready glTF, Y-up, separate kit parts + Lantern_Swing clip)
  art/shop-kit-preview.png (4-panel multi-angle & lantern-swing proof render)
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
# UTILITIES (SHARED STYLE WITH title-sign.blend)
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


def add_bevel(obj, width=0.008, segments=1):
    if width > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = width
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
    """Bake world transforms, join mesh objects preserving materials & UVs, set clean origin."""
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
    Set colorspace BEFORE writing pixels so Blender 5.2 retains Non-Color buffers!"""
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


# ==============================================================================
# PROCEDURAL PACKED TEXTURES (MATCHING title-sign.blend PALETTE & CRAFT!)
# ==============================================================================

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


def generate_wood_textures(name_prefix, base_hex, dark_hex, light_hex, seed=42, w=1024, h=512):
    """Generate warm matte-satin rustic wood albedo, roughness, and bump packed textures."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    warp = _fbm_2d(u * 1.4, v * 2.2, seed=seed, octaves=4) * 0.14
    fine = _fbm_2d(u * 5.0, v * 16.0, seed=seed + 17, octaves=3)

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
        knot_dark += 0.30 * np.exp(-dist * 7.0)

    grain_coord = (v * 9.5 + warp * 5.0 + knot_warp * 2.8) * math.pi
    bands = 0.5 + 0.5 * np.sin(grain_coord + 0.55 * np.sin(grain_coord * 0.5))
    bands = 0.22 + 0.78 * np.power(bands, 1.15)
    fibers = 0.5 + 0.5 * np.sin((v * 72.0 + warp * 10.0 + fine * 1.2) * math.pi)
    groove = np.clip(0.76 * bands + 0.24 * fibers - knot_dark, 0.0, 1.0)

    crack = np.zeros_like(u)
    for cu0, cu1, cv0 in [(0.0, 0.18, 0.62), (0.84, 1.0, 0.38)]:
        m_u = np.clip((u - cu0) / 0.02, 0, 1) * np.clip((cu1 - u) / 0.06, 0, 1)
        cv = cv0 + 0.014 * np.sin(u * 26.0 + seed)
        d_c = np.abs(v - cv)
        crack = np.maximum(crack, m_u * np.exp(-(d_c / 0.008) ** 2))

    edge_v = np.minimum(v, 1.0 - v)
    edge_u = np.minimum(u, 1.0 - u)
    ao_v = np.clip(edge_v / 0.18, 0.0, 1.0)
    ao_u = np.clip(edge_u / 0.10, 0.0, 1.0)
    edge_ao = 0.58 + 0.42 * (ao_v ** 0.55) * (ao_u ** 0.45)
    top_hi = 0.13 * np.exp(-((v - 0.88) / 0.08) ** 2) * ao_u

    c_base = hex_srgb_arr(base_hex)
    c_dark = hex_srgb_arr(dark_hex)
    c_light = hex_srgb_arr(light_hex)

    t_low = np.clip(groove * 1.35, 0.0, 1.0)[..., None]
    t_hi = np.clip((groove - 0.58) / 0.42, 0.0, 1.0)[..., None]
    col = c_dark * (1.0 - t_low) + c_base * t_low
    col = col * (1.0 - t_hi * 0.55) + c_light * (t_hi * 0.55)
    col = col * edge_ao[..., None] + c_light * top_hi[..., None]
    col = col * (1.0 - 0.70 * crack[..., None]) + c_dark * 0.30 * crack[..., None]

    rough_val = np.clip(0.84 - 0.18 * groove + 0.10 * crack + 0.06 * (1.0 - edge_ao), 0.62, 0.94)
    bump_val = np.clip(0.32 + 0.55 * groove - 0.55 * crack, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough_val[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump_val[..., None], 3, axis=2), is_data=True),
    )


def generate_fabric_texture(name_prefix, base_hex, shade_hex, hi_hex, w=512, h=512):
    """Subtle woven canvas awning fabric albedo + fine weave bump texture."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    weave = 0.5 + 0.25 * np.sin(u * 140.0 * math.pi) + 0.25 * np.sin(v * 140.0 * math.pi)
    mottle = _fbm_2d(u * 3.0, v * 3.0, seed=31, octaves=3)

    # Subtle edge seam darkening along left/right stripe edges (u near 0 or 1) and bottom scallop hem
    edge_u = np.minimum(u, 1.0 - u)
    ao_u = 0.80 + 0.20 * np.clip(edge_u / 0.14, 0.0, 1.0)
    top_hi = 0.12 * np.clip(v, 0.0, 1.0)

    cb = hex_srgb_arr(base_hex)
    cs = hex_srgb_arr(shade_hex)
    ch = hex_srgb_arr(hi_hex)

    col = cb * ao_u[..., None] + (ch - cb) * (top_hi[..., None] * 0.6)
    col = col * (0.94 + 0.06 * weave[..., None] + 0.04 * mottle[..., None])
    # Subtle soft shading near bottom hem
    hem_ao = 0.84 + 0.16 * np.clip(v / 0.16, 0.0, 1.0)
    col = col * hem_ao[..., None] + cs * (1.0 - hem_ao[..., None]) * 0.25

    bump = np.clip(0.45 + 0.35 * weave + 0.10 * mottle, 0.0, 1.0)
    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
    )


def generate_leaf_texture(name, hex_base, hex_mid, hex_tip, hex_vein, w=512, h=512):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    cb = hex_srgb_arr(hex_base)
    cm = hex_srgb_arr(hex_mid)
    ct = hex_srgb_arr(hex_tip)
    cv = hex_srgb_arr(hex_vein)

    t1 = np.clip(v / 0.55, 0.0, 1.0)[..., None]
    t2 = np.clip((v - 0.45) / 0.55, 0.0, 1.0)[..., None]
    col = cb * (1.0 - t1) + cm * t1
    col = col * (1.0 - t2) + ct * t2

    du = np.abs(u - 0.5)
    midrib = np.exp(-(du / 0.032) ** 2) * (1.0 - 0.55 * v)
    vein_wave = np.sin((v * 14.0 - du * 9.5) * math.pi)
    veins = np.clip((vein_wave - 0.65) / 0.35, 0.0, 1.0) * (1.0 - np.exp(-(du / 0.06) ** 2)) * (1.0 - v * 0.5)
    margin_shade = 1.0 - 0.16 * np.clip((du - 0.30) / 0.20, 0.0, 1.0)

    col = col * margin_shade[..., None]
    col = col * (1.0 - 0.45 * midrib[..., None]) + cv * (0.45 * midrib[..., None])
    col = col * (1.0 - 0.16 * veins[..., None]) + cv * (0.16 * veins[..., None])

    bump = np.clip(0.5 + 0.38 * midrib + 0.16 * veins, 0.0, 1.0)
    return (
        make_packed_image(f"{name}_Albedo", col, is_data=False),
        make_packed_image(f"{name}_Bump", np.repeat(bump[..., None], 3, axis=2), is_data=True),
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
    bump_distance=0.014,
    metallic=0.0,
    coat=0.0,
    coat_roughness=0.12,
    specular=0.42,
    subsurface=0.0,
    emission_hex=None,
    emission_strength=0.0,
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
    if "Subsurface Weight" in bsdf.inputs and subsurface > 0:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
        if "Subsurface Scale" in bsdf.inputs:
            bsdf.inputs["Subsurface Scale"].default_value = 0.02
    if emission_hex is not None and emission_strength > 0 and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = hex_rgba(emission_hex)
        bsdf.inputs["Emission Strength"].default_value = emission_strength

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

    # Rustic wood palette matching title-sign.blend!
    wt_c, wt_r, wt_b = generate_wood_textures("ShopWood_BoardTop", "#9B5827", "#5A2B0E", "#C2783C", seed=19)
    wb_c, wb_r, wb_b = generate_wood_textures("ShopWood_BoardBot", "#86461B", "#4B210A", "#AC632E", seed=35)
    ws_c, ws_r, ws_b = generate_wood_textures("ShopWood_Shack",    "#7A3D17", "#421D08", "#A05926", seed=51)
    wd_c, wd_r, wd_b = generate_wood_textures("ShopWood_Dark",     "#52260D", "#2B1105", "#723916", seed=67)
    wc_c, wc_r, wc_b = generate_wood_textures("ShopWood_Crate",    "#B46E2E", "#733F14", "#D8924C", seed=83)

    m["wood_board_top"] = make_mat("Mat_Shop_WoodTop", img_albedo=wt_c, img_rough=wt_r, img_bump=wt_b, bump_strength=0.34, specular=0.30)
    m["wood_board_bot"] = make_mat("Mat_Shop_WoodBot", img_albedo=wb_c, img_rough=wb_r, img_bump=wb_b, bump_strength=0.34, specular=0.28)
    m["wood_shack"]     = make_mat("Mat_Shop_ShackWood", img_albedo=ws_c, img_rough=ws_r, img_bump=ws_b, bump_strength=0.32, specular=0.28)
    m["wood_dark"]      = make_mat("Mat_Shop_DarkWood", img_albedo=wd_c, img_rough=wd_r, img_bump=wd_b, bump_strength=0.28, specular=0.26)
    m["wood_crate"]     = make_mat("Mat_Shop_CrateWood", img_albedo=wc_c, img_rough=wc_r, img_bump=wc_b, bump_strength=0.26, specular=0.30)
    m["wood_interior"]  = make_mat("Mat_Shop_Interior", color_hex="#261106", roughness=0.88, specular=0.15)
    m["wood_peg"]       = make_mat("Mat_Shop_Peg", color_hex="#341B0D", roughness=0.72, specular=0.22)

    # Plain crisp Fredoka 'Shop' text label — single neutral #FFFFFF material for clean programmatic coloring!
    m["text_shop"] = make_mat("Mat_Shop_Text", color_hex="#FFFFFF", roughness=0.30, coat=0.16, specular=0.40)

    # Market awning alternating terracotta-orange & cozy cream canvas fabric!
    ao_c, ao_b = generate_fabric_texture("Awning_Orange", "#DE5114", "#982E06", "#FA7630")
    ac_c, ac_b = generate_fabric_texture("Awning_Cream",  "#F7E8CC", "#C9B08A", "#FFF9EC")
    m["awning_orange"] = make_mat("Mat_Awning_Orange", img_albedo=ao_c, img_bump=ao_b, bump_strength=0.14, roughness=0.74, specular=0.22)
    m["awning_cream"]  = make_mat("Mat_Awning_Cream",  img_albedo=ac_c, img_bump=ac_b, bump_strength=0.14, roughness=0.76, specular=0.22)

    # Wrought iron & cozy glowing warm amber-gold lantern/window glass (stays rich amber under AgX!)
    m["iron_dark"] = make_mat("Mat_Iron_Dark", color_hex="#2C2E35", roughness=0.42, metallic=0.82, specular=0.48)
    m["window_glow"] = make_mat(
        "Mat_Window_Glow", color_hex="#FFAA28", roughness=0.22, coat=0.35, specular=0.50,
        emission_hex="#FF8C14", emission_strength=1.8
    )
    m["lantern_glass"] = make_mat(
        "Mat_Lantern_Glass", color_hex="#FFBA34", roughness=0.18, coat=0.65, coat_roughness=0.06, specular=0.55,
        emission_hex="#FF8A10", emission_strength=2.5
    )
    m["lantern_flame"] = make_mat(
        "Mat_Lantern_Flame", color_hex="#FFF4B8", roughness=0.20,
        emission_hex="#FFCC38", emission_strength=6.0
    )

    # Crate wares accents (little golden pond trinkets / berries / jars inside the shop crates!)
    m["ware_gold"]  = make_mat("Mat_Ware_Gold",  color_hex="#F0A81C", roughness=0.28, metallic=0.65, coat=0.25)
    m["ware_green"] = make_mat("Mat_Ware_Green", color_hex="#5AB818", roughness=0.35, coat=0.25)
    m["ware_red"]   = make_mat("Mat_Ware_Red",   color_hex="#D94028", roughness=0.32, coat=0.28)

    # Pond reeds & marsh leaves behind the shop (matching title-sign.blend!)
    la_c, la_b = generate_leaf_texture("ShopLeaf_Bright",  "#134D0D", "#3E9C12", "#96DE14", "#C2F234")
    lb_c, lb_b = generate_leaf_texture("ShopLeaf_Emerald", "#0E3C12", "#267816", "#64B418", "#8ED030")
    lc_c, lc_b = generate_leaf_texture("ShopLeaf_Deep",    "#0A2D12", "#1B5916", "#428A18", "#64AC26")
    m["leaf_bright"]  = make_mat("Mat_Shop_LeafBright",  img_albedo=la_c, img_bump=la_b, bump_strength=0.24, roughness=0.42, coat=0.10, specular=0.34, subsurface=0.04)
    m["leaf_emerald"] = make_mat("Mat_Shop_LeafEmerald", img_albedo=lb_c, img_bump=lb_b, bump_strength=0.24, roughness=0.46, coat=0.08, specular=0.30, subsurface=0.03)
    m["leaf_deep"]    = make_mat("Mat_Shop_LeafDeep",    img_albedo=lc_c, img_bump=lc_b, bump_strength=0.24, roughness=0.50, coat=0.05, specular=0.26, subsurface=0.02)
    return m


# ==============================================================================
# SHARED PRIMITIVE BUILDERS (RUSTIC PLANK, UV BOX, SCULPTED REED/LEAF)
# ==============================================================================

def create_rustic_plank(
    name, width, height, depth, center, mat, col,
    arch_z=0.0, taper_bottom=0.0, taper_top=0.0,
    tilt_y_deg=0.0, tilt_z_deg=0.0, notches=(), seed=1,
    skip_back=True,
):
    """Chunky sculpted hand-hewn wooden plank (front/3/4 game-optimized; drops unseen back cap)."""
    nx, nz, ny = 24, 8, 3
    bm = bmesh.new()
    v_map = {}

    def get_vert(ix, iy, iz):
        key = (ix, iy, iz)
        if key not in v_map:
            v_map[key] = bm.verts.new(((ix / nx) * 2.0 - 1.0, (iy / ny) * 2.0 - 1.0, (iz / nz) * 2.0 - 1.0))
        return v_map[key]

    for ix in range(nx):
        for iz in range(nz):
            bm.faces.new((get_vert(ix, 0, iz), get_vert(ix + 1, 0, iz), get_vert(ix + 1, 0, iz + 1), get_vert(ix, 0, iz + 1)))
            if not skip_back:
                bm.faces.new((get_vert(ix, ny, iz), get_vert(ix, ny, iz + 1), get_vert(ix + 1, ny, iz + 1), get_vert(ix + 1, ny, iz)))
    for ix in range(nx):
        for iy in range(ny):
            bm.faces.new((get_vert(ix, iy, nz), get_vert(ix + 1, iy, nz), get_vert(ix + 1, iy + 1, nz), get_vert(ix, iy + 1, nz)))
            bm.faces.new((get_vert(ix, iy, 0), get_vert(ix, iy + 1, 0), get_vert(ix + 1, iy + 1, 0), get_vert(ix + 1, iy, 0)))
    for iy in range(ny):
        for iz in range(nz):
            bm.faces.new((get_vert(0, iy, iz), get_vert(0, iy, iz + 1), get_vert(0, iy + 1, iz + 1), get_vert(0, iy + 1, iz)))
            bm.faces.new((get_vert(nx, iy, iz), get_vert(nx, iy + 1, iz), get_vert(nx, iy + 1, iz + 1), get_vert(nx, iy, iz + 1)))

    bm.verts.ensure_lookup_table()
    p1, p2 = seed * 1.73, seed * 3.19
    orig_coords = {v: (v.co.x, v.co.y, v.co.z) for v in bm.verts}

    for v in bm.verts:
        ux, uy, uz = orig_coords[v]
        ax, az = abs(ux), abs(uz)
        end_t = max(0.0, (ax - 0.84) / 0.16)
        corner_round_z = math.sqrt(max(0.22, 1.0 - 0.52 * (end_t ** 2.2) * (az ** 1.6)))
        corner_round_x = 1.0 - 0.032 * (az ** 3.0) * (ax ** 2.0)
        taper_fac = 1.0 - taper_bottom * max(0.0, -uz) - taper_top * max(0.0, uz)

        wobble_z = (0.018 * math.sin(ux * 3.8 + p1) + 0.009 * math.sin(ux * 9.5 + p2)) * (0.4 + 0.6 * az)
        wobble_x = 0.012 * math.sin(uz * 3.2 + p1) * ax

        notch_dz, notch_dx = 0.0, 0.0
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

        z_arch = arch_z * (1.0 - ux * ux)
        edge_bevel_y = math.sqrt(max(0.24, 1.0 - 0.34 * (az ** 4.0) - 0.38 * (end_t ** 2.6)))
        face_pillow = 1.0 + 0.09 * (1.0 - uz * uz) * (1.0 - 0.5 * ux * ux)
        grain_flute = (0.0034 * math.sin(uz * 13.0 + 1.8 * math.sin(ux * 3.1 + p1))) * (1.0 - 0.7 * end_t)
        chamfer_xz = 1.0 - 0.022 * (abs(uy) ** 3.5)

        x = (ux * (width * 0.5) * taper_fac * corner_round_x + wobble_x * width * 0.5 + notch_dx) * chamfer_xz
        z = (uz * (height * 0.5) * corner_round_z + wobble_z * height * 0.5 + notch_dz) * (1.0 - 0.048 * (abs(uy) ** 3.5)) + z_arch
        y = uy * (depth * 0.5) * edge_bevel_y * face_pillow
        if abs(uy) > 0.5:
            y += math.copysign(grain_flute, uy)
        v.co = Vector((x, y, z))

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            ux, uy, uz = orig_coords[loop.vert]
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


def create_uv_box(name, size_xyz, center, mat, col, rot_deg=(0, 0, 0), bevel=0.008, grain_axis="X"):
    """Clean box-UV-mapped timber beam / block with smooth beveled edges."""
    sx, sy, sz = size_xyz
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, verts=bm.verts, vec=(sx, sy, sz))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.x) > 0.6:
                u = (co.y / max(sy, 1e-4)) + 0.5
                v = (co.z / max(sz, 1e-4)) + 0.5
            elif abs(n.y) > 0.6:
                u = (co.x / max(sx, 1e-4)) + 0.5
                v = (co.z / max(sz, 1e-4)) + 0.5
            else:
                u = (co.x / max(sx, 1e-4)) + 0.5
                v = (co.y / max(sy, 1e-4)) + 0.5
            if grain_axis == "Z":
                u, v = v, u
            loop[uv_layer].uv = (max(0.02, min(0.98, u)), max(0.02, min(0.98, v)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(center)
    obj.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
    link_obj(obj, col)
    assign_material(obj, mat)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    else:
        set_smooth(obj)
    return obj


def create_sculpted_leaf(
    name, base_pos, length, max_width, thickness=0.018, shape="arched",
    bend_angle=0.55, s_curl=0.0, cup_depth=0.024,
    yaw_z_deg=0.0, lean_y_deg=0.0, twist_deg=0.0, mat=None, col=None,
):
    rows, cols = 10, 4
    bm = bmesh.new()
    grid_front, grid_back = [], []
    for r in range(rows + 1):
        v = r / float(rows)
        if shape == "arched":
            w = max_width * (math.sin(v * math.pi) ** 0.72) * (1.0 - 0.18 * (v ** 2.2))
            if v < 0.08:
                w = max(w, max_width * 0.24)
        elif shape == "blade":
            w = max_width * ((1.0 - v * 0.96) ** 0.65) * (0.65 + 0.35 * math.sin(min(1.0, v * 3.2) * math.pi * 0.5))
        else:  # spade
            belly = math.sin(min(1.0, v * 1.15) * math.pi) ** 0.62
            shoulder = 0.28 * math.exp(-((v - 0.26) / 0.18) ** 2)
            taper_tip = (1.0 - v) ** 0.45 if v > 0.65 else 1.0
            w = max_width * (0.76 * belly + shoulder) * taper_tip
            if v < 0.08:
                w = max(w, max_width * 0.20)

        ang = bend_angle * (v ** 1.35) + s_curl * math.sin(v * math.pi * 1.2)
        s_x = length * (0.55 * v * math.sin(ang * 0.68) + 0.20 * (v ** 2) * math.sin(ang))
        s_z = length * (v * math.cos(ang * 0.52))
        s_y = -0.05 * length * math.sin(v * math.pi * 0.85)

        tx, tz = math.sin(ang * 0.85), math.cos(ang * 0.85)
        nx_lat, nz_lat = tz, -tx
        t_v = thickness * (1.0 - 0.72 * (v ** 1.25))
        twist_rad = math.radians(twist_deg) * v
        ct, st = math.cos(twist_rad), math.sin(twist_rad)

        row_f, row_b = [], []
        for c in range(cols + 1):
            u = (c / float(cols)) * 2.0 - 1.0
            au = abs(u)
            lat = u * w * 0.5
            cup = cup_depth * (au ** 1.6) * math.sin(v * math.pi)
            midrib_bump = 0.006 * math.exp(-((au / 0.18) ** 2)) * (1.0 - 0.6 * v)
            local_t = t_v * math.sqrt(max(0.06, 1.0 - 0.92 * (au ** 2.2)))

            py_f = s_y - cup - local_t * 0.5 - midrib_bump
            py_b = s_y - cup + local_t * 0.5 + midrib_bump * 0.6
            lat_f = lat * ct - (py_f - s_y) * st
            y_f = s_y + lat * st + (py_f - s_y) * ct
            lat_b = lat * ct - (py_b - s_y) * st
            y_b = s_y + lat * st + (py_b - s_y) * ct

            row_f.append((bm.verts.new((s_x + lat_f * nx_lat, y_f, s_z + lat_f * nz_lat)), 0.5 + 0.5 * u, v))
            row_b.append((bm.verts.new((s_x + lat_b * nx_lat, y_b, s_z + lat_b * nz_lat)), 0.5 + 0.5 * u, v))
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
    obj.rotation_euler = Euler((math.radians(lean_y_deg), math.radians(yaw_z_deg), 0.0), "XYZ")
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


# ==============================================================================
# PART 1: SHOP_BOARD (CHUNKY 2-PLANK RUSTIC SIGNBOARD)
# ==============================================================================

def build_shop_board(mats, col, root):
    """Build the front 2-plank rustic wooden Shop board grounded cleanly at z=0 (rear battens omitted)."""
    parts = []
    y_board = -0.345

    parts.append(create_rustic_plank(
        name="ShopBoard_TopPlank",
        width=1.18, height=0.295, depth=0.112,
        center=(0.0, y_board, 0.442),
        mat=mats["wood_board_top"], col=col,
        arch_z=0.012, taper_top=0.025, tilt_y_deg=-0.5, tilt_z_deg=0.3,
        notches=[(-0.78, "top", 0.016, 0.09), (0.98, "right", 0.016, 0.25)],
        seed=19,
    ))
    parts.append(create_rustic_plank(
        name="ShopBoard_BotPlank",
        width=1.12, height=0.290, depth=0.110,
        center=(0.004, y_board + 0.004, 0.156),
        mat=mats["wood_board_bot"], col=col,
        arch_z=-0.006, taper_bottom=0.045, tilt_y_deg=0.4, tilt_z_deg=-0.3,
        notches=[(-0.98, "left", 0.018, 0.28), (0.72, "bot", 0.014, 0.09)],
        seed=35,
    ))

    return join_objects(parts, "Shop_Board", col, parent=root, origin=(0.0, y_board, 0.29))


# ==============================================================================
# PART 2: SHOP_TEXT (SEPARATE PLAIN FREDOKA BOLD 3D 'Shop' LABEL)
# ==============================================================================

class _CoreTextFontExtractor:
    """Instantiate variable Fredoka at true Bold weight via native macOS CoreText & normalize paths."""

    def __init__(self, font_path, wght=650.0, wdth=100.0):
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

    def get_glyph_contours(self, char, curve_steps=8):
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


def build_shop_text(mats, col, root):
    """Build a separate, plain, crisp Fredoka Bold 3D 'Shop' label centered on the upper plank."""
    extractor = _CoreTextFontExtractor(FONT_FREDOKA, wght=650.0, wdth=100.0)
    text = "Shop"
    size = 0.245
    extrude = 0.014
    bevel_depth = 0.0045
    y_center = -0.412
    z_baseline = 0.390

    glyph_data = [extractor.get_glyph_contours(ch, curve_steps=4) for ch in text]
    advances = [adv * size for _, adv in glyph_data]
    total_w = sum(advances)
    cursor_x = -total_w * 0.5

    curve = bpy.data.curves.new(name="Shop_Text_Curve", type="CURVE")
    curve.dimensions = "2D"
    curve.fill_mode = "BOTH"
    curve.extrude = extrude
    curve.bevel_depth = bevel_depth
    curve.bevel_resolution = 2
    curve.offset = 0.0
    curve.resolution_u = 1

    for (contours, _), adv in zip(glyph_data, advances):
        for poly in contours:
            min_d = 0.024
            pts = []
            for p in poly:
                if not pts or math.hypot(p[0] - pts[-1][0], p[1] - pts[-1][1]) >= min_d:
                    pts.append(p)
            if len(pts) > 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < min_d:
                pts.pop()
            if len(pts) < 3:
                pts = poly
            sp = curve.splines.new("POLY")
            sp.points.add(len(pts) - 1)
            for i, (px, py) in enumerate(pts):
                sp.points[i].co = (cursor_x + px * size, z_baseline + py * size, 0.0, 1.0)
            sp.use_cyclic_u = True
        cursor_x += adv

    obj = bpy.data.objects.new("Shop_Text", curve)
    link_obj(obj, col)
    obj.rotation_euler = Euler((math.pi * 0.5, 0.0, 0.0), "XYZ")
    obj.location = Vector((0.0, y_center, 0.0))
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    m_obj = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    bm = bmesh.new()
    bm.from_mesh(m_obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Strip unseen rear cap faces (+Y facing back into the wooden plank) to save ~35% text tris!
    rear_faces = [f for f in bm.faces if f.normal.y > 0.85]
    if rear_faces:
        bmesh.ops.delete(bm, geom=rear_faces, context="FACES")
    bm.to_mesh(m_obj.data)
    bm.free()
    m_obj.data.update()

    mesh = m_obj.data
    mesh.name = "Shop_Text"
    mesh.materials.clear()
    mesh.materials.append(mats["text_shop"])

    zs = [v.co.z for v in mesh.vertices]
    orig = Vector((0.0, y_center, 0.5 * (min(zs) + max(zs))))
    mesh.transform(Matrix.Translation(-orig))
    mesh.update()

    # Dedicated parent group (`Shop_Text_Group`) so code can cleanly grab & tint the entire text group!
    text_group = bpy.data.objects.new("Shop_Text_Group", None)
    text_group.empty_display_type = "PLAIN_AXES"
    text_group.empty_display_size = 0.12
    text_group.location = orig
    text_group.parent = root
    link_obj(text_group, col)

    m_obj.location = Vector((0.0, 0.0, 0.0))
    m_obj.parent = text_group
    set_smooth(m_obj)
    bpy.ops.object.select_all(action="DESELECT")
    return text_group, m_obj


# ==============================================================================
# PART 3: SHOP_SHACK (STALL, GLOWING SIDE WINDOW, WARES CRATES, STRIPED AWNING & BRACKET)
# ==============================================================================

def _create_awning_stripe(name, x0, x1, mat, col):
    """Build ONE plump pillowed striped fabric awning panel sweeping down the front slope
    into a rounded hanging U-scallop tab AND smoothly down the rear slope!"""
    bm = bmesh.new()
    # Spine profile in (Y, Z) from rear eave -> ridge -> front eave -> hanging scallop bottom
    # Front slope sweeps gracefully from ridge (y=+0.12, z=1.40) to front eave (y=-0.38, z=1.06)
    # with a gentle concave-to-convex fabric swag, then hangs vertically into a rounded scallop!
    spine_pts = []
    # Minimal back roof slope (just 2 steps behind ridge so 3/4 views stay seamless without wasting rear polys!)
    spine_pts.append((0.46, 1.18, 0.0, 0.08))
    spine_pts.append((0.26, 1.32, 0.0, 0.20))
    # Ridge peak rounding
    spine_pts.append((0.12, 1.405, 0.0, 0.28))
    spine_pts.append((0.06, 1.398, 0.0, 0.32))
    # Front slope (ridge -> front eave)
    n_front = 7
    for i in range(1, n_front + 1):
        t = i / float(n_front)
        y = 0.06 + (-0.39 - 0.06) * t
        z = 1.398 + (1.075 - 1.398) * (t ** 1.08) + 0.016 * math.sin(t * math.pi)
        spine_pts.append((y, z, 0.0, 0.32 + 0.44 * t))
    # Front eave bend -> hanging rounded U-scallop flap (z=1.075 down to 0.945)!
    n_flap = 5
    for i in range(1, n_flap + 1):
        t = i / float(n_flap)
        y = -0.39 - 0.020 * math.sin(t * math.pi * 0.55)
        z = 1.075 - 0.132 * t
        spine_pts.append((y, z, t, 0.76 + 0.24 * t))

    cols = 5
    xc = 0.5 * (x0 + x1)
    half_w = 0.5 * (x1 - x0)
    thick = 0.026

    grid_top, grid_bot = [], []
    n_rows = len(spine_pts)

    for r in range(n_rows):
        sy, sz, sc_t, v_uv = spine_pts[r]
        # Compute spine tangent in YZ for thickness normal
        if r == 0:
            dy = spine_pts[1][0] - sy
            dz = spine_pts[1][1] - sz
        elif r == n_rows - 1:
            dy = sy - spine_pts[r - 1][0]
            dz = sz - spine_pts[r - 1][1]
        else:
            dy = spine_pts[r + 1][0] - spine_pts[r - 1][0]
            dz = spine_pts[r + 1][1] - spine_pts[r - 1][1]
        ln = max(math.hypot(dy, dz), 1e-6)
        # Normal pointing outward/upward from roof (in YZ: spine goes -Y on front, so upward/frontward normal is (-dz, +dy)!)
        ny_out = -dz / ln
        nz_out = dy / ln
        # Ensure normal points upward on roof / forward on flap!
        if sc_t < 0.2 and nz_out < 0:
            ny_out, nz_out = -ny_out, -nz_out
        if sc_t >= 0.2 and ny_out > 0:
            ny_out, nz_out = -ny_out, -nz_out

        # Rounded U-scallop tapering along the hanging flap!
        if sc_t > 0.0:
            # Semicircle U-tab silhouette on bottom half of flap
            tab_t = max(0.0, (sc_t - 0.35) / 0.65)
            w_fac = math.sqrt(max(0.08, 1.0 - tab_t * tab_t))
        else:
            w_fac = 1.0

        row_t, row_b = [], []
        for c in range(cols + 1):
            u = (c / float(cols)) * 2.0 - 1.0  # -1..+1 across stripe
            au = abs(u)
            px = xc + u * half_w * w_fac
            # Plump pillowy quilted crown across each stripe width!
            pillow = 0.015 * (1.0 - au * au)
            # Soft rounded side seams between stripes
            edge_t = thick * math.sqrt(max(0.18, 1.0 - 0.72 * (au ** 2.6)))
            # On hanging scallop bottom tip, taper thickness smoothly
            if sc_t > 0.75:
                edge_t *= max(0.35, 1.0 - 0.6 * ((sc_t - 0.75) / 0.25))

            yt = sy + ny_out * (edge_t * 0.5 + pillow)
            zt = sz + nz_out * (edge_t * 0.5 + pillow)
            yb = sy - ny_out * (edge_t * 0.5)
            zb = sz - nz_out * (edge_t * 0.5)

            row_t.append((bm.verts.new((px, yt, zt)), 0.5 + 0.5 * u, v_uv))
            row_b.append((bm.verts.new((px, yb, zb)), 0.5 + 0.5 * u, v_uv))
        grid_top.append(row_t)
        grid_bot.append(row_b)

    uv_layer = bm.loops.layers.uv.new("UVMap")

    def add_quad(p0, p1, p2, p3):
        try:
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            for loop, pt in zip(f.loops, (p0, p1, p2, p3)):
                loop[uv_layer].uv = (pt[1], pt[2])
        except ValueError:
            pass

    for r in range(n_rows - 1):
        for c in range(cols):
            add_quad(grid_top[r][c], grid_top[r][c + 1], grid_top[r + 1][c + 1], grid_top[r + 1][c])
            add_quad(grid_bot[r][c], grid_bot[r + 1][c], grid_bot[r + 1][c + 1], grid_bot[r][c + 1])
    for r in range(n_rows - 1):
        add_quad(grid_top[r][0], grid_top[r + 1][0], grid_bot[r + 1][0], grid_bot[r][0])
        add_quad(grid_top[r][cols], grid_bot[r][cols], grid_bot[r + 1][cols], grid_top[r + 1][cols])
    for c in range(cols):
        add_quad(grid_top[0][c], grid_bot[0][c], grid_bot[0][c + 1], grid_top[0][c + 1])
        add_quad(grid_top[n_rows - 1][c], grid_top[n_rows - 1][c + 1], grid_bot[n_rows - 1][c + 1], grid_bot[n_rows - 1][c])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def _create_wooden_crate(name, center, rot_deg, size_xyz, mats, col):
    """Build a cute miniature slatted market crate with golden/berry wares inside!"""
    sx, sy, sz = size_xyz
    parts = []
    # Main crate box
    parts.append(create_uv_box(f"{name}_Core", (sx * 0.90, sy * 0.90, sz * 0.85), (0, 0, sz * 0.45), mats["wood_crate"], col, bevel=0.005))
    # 4 corner posts + top/bottom horizontal trim rails
    for cx in (-sx * 0.46, sx * 0.46):
        for cy in (-sy * 0.46, sy * 0.46):
            parts.append(create_uv_box(f"{name}_P_{cx:.2f}_{cy:.2f}", (0.022, 0.022, sz), (cx, cy, sz * 0.5), mats["wood_dark"], col, bevel=0.003, grain_axis="Z"))
    for rz in (sz * 0.16, sz * 0.84):
        parts.append(create_uv_box(f"{name}_RF_{rz:.2f}", (sx, 0.018, 0.024), (0, -sy * 0.47, rz), mats["wood_crate"], col, bevel=0.003))
        parts.append(create_uv_box(f"{name}_RB_{rz:.2f}", (sx, 0.018, 0.024), (0,  sy * 0.47, rz), mats["wood_crate"], col, bevel=0.003))
    # Cute stylized wares/goods peeking cleanly over the top rim of the crate!
    ware_specs = [
        (-sx * 0.22, -sy * 0.12, sz * 0.94, 0.040, "ware_gold"),
        ( sx * 0.14, -sy * 0.10, sz * 0.96, 0.044, "ware_red"),
        ( 0.00,       sy * 0.14, sz * 0.95, 0.042, "ware_green"),
        ( sx * 0.24,  sy * 0.12, sz * 0.91, 0.036, "ware_gold"),
    ]
    for idx, (wx, wy, wz, rad, mkey) in enumerate(ware_specs):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=rad)
        m = bpy.data.meshes.new(f"{name}_W{idx}")
        bm.to_mesh(m)
        bm.free()
        wo = bpy.data.objects.new(f"{name}_W{idx}", m)
        wo.location = Vector((wx, wy, wz))
        link_obj(wo, col)
        assign_material(wo, mats[mkey])
        set_smooth(wo)
        parts.append(wo)

    crate = join_objects(parts, name, col, origin=(0, 0, 0))
    crate.location = Vector(center)
    crate.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
    return crate


def build_shop_shack(mats, col, root):
    """Build the cozy wooden pond shop shack, glowing mullioned left window, interior market crates,
    7-stripe scalloped terracotta/cream awning, and right-side iron lantern bracket arm!
    Returns (shack_obj, lantern_hook_world_pos)."""
    parts = []

    # --- 1. Lower Solid Timber Base Plinth (z = 0.0 -> 0.55, neatly behind Shop_Board!) ---
    # Standing solidly down to z=0.0 so the shack is complete even without Shop_Board!
    parts.append(create_uv_box("Shack_BaseCore", (0.94, 0.72, 0.54), (0.0, 0.11, 0.27), mats["wood_shack"], col, bevel=0.012))
    # Horizontal decorative base trim beams
    parts.append(create_uv_box("Shack_BaseFoot", (1.00, 0.78, 0.065), (0.0, 0.11, 0.032), mats["wood_dark"], col, bevel=0.010))
    # Front counter shelf slab right above Shop_Board (z = 0.56)
    parts.append(create_uv_box("Shack_CounterTop", (1.02, 0.80, 0.062), (0.0, 0.08, 0.565), mats["wood_board_top"], col, bevel=0.012))

    # --- 2. Sturdy Corner Timber Posts & Upper Frame (kept cleanly UNDER the sloped awning roof!) ---
    for px in (-0.43, 0.43):
        for py in (-0.22, 0.42):
            parts.append(create_uv_box(
                f"Shack_Post_{px:.2f}_{py:.2f}", (0.085, 0.085, 0.57), (px, py, 0.835),
                mats["wood_dark"], col, bevel=0.010, grain_axis="Z"
            ))
    # Upper front & back roof lintel beams + side eaves beams (tucked snugly under the awning underside!)
    parts.append(create_uv_box("Shack_FrontHeader", (0.94, 0.078, 0.072), (0.0, -0.22, 1.095), mats["wood_dark"], col, bevel=0.009))
    parts.append(create_uv_box("Shack_BackHeader",  (0.94, 0.078, 0.072), (0.0,  0.42, 1.095), mats["wood_dark"], col, bevel=0.009))
    for px in (-0.43, 0.43):
        parts.append(create_uv_box(f"Shack_SideBeam_{px:.2f}", (0.074, 0.68, 0.068), (px, 0.10, 1.095), mats["wood_dark"], col, bevel=0.008))

    # --- 3. Side Walls + Cozy Dark Interior (unseen rear back-wall planks omitted to save polys!) ---
    # Left wall (solid plank wall holding the glowing window)
    parts.append(create_uv_box("Shack_LeftWall",  (0.060, 0.62, 0.53), (-0.44, 0.10, 0.845), mats["wood_shack"], col, bevel=0.008))
    # Right wall (solid plank wall holding the lantern bracket)
    parts.append(create_uv_box("Shack_RightWall", (0.060, 0.62, 0.53), ( 0.44, 0.10, 0.845), mats["wood_shack"], col, bevel=0.008))
    # Cozy dark interior back panel & inner shelf sealing the open stall cleanly!
    parts.append(create_uv_box("Shack_InnerBack", (0.86, 0.04, 0.54), (0.0, 0.41, 0.845), mats["wood_interior"], col, bevel=0.0))
    parts.append(create_uv_box("Shack_InnerShelf", (0.78, 0.24, 0.032), (0.0, 0.24, 0.78), mats["wood_dark"], col, bevel=0.0))

    # --- 4. Glowing Mullioned Window on the Left Wall (signature warm charm from reference!) ---
    wx = -0.478
    wy_c, wz_c = 0.07, 0.82
    # Warm glowing golden window glass pane
    parts.append(create_uv_box("Win_Glass", (0.025, 0.30, 0.28), (wx + 0.008, wy_c, wz_c), mats["window_glow"], col, bevel=0.003))
    # Dark rustic window outer frame (top, bottom, left, right) + protruding windowsill!
    parts.append(create_uv_box("Win_FrameTop", (0.048, 0.36, 0.042), (wx, wy_c, wz_c + 0.155), mats["wood_dark"], col, bevel=0.006))
    parts.append(create_uv_box("Win_Sill",     (0.076, 0.40, 0.046), (wx - 0.012, wy_c, wz_c - 0.155), mats["wood_board_top"], col, bevel=0.007))
    parts.append(create_uv_box("Win_FrameF",   (0.046, 0.040, 0.31), (wx, wy_c - 0.16, wz_c), mats["wood_dark"], col, bevel=0.005, grain_axis="Z"))
    parts.append(create_uv_box("Win_FrameB",   (0.046, 0.040, 0.31), (wx, wy_c + 0.16, wz_c), mats["wood_dark"], col, bevel=0.005, grain_axis="Z"))
    # Window cross mullions (+)
    parts.append(create_uv_box("Win_MullionH", (0.038, 0.31, 0.026), (wx - 0.004, wy_c, wz_c), mats["wood_dark"], col, bevel=0.004))
    parts.append(create_uv_box("Win_MullionV", (0.038, 0.026, 0.29), (wx - 0.004, wy_c, wz_c), mats["wood_dark"], col, bevel=0.004, grain_axis="Z"))

    # --- 5. Cozy Market Crates & Wares Displayed Inside Front Stall Counter! ---
    parts.append(_create_wooden_crate(
        "Shop_Crate_L", center=(-0.18, -0.02, 0.595), rot_deg=(0, 0, 10),
        size_xyz=(0.24, 0.20, 0.17), mats=mats, col=col
    ))
    parts.append(_create_wooden_crate(
        "Shop_Crate_R", center=( 0.16,  0.00, 0.595), rot_deg=(0, 0, -8),
        size_xyz=(0.25, 0.20, 0.18), mats=mats, col=col
    ))
    # Back-shelf accent box peeking cleanly behind
    parts.append(_create_wooden_crate(
        "Shop_Crate_Back", center=( 0.02, 0.24, 0.795), rot_deg=(0, 0, 4),
        size_xyz=(0.22, 0.16, 0.14), mats=mats, col=col
    ))

    # --- 6. Rustic Gable End Triangles & Timber Ridge Beam Under the Awning ---
    for side, gx in [(-1, -0.44), (1, 0.44)]:
        bm_g = bmesh.new()
        # Triangular prism gable tucked strictly beneath the sloped awning canvas (ZERO poke-through!)
        t_h = 0.028
        v0 = bm_g.verts.new((gx - t_h, -0.22, 1.08))
        v1 = bm_g.verts.new((gx - t_h,  0.42, 1.08))
        v2 = bm_g.verts.new((gx - t_h,  0.12, 1.35))
        v3 = bm_g.verts.new((gx + t_h, -0.22, 1.08))
        v4 = bm_g.verts.new((gx + t_h,  0.42, 1.08))
        v5 = bm_g.verts.new((gx + t_h,  0.12, 1.35))
        bm_g.faces.new((v0, v1, v2))
        bm_g.faces.new((v3, v5, v4))
        bm_g.faces.new((v0, v3, v4, v1))
        bm_g.faces.new((v1, v4, v5, v2))
        bm_g.faces.new((v2, v5, v3, v0))
        uv_l = bm_g.loops.layers.uv.new("UVMap")
        for f in bm_g.faces:
            for lp in f.loops:
                lp[uv_l].uv = ((lp.vert.co.y + 0.3) * 1.1, (lp.vert.co.z - 1.05) * 2.2)
        bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
        mg = bpy.data.meshes.new(f"Shack_Gable_{side}")
        bm_g.to_mesh(mg)
        bm_g.free()
        go = bpy.data.objects.new(f"Shack_Gable_{side}", mg)
        link_obj(go, col)
        assign_material(go, mats["wood_shack"])
        set_smooth(go)
        parts.append(go)

    # Chunky rounded wooden ridge cap along the awning peak (z=1.415)
    parts.append(create_uv_box("Shack_RidgeCap", (1.24, 0.088, 0.068), (0.0, 0.12, 1.42), mats["wood_dark"], col, bevel=0.016))

    # --- 7. Iconic 7-Stripe Terracotta-Orange & Cream Scalloped Fabric Awning Roof! ---
    # 7 stripes spanning x = -0.605 to +0.605 -> orange on both outer edges just like the reference!
    n_stripes = 7
    x_min, x_max = -0.605, 0.605
    stripe_w = (x_max - x_min) / n_stripes
    for i in range(n_stripes):
        sx0 = x_min + i * stripe_w
        sx1 = sx0 + stripe_w
        mat_s = mats["awning_orange"] if (i % 2 == 0) else mats["awning_cream"]
        parts.append(_create_awning_stripe(f"Awning_Stripe_{i}", sx0, sx1, mat_s, col))

    # --- 8. Wrought-Iron Lantern Bracket Arm on Right Corner Post! ---
    # Positioned slightly forward & cleanly below the right awning eave so the full lantern glows prominently!
    hook_pos = Vector((0.635, -0.215, 0.955))
    # Wall mounting backplate
    parts.append(create_uv_box("Bracket_Plate", (0.022, 0.068, 0.18), (0.476, hook_pos.y, hook_pos.z - 0.045), mats["iron_dark"], col, bevel=0.004))
    # Horizontal top bracket bar
    bar_len = hook_pos.x - 0.475 + 0.025
    parts.append(create_uv_box(
        "Bracket_Arm", (bar_len, 0.024, 0.024),
        (0.475 + bar_len * 0.5 - 0.005, hook_pos.y, hook_pos.z + 0.016),
        mats["iron_dark"], col, bevel=0.004
    ))
    # Diagonal decorative support brace underneath
    parts.append(create_uv_box(
        "Bracket_Brace", (0.155, 0.018, 0.018),
        (0.542, hook_pos.y, hook_pos.z - 0.036),
        mats["iron_dark"], col, rot_deg=(0, -40, 0), bevel=0.003
    ))
    # Small suspension hook eyelet ring right at hook_pos (lying in XZ plane so lantern bail links through it!)
    bm_h = bmesh.new()
    segs_maj, segs_min = 18, 8
    r_maj, r_min = 0.016, 0.0055
    rings = []
    for i in range(segs_maj):
        a = 2.0 * math.pi * i / segs_maj
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(segs_min):
            b = 2.0 * math.pi * j / segs_min
            cb, sb = math.cos(b), math.sin(b)
            # Torus in XZ plane centered at hook_pos
            rr = r_maj + r_min * cb
            ring.append(bm_h.verts.new((hook_pos.x + rr * ca, hook_pos.y + r_min * sb, hook_pos.z + rr * sa)))
        rings.append(ring)
    for i in range(segs_maj):
        inext = (i + 1) % segs_maj
        for j in range(segs_min):
            jnext = (j + 1) % segs_min
            bm_h.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))
    bmesh.ops.recalc_face_normals(bm_h, faces=bm_h.faces)
    mh = bpy.data.meshes.new("Bracket_HookRing")
    bm_h.to_mesh(mh)
    bm_h.free()
    ho = bpy.data.objects.new("Bracket_HookRing", mh)
    link_obj(ho, col)
    assign_material(ho, mats["iron_dark"])
    set_smooth(ho)
    parts.append(ho)

    shack_obj = join_objects(parts, "Shop_Shack", col, parent=root, origin=(0.0, 0.08, 0.56))
    return shack_obj, hook_pos


# ==============================================================================
# PART 4: SHOP_LANTERN (SEPARATE SWINGING LANTERN WITH EXACT HOOK PIVOT!)
# ==============================================================================

def build_shop_lantern(mats, col, root, hook_pos):
    """Build the glowing cozy pond-shop hanging lantern as a SEPARATE animatable object!
    Origin is placed EXACTLY at hook_pos so rotating around X/Y swings it cleanly like a pendulum."""
    parts = []

    def add_lathe(name, profile_rz, segs, mat, loc=(0, 0, 0)):
        """Lathe a list of (radius, z) profile points around local Z axis."""
        bm = bmesh.new()
        rings = []
        for rad, z in profile_rz:
            ring = []
            for s in range(segs):
                a = 2.0 * math.pi * s / segs + math.pi / segs
                ring.append(bm.verts.new((rad * math.cos(a), rad * math.sin(a), z)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
        # Cap top & bottom
        for r_idx, rev in [(0, True), (len(rings) - 1, False)]:
            c_v = bm.verts.new((0.0, 0.0, profile_rz[r_idx][1]))
            for s in range(segs):
                sn = (s + 1) % segs
                verts = (c_v, rings[r_idx][sn], rings[r_idx][s]) if rev else (c_v, rings[r_idx][s], rings[r_idx][sn])
                bm.faces.new(verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        m = bpy.data.meshes.new(name)
        bm.to_mesh(m)
        bm.free()
        o = bpy.data.objects.new(name, m)
        o.location = Vector(loc)
        link_obj(o, col)
        assign_material(o, mat)
        set_smooth(o)
        return o

    # Build in local space where (0, 0, 0) IS the exact top suspension pivot inside the bracket ring!
    # 1. Hanging bail link ring (in YZ plane, perpendicular to bracket hook ring so they interlock cleanly!)
    bm_b = bmesh.new()
    segs_maj, segs_min = 18, 8
    r_maj, r_min = 0.017, 0.0052
    rings = []
    for i in range(segs_maj):
        a = 2.0 * math.pi * i / segs_maj
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(segs_min):
            b = 2.0 * math.pi * j / segs_min
            cb, sb = math.cos(b), math.sin(b)
            rr = r_maj + r_min * cb
            # Centered at (0, 0, -0.016) so top of bail rests right on (0, 0, 0) hook contact!
            ring.append(bm_b.verts.new((r_min * sb, rr * ca, -0.016 + rr * sa)))
        rings.append(ring)
    for i in range(segs_maj):
        inext = (i + 1) % segs_maj
        for j in range(segs_min):
            jnext = (j + 1) % segs_min
            bm_b.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))
    bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
    mb = bpy.data.meshes.new("Lantern_Bail")
    bm_b.to_mesh(mb)
    bm_b.free()
    bo = bpy.data.objects.new("Lantern_Bail", mb)
    link_obj(bo, col)
    assign_material(bo, mats["iron_dark"])
    set_smooth(bo)
    parts.append(bo)

    # 2. Stepped 4-sided iron pagoda hood cap (z = -0.028 down to -0.095)
    parts.append(add_lathe("Lantern_Cap", [
        (0.012, -0.026),
        (0.026, -0.036),
        (0.024, -0.048),
        (0.056, -0.068),
        (0.092, -0.088),
        (0.094, -0.096),
        (0.078, -0.098),
    ], segs=4, mat=mats["iron_dark"]))

    # 3. Warm glowing tapered beveled lantern glass housing (z = -0.095 down to -0.242)
    parts.append(add_lathe("Lantern_Glass", [
        (0.068, -0.094),
        (0.072, -0.106),
        (0.066, -0.170),
        (0.058, -0.232),
        (0.054, -0.242),
    ], segs=8, mat=mats["lantern_glass"]))

    # Bright warm inner candle flame drop (subtle extra bright center core!)
    bm_f = bmesh.new()
    bmesh.ops.create_uvsphere(bm_f, u_segments=12, v_segments=10, radius=0.026)
    for v in bm_f.verts:
        v.co.z *= 1.55
        if v.co.z > 0:
            v.co.x *= 0.72
            v.co.y *= 0.72
    mf = bpy.data.meshes.new("Lantern_Flame")
    bm_f.to_mesh(mf)
    bm_f.free()
    fo = bpy.data.objects.new("Lantern_Flame", mf)
    fo.location = Vector((0.0, 0.0, -0.172))
    link_obj(fo, col)
    assign_material(fo, mats["lantern_flame"])
    set_smooth(fo)
    parts.append(fo)

    # 4. 4 slim dark-iron corner cage bars framing the glass
    for k in range(4):
        ang = math.radians(45.0 + 90.0 * k)
        ca, sa = math.cos(ang), math.sin(ang)
        r_top, r_bot = 0.075, 0.062
        p_top = Vector((r_top * ca, r_top * sa, -0.094))
        p_bot = Vector((r_bot * ca, r_bot * sa, -0.244))
        mid = 0.5 * (p_top + p_bot)
        diff = p_top - p_bot
        bar = create_uv_box(f"Lantern_Bar_{k}", (0.011, 0.011, diff.length + 0.01), mid, mats["iron_dark"], col, bevel=0.002)
        bar.rotation_euler = diff.to_track_quat("Z", "Y").to_euler()
        parts.append(bar)

    # 5. Stepped iron base dish + cute rounded bottom finial drop (z = -0.240 down to -0.286)
    parts.append(add_lathe("Lantern_Base", [
        (0.066, -0.238),
        (0.072, -0.246),
        (0.064, -0.258),
        (0.044, -0.266),
        (0.018, -0.272),
        (0.014, -0.284),
        (0.005, -0.292),
    ], segs=4, mat=mats["iron_dark"]))

    # Join in local space with origin at (0, 0, 0), then place at exact hook_pos!
    lantern = join_objects(parts, "Shop_Lantern", col, parent=root, origin=(0.0, 0.0, 0.0))
    lantern.location = hook_pos.copy()
    return lantern


# ==============================================================================
# PART 5: SHOP_REEDS (LUSH POND REEDS & MARSH LEAVES BEHIND SHACK & BOARD)
# ==============================================================================

def build_shop_reeds(mats, col, root):
    """Build lush asymmetrical clusters of curved marsh leaves & reeds fanning out behind
    the left and right sides of the shop shack and wooden board (NO lily pad, ZERO clipping!)."""
    leaves = []

    # Spec: (name, base_pos, length, max_width, shape, bend, s_curl, cup, yaw_deg, lean_deg, twist_deg, mat_key)
    # Keep all right-side reeds cleanly behind y >= 0.14 so they NEVER collide with the swinging lantern (y=-0.155)!
    specs = [
        # ---- LEFT REED CLUSTER (clean clearance from left windowsill, strictly z >= 0.0!) ----
        ("ShopReed_L_Tall",    (-0.50, 0.08, 0.06), 0.90, 0.17, "arched", -0.62,  0.10, 0.026, -26,  6, -12, "leaf_bright"),
        ("ShopReed_L_MidArc",  (-0.52, 0.03, 0.06), 0.76, 0.19, "arched", -0.82, -0.06, 0.026, -48,  4, -10, "leaf_emerald"),
        ("ShopReed_L_Spade",   (-0.50, -0.06, 0.06), 0.56, 0.22, "spade", -0.44,  0.04, 0.024, -64,  2,  10, "leaf_bright"),
        ("ShopReed_L_BladeA",  (-0.44, 0.18, 0.06), 0.94, 0.10, "blade",  -0.46,  0.18, 0.016, -18, 10,   8, "leaf_deep"),
        ("ShopReed_L_BladeB",  (-0.52, -0.14, 0.06), 0.62, 0.10, "blade", -0.68,  0.14, 0.015, -56, -2, -12, "leaf_emerald"),
        ("ShopReed_L_LowOut",  (-0.50, -0.20, 0.06), 0.44, 0.13, "arched",-0.60,  0.08, 0.018, -70, -4,   8, "leaf_bright"),

        # ---- RIGHT REED CLUSTER (tucked cleanly BEHIND the swinging lantern arc at y >= 0.14!) ----
        ("ShopReed_R_Tall",    ( 0.46, 0.20, 0.06), 0.88, 0.17, "arched",  0.60, -0.10, 0.026,  24, 10,  12, "leaf_bright"),
        ("ShopReed_R_MidArc",  ( 0.48, 0.18, 0.06), 0.74, 0.19, "arched",  0.80,  0.08, 0.026,  46,  8,  10, "leaf_emerald"),
        ("ShopReed_R_Spade",   ( 0.48, 0.10, 0.06), 0.54, 0.21, "spade",   0.42, -0.04, 0.024,  66,  6, -10, "leaf_bright"),
        ("ShopReed_R_BladeA",  ( 0.42, 0.28, 0.06), 0.92, 0.10, "blade",   0.44, -0.16, 0.016,  16, 14,  -8, "leaf_deep"),
        ("ShopReed_R_BladeB",  ( 0.50, 0.14, 0.06), 0.64, 0.10, "blade",   0.64, -0.16, 0.015,  56,  8,  12, "leaf_emerald"),
        ("ShopReed_R_LowOut",  ( 0.50, -0.18, 0.06), 0.42, 0.12, "arched", 0.56, -0.06, 0.018,  70, -2,  -8, "leaf_bright"),
    ]

    for nm, bp, ln, mw, sh, bend, scurl, cup, yaw, lean, tw, mkey in specs:
        leaves.append(create_sculpted_leaf(
            name=nm, base_pos=bp, length=ln, max_width=mw,
            thickness=0.018 if sh != "blade" else 0.013,
            shape=sh, bend_angle=bend, s_curl=scurl, cup_depth=cup,
            yaw_z_deg=yaw, lean_y_deg=lean, twist_deg=tw,
            mat=mats[mkey], col=col,
        ))

    return join_objects(leaves, "Shop_Reeds", col, parent=root, origin=(0.0, 0.18, 0.0))


# ==============================================================================
# PART 6: LANTERN SWING ANIMATION (LOOPING NLA + GLTF CLIP)
# ==============================================================================

def _set_action_bezier(act):
    for layer in act.layers:
        for strip in layer.strips:
            for slot in act.slots:
                cb = strip.channelbag(slot)
                if not cb:
                    continue
                for fc in cb.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = "BEZIER"
                        kp.handle_left_type = "AUTO_CLAMPED"
                        kp.handle_right_type = "AUTO_CLAMPED"


def setup_lantern_animation(lantern):
    """Author a seamless 96-frame (3.2s @ 30fps) pond-breeze pendulum swing clip `Lantern_Swing`
    pivoting cleanly around the top iron hook ring!"""
    sc = bpy.context.scene
    sc.render.fps = 30
    sc.frame_start = 1
    sc.frame_end = 96

    # Lock Z spin & translation so the lantern stays strictly pinned to its hook pivot
    lantern.lock_location = (True, True, True)
    lantern.lock_rotation = (False, False, True)
    lantern.lock_scale = (True, True, True)

    if not lantern.animation_data:
        lantern.animation_data_create()
    act = bpy.data.actions.new(name="Lantern_Swing")
    act.use_fake_user = True
    lantern.animation_data.action = act

    # Seamless sinusoidal pendulum sway:
    #   Y rotation (side-to-side): 0 -> +15° (outward right) -> 0 -> -13° (gentle inward) -> 0
    #   X rotation (subtle front-back breeze): gentle phase-shifted ±4°
    n_keys = 17
    for i in range(n_keys):
        u = i / float(n_keys - 1)
        f = 1 + int(round(u * 95))
        ang_y = math.radians(14.0 * math.sin(2.0 * math.pi * u))
        ang_x = math.radians(3.8 * math.sin(4.0 * math.pi * u + 0.6))
        lantern.rotation_euler = Euler((ang_x, ang_y, 0.0), "XYZ")
        lantern.keyframe_insert(data_path="rotation_euler", index=0, frame=f)
        lantern.keyframe_insert(data_path="rotation_euler", index=1, frame=f)

    _set_action_bezier(act)
    lantern.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
    lantern.animation_data.action = None

    track = lantern.animation_data.nla_tracks.new()
    track.name = "Lantern_Swing"
    track.mute = False
    strip = track.strips.new(act.name, 1, act)
    strip.name = act.name

    sc.frame_set(1)
    bpy.context.view_layer.update()
    return track


# ==============================================================================
# STUDIO LIGHTING, CAMERA & 4-PANEL PREVIEW RENDER (INCLUDING LANTERN SWING PROOF!)
# ==============================================================================

def setup_studio_scene(col_studio, hook_pos):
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

    world = bpy.data.worlds.new("ShopStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    w_bg.inputs["Color"].default_value = hex_rgba("#123942")
    w_bg.inputs["Strength"].default_value = 0.52

    # Dark pond-teal studio floor plane (excluded from .glb export!)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=12.0)
    m_floor = bpy.data.meshes.new("Studio_Floor")
    bm.to_mesh(m_floor)
    bm.free()
    floor = bpy.data.objects.new("Studio_Floor", m_floor)
    floor.location = Vector((0.0, 0.0, -0.001))
    link_obj(floor, col_studio)
    assign_material(floor, make_mat("Mat_Studio_Floor", color_hex="#0F2D36", roughness=0.72, specular=0.20))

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

    add_area("Key_Light",    (-2.0, -3.4, 3.2), (50, 0, -28), energy=340, size=2.4, color_hex="#FFF4DC")
    add_area("Fill_Light",   ( 2.6, -2.6, 1.8), (66, 0,  40), energy=145, size=2.6, color_hex="#B4E6F0")
    add_area("Rim_Light",    ( 0.0,  2.6, 2.8), (-124, 0, 0), energy=220, size=2.4, color_hex="#FFE89C")
    add_area("Bounce_Light", ( 0.0, -3.2, 0.5), (84, 0,   0), energy=60,  size=2.4, color_hex="#DFF6E8")

    # Cozy warm studio point light right inside the lantern for real warm light spill on the shack & reeds!
    pl_d = bpy.data.lights.new("Lantern_WarmLight", type="POINT")
    pl_d.energy = 14.0
    pl_d.shadow_soft_size = 0.08
    pl_d.color = hex_rgba("#FFB844")[:3]
    pl_o = bpy.data.objects.new("Lantern_WarmLight", pl_d)
    pl_o.location = hook_pos + Vector((0.0, 0.0, -0.175))
    link_obj(pl_o, col_studio)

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
      Top-Left     : Front Hero (Frame 1, rest pose)
      Top-Right    : 3/4 Left-Front (shows glowing side window + awning + Shop text)
      Bottom-Left  : 3/4 Right Close-Up at Frame 25 (proves lantern swinging outward cleanly from hook!)
      Bottom-Right : Back 3/4 (proves 360-deg finished shack, awning, board battens & reeds!)
    """
    sc = bpy.context.scene
    sc.render.resolution_x = 760
    sc.render.resolution_y = 580
    sc.render.image_settings.file_format = "PNG"

    views = [
        ("front_f01",  ( 0.02, -3.55, 0.88), Vector((0.02,  0.00, 0.68)),  1),
        ("left_34",    (-2.05, -2.75, 1.18), Vector((-0.02, 0.04, 0.68)),  1),
        ("swing_f25",  ( 1.65, -2.05, 1.05), Vector((0.26, -0.06, 0.78)), 25),
        ("back_34",    ( 1.95,  3.10, 1.32), Vector((0.00,  0.10, 0.68)),  1),
    ]

    tmp_paths = []
    for tag, cloc, ctgt, frame_num in views:
        sc.frame_set(frame_num)
        bpy.context.view_layer.update()
        aim_camera(cam, cloc, ctgt)
        p = os.path.join(ART_DIR, f"_tmp_shop_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    # Restore frame 1 & hero front camera
    sc.frame_set(1)
    aim_camera(cam, (0.02, -3.55, 0.88), Vector((0.02, 0.00, 0.68)))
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

    out_img = bpy.data.images.new("ShopKitPreviewGrid", width=w * 2, height=h * 2, alpha=False)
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

    col_kit = ensure_collection("ShopKit")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("ShopKit", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_kit)

    mats = create_materials()

    build_shop_board(mats, col_kit, root)
    build_shop_text(mats, col_kit, root)
    _, hook_pos = build_shop_shack(mats, col_kit, root)
    lantern = build_shop_lantern(mats, col_kit, root, hook_pos)
    build_shop_reeds(mats, col_kit, root)

    setup_lantern_animation(lantern)
    cam = setup_studio_scene(col_studio, hook_pos)

    preview_path = os.path.join(ART_DIR, "shop-kit-preview.png")
    render_preview_grid(cam, preview_path)

    blend_path = os.path.join(ART_DIR, "shop-kit.blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export clean modular game-ready glTF (.glb) with separate kit objects + Lantern_Swing animation!
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_kit.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "shop-kit.glb")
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
    print("  BLEND:  ", blend_path)
    print("  GLB:    ", glb_path)
    print("  PREVIEW:", preview_path)
    for o in col_kit.objects:
        verts = len(o.data.vertices) if o.type == "MESH" else 0
        mats_n = [m.name for m in o.data.materials] if o.type == "MESH" else []
        if o.type == "MESH":
            ws = [o.matrix_world @ v.co for v in o.data.vertices]
            bb = f"x=[{min(p.x for p in ws):.3f},{max(p.x for p in ws):.3f}] y=[{min(p.y for p in ws):.3f},{max(p.y for p in ws):.3f}] z=[{min(p.z for p in ws):.3f},{max(p.z for p in ws):.3f}]"
        else:
            bb = ""
        print(f"  - {o.name:16s} loc={tuple(round(v, 3) for v in o.location)} verts={verts:5d} {bb} mats={mats_n}")


if __name__ == "__main__":
    main()
