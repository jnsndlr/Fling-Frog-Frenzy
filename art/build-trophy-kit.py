"""Build the stylized 3D 'Fling Frog Frenzy' modular Trophy menu kit in Blender.

Modular Kit Hierarchy (under `TrophyKit` root at origin (0,0,0), facing -Y, Z-up, no lily pad):
  - Trophy_Board    : Chunky 2-plank rustic hand-hewn wooden signboard + rear battens & pegs
                      (twin match to Shop_Board; lower plank left clean for 0/31 counter UI)
  - Trophy_Text     : Separate plain Fredoka Bold 3D 'Trophies' label mounted on upper plank
  - Trophy_Pedestal : Sturdy rustic timber plinth behind the board supporting the trophy cup
  - Trophy_Cup      : Separate hero golden chalice trophy with thick rolled rim, hollow interior,
                      chunky sculpted C-scroll handles, raised rounded 5-point star emblem,
                      turned collar stem & stepped base (origin at bottom center of cup foot)
  - Trophy_Reeds    : Separate lush sculpted pond reeds & marsh leaves framing back/sides

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build-trophy-kit.py

Outputs:
  art/trophy-kit.blend       (clean editable scene, packed textures)
  art/trophy-kit.glb         (game-ready glTF, Y-up, separate modular kit pieces)
  art/trophy-kit-preview.png (4-panel multi-angle studio preview render)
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
# UTILITIES (SHARED WITH title-sign.blend & shop-kit.blend)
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


def add_bevel(obj, width=0.008, segments=2):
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


# ==============================================================================
# PROCEDURAL PACKED TEXTURES (MATCHING title-sign.blend & shop-kit.blend)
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


def generate_gold_textures(name_prefix, w=1024, h=1024):
    """Minted bullion champagne-royal gold matched to frog-coin.blend!
    True high-metallic (#F4D472 -> #DCAD44) with delicate micro-scratches, tiny patina specks,
    crisp polished roughness (~0.13-0.24), and fine specular surface bump."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = yy / float(h)

    mottle = _fbm_2d(u * 3.0, v * 3.0, seed=55, octaves=4)
    fine_n = _fbm_2d(u * 14.0, v * 14.0, seed=103, octaves=3)

    # Subtle minted-coin hairline scratches & tiny wear pits (matching frog-coin-preview.png!)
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
            scratches[m_seg] = np.maximum(scratches[m_seg], (1.0 - perp[m_seg] / 0.0022) * rng.uniform(0.35, 0.85))

    pits = np.zeros((h, w), dtype=np.float32)
    for _ in range(65):
        px0, py0 = rng.uniform(0.0, 1.0), rng.uniform(0.0, 1.0)
        pr = rng.uniform(0.002, 0.0055)
        d = np.hypot(u - px0, v - py0)
        m_p = d < pr
        if m_p.any():
            pits[m_p] = np.maximum(pits[m_p], (1.0 - d[m_p] / pr) * 0.7)

    wear = np.clip(scratches * 0.55 + pits * 0.45, 0.0, 1.0)

    # Exact minted frog-coin champagne-gold palette (#F5D77A polished -> #CFA03B warm shadow patina)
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

    # Crisp polished gold roughness (~0.15 on faces, up to ~0.38 inside micro-scratches/pits!)
    rough = np.clip(0.155 + 0.035 * mottle + 0.020 * fine_n + 0.22 * wear, 0.11, 0.42)
    bump = np.clip(0.55 + 0.06 * fine_n - 0.35 * scratches - 0.42 * pits, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough[..., None], 3, axis=2), is_data=True),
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

    # Rustic wood palette matching Shop_Board & title-sign.blend!
    wt_c, wt_r, wt_b = generate_wood_textures("TrophyWood_Top",  "#9B5827", "#5A2B0E", "#C2783C", seed=23)
    wb_c, wb_r, wb_b = generate_wood_textures("TrophyWood_Bot",  "#86461B", "#4B210A", "#AC632E", seed=41)
    wd_c, wd_r, wd_b = generate_wood_textures("TrophyWood_Dark", "#52260D", "#2B1105", "#723916", seed=59)

    m["wood_board_top"] = make_mat("Mat_Trophy_WoodTop",  img_albedo=wt_c, img_rough=wt_r, img_bump=wt_b, bump_strength=0.34, specular=0.30)
    m["wood_board_bot"] = make_mat("Mat_Trophy_WoodBot",  img_albedo=wb_c, img_rough=wb_r, img_bump=wb_b, bump_strength=0.34, specular=0.28)
    m["wood_dark"]      = make_mat("Mat_Trophy_DarkWood", img_albedo=wd_c, img_rough=wd_r, img_bump=wd_b, bump_strength=0.28, specular=0.26)
    m["wood_peg"]       = make_mat("Mat_Trophy_Peg",      color_hex="#341B0D", roughness=0.72, specular=0.22)

    # Plain crisp Fredoka 'Trophies' text label — single neutral #FFFFFF material for clean programmatic coloring!
    m["text_trophy"] = make_mat("Mat_Trophy_Text", color_hex="#FFFFFF", roughness=0.30, coat=0.16, specular=0.40)

    # Minted Frog-Coin Metallic Gold materials (true high-metallic ~0.98 champagne bullion gold!)
    g_c, g_r, g_b = generate_gold_textures("Trophy_Gold")
    m["gold_main"] = make_mat(
        "Mat_Trophy_Gold", img_albedo=g_c, img_rough=g_r, img_bump=g_b,
        bump_strength=0.06, bump_distance=0.004, metallic=0.98, specular=0.50
    )
    m["gold_star"] = make_mat(
        "Mat_Trophy_Star", color_hex="#FBE394", roughness=0.13, metallic=1.00, specular=0.55
    )
    m["gold_deep"] = make_mat(
        "Mat_Trophy_GoldDeep", color_hex="#B8882C", roughness=0.28, metallic=0.96, specular=0.50
    )
    m["gold_trim"] = make_mat(
        "Mat_Trophy_GoldTrim", color_hex="#F4D374", roughness=0.15, metallic=1.00, specular=0.52
    )

    # Pond reeds & marsh leaves (matching Shop_Reeds & title-sign.blend!)
    la_c, la_b = generate_leaf_texture("TrophyLeaf_Bright",  "#134D0D", "#3E9C12", "#96DE14", "#C2F234")
    lb_c, lb_b = generate_leaf_texture("TrophyLeaf_Emerald", "#0E3C12", "#267816", "#64B418", "#8ED030")
    lc_c, lc_b = generate_leaf_texture("TrophyLeaf_Deep",    "#0A2D12", "#1B5916", "#428A18", "#64AC26")
    m["leaf_bright"]  = make_mat("Mat_Trophy_LeafBright",  img_albedo=la_c, img_bump=la_b, bump_strength=0.24, roughness=0.42, coat=0.10, specular=0.34, subsurface=0.04)
    m["leaf_emerald"] = make_mat("Mat_Trophy_LeafEmerald", img_albedo=lb_c, img_bump=lb_b, bump_strength=0.24, roughness=0.46, coat=0.08, specular=0.30, subsurface=0.03)
    m["leaf_deep"]    = make_mat("Mat_Trophy_LeafDeep",    img_albedo=lc_c, img_bump=lc_b, bump_strength=0.24, roughness=0.50, coat=0.05, specular=0.26, subsurface=0.02)
    return m


