"""Build the stylized 3D 'Fling Frog Frenzy' floating 'Play with Friends' log kit in Blender.

Modular Kit Hierarchy (under `FriendsLog` root at origin (0,0,0), facing -Y, Z-up, no moss):
  - Friends_Log        : Sculpted rustic floating pond log with organic knotted silhouette,
                         tapered gnarled left end, oblique cut right end showing concentric
                         growth rings, rich bark grooves, and softly flattened front face
  - Friends_Leaves     : Separate cute twin sunlit sprout leaves + stem bud tucked cleanly
                         into the upper-right shoulder of the log (origin at sprout base)
  - Friends_Text_Group : Dedicated parent Empty so code can traverse & recolor the whole
                         label together OR recolor the text and icon independently:
      - Friends_Text   : Separate plain crisp Fredoka Bold 3D 'Play with Friends' mesh
                         with neutral #FFFFFF material (`Mat_Friends_Text`)
      - Friends_Icon   : Separate chunky rounded 3-person group silhouette mesh with
                         neutral #FFFFFF material (`Mat_Friends_Icon`)

Run:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build-friends-log.py

Outputs:
  art/friends-log.blend       (clean editable scene, packed textures)
  art/friends-log.glb         (game-ready glTF, Y-up, separate modular kit pieces)
  art/friends-log-preview.png (4-panel multi-angle studio preview render)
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
# UTILITIES (SHARED WITH title-sign.blend, shop-kit.blend & trophy-kit.blend)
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
# PROCEDURAL PACKED TEXTURES (MATCHING title-sign, shop-kit & trophy-kit!)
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


def generate_log_bark_textures(name_prefix, base_hex, dark_hex, light_hex, seed=73, w=512, h=256):
    """Generate compact, tactile hand-crafted stylized wood/bark albedo, roughness & bump
    textures matching Shop_Board & Trophy_Board (crisp horizontal wood fibers, organic grain
    cathedrals, anisotropic wood pores, subtle knots & sharp weathered lengthwise cracks)."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)  # 0..1 along log length (left -> right)
    v = yy / float(h)  # 0..1 across visible log arc (bottom-front -> front -> top -> upper-back)

    # Organic flowing wood-grain warp (stretched along log length u so grain runs naturally!)
    warp = _fbm_2d(u * 1.1, v * 2.8, seed=seed, octaves=4) * 0.11
    med_n = _fbm_2d(u * 2.6, v * 12.0, seed=seed + 13, octaves=3)
    # High-frequency anisotropic streaky wood fibers (strongly elongated along u!)
    streak = _fbm_2d(u * 3.8, v * 46.0, seed=seed + 29, octaves=4)
    micro = _fbm_2d(u * 12.0, v * 90.0, seed=seed + 53, octaves=2)

    # 3 subtle natural wood knots with tight concentric flow diversion
    knot_warp = np.zeros_like(u)
    knot_dark = np.zeros_like(u)
    for ku, kv, ks in [(0.16, 0.34, 1.0), (0.80, 0.44, 1.1), (0.46, 0.66, 0.85)]:
        du = (u - ku) * 2.4
        dv = (v - kv) * 5.2
        dist = np.sqrt(du * du + dv * dv + 1e-4)
        knot_warp += 0.16 * ks * np.exp(-dist * 4.2) * np.sin(dist * 15.0)
        knot_dark += 0.34 * ks * np.exp(-dist * 7.8)

    # Natural annual wood-grain bands (higher frequency & softer contrast than zebra stripes!)
    v_w = v + warp * 0.28 + knot_warp * 0.18
    grain_coord = (v_w * 15.0) * math.pi
    bands = 0.5 + 0.5 * np.sin(grain_coord + 0.65 * np.sin(grain_coord * 0.5 + u * 2.5))
    bands = 0.28 + 0.72 * np.power(bands, 1.10)

    # Dense crisp horizontal wood fibers & streaky bark grain striations (authentic wood feel!)
    fibers = 0.5 + 0.5 * np.sin((v_w * 74.0 + med_n * 0.9) * math.pi)
    streaks = np.clip(0.5 + 0.55 * streak + 0.22 * micro, 0.0, 1.0)
    groove = np.clip(0.46 * bands + 0.30 * fibers + 0.24 * streaks - knot_dark, 0.0, 1.0)

    # Crisp thin weathered wood cracks / bark fissures (sharp dark line + subtle upper edge catch!)
    crack = np.zeros_like(u)
    crack_hi = np.zeros_like(u)
    for cu0, cu1, cv0, amp_v, w_c in [
        (0.00, 0.28, 0.44, 0.016, 0.0075),
        (0.16, 0.62, 0.21, 0.012, 0.0065),
        (0.54, 0.96, 0.50, 0.015, 0.0075),
        (0.28, 0.86, 0.72, 0.014, 0.0070),
        (0.04, 0.42, 0.66, 0.012, 0.0060),
    ]:
        m_u = np.clip((u - cu0) / 0.04, 0.0, 1.0) * np.clip((cu1 - u) / 0.05, 0.0, 1.0)
        cv = cv0 + amp_v * np.sin(u * 14.0 + seed + cv0 * 10.0) + 0.015 * warp
        d_c = v - cv
        crack = np.maximum(crack, m_u * np.exp(-((d_c / w_c) ** 2)))
        # Tiny bright edge bevel right above the crack
        crack_hi = np.maximum(crack_hi, m_u * np.exp(-(((d_c - w_c * 1.45) / (w_c * 1.1)) ** 2)))

    # Subtle weathered tonal variation along the log length + natural underside darkening
    planks_var = 0.93 + 0.07 * _fbm_2d(u * 2.0, v * 1.5, seed=seed + 77, octaves=2)
    bot_ao = 0.62 + 0.38 * np.clip(v / 0.22, 0.0, 1.0)
    end_ao = 0.84 + 0.16 * np.clip(np.minimum(u, 1.0 - u) / 0.08, 0.0, 1.0)
    top_warm = 0.07 * np.exp(-((v - 0.66) / 0.18) ** 2) * end_ao

    c_base = hex_srgb_arr(base_hex)
    c_dark = hex_srgb_arr(dark_hex)
    c_light = hex_srgb_arr(light_hex)

    # Rich warm cedar-oak wood color mix (matched directly to Shop_Board & Trophy_Board!)
    t_low = np.clip(groove * 1.38, 0.0, 1.0)[..., None]
    t_hi = np.clip((groove - 0.56) / 0.44, 0.0, 1.0)[..., None]
    col = c_dark * (1.0 - t_low) + c_base * t_low
    col = col * (1.0 - t_hi * 0.52) + c_light * (t_hi * 0.52)
    col = col * (planks_var * bot_ao * end_ao)[..., None] + c_light * (top_warm + 0.12 * crack_hi)[..., None]
    col = col * (1.0 - 0.74 * crack[..., None]) + c_dark * (0.26 * crack[..., None])

    # Matte-satin rustic weathered wood roughness + sharp fibrous grain bump!
    rough_val = np.clip(0.84 - 0.16 * groove + 0.12 * crack + 0.05 * (1.0 - streaks), 0.62, 0.95)
    bump_val = np.clip(0.36 + 0.48 * groove + 0.10 * crack_hi - 0.62 * crack, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough_val[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump_val[..., None], 3, axis=2), is_data=True),
    )