# ==============================================================================
# SHARED PRIMITIVE BUILDERS
# ==============================================================================

def create_rustic_plank(
    name, width, height, depth, center, mat, col,
    arch_z=0.0, taper_bottom=0.0, taper_top=0.0,
    tilt_y_deg=0.0, tilt_z_deg=0.0, notches=(), seed=1,
    skip_back=True,
):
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
                u, v = (co.y / max(sy, 1e-4)) + 0.5, (co.z / max(sz, 1e-4)) + 0.5
            elif abs(n.y) > 0.6:
                u, v = (co.x / max(sx, 1e-4)) + 0.5, (co.z / max(sz, 1e-4)) + 0.5
            else:
                u, v = (co.x / max(sx, 1e-4)) + 0.5, (co.y / max(sy, 1e-4)) + 0.5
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
        else:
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
# PART 1: TROPHY_BOARD (TWIN MATCH TO SHOP_BOARD!)
# ==============================================================================

def build_trophy_board(mats, col, root):
    """Build the front 2-plank rustic wooden Trophies board grounded at z=0 (unseen rear battens omitted)."""
    parts = []
    y_board = -0.345

    parts.append(create_rustic_plank(
        name="TrophyBoard_TopPlank",
        width=1.20, height=0.295, depth=0.112,
        center=(0.0, y_board, 0.442),
        mat=mats["wood_board_top"], col=col,
        arch_z=0.012, taper_top=0.025, tilt_y_deg=0.4, tilt_z_deg=-0.3,
        notches=[(0.78, "top", 0.016, 0.09), (-0.98, "left", 0.016, 0.25)],
        seed=23,
    ))
    parts.append(create_rustic_plank(
        name="TrophyBoard_BotPlank",
        width=1.14, height=0.290, depth=0.110,
        center=(-0.004, y_board + 0.004, 0.156),
        mat=mats["wood_board_bot"], col=col,
        arch_z=-0.006, taper_bottom=0.045, tilt_y_deg=-0.4, tilt_z_deg=0.3,
        notches=[(0.98, "right", 0.018, 0.28), (-0.70, "bot", 0.014, 0.09)],
        seed=41,
    ))

    return join_objects(parts, "Trophy_Board", col, parent=root, origin=(0.0, y_board, 0.295))


# ==============================================================================
# PART 2: TROPHY_TEXT (SEPARATE PLAIN FREDOKA BOLD 3D 'Trophies' LABEL)
# ==============================================================================

class _CoreTextFontExtractor:
    def __init__(self, font_path, wght=650.0, wdth=98.0):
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


def build_trophy_text(mats, col, root):
    """Build a separate plain, crisp Fredoka Bold 3D 'Trophies' label centered strictly on the upper plank."""
    extractor = _CoreTextFontExtractor(FONT_FREDOKA, wght=650.0, wdth=96.0)
    text = "Trophies"
    size = 0.225
    extrude = 0.014
    bevel_depth = 0.0042
    y_center = -0.412
    z_baseline = 0.392

    glyph_data = [extractor.get_glyph_contours(ch, curve_steps=4) for ch in text]
    advances = [adv * size * 0.98 for _, adv in glyph_data]
    total_w = sum(advances)
    cursor_x = -total_w * 0.5

    curve = bpy.data.curves.new(name="Trophy_Text_Curve", type="CURVE")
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

    obj = bpy.data.objects.new("Trophy_Text", curve)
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
    mesh.name = "Trophy_Text"
    mesh.materials.clear()
    mesh.materials.append(mats["text_trophy"])

    zs = [v.co.z for v in mesh.vertices]
    orig = Vector((0.0, y_center, 0.5 * (min(zs) + max(zs))))
    mesh.transform(Matrix.Translation(-orig))
    mesh.update()

    # Dedicated parent group (`Trophy_Text_Group`) so code can cleanly grab & tint the entire text group!
    text_group = bpy.data.objects.new("Trophy_Text_Group", None)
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
# PART 3: TROPHY_PEDESTAL (RUSTIC WOODEN SUPPORT PLINTH BEHIND BOARD)
# ==============================================================================

def build_trophy_pedestal(mats, col, root):
    """Build a solid rustic wooden support pedestal behind Trophy_Board (z=0.0 -> 0.50)
    so the golden trophy rests solidly and looks finished from 360 degrees."""
    parts = []
    cy = 0.04
    # Stepped circular rustic timber stump/pedestal matching the cozy pond craft
    bm = bmesh.new()
    segs = 18
    # (radius, z)
    prof = [
        (0.32, 0.00),
        (0.32, 0.06),
        (0.29, 0.08),
        (0.27, 0.44),
        (0.30, 0.46),
        (0.30, 0.505),
        (0.28, 0.515),
    ]
    rings = []
    for ri, (rad, z) in enumerate(prof):
        v_uv = z / 0.52
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            # Very subtle organic timber roundness
            r_org = rad * (1.0 + 0.012 * math.sin(3 * a + 0.5))
            ring.append((bm.verts.new((r_org * math.cos(a), cy + r_org * math.sin(a), z)), s / float(segs), v_uv))
        rings.append(ring)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for i in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            p0, p1, p2, p3 = rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]
            f = bm.faces.new((p0[0], p1[0], p2[0], p3[0]))
            for lp, pt in zip(f.loops, (p0, p1, p2, p3)):
                lp[uv_layer].uv = (pt[1], pt[2])

    # Cap top & bottom cleanly
    for r_idx, rev in [(0, True), (len(rings) - 1, False)]:
        c_v = bm.verts.new((0.0, cy, prof[r_idx][1]))
        ring = rings[r_idx]
        for s in range(segs):
            sn = (s + 1) % segs
            vs = (c_v, ring[sn][0], ring[s][0]) if rev else (c_v, ring[s][0], ring[sn][0])
            f = bm.faces.new(vs)
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("Trophy_Pedestal_Body")
    bm.to_mesh(m)
    bm.free()
    o = bpy.data.objects.new("Trophy_Pedestal_Body", m)
    link_obj(o, col)
    assign_material(o, mats["wood_dark"])
    set_smooth(o)
    parts.append(o)

    return join_objects(parts, "Trophy_Pedestal", col, parent=root, origin=(0.0, cy, 0.0))