def generate_endgrain_textures(name_prefix, seed=89, w=256, h=256):
    """Generate compact, realistic-stylized cut log end-grain albedo, roughness & bump:
    fine irregular growth rings, subtle radial medullary wood rays, fibrous cross-cut pores,
    radial drying checks & rugged dark outer bark rim."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    px = (xx / float(w)) * 2.0 - 1.0
    py = (yy / float(h)) * 2.0 - 1.0

    # Slightly off-center pith
    dx = px + 0.05
    dy = py - 0.03
    r = np.sqrt(dx * dx + dy * dy + 1e-6)
    ang = np.arctan2(dy, dx)

    wobble = (
        0.032 * np.sin(ang * 2.0 + 0.5)
        + 0.018 * np.cos(ang * 3.0 - 0.8)
        + 0.010 * np.sin(ang * 5.0 + r * 7.0)
        + 0.012 * _fbm_2d(px * 2.5 + 1.0, py * 2.5 + 1.0, seed=seed, octaves=3)
    )
    rw = r + wobble

    # Rich layered concentric annual growth rings (mix of 5 crisp primary rings + finer inner rings!)
    r_primary = 0.5 + 0.5 * np.cos(rw * 10.5 * math.pi)
    ring_dark = np.power(np.clip(1.0 - r_primary, 0.0, 1.0), 3.0)
    r_sec = 0.5 + 0.5 * np.cos(rw * 24.0 * math.pi + 0.6 * np.sin(ang * 3.0))
    ring_sec = np.power(np.clip(1.0 - r_sec, 0.0, 1.0), 2.5) * 0.42

    # Fine radial medullary wood rays & rough cross-cut wood pores
    rays = np.power(0.5 + 0.5 * np.sin(ang * 34.0 + 1.2 * np.sin(r * 9.0)), 3.0) * np.clip(r * 1.4, 0.0, 1.0)
    pores = _fbm_2d(px * 11.0 + 2.0, py * 11.0 + 2.0, seed=seed + 19, octaves=3)

    # 2 crisp radial drying checks radiating out from pith
    check = np.zeros_like(r)
    for ca0, r_max in [(0.75, 0.66), (-2.25, 0.52)]:
        da = np.abs(np.arctan2(np.sin(ang - ca0), np.cos(ang - ca0)))
        m_r = np.clip((r - 0.03) / 0.04, 0.0, 1.0) * np.clip((r_max - r) / 0.14, 0.0, 1.0)
        check = np.maximum(check, m_r * np.exp(-(da / 0.032) ** 2))

    # Rugged outer bark collar border
    bark_rim = np.clip((rw - 0.80) / 0.14, 0.0, 1.0)
    pith = np.exp(-(r / 0.075) ** 2)

    c_inner = hex_srgb_arr("#C68345")
    c_mid = hex_srgb_arr("#A4602B")
    c_ring = hex_srgb_arr("#4D220A")
    c_bark = hex_srgb_arr("#3E1907")

    # Warm honey-ochre heartwood darkening slightly toward sapwood/bark edge
    t_rad = np.clip(1.0 - r * 0.72, 0.0, 1.0)[..., None]
    col = c_mid * (1.0 - t_rad) + c_inner * t_rad
    col = col * (0.93 + 0.07 * pores[..., None] - 0.06 * rays[..., None])
    ring_tot = np.clip(ring_dark * 0.72 + ring_sec * 0.45, 0.0, 1.0)[..., None]
    col = col * (1.0 - ring_tot) + c_ring * ring_tot
    col = col * (1.0 - 0.55 * pith[..., None]) + c_ring * (0.55 * pith[..., None])
    col = col * (1.0 - 0.76 * check[..., None]) + c_bark * (0.76 * check[..., None])
    col = col * (1.0 - 0.82 * bark_rim[..., None]) + c_bark * (0.82 * bark_rim[..., None])

    rough_val = np.clip(0.78 + 0.12 * ring_dark + 0.10 * check + 0.08 * bark_rim, 0.66, 0.95)
    bump_val = np.clip(0.58 - 0.34 * ring_dark - 0.14 * ring_sec - 0.50 * check + 0.08 * pores + 0.16 * bark_rim, 0.0, 1.0)

    return (
        make_packed_image(f"{name_prefix}_Albedo", col, is_data=False),
        make_packed_image(f"{name_prefix}_Roughness", np.repeat(rough_val[..., None], 3, axis=2), is_data=True),
        make_packed_image(f"{name_prefix}_Bump", np.repeat(bump_val[..., None], 3, axis=2), is_data=True),
    )


def generate_leaf_texture(name, hex_base, hex_mid, hex_tip, hex_vein_dark, hex_rim_hi, w=256, h=256):
    """Vibrant storybook sprout-leaf albedo + bump texture matching the close-up reference:
    warm sunlit yellow-lime body, crisp DARK forest-green central midrib groove & angled
    lateral chevron veins, subtle two-tone V-fold shading, and bright sunlit outer rim glow!"""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)  # 0..1 across width (0.5 = midrib crease)
    v = yy / float(h)  # 0..1 base -> tip

    cb = hex_srgb_arr(hex_base)
    cm = hex_srgb_arr(hex_mid)
    ct = hex_srgb_arr(hex_tip)
    cv_dark = hex_srgb_arr(hex_vein_dark)
    c_rim = hex_srgb_arr(hex_rim_hi)

    # Smooth warm spring-chartreuse base -> mid -> sunlit tip gradient
    t1 = np.clip(v / 0.42, 0.0, 1.0)[..., None]
    t2 = np.clip((v - 0.34) / 0.66, 0.0, 1.0)[..., None]
    col = cb * (1.0 - t1) + cm * t1
    col = col * (1.0 - t2) + ct * t2

    # Crisp two-tone V-fold contrast: upper-left lobe (u < 0.5) brighter warm yellow-lime,
    # lower-right lobe (u > 0.5) slightly richer emerald-lime, breaking crisply across u=0.5!
    lobe_side = np.tanh((0.5 - u) * 14.0)
    col = np.clip(col * (1.0 + 0.13 * lobe_side[..., None]), 0.0, 1.0)

    # Crisp DARK central midrib crease (sharp dark furrow running base -> tip!)
    du = np.abs(u - 0.5)
    mid_w = 0.032 * (1.0 - 0.58 * v) + 0.008
    midrib = np.exp(-((du / mid_w) ** 2)) * (1.0 - 0.12 * (v ** 2.5))
    # Soft dark ambient crease shadow hugging the midrib trough
    trough_ao = 1.0 - 0.32 * np.exp(-((du / 0.085) ** 2)) * (1.0 - 0.30 * v)

    # Crisp angled curved lateral chevron veins (6 pairs branching cleanly up & out from midrib!)
    vein_coord = v * 6.5 - (du ** 0.88) * 3.8
    vein_sharp = np.power(np.clip(0.5 + 0.5 * np.cos(vein_coord * 2.0 * math.pi), 0.0, 1.0), 7.5)
    vein_mask = (
        np.clip((du - 0.020) / 0.035, 0.0, 1.0)
        * np.clip((0.45 - du) / 0.10, 0.0, 1.0)
        * np.clip((v - 0.07) / 0.08, 0.0, 1.0)
        * np.clip((0.93 - v) / 0.12, 0.0, 1.0)
    )
    veins = vein_sharp * vein_mask

    # Bright warm sunlit chartreuse-yellow rim highlight + subtle fine serrated margin glints!
    serrate = 0.5 + 0.5 * np.sin(v * 26.0 * math.pi)
    rim_glow = np.clip((du - 0.34) / 0.15, 0.0, 1.0) * (0.45 + 0.55 * v) * (0.85 + 0.15 * serrate)
    # Cozy darker AO tuck right at the leaf stem base (v < 0.16)
    base_ao = 0.52 + 0.48 * np.clip(v / 0.18, 0.0, 1.0)

    col = col * (base_ao * trough_ao)[..., None]
    col = col * (1.0 - 0.45 * rim_glow[..., None]) + c_rim * (0.45 * rim_glow[..., None])
    col = col * (1.0 - 0.85 * midrib[..., None]) + cv_dark * (0.85 * midrib[..., None])
    col = col * (1.0 - 0.55 * veins[..., None]) + cv_dark * (0.55 * veins[..., None])

    # Deep recessed V-groove bump on midrib & crisp indented lateral veins!
    bump = np.clip(0.68 - 0.62 * midrib - 0.34 * veins + 0.08 * rim_glow, 0.0, 1.0)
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
    wrap_repeat=False,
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

    ext = "REPEAT" if wrap_repeat else "EXTEND"
    if img_albedo is not None:
        tex_c = nodes.new("ShaderNodeTexImage")
        tex_c.image = img_albedo
        tex_c.extension = ext
        links.new(tex_c.outputs["Color"], bsdf.inputs["Base Color"])

    if img_rough is not None:
        tex_r = nodes.new("ShaderNodeTexImage")
        tex_r.image = img_rough
        tex_r.extension = ext
        links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    if img_bump is not None:
        tex_b = nodes.new("ShaderNodeTexImage")
        tex_b.image = img_bump
        tex_b.extension = ext
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = bump_distance
        links.new(tex_b.outputs["Color"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def create_materials():
    m = {}

    # Warm storybook rustic pond log bark & cut end-grain (palette matched directly to Shop_Board & Trophy_Board!)
    lb_c, lb_r, lb_b = generate_log_bark_textures("FriendsLog_Bark", "#965425", "#52250B", "#C0763A", seed=73)
    eg_c, eg_r, eg_b = generate_endgrain_textures("FriendsLog_EndGrain", seed=89)

    m["log_bark"] = make_mat(
        "Mat_Friends_LogBark", img_albedo=lb_c, img_rough=lb_r, img_bump=lb_b,
        bump_strength=0.44, bump_distance=0.011, specular=0.28, wrap_repeat=False,
    )
    m["log_endgrain"] = make_mat(
        "Mat_Friends_LogEndGrain", img_albedo=eg_c, img_rough=eg_r, img_bump=eg_b,
        bump_strength=0.34, bump_distance=0.010, specular=0.26, wrap_repeat=False,
    )

    # Neutral #FFFFFF materials for clean independent programmatic recoloring in Three.js!
    # Exact same specular/coat/roughness finish as Mat_Shop_Text & Mat_Trophy_Text!
    m["text_friends"] = make_mat(
        "Mat_Friends_Text", color_hex="#FFFFFF", roughness=0.30, coat=0.16, specular=0.40,
    )
    m["icon_friends"] = make_mat(
        "Mat_Friends_Icon", color_hex="#FFFFFF", roughness=0.30, coat=0.16, specular=0.40,
    )

    # Vibrant warm chartreuse-lime sprouting leaves with crisp dark-green midrib crease & sunlit yellow-lime rims!
    # Matte-satin botanical finish (low specular, no white clearcoat glare) so colors stay richly saturated!
    la_c, la_b = generate_leaf_texture("FriendsLeaf_Back",  "#46940B", "#88D814", "#B8F422", "#1A4D04", "#EAFF68")
    lb2_c, lb2_b = generate_leaf_texture("FriendsLeaf_Front", "#3A8409", "#7CCE12", "#B2EC1E", "#154203", "#E2FF5C")
    m["leaf_bright"] = make_mat(
        "Mat_Friends_LeafBright", img_albedo=la_c, img_bump=la_b, bump_strength=0.42, bump_distance=0.010,
        roughness=0.52, coat=0.0, specular=0.18, subsurface=0.06,
    )
    m["leaf_rich"] = make_mat(
        "Mat_Friends_LeafRich", img_albedo=lb2_c, img_bump=lb2_b, bump_strength=0.48, bump_distance=0.010,
        roughness=0.52, coat=0.0, specular=0.18, subsurface=0.05,
    )
    m["leaf_stem"] = make_mat(
        "Mat_Friends_LeafStem", color_hex="#34700A", roughness=0.58, specular=0.16,
    )
    return m


# ==============================================================================
# PART 1: FRIENDS_LOG (SCULPTED FLOATING POND LOG WITH END-GRAIN RINGS)
# ==============================================================================

def _smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / max(edge1 - edge0, 1e-6)))
    return t * t * (3.0 - 2.0 * t)


def _log_profile_at(u):
    """Return organic floating log cross-section parameters at longitudinal u in [0, 1].
    s = 2*u - 1 in [-1, 1] runs from chunky rounded gnarled left end (-1) to right oblique cut end (+1).
    """
    s = 2.0 * u - 1.0

    # Chunky, huggable storybook log silhouette matched closely to reference:
    # - Plump rounded left shoulder around s = -0.68 (z_top ~ 0.455) curving smoothly down-left (NEVER pointy!)
    # - Gentle hammock waist across center (z_top ~ 0.405)
    # - Plump organic right knot shoulder around s = +0.54 (z_top ~ 0.482)
    # - Cozy saddle dimple around s = +0.76 where the twin sprout leaves emerge!
    left_hump = 0.052 * math.exp(-((s + 0.68) / 0.29) ** 2)
    right_hump = 0.078 * math.exp(-((s - 0.54) / 0.27) ** 2)
    leaf_dimple = -0.020 * math.exp(-((s - 0.76) / 0.12) ** 2)
    mid_dip = -0.012 * math.cos(s * math.pi * 0.5)
    subtle_wave = 0.005 * math.sin(s * 6.0 + 0.4)

    # Gentle organic rounding at far left end (stays CHUNKY & plump, NOT a sharp cone!)
    left_taper = 1.0 - 0.14 * ((1.0 - _smoothstep(0.0, 0.15, u)) ** 1.8)
    # Slight plump swell approaching right cut end
    right_swell = 1.0 + 0.03 * math.exp(-((s - 0.84) / 0.18) ** 2)

    z_top = (0.412 + left_hump + right_hump + leaf_dimple + mid_dip + subtle_wave) * left_taper * right_swell
    # Grounded cleanly near z=0 with gentle buoyant rounding at the extreme ends
    z_bot = 0.000 + 0.030 * ((1.0 - _smoothstep(0.0, 0.12, u)) ** 2.0) + 0.026 * (_smoothstep(0.84, 1.0, u) ** 2.0)

    z_center = 0.5 * (z_top + z_bot)
    rz = 0.5 * (z_top - z_bot)

    # Half-depth in Y (front-to-back radius): plush rounded trunk
    ry = (0.215 + 0.018 * math.exp(-((s - 0.60) / 0.30) ** 2) + 0.010 * math.exp(-((s + 0.68) / 0.30) ** 2)) * (0.86 + 0.14 * left_taper)

    # Very subtle organic bow (curves back slightly at the ends so the front panel is gently convex/inviting)
    y_center = 0.016 * (s * s) - 0.006

    return z_center, rz, ry, y_center


def _log_surface_point(u, theta):
    """Evaluate 3D point on the sculpted floating log body at u in [0, 1], theta in [0, 2*pi).
    theta = 0 -> front (-Y), pi/2 -> top (+Z), pi -> back (+Y), 3*pi/2 -> bottom (-Z).
    """
    s = 2.0 * u - 1.0
    half_len = 1.02
    z_c, rz, ry, y_c = _log_profile_at(u)

    ct = math.cos(theta)  # +1 at front (-Y), -1 at back (+Y)
    st = math.sin(theta)  # +1 at top (+Z), -1 at bottom (-Z)

    # Soft squircle shaping on the front face (ct > 0) across the label zone so
    # 'Play with Friends' + icon sit flush & super legible while keeping a plush rounded log silhouette!
    label_mask = _smoothstep(-0.84, -0.60, s) * (1.0 - _smoothstep(0.54, 0.78, s))
    if ct > 0.0:
        p_exp = 2.05 + 0.50 * label_mask
        denom = (abs(ct) ** p_exp + abs(st) ** p_exp) ** (1.0 / p_exp)
        r_shape = 1.0 / max(denom, 1e-4)
        r_shape = 1.0 + (r_shape - 1.0) * (0.55 + 0.30 * label_mask)
    else:
        r_shape = 1.0
        if st < -0.2:
            p_bot = 2.25
            denom = (abs(ct) ** p_bot + abs(st) ** p_bot) ** (1.0 / p_bot)
            r_shape = 1.0 + (1.0 / max(denom, 1e-4) - 1.0) * 0.42

    # Physical 3D stylized bark flutes (chunky hand-carved ridges running lengthwise,
    # attenuated across the central front label face so the text reads crisply!)
    front_text_zone = label_mask * _smoothstep(0.35, 0.88, ct) * (1.0 - _smoothstep(0.58, 0.92, abs(st)))
    flute_amp = 0.0085 * (1.0 - 0.84 * front_text_zone)
    warp_a = 0.85 * math.sin(s * 3.6 + 0.6) + 0.40 * math.cos(s * 7.2 - 0.3)
    flute = (
        0.65 * math.sin(theta * 9.0 + warp_a)
        + 0.35 * math.sin(theta * 15.0 - 0.6 * warp_a + 1.2)
    ) * flute_amp

    # Subtle rustic bark crease wrapping diagonally near left broken end (matching reference!)
    left_end_w = 1.0 - _smoothstep(0.03, 0.24, u)
    left_split = -0.009 * left_end_w * math.exp(-((st - (0.38 - 0.60 * (0.22 - u))) / 0.26) ** 2) * max(0.0, ct)

    # Cozy organic bark brow curving above the right cut end
    right_brow = 0.011 * math.exp(-((s - 0.78) / 0.14) ** 2) * math.exp(-((st - 0.65) / 0.32) ** 2) * max(0.0, ct + 0.3)

    r_mod = r_shape + (flute + left_split + right_brow) / max(0.18, ry)

    y = y_c - ct * ry * r_mod
    z = z_c + st * rz * r_mod

    # Base X coordinate with organic angled ends:
    # 1) Left end: gentle smooth diagonal slant (top pulls gently inward, bottom stays chunky & rounded!)
    left_oblique = 0.088 * ((1.0 - _smoothstep(0.0, 0.24, u)) ** 1.45) * max(-0.20, st + 0.12)
    # 2) Right end: obliquely cut cross-section facing ~33 deg toward front-right (-Y, +X)
    #    so the iconic concentric growth rings are heroically visible even from the straight-on Front view!
    right_ramp = _smoothstep(0.64, 1.0, u)
    right_oblique = right_ramp * (0.64 * (y - y_c) - 0.10 * (z - z_c))

    x = s * half_len + left_oblique + right_oblique
    return Vector((x, y, z))


def build_friends_log(mats, col, root):
    """Build the sculpted floating pond log with tapered gnarled left tip and angled
    concentric-ring cut right end, grounded cleanly at z=0.
    Game-optimized: strips unseen rear wall & submerged underside faces (just like
    Shop_Board & Trophy_Board) while keeping full smooth front, top, ends & 3/4 silhouette!"""
    nu = 32
    # Sweep only the visible arc: lower-front waterline (-0.42*pi) -> front (0) -> top (+0.5*pi)
    # -> upper-back crest (+0.95*pi), omitting the unseen lower-back & flat submerged bottom!
    theta_min = -0.44 * math.pi
    theta_max = 0.96 * math.pi
    nt_vis = 18  # 18 quads across 252 deg (~14 deg/seg, silky smooth!)
    thetas = [theta_min + (theta_max - theta_min) * (j / float(nt_vis)) for j in range(nt_vis + 1)]

    bm = bmesh.new()

    # Main open-shell body rings: u from 0.02 to 0.985
    body_rings = []
    u_vals = [0.020 + 0.965 * (i / float(nu)) for i in range(nu + 1)]

    for u in u_vals:
        ring = []
        for theta in thetas:
            p = _log_surface_point(u, theta)
            ring.append(bm.verts.new(p))
        body_rings.append((u, ring))

    # --- LEFT END: Plump chunky rounded pillowy bark dome (visible arc, 2 smooth rings) ---
    left_u0, left_r0 = body_rings[0]
    # True cross-section center at u=left_u0 (not arc average!) so dome scales symmetrically
    z_c0, _, _, y_c0 = _log_profile_at(left_u0)
    left_center = Vector((sum(v.co.x for v in left_r0) / len(left_r0), y_c0, z_c0))
    left_cap_rings = []
    for scale_r, dx_out, dz_drop in [(0.74, -0.042, -0.016), (0.36, -0.068, -0.028)]:
        ring = []
        for v0 in left_r0:
            off = v0.co - left_center
            ring.append(bm.verts.new(left_center + off * scale_r + Vector((dx_out, 0.0, dz_drop))))
        left_cap_rings.append(ring)
    left_tip_v = bm.verts.new(left_center + Vector((-0.078, 0.0, -0.034)))

    # --- RIGHT END: Rounded bark bevel lip + sculpted concentric tree-ring cut face ---
    # Use full closed rim around the visible oblique cut face so the right oval end is 100% solid!
    right_u1, right_r1 = body_rings[-1]
    z_c1, _, _, y_c1 = _log_profile_at(right_u1)
    # Also compute a few closing rim points along the hidden lower-back edge of the cut oval
    # so the right cut face stays a crisp complete oval with zero cutout gap from 3/4 right!
    nt_cut_extra = 6
    extra_thetas = [
        theta_max + (2.0 * math.pi + theta_min - theta_max) * (k / float(nt_cut_extra + 1))
        for k in range(1, nt_cut_extra + 1)
    ]
    right_extra_verts = [bm.verts.new(_log_surface_point(right_u1, th)) for th in extra_thetas]
    right_full_rim = list(right_r1) + right_extra_verts
    right_full_thetas = list(thetas) + extra_thetas
    n_cut = len(right_full_rim)

    right_center = sum((v.co for v in right_full_rim), Vector((0, 0, 0))) / float(n_cut)
    cut_n = Vector((1.0, -0.64, 0.10)).normalized()

    right_bevel_outer = []
    right_cut_inner = []
    for v1 in right_full_rim:
        off = v1.co - right_center
        off_plane = off - cut_n * off.dot(cut_n)
        right_bevel_outer.append(bm.verts.new(right_center + off * 0.93 + cut_n * 0.016))
        right_cut_inner.append(bm.verts.new(right_center + off_plane * 0.62 + cut_n * 0.021))
    right_pith_v = bm.verts.new(right_center + cut_n * 0.019)

    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Map V cleanly across [0.01, 0.99] over ONLY the visible open arc so 100% of the
    # compact 512x256 bark texture pixels go into the visible wood grain (zero wasted back pixels)!
    theta_span = max(theta_max - theta_min, 1e-4)

    def theta_to_v_cont(th):
        t = (th - theta_min) / theta_span
        return max(0.01, min(0.99, 0.01 + 0.98 * t))

    def add_bark_quad(v00, v10, v11, v01, u0, u1, t0, t1):
        f = bm.faces.new((v00, v10, v11, v01))
        f.material_index = 0
        for lp, uv in zip(f.loops, [(u0, t0), (u1, t0), (u1, t1), (u0, t1)]):
            lp[uv_layer].uv = uv

    # 1. Body quads (visible arc only — drops ~30% unseen back/bottom polys!)
    for i in range(len(body_rings) - 1):
        u0, r0 = body_rings[i]
        u1, r1 = body_rings[i + 1]
        for j in range(nt_vis):
            t0 = theta_to_v_cont(thetas[j])
            t1 = theta_to_v_cont(thetas[j + 1])
            add_bark_quad(r0[j], r1[j], r1[j + 1], r0[j + 1], u0, u1, t0, t1)

    # 2. Left cap quads + tip fan (visible arc only)
    prev_r = left_r0
    prev_u = left_u0
    for cur_r, cur_u in zip(left_cap_rings, [0.010, 0.004]):
        for j in range(nt_vis):
            t0 = theta_to_v_cont(thetas[j])
            t1 = theta_to_v_cont(thetas[j + 1])
            add_bark_quad(cur_r[j], prev_r[j], prev_r[j + 1], cur_r[j + 1], cur_u, prev_u, t0, t1)
        prev_r = cur_r
        prev_u = cur_u
    for j in range(nt_vis):
        t0 = theta_to_v_cont(thetas[j])
        t1 = theta_to_v_cont(thetas[j + 1])
        f = bm.faces.new((left_tip_v, prev_r[j], prev_r[j + 1]))
        f.material_index = 0
        for lp, uv in zip(f.loops, [(0.001, 0.5 * (t0 + t1)), (prev_u, t0), (prev_u, t1)]):
            lp[uv_layer].uv = uv

    # 3. Right bark bevel lip (full closed oval rim -> clean solid right cut end!)
    for j in range(n_cut):
        jn = (j + 1) % n_cut
        th0 = right_full_thetas[j]
        th1 = right_full_thetas[jn] if jn > 0 else (2.0 * math.pi + theta_min)
        t0 = theta_to_v_cont(th0)
        t1 = theta_to_v_cont(th1)
        add_bark_quad(right_full_rim[j], right_bevel_outer[j], right_bevel_outer[jn], right_full_rim[jn], right_u1, 0.996, t0, t1)

    # 4. Right cut end-grain face (lean 1-ring + pith fan, mat_idx=1 = concentric growth rings!)
    def ring_uv(rad_frac, j_idx):
        a = right_full_thetas[j_idx]
        return (0.5 + 0.48 * rad_frac * math.cos(a), 0.5 + 0.48 * rad_frac * math.sin(a))

    for j in range(n_cut):
        jn = (j + 1) % n_cut
        f = bm.faces.new((right_bevel_outer[j], right_cut_inner[j], right_cut_inner[jn], right_bevel_outer[jn]))
        f.material_index = 1
        uvs = [ring_uv(1.0, j), ring_uv(0.62, j), ring_uv(0.62, jn), ring_uv(1.0, jn)]
        for lp, uv in zip(f.loops, uvs):
            lp[uv_layer].uv = uv
        f2 = bm.faces.new((right_cut_inner[j], right_pith_v, right_cut_inner[jn]))
        f2.material_index = 1
        for lp, uv in zip(f2.loops, [ring_uv(0.62, j), (0.5, 0.5), ring_uv(0.62, jn)]):
            lp[uv_layer].uv = uv

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Shift slightly in Z so the lowest vertex rests cleanly at z = 0.000!
    min_z = min(v.co.z for v in bm.verts)
    if abs(min_z) > 1e-5:
        bmesh.ops.translate(bm, verts=bm.verts, vec=(0.0, 0.0, -min_z))

    mesh = bpy.data.meshes.new("Friends_Log")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mats["log_bark"])
    mesh.materials.append(mats["log_endgrain"])

    log_obj = bpy.data.objects.new("Friends_Log", mesh)
    log_obj.parent = root
    link_obj(log_obj, col)
    set_smooth(log_obj)
    return log_obj, -min_z


# ==============================================================================
# PART 2: FRIENDS_LEAVES (CUTE TWIN SPROUTING LEAVES ON UPPER-RIGHT SHOULDER)
# ==============================================================================

def _create_sprout_leaf(
    name, base_pos, length, max_width, thickness=0.011,
    bend_x=0.18, bend_y=0.06, v_fold=0.024,
    roll_y_deg=0.0, yaw_z_deg=0.0, pitch_x_deg=0.0,
    asymmetry=0.0,
    mat=None, col=None,
):
    """Sculpt a botanical storybook ovate sprout leaf matching the closeup reference:
    crisp inward V-folded central midrib trough facing -Y (front/camera), gently cupped lobes,
    crisp pointed botanical tip, and subtle organic arch."""
    rows, cols = 10, 4
    bm = bmesh.new()
    grid_front, grid_back = [], []

    for r in range(rows + 1):
        v = r / float(rows)
        # True botanical pointed-ovate leaf silhouette: snug narrow base -> full curved belly
        # around v=0.42 -> graceful crisp pointed tip!
        if r == 0:
            w = max_width * 0.10
        elif r == rows:
            w = 0.0012
        else:
            belly = math.sin(v * math.pi) ** 0.78
            # Taper smoothly to a sharp crisp point in the upper third
            tip_sharp = 1.0 - 0.18 * (max(0.0, (v - 0.55) / 0.45) ** 1.4)
            shoulder = 1.0 + 0.12 * math.sin(v * math.pi * 2.0) * (1.0 - 0.65 * v)
            w = max(0.003, max_width * belly * shoulder * tip_sharp)

        # Gentle arch along spine in XZ + graceful slight forward/back curve in Y
        s_x = length * (bend_x * (v ** 1.75))
        s_z = length * (v - 0.16 * (bend_x * bend_x) * (v ** 2.6))
        s_y = length * (bend_y * (v ** 1.8) - 0.04 * math.sin(v * math.pi))

        dx_dv = length * (bend_x * 1.75 * (max(v, 1e-4) ** 0.75))
        dz_dv = length * (1.0 - 0.16 * (bend_x * bend_x) * 2.6 * (max(v, 1e-4) ** 1.6))
        t_len = math.hypot(dx_dv, dz_dv)
        nx_lat, nz_lat = dz_dv / t_len, -dx_dv / t_len

        t_v = thickness * (1.0 - 0.76 * (v ** 1.25))

        row_f, row_b = [], []
        for c in range(cols + 1):
            u = (c / float(cols)) * 2.0 - 1.0
            au = abs(u)
            asym_w = 1.0 + asymmetry * (-u) * math.sin(v * math.pi)
            lat = u * w * 0.5 * asym_w

            # Crisp V-fold trough along central midrib (u=0 sits deeper in +Y, outer edges curl
            # forward toward -Y camera so the cupped sunlit upper face & central crease read sharply!)
            env_v = math.sin(v * math.pi) ** 0.80
            v_crease = v_fold * (au ** 0.82) * env_v
            lobe_curve = 0.004 * math.sin(au * math.pi) * env_v
            midrib_keel = 0.005 * math.exp(-((au / 0.22) ** 2)) * (1.0 - 0.55 * v)
            local_t = t_v * math.sqrt(max(0.05, 1.0 - 0.90 * (au ** 2.0)))

            # Front (-Y) = cupped V-folded upper surface; Back (+Y) = rounded underside with midrib keel
            py_f = s_y - v_crease - lobe_curve - local_t * 0.5
            py_b = s_y - v_crease + local_t * 0.5 + midrib_keel

            vf = bm.verts.new((s_x + lat * nx_lat, py_f, s_z + lat * nz_lat))
            vb = bm.verts.new((s_x + lat * nx_lat, py_b, s_z + lat * nz_lat))
            row_f.append((vf, 0.5 + 0.5 * u, v))
            row_b.append((vb, 0.5 + 0.5 * u, v))
        grid_front.append(row_f)
        grid_back.append(row_b)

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
    # Apply local pitch (negative X tilts tip gently BACK so cupped -Y front face looks UP into sunlight!)
    obj.rotation_euler = Euler((math.radians(pitch_x_deg), math.radians(roll_y_deg), math.radians(yaw_z_deg)), "XYZ")
    link_obj(obj, col)
    if mat:
        assign_material(obj, mat)
    set_smooth(obj)
    return obj


def _create_sprout_stem(name, base_pos, mat, col):
    """Tiny low-profile green sprout pinch tucked directly into the bark dimple."""
    bm = bmesh.new()
    segs = 7
    prof = [
        (0.022, -0.022),
        (0.020,  0.000),
        (0.013,  0.014),
    ]
    rings = []
    for rad, z in prof:
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new((rad * math.cos(a), rad * math.sin(a), z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
    top_c = bm.verts.new((0.0, 0.0, prof[-1][1] + 0.003))
    for s in range(segs):
        sn = (s + 1) % segs
        bm.faces.new((top_c, rings[-1][s], rings[-1][sn]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(base_pos)
    link_obj(obj, col)
    assign_material(obj, mat)
    set_smooth(obj)
    return obj


def build_friends_leaves(mats, col, root, z_shift=0.0):
    """Build the cute pair of warm yellow-lime sprout leaves nestled cleanly into the
    upper-right bark saddle, matching the closeup reference silhouette, overlap & V-fold
    with zero interpenetration between the front and back leaf."""
    p_top = _log_surface_point(0.875, math.pi * 0.5)
    base = Vector((p_top.x, p_top.y - 0.036, p_top.z + z_shift - 0.022))

    parts = []
    # Low-profile tucked sprout pinch connecting both leaves cleanly into the bark crease
    parts.append(_create_sprout_stem("FriendsLeaf_Stem", base + Vector((0.0, 0.004, -0.006)), mats["leaf_stem"], col))

    # 1. Back/Left upright leaf — plump pointed oval leaning slightly right (~10 deg), tucked cleanly
    #    behind the front hero leaf with clear Y separation so there is ZERO midrib clipping!
    parts.append(_create_sprout_leaf(
        name="FriendsLeaf_Back",
        base_pos=(base.x - 0.012, base.y + 0.022, base.z + 0.002),
        length=0.232,
        max_width=0.118,
        thickness=0.010,
        bend_x=0.12,
        bend_y=0.07,
        v_fold=0.020,
        roll_y_deg=10.0,
        yaw_z_deg=-6.0,
        pitch_x_deg=-15.0,
        asymmetry=0.06,
        mat=mats["leaf_bright"],
        col=col,
    ))

    # 2. Front/Right hero leaf — sleek broad pointed ovate leaf sweeping gracefully up-right (~50 deg)
    #    right in front of the back leaf, showcasing its crisp V-folded face & dark central midrib!
    parts.append(_create_sprout_leaf(
        name="FriendsLeaf_Front",
        base_pos=(base.x + 0.002, base.y - 0.012, base.z + 0.000),
        length=0.292,
        max_width=0.146,
        thickness=0.010,
        bend_x=0.22,
        bend_y=0.06,
        v_fold=0.025,
        roll_y_deg=50.0,
        yaw_z_deg=6.0,
        pitch_x_deg=-17.0,
        asymmetry=0.08,
        mat=mats["leaf_rich"],
        col=col,
    ))

    return join_objects(parts, "Friends_Leaves", col, parent=root, origin=tuple(base))


# ==============================================================================
# PART 3: FRIENDS_TEXT_GROUP (SEPARATE 'Play with Friends' TEXT + 3-PERSON ICON)
# ==============================================================================

class _CoreTextFontExtractor:
    """Instantiate variable Fredoka at true Bold weight via native macOS CoreText."""

    def __init__(self, font_path, wght=650.0, wdth=96.0):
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


def _contours_to_relief_mesh(name, contours_list, y_center, extrude, bevel_depth, mat, col):
    """Convert a list of 2D (x, z) closed polylines into a clean beveled 3D relief mesh facing -Y,
    stripping unseen rear cap faces (+Y) to keep triangle count lean and game-ready."""
    curve = bpy.data.curves.new(name=f"{name}_Curve", type="CURVE")
    curve.dimensions = "2D"
    curve.fill_mode = "BOTH"
    curve.extrude = extrude
    curve.bevel_depth = bevel_depth
    curve.bevel_resolution = 1
    curve.offset = 0.0
    curve.resolution_u = 1

    for pts in contours_list:
        sp = curve.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for i, (px, pz) in enumerate(pts):
            sp.points[i].co = (px, pz, 0.0, 1.0)
        sp.use_cyclic_u = True

    obj = bpy.data.objects.new(name, curve)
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
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0004)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Strip unseen rear cap AND rear bevel faces (+Y buried inside the wooden log)
    rear_faces = [f for f in bm.faces if f.normal.y > 0.25]
    if rear_faces:
        bmesh.ops.delete(bm, geom=rear_faces, context="FACES")
    bm.to_mesh(m_obj.data)
    bm.free()
    m_obj.data.update()

    m_obj.data.name = name
    m_obj.data.materials.clear()
    m_obj.data.materials.append(mat)
    set_smooth(m_obj)
    bpy.ops.object.select_all(action="DESELECT")
    return m_obj


def _circle_contour(cx, cz, r, segs=22):
    return [(cx + r * math.cos(2.0 * math.pi * i / segs), cz + r * math.sin(2.0 * math.pi * i / segs)) for i in range(segs)]


def _rounded_dome_shoulders(cx, cz_bot, half_w, height, corner_r=0.014, segs_arch=14):
    """Smooth rounded-arch torso silhouette (flat softly-rounded base + plump rounded shoulders)."""
    pts = []
    r_bot = min(corner_r, half_w * 0.35, height * 0.35)
    # Top semicircular/elliptical dome from right shoulder (0) -> top (pi/2) -> left shoulder (pi)
    shoulder_z = cz_bot + r_bot
    arch_h = max(0.005, height - r_bot)
    for i in range(segs_arch + 1):
        a = math.pi * i / float(segs_arch)
        # Soft shoulder fullness (slightly squircle arch!)
        ca, sa = math.cos(a), math.sin(a)
        x = cx + half_w * math.copysign(abs(ca) ** 0.85, ca)
        z = shoulder_z + arch_h * (sa ** 0.85)
        pts.append((x, z))
    # Bottom-left rounded corner
    for i in range(1, 5):
        a = math.pi + (math.pi * 0.5) * (i / 4.0)
        pts.append((cx - half_w + r_bot + r_bot * math.cos(a), cz_bot + r_bot + r_bot * math.sin(a)))
    # Bottom-right rounded corner
    for i in range(0, 5):
        a = 1.5 * math.pi + (math.pi * 0.5) * (i / 4.0)
        pts.append((cx + half_w - r_bot + r_bot * math.cos(a), cz_bot + r_bot + r_bot * math.sin(a)))
    return pts


def _side_shoulder_contour(side, cx_side, cz_bot, outer_hw, inner_clip_x, height, corner_r=0.012):
    """Crisp rounded flanking person shoulder silhouette cleanly separated from the center person
    by a tiny readable negative-space gap so all 3 people read sharply even in flat recolored mode!"""
    # Build full dome points, then clip X cleanly at inner_clip_x (with smooth inner vertical edge)
    pts = []
    r_bot = min(corner_r, outer_hw * 0.35, height * 0.35)
    shoulder_z = cz_bot + r_bot
    arch_h = max(0.004, height - r_bot)

    def arch_z_at_x(x_val):
        nx = max(-1.0, min(1.0, (x_val - cx_side) / outer_hw))
        # Invert |cos(a)|^0.85 = |nx|
        ca = abs(nx) ** (1.0 / 0.85)
        sa = math.sqrt(max(0.0, 1.0 - ca * ca))
        return shoulder_z + arch_h * (sa ** 0.85)

    if side < 0:
        # Left flanking figure: outer edge on left (cx_side - outer_hw), clipped cleanly on right at inner_clip_x
        x_outer = cx_side - outer_hw
        x_in = inner_clip_x
        z_in_top = arch_z_at_x(x_in)
        # Top arch from inner_clip_x -> left shoulder
        n_s = 12
        for i in range(n_s + 1):
            t = i / float(n_s)
            xv = x_in + (x_outer - x_in) * t
            pts.append((xv, arch_z_at_x(xv)))
        # Bottom-left rounded corner
        for i in range(1, 5):
            a = math.pi + (math.pi * 0.5) * (i / 4.0)
            pts.append((x_outer + r_bot + r_bot * math.cos(a), cz_bot + r_bot + r_bot * math.sin(a)))
        # Bottom-right inner corner (slight soft corner at inner_clip_x)
        r_in = 0.006
        for i in range(0, 4):
            a = 1.5 * math.pi + (math.pi * 0.5) * (i / 3.0)
            pts.append((x_in - r_in + r_in * math.cos(a), cz_bot + r_in + r_in * math.sin(a)))
        # Up to near z_in_top
        if z_in_top > cz_bot + r_in + 0.004:
            pts.append((x_in, z_in_top - 0.003))
    else:
        # Right flanking figure: mirror of left
        x_outer = cx_side + outer_hw
        x_in = inner_clip_x
        z_in_top = arch_z_at_x(x_in)
        n_s = 12
        # Top arch from outer right -> inner_clip_x
        for i in range(n_s + 1):
            t = i / float(n_s)
            xv = x_outer + (x_in - x_outer) * t
            pts.append((xv, arch_z_at_x(xv)))
        # Down inner edge to bottom-left inner corner
        r_in = 0.006
        if z_in_top > cz_bot + r_in + 0.004:
            pts.append((x_in, cz_bot + r_in))
        for i in range(0, 4):
            a = math.pi + (math.pi * 0.5) * (i / 3.0)
            pts.append((x_in + r_in + r_in * math.cos(a), cz_bot + r_in + r_in * math.sin(a)))
        # Bottom-right rounded corner
        for i in range(0, 5):
            a = 1.5 * math.pi + (math.pi * 0.5) * (i / 4.0)
            pts.append((x_outer - r_bot + r_bot * math.cos(a), cz_bot + r_bot + r_bot * math.sin(a)))
    return pts


def build_friends_label(mats, col, root, z_shift=0.0):
    """Build `Friends_Text_Group` containing separate `Friends_Text` ('Play with Friends')
    and `Friends_Icon` (chunky 3-person group silhouette), both neutral #FFFFFF for clean
    individual or group programmatic recoloring via code!"""
    extractor = _CoreTextFontExtractor(FONT_FREDOKA, wght=650.0, wdth=96.0)
    text = "Play with Friends"
    size = 0.158
    extrude = 0.013
    bevel_depth = 0.0036

    # Measure front log face exact Y & Z across middle span so text sits snugly flush!
    p_front_mid = _log_surface_point(0.48, 0.0)
    z_mid = p_front_mid.z + z_shift
    # Place text center right at front bark surface so front bevel protrudes ~0.016 cleanly forward
    # while back ~0.010 embeds seamlessly into the log with zero floating gap!
    y_text = p_front_mid.y - 0.0035

    # Extract glyphs & measure total text width (curve_steps=3 + min_d=0.028 keeps tris lean & crisp!)
    glyph_data = [extractor.get_glyph_contours(ch, curve_steps=3) for ch in text]
    # Slightly tighten letter tracking so 'Play with Friends' reads punchy & compact like the reference!
    advances = [adv * size * 0.960 for _, adv in glyph_data]
    text_w = sum(advances)

    # 3-person icon dimensions matched to reference cap-height & baseline (width ~0.214)
    icon_w = 0.214
    icon_gap = 0.060
    total_w = icon_w + icon_gap + text_w

    # Visual center of the front bark face (balanced margins before gnarled left tip & cut right rim!)
    x_visual_center = -0.052
    x_start = x_visual_center - total_w * 0.5
    icon_cx = x_start + icon_w * 0.5
    text_x0 = x_start + icon_w + icon_gap

    # Vertical baseline: dead-center cap-height cleanly on the plump front log face (with cozy top & bottom margins!)
    z_baseline = z_mid - 0.25 * size

    # --- 1. Build Friends_Text ('Play with Friends') ---
    text_contours = []
    cursor_x = text_x0
    for (contours, _), adv in zip(glyph_data, advances):
        for poly in contours:
            min_d = 0.038
            pts = []
            for p in poly:
                if not pts or math.hypot(p[0] - pts[-1][0], p[1] - pts[-1][1]) >= min_d:
                    pts.append(p)
            if len(pts) > 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < min_d:
                pts.pop()
            if len(pts) < 3:
                pts = poly
            text_contours.append([(cursor_x + px * size, z_baseline + py * size) for (px, py) in pts])
        cursor_x += adv

    text_obj = _contours_to_relief_mesh(
        "Friends_Text", text_contours, y_text, extrude, bevel_depth, mats["text_friends"], col,
    )

    # --- 2. Build Friends_Icon (chunky rounded 3-person silhouette aligned to text baseline & cap-height!) ---
    icon_bot_z = z_baseline - 0.002
    # Center figure (larger, slightly prouder in -Y by 0.003 for subtle layered depth!)
    c_torso_hw = 0.058
    c_torso_h = 0.062
    c_head_r = 0.0295
    c_head_z = icon_bot_z + c_torso_h + 0.010 + c_head_r

    center_contours = [
        _circle_contour(icon_cx, c_head_z, c_head_r, segs=14),
        _rounded_dome_shoulders(icon_cx, icon_bot_z, c_torso_hw, c_torso_h, corner_r=0.013, segs_arch=10),
    ]

    # Left & Right flanking figures (symmetrical, ~74% scale, crisp negative-space gap from center shoulders!)
    s_dx = 0.073
    s_torso_hw = 0.041
    s_torso_h = 0.048
    s_head_r = 0.022
    s_head_z = icon_bot_z + s_torso_h + 0.008 + s_head_r
    gap_x = 0.009  # Crisp gap between center torso outer edge & flanking torso inner edge

    side_contours = [
        _circle_contour(icon_cx - s_dx, s_head_z, s_head_r, segs=12),
        _circle_contour(icon_cx + s_dx, s_head_z, s_head_r, segs=12),
        _side_shoulder_contour(-1, icon_cx - s_dx, icon_bot_z, s_torso_hw, icon_cx - c_torso_hw - gap_x, s_torso_h),
        _side_shoulder_contour(+1, icon_cx + s_dx, icon_bot_z, s_torso_hw, icon_cx + c_torso_hw + gap_x, s_torso_h),
    ]

    icon_center_part = _contours_to_relief_mesh(
        "Friends_Icon_Center", center_contours, y_text - 0.0025, extrude, bevel_depth, mats["icon_friends"], col,
    )
    icon_sides_part = _contours_to_relief_mesh(
        "Friends_Icon_Sides", side_contours, y_text + 0.0015, extrude, bevel_depth * 0.92, mats["icon_friends"], col,
    )
    icon_obj = join_objects(
        [icon_center_part, icon_sides_part], "Friends_Icon", col, parent=None,
        origin=(icon_cx, y_text, icon_bot_z + 0.068),
    )

    # Set clean local origin on Friends_Text as well
    t_xs = [v.co.x for v in text_obj.data.vertices]
    t_zs = [v.co.z for v in text_obj.data.vertices]
    text_orig = Vector((0.5 * (min(t_xs) + max(t_xs)), y_text, 0.5 * (min(t_zs) + max(t_zs))))
    text_obj.data.transform(Matrix.Translation(-text_orig))
    text_obj.data.update()
    text_obj.location = text_orig

    # Dedicated parent group (`Friends_Text_Group`) matching Shop_Text_Group & Trophy_Text_Group!
    grp_orig = Vector((x_visual_center, y_text, z_mid))
    text_group = bpy.data.objects.new("Friends_Text_Group", None)
    text_group.empty_display_type = "PLAIN_AXES"
    text_group.empty_display_size = 0.14
    text_group.location = grp_orig
    text_group.parent = root
    link_obj(text_group, col)

    # Parent both meshes cleanly under Friends_Text_Group preserving world placement
    for child in (text_obj, icon_obj):
        child.location = child.location - grp_orig
        child.parent = text_group

    return text_group, text_obj, icon_obj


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
    sc.view_settings.exposure = 0.10

    world = bpy.data.worlds.new("FriendsLogStudioWorld")
    sc.world = world
    if not world.node_tree:
        world.use_nodes = True
    w_bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    w_bg.inputs["Color"].default_value = hex_rgba("#123942")
    w_bg.inputs["Strength"].default_value = 0.65

    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=14.0)
    m_floor = bpy.data.meshes.new("Studio_Floor")
    bm.to_mesh(m_floor)
    bm.free()
    floor = bpy.data.objects.new("Studio_Floor", m_floor)
    floor.location = Vector((0.0, 0.0, -0.001))
    link_obj(floor, col_studio)
    assign_material(floor, make_mat("Mat_Studio_Floor", color_hex="#0F2E37", roughness=0.58, specular=0.28))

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

    # Warm sunlit pond studio lighting matching shop-kit & trophy-kit previews!
    add_area("Key_Light",    (-1.8, -3.2, 3.0), (50, 0, -24), energy=360, size=2.6, color_hex="#FFF4DC")
    add_area("Fill_Light",   ( 2.6, -2.6, 1.8), (64, 0,  38), energy=165, size=2.8, color_hex="#BCE8F4")
    add_area("Rim_Light",    ( 0.2,  2.6, 2.6), (-124, 0, 0), energy=220, size=2.6, color_hex="#FFE8A8")
    add_area("Bounce_Light", ( 0.0, -3.0, 0.5), (84, 0,   0), energy=70,  size=2.8, color_hex="#FFF2D6")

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
    """Render 4 diagnostic views: Front Hero, 3/4 Right-Front (cut rings + leaves),
    Close-up on Icon/Text/Bark, and Back 3/4."""
    sc = bpy.context.scene
    sc.render.resolution_x = 800
    sc.render.resolution_y = 540
    sc.render.image_settings.file_format = "PNG"

    views = [
        ("front",     ( 0.00, -3.15, 0.44), Vector(( 0.00,  0.00, 0.23))),
        ("right_34",  ( 1.85, -2.35, 0.86), Vector(( 0.12,  0.00, 0.25))),
        ("left_cu",   (-1.35, -1.95, 0.62), Vector((-0.18, -0.05, 0.22))),
        ("leaves_cu", ( 0.82, -0.88, 0.62), Vector(( 0.84, -0.04, 0.51))),
    ]

    tmp_paths = []
    for tag, cloc, ctgt in views:
        aim_camera(cam, cloc, ctgt)
        bpy.context.view_layer.update()
        p = os.path.join(ART_DIR, f"_tmp_friends_{tag}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)

    aim_camera(cam, (0.00, -3.15, 0.44), Vector((0.00, 0.00, 0.23)))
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

    out_img = bpy.data.images.new("FriendsLogPreviewGrid", width=w * 2, height=h * 2, alpha=False)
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

    col_kit = ensure_collection("FriendsLog")
    col_studio = ensure_collection("Studio")

    root = bpy.data.objects.new("FriendsLog", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    link_obj(root, col_kit)

    mats = create_materials()

    _, z_shift = build_friends_log(mats, col_kit, root)
    build_friends_leaves(mats, col_kit, root, z_shift=z_shift)
    build_friends_label(mats, col_kit, root, z_shift=z_shift)

    cam = setup_studio_scene(col_studio)

    preview_path = os.path.join(ART_DIR, "friends-log-preview.png")
    render_preview_grid(cam, preview_path)

    blend_path = os.path.join(ART_DIR, "friends-log.blend")
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Export clean modular game-ready glTF (.glb)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_kit.objects:
        obj.select_set(True)
    glb_path = os.path.join(ART_DIR, "friends-log.glb")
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
        print(f"  - {o.name:20s} loc={tuple(round(v, 3) for v in o.location)} verts={verts:5d} tris={tris:5d} {bb} mats={mats_n}")
    print(f"  TOTAL TRIS: {total_tris}")


if __name__ == "__main__":
    main()