# ==============================================================================
# PART 4: TROPHY_CUP (HERO GOLDEN STAR CHALICE TROPHY!)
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

    # Cap bottom center & inner cup floor cleanly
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
    """Sculpt a chunky, smooth, continuous C-shaped tubular golden trophy ear handle."""
    # Parametric C-loop in XZ plane (side = -1 for left, +1 for right)
    # Starts tucked cleanly into the upper cup wall below the rim, sweeps generously out & down,
    # and curls smoothly back into the lower cup belly!
    ctrl_pts = [
        (0.245, 0.675),  # Upper attachment buried cleanly inside cup wall
        (0.325, 0.680),  # Upper shoulder sweep outward
        (0.415, 0.635),  # High outer ear arch
        (0.422, 0.525),  # Mid outer ear curve
        (0.375, 0.425),  # Lower outer swoop
        (0.295, 0.370),  # Curl inward toward lower bowl
        (0.185, 0.375),  # Lower attachment buried cleanly inside lower cup belly
    ]

    # Sample smooth Catmull-Rom curve along ctrl_pts
    n_ctrl = len(ctrl_pts)
    pts = []
    rads = []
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
            x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
            z = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
            u_glob = (i + t) / float(n_ctrl - 1)
            # Chunky plump handle tube with gentle decorative thickening near upper curve!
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
            # Slightly flattened oval cross-section (thicker in XZ, slightly sleeker in Y) for classic cartoon gold handle!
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
    """Build a bold, crisp, softly-rounded classic 5-point cartoon star emblem curved smoothly
    onto the trophy belly! facing_sign = -1 for front (-Y), +1 for back (+Y)."""
    # Exact 10-vertex classic 5-point star with smooth quadratic-Bezier corner fillets at tips & valleys!
    r_outer = 0.145
    r_inner = 0.068
    raw = []
    for k in range(10):
        a = math.pi * 0.5 + k * (math.pi / 5.0)
        r = r_outer if (k % 2 == 0) else r_inner
        raw.append((r * math.cos(a), r * math.sin(a)))

    # Round each vertex slightly with a crisp quadratic fillet (f_frac=0.22 keeps straight star arms + cute tips!)
    outline = []
    n_raw = len(raw)
    f_frac = 0.24
    sub = 4
    for i in range(n_raw):
        p_prev = raw[(i - 1) % n_raw]
        p_cur = raw[i]
        p_next = raw[(i + 1) % n_raw]
        a_pt = (p_cur[0] + (p_prev[0] - p_cur[0]) * f_frac, p_cur[1] + (p_prev[1] - p_cur[1]) * f_frac)
        b_pt = (p_cur[0] + (p_next[0] - p_cur[0]) * f_frac, p_cur[1] + (p_next[1] - p_cur[1]) * f_frac)
        for s in range(sub + 1):
            t = s / float(sub)
            mt = 1.0 - t
            qx = mt * mt * a_pt[0] + 2 * mt * t * p_cur[0] + t * t * b_pt[0]
            qy = mt * mt * a_pt[1] + 2 * mt * t * p_cur[1] + t * t * b_pt[1]
            outline.append((qx, qy))
    n_samp = len(outline)

    # Build a plump domed 3D star conforming smoothly to the curved cylindrical/cup belly!
    bm = bmesh.new()
    # Concentric rings from center -> mid dome -> rounded rim -> buried base
    # (scale_factor, extra_protrude_y)
    ring_levels = [
        (0.35, 0.028),
        (0.70, 0.024),
        (0.92, 0.015),
        (1.00, 0.004),
        (1.02, -0.022),  # Tucked cleanly inside the golden cup wall!
    ]

    def map_to_cup(sx, sz, extra_y):
        z_w = center_z + sz
        r_cup = bowl_rad_fn(z_w)
        # Wrap around cylindrical arc angle theta = sx / r_cup
        theta = sx / max(r_cup, 0.1)
        r_tot = r_cup + extra_y
        x_w = r_tot * math.sin(theta)
        y_w = facing_sign * r_tot * math.cos(theta)
        return Vector((x_w, y_w, z_w))

    center_v = bm.verts.new(map_to_cup(0.0, 0.0, 0.032))
    rings = []
    for sc, ey in ring_levels:
        ring = []
        for ox, oz in outline:
            ring.append(bm.verts.new(map_to_cup(ox * sc, oz * sc, ey)))
        rings.append(ring)

    # Center fan -> ring 0
    for i in range(n_samp):
        inext = (i + 1) % n_samp
        verts = (center_v, rings[0][i], rings[0][inext]) if facing_sign < 0 else (center_v, rings[0][inext], rings[0][i])
        bm.faces.new(verts)
    # Rings 0..end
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


def build_trophy_cup(mats, col, root, base_z=0.51):
    """Build the iconic chunky golden star trophy cup as a SEPARATE hero object with origin at
    its foot bottom center (0.0, 0.04, base_z) so it can easily bounce/spin/tilt in code!"""
    parts = []
    # Profile of the complete revolved golden chalice (local z = 0.0 at foot bottom -> 0.785 at rolled top rim!)
    # mat slots: 0=gold_main, 1=gold_trim, 2=gold_deep (recessed collars & hollow interior!)
    profile = [
        # Stepped wide circular golden base foot
        (0.215, 0.000, 1),
        (0.220, 0.012, 1),
        (0.218, 0.052, 1),
        (0.195, 0.068, 2),
        (0.168, 0.078, 0),
        (0.160, 0.112, 0),
        (0.125, 0.132, 2),
        # Slender turned stem + decorative middle knop collar
        (0.072, 0.155, 0),
        (0.068, 0.190, 0),
        (0.105, 0.210, 1),  # Chunky turned collar ring!
        (0.112, 0.226, 1),
        (0.104, 0.242, 1),
        (0.072, 0.258, 2),
        # Graceful sweeping chalice cup belly (z = 0.26 -> 0.74)!
        (0.085, 0.285, 0),
        (0.145, 0.320, 0),
        (0.205, 0.375, 0),
        (0.244, 0.450, 0),
        (0.264, 0.535, 0),
        (0.274, 0.625, 0),
        (0.278, 0.700, 0),
        # Thick plump rolled toroidal top rim lip!
        (0.292, 0.722, 1),
        (0.304, 0.746, 1),
        (0.298, 0.772, 1),
        (0.276, 0.788, 1),
        (0.248, 0.780, 1),
        (0.236, 0.752, 2),
        # Deep concave hollow interior bowl (so high 3/4 angles see a real goblet!)
        (0.226, 0.640, 2),
        (0.195, 0.520, 2),
        (0.125, 0.425, 2),
        (0.035, 0.395, 2),
    ]

    cup_body = _create_lathe_uv(
        "Trophy_CupBody", profile, segs=28,
        mats_list=[mats["gold_main"], mats["gold_trim"], mats["gold_deep"]],
        col=col,
    )
    parts.append(cup_body)

    # Interpolator for outer cup belly radius at height z (for curved star placement!)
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

    # Raised embossed chunky rounded 5-point star emblem on front (rear star omitted since back isn't seen!)
    parts.append(_create_embossed_star("Trophy_Star_Front", 0.555, bowl_rad_at, -1, mats["gold_star"], col))

    # Left & Right chunky sculpted C-scroll handles!
    parts.append(_create_trophy_handle("Trophy_Handle_L", -1, mats["gold_trim"], col))
    parts.append(_create_trophy_handle("Trophy_Handle_R",  1, mats["gold_trim"], col))

    cup_obj = join_objects(parts, "Trophy_Cup", col, origin=(0.0, 0.0, 0.0))

    # Dedicated animation/code pivot right at the golden foot center (0.0, 0.04, base_z)
    # so Trophy_Cup can independently spin 360° (Z in Blender / Y in Three.js) or wiggle cleanly!
    cup_pivot = bpy.data.objects.new("Trophy_Cup_Pivot", None)
    cup_pivot.empty_display_type = "PLAIN_AXES"
    cup_pivot.empty_display_size = 0.16
    cup_pivot.location = Vector((0.0, 0.04, base_z))
    cup_pivot.parent = root
    link_obj(cup_pivot, col)

    cup_obj.location = Vector((0.0, 0.0, 0.0))
    cup_obj.parent = cup_pivot
    return cup_pivot, cup_obj


# ==============================================================================
# PART 5: TROPHY_REEDS (LUSH POND REEDS & MARSH LEAVES BEHIND BOARD & TROPHY!)
# ==============================================================================

def build_trophy_reeds(mats, col, root):
    """Build lush asymmetrical clusters of curved marsh leaves & reeds fanning out behind
    the left and right sides of the Trophy board & pedestal (NO lily pad, ZERO clipping!)."""
    leaves = []

    # Kept cleanly outside the 360° trophy-handle spin cylinder (r >= 0.50 around (0, 0.04) for z > 0.80)
    # so Trophy_Cup_Pivot can spin 360° or wiggle freely with ZERO reed clipping!
    specs = [
        # ---- LEFT REED CLUSTER (lush sweeping cluster framing left side of board & trophy!) ----
        ("TrophyReed_L_Tall",    (-0.52, 0.22, 0.06), 0.96, 0.18, "arched", -0.58,  0.12, 0.026, -28, 12, -12, "leaf_bright"),
        ("TrophyReed_L_MidArc",  (-0.52, 0.12, 0.06), 0.78, 0.19, "arched", -0.82, -0.06, 0.026, -50,  8, -10, "leaf_emerald"),
        ("TrophyReed_L_Spade",   (-0.50, -0.02, 0.06), 0.56, 0.22, "spade", -0.44,  0.04, 0.024, -64,  4,  10, "leaf_bright"),
        ("TrophyReed_L_BladeA",  (-0.50, 0.28, 0.06), 1.00, 0.105,"blade",  -0.44,  0.18, 0.016, -24, 16,   8, "leaf_deep"),
        ("TrophyReed_L_BladeB",  (-0.52, -0.10, 0.06), 0.62, 0.10, "blade", -0.68,  0.14, 0.015, -56,  0, -12, "leaf_emerald"),
        ("TrophyReed_L_LowOut",  (-0.50, -0.18, 0.06), 0.44, 0.13, "arched",-0.58,  0.08, 0.018, -70, -2,   8, "leaf_bright"),

        # ---- RIGHT REED CLUSTER (slightly taller asymmetrical lush sweep echoing reference!) ----
        ("TrophyReed_R_Tall",    ( 0.52, 0.22, 0.06), 1.02, 0.18, "arched",  0.56, -0.10, 0.026,  28, 12,  12, "leaf_bright"),
        ("TrophyReed_R_MidArc",  ( 0.52, 0.12, 0.06), 0.82, 0.20, "arched",  0.80,  0.08, 0.026,  48,  8,  10, "leaf_emerald"),
        ("TrophyReed_R_Spade",   ( 0.50, -0.02, 0.06), 0.58, 0.22, "spade",  0.42, -0.04, 0.024,  66,  4, -10, "leaf_bright"),
        ("TrophyReed_R_BladeA",  ( 0.50, 0.28, 0.06), 1.04, 0.105,"blade",   0.42, -0.16, 0.016,  24, 16,  -8, "leaf_deep"),
        ("TrophyReed_R_BladeB",  ( 0.52, -0.10, 0.06), 0.64, 0.10, "blade",  0.64, -0.16, 0.015,  56,  0,  12, "leaf_emerald"),
        ("TrophyReed_R_LowOut",  ( 0.50, -0.18, 0.06), 0.44, 0.13, "arched", 0.56, -0.06, 0.018,  70, -2,  -8, "leaf_bright"),
    ]

    for nm, bp, ln, mw, sh, bend, scurl, cup, yaw, lean, tw, mkey in specs:
        leaves.append(create_sculpted_leaf(
            name=nm, base_pos=bp, length=ln, max_width=mw,
            thickness=0.018 if sh != "blade" else 0.013,
            shape=sh, bend_angle=bend, s_curl=scurl, cup_depth=cup,
            yaw_z_deg=yaw, lean_y_deg=lean, twist_deg=tw,
            mat=mats[mkey], col=col,
        ))

    return join_objects(leaves, "Trophy_Reeds", col, parent=root, origin=(0.0, 0.14, 0.0))


# ==============================================================================
# PART 6: INDEPENDENT TROPHY ANIMATIONS (`Trophy_Wiggle` & `Trophy_Spin`)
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


def setup_trophy_animations(cup_pivot):
    """Author two reusable NLA/glTF animation clips on `Trophy_Cup_Pivot` (base foot center):
      - `Trophy_Wiggle`: 48-frame playful celebratory wiggle & slight turn + tiny hop
      - `Trophy_Spin`  : 60-frame crisp 360-degree celebratory turnaround with subtle lift
    Both clips start/end cleanly at rest so code can also drive rotation directly!"""
    sc = bpy.context.scene
    sc.render.fps = 30
    sc.frame_start = 1
    sc.frame_end = 60

    base_loc = cup_pivot.location.copy()
    if not cup_pivot.animation_data:
        cup_pivot.animation_data_create()

    # --- Clip 1: Trophy_Wiggle (frames 1..48) ---
    act_wiggle = bpy.data.actions.new(name="Trophy_Wiggle")
    act_wiggle.use_fake_user = True
    cup_pivot.animation_data.action = act_wiggle
    # (frame, dz, rx_deg, ry_deg, rz_deg)
    wiggle_keys = [
        ( 1, 0.000,  0.0,   0.0,   0.0),
        ( 8, 0.022, -3.0,  11.5,  -9.0),
        (16, 0.014,  2.5, -11.5,   9.5),
        (24, 0.020, -2.0,   8.0,  -6.5),
        (32, 0.008,  1.5,  -6.0,   4.5),
        (40, 0.003, -0.5,   2.5,  -2.0),
        (48, 0.000,  0.0,   0.0,   0.0),
    ]
    for f, dz, rx, ry, rz in wiggle_keys:
        cup_pivot.location = Vector((base_loc.x, base_loc.y, base_loc.z + dz))
        cup_pivot.rotation_euler = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ")
        cup_pivot.keyframe_insert(data_path="location", index=2, frame=f)
        cup_pivot.keyframe_insert(data_path="rotation_euler", frame=f)
    _set_action_bezier(act_wiggle)
    cup_pivot.location = base_loc.copy()
    cup_pivot.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
    cup_pivot.animation_data.action = None

    # --- Clip 2: Trophy_Spin (frames 1..60, smooth full 360-deg turnaround!) ---
    act_spin = bpy.data.actions.new(name="Trophy_Spin")
    act_spin.use_fake_user = True
    cup_pivot.animation_data.action = act_spin
    spin_keys = [
        ( 1, 0.000,   0.0),
        ( 8, 0.012, -14.0),   # cute anticipation wind-up
        (20, 0.036,  95.0),
        (32, 0.040, 225.0),
        (45, 0.020, 340.0),
        (52, 0.004, 368.0),   # subtle overshoot settle
        (60, 0.000, 360.0),
    ]
    for f, dz, rz in spin_keys:
        cup_pivot.location = Vector((base_loc.x, base_loc.y, base_loc.z + dz))
        cup_pivot.rotation_euler = Euler((0.0, 0.0, math.radians(rz)), "XYZ")
        cup_pivot.keyframe_insert(data_path="location", index=2, frame=f)
        cup_pivot.keyframe_insert(data_path="rotation_euler", index=2, frame=f)
    _set_action_bezier(act_spin)
    cup_pivot.location = base_loc.copy()
    cup_pivot.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
    cup_pivot.animation_data.action = None

    # Push NLA tracks: keep Trophy_Wiggle unmuted by default in Blender timeline,
    # and unmute both during glTF export so both clips export cleanly!
    tr_wiggle = cup_pivot.animation_data.nla_tracks.new()
    tr_wiggle.name = "Trophy_Wiggle"
    tr_wiggle.mute = False
    tr_wiggle.strips.new(act_wiggle.name, 1, act_wiggle).name = act_wiggle.name

    tr_spin = cup_pivot.animation_data.nla_tracks.new()
    tr_spin.name = "Trophy_Spin"
    tr_spin.mute = True
    tr_spin.strips.new(act_spin.name, 1, act_spin).name = act_spin.name

    sc.frame_set(1)
    bpy.context.view_layer.update()
    return tr_wiggle, tr_spin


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

    world = bpy.data.worlds.new("TrophyStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_nodes = world.node_tree.nodes
    w_links = world.node_tree.links
    w_out = next(n for n in w_nodes if n.type == "OUTPUT_WORLD")
    w_bg_cam = next(n for n in w_nodes if n.type == "BACKGROUND")
    # Camera sees clean dark pond-teal backdrop, while true Metallic=1.0 gold reflects a rich bright
    # warm-neutral studio softbox dome (just like frog-coin-preview.png & Three.js PMREM envmap!)
    w_bg_cam.inputs["Color"].default_value = hex_rgba("#123942")
    w_bg_cam.inputs["Strength"].default_value = 0.55

    # Procedural studio HDRI reflection environment for glossy metallic gold!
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

    # Warm gold-flattering studio lighting (broad key + cool pond fill + crisp golden rim + bounce)
    add_area("Key_Light",    (-2.0, -3.3, 3.2), (50, 0, -28), energy=360, size=2.5, color_hex="#FFF4DC")
    add_area("Fill_Light",   ( 2.6, -2.5, 1.9), (66, 0,  40), energy=165, size=2.8, color_hex="#BCE8F4")
    add_area("Rim_Light",    ( 0.0,  2.5, 2.8), (-124, 0, 0), energy=240, size=2.4, color_hex="#FFE89C")
    add_area("Bounce_Light", ( 0.0, -3.2, 0.5), (84, 0,   0), energy=75,  size=2.6, color_hex="#FFF2D6")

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


def render_preview_grid(cam, out_path, tr_wiggle, tr_spin):
    """Render 4 diagnostic views:
      Top-Left     : Front Hero (rest pose, Frame 1)
      Top-Right    : 3/4 Right-Front at Trophy_Wiggle peak (Frame 8, proves playful wiggle!)
      Bottom-Left  : Close-up during Trophy_Spin turn (Frame 20, ~95° turn — proves zero reed clipping!)
      Bottom-Right : Back 3/4 (rest pose)
    """
    sc = bpy.context.scene
    sc.render.resolution_x = 760
    sc.render.resolution_y = 580
    sc.render.image_settings.file_format = "PNG"

    views = [
        ("front_rest",  ( 0.00, -3.40, 0.82), Vector((0.00, 0.00, 0.64)), 1,  False, True),
        ("wiggle_f08",  ( 1.95, -2.65, 1.12), Vector((0.00, 0.02, 0.68)), 8,  False, True),
        ("spin_f20",    (-1.45, -1.95, 1.25), Vector((0.00, 0.02, 0.86)), 20, True,  False),
        ("back_34",     (-1.90,  2.95, 1.28), Vector((0.00, 0.04, 0.64)), 1,  False, True),
    ]

    tmp_paths = []
    for tag, cloc, ctgt, frame_num, mute_w, mute_s in views:
        tr_wiggle.mute = mute_w
        tr_spin.mute = mute_s
        sc.frame_set(frame_num)
        bpy.context.view_layer.update()
        aim_camera(cam, cloc, ctgt)
        p = os.path.join(ART_DIR, f"_tmp_trophy_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    # Restore rest pose (Frame 1, wiggle track active, spin muted)
    tr_wiggle.mute = False
    tr_spin.mute = True
    sc.frame_set(1)
    aim_camera(cam, (0.00, -3.40, 0.82), Vector((0.00, 0.00, 0.64)))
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

    out_img = bpy.data.images.new("TrophyKitPreviewGrid", width=w * 2, height=h * 2, alpha=False)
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

    col_kit = ensure_collection("TrophyKit")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("TrophyKit", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_kit)

    mats = create_materials()

    build_trophy_board(mats, col_kit, root)
    build_trophy_text(mats, col_kit, root)
    build_trophy_pedestal(mats, col_kit, root)
    cup_pivot, _ = build_trophy_cup(mats, col_kit, root, base_z=0.51)
    build_trophy_reeds(mats, col_kit, root)

    tr_wiggle, tr_spin = setup_trophy_animations(cup_pivot)
    cam = setup_studio_scene(col_studio)

    preview_path = os.path.join(ART_DIR, "trophy-kit-preview.png")
    render_preview_grid(cam, preview_path, tr_wiggle, tr_spin)

    blend_path = os.path.join(ART_DIR, "trophy-kit.blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Unmute both NLA tracks for glTF export so BOTH `Trophy_Wiggle` and `Trophy_Spin` export as clips!
    tr_wiggle.mute = False
    tr_spin.mute = False
    bpy.context.view_layer.update()

    # Export clean modular game-ready glTF (.glb)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_kit.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "trophy-kit.glb")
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
