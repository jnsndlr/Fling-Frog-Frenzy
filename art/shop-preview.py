"""Shop preview renders: frog wearing each hat / skin on a pond.
Run: Blender -b --python art/shop-preview.py -- [hats|skins|all] [id ...]
Saves art/shop-preview.blend (scene with frog + classic skin) and writes public/previews/{hats,skins}/<id>.jpg"""
import bpy, sys, json, struct, math, os, re
from mathutils import Matrix, Quaternion, Vector
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/'
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
which = argv[0] if argv else 'all'; only = set(argv[1:])

src = open(R + 'src/Shop.js').read()
HATS = re.findall(r"H\('([\w-]+)'", src)
TINTS = dict(re.findall(r"id: '([\w-]+)'[^}]*tint: '(#[0-9a-fA-F]{6})'", src))
TEX = re.findall(r"\['([\w-]+)', '[^']+', \d+\]", src.split('Painted skins')[1])

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

# ---------- frog ----------
bpy.ops.import_scene.gltf(filepath=R + 'art/frog.glb')
frog = [o for o in bpy.data.objects if o.name.startswith('Frog')]
for o in bpy.data.objects:
    if o not in frog: o.hide_render = True; o.hide_viewport = True  # stray bone-shape helper
# Head node world matrix straight from the glTF (three.js parents the hat to it with identity local)
def glb_json(p):
    b = open(p, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; return json.loads(b[20:20 + n])
g = glb_json(R + 'art/frog.glb'); nodes = g['nodes']
par = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
def local(n):
    if 'matrix' in n: return Matrix([n['matrix'][i::4] for i in range(4)])
    t = Vector(n.get('translation', (0, 0, 0))); r = n.get('rotation', (0, 0, 0, 1)); s = n.get('scale', (1, 1, 1))
    return Matrix.Translation(t) @ Quaternion((r[3], r[0], r[1], r[2])).to_matrix().to_4x4() @ Matrix.Diagonal((*s, 1))
def world(i):
    m = local(nodes[i]); 
    while i in par: i = par[i]; m = local(nodes[i]) @ m
    return m
head_i = next(i for i, n in enumerate(nodes) if n.get('name') == 'Head')
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))  # glTF Y-up -> Blender Z-up
HEAD = C @ world(head_i) @ C.inverted()

# skin material setup: tint (base color lerp 0.6 like FrogOutfit) multiplied onto map
mats = {m.name: m for m in bpy.data.materials}
orig = {}
for m in mats.values():
    nt = m.node_tree; bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    lk = bsdf.inputs['Base Color'].links
    img = lk[0].from_node if lk else None
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.name = 'TINT'
    mix.inputs['Factor'].default_value = 1
    mix.inputs['B'].default_value = (1, 1, 1, 1)
    if img: nt.links.new(img.outputs['Color'], mix.inputs['A'])
    else: mix.inputs['A'].default_value = bsdf.inputs['Base Color'].default_value[:]
    nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    # remember original images
    orig[m.name] = {n.name: n.image for n in nt.nodes if n.type == 'TEX_IMAGE'}

def srgb2lin(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def set_skin(sid):
    tint = TINTS.get(sid)
    for m in mats.values():
        mix = m.node_tree.nodes['TINT']
        if tint:
            t = [srgb2lin(int(tint[i:i + 2], 16) / 255) for i in (1, 3, 5)]
            mix.inputs['B'].default_value = (*[1 + (x - 1) * 0.6 for x in t], 1)  # base white lerp .6
        else: mix.inputs['B'].default_value = (1, 1, 1, 1)
        for n in m.node_tree.nodes:
            if n.type == 'TEX_IMAGE': n.image = orig[m.name][n.name]
    if sid in TEX:
        d = R + f'public/skins/{sid}/'
        L = lambda f, cs: (lambda im: (setattr(im.colorspace_settings, 'name', cs), im)[1])(bpy.data.images.load(d + f, check_existing=True))
        sk = mats['Mat_Frog_Skin'].node_tree; b = next(n for n in sk.nodes if n.type == 'BSDF_PRINCIPLED')
        for n in sk.nodes:
            if n.type != 'TEX_IMAGE': continue
            used = [l.to_node.type for o in n.outputs for l in o.links]
            if 'NORMAL_MAP' in used: n.image = L('normal.jpg', 'Non-Color')
            elif 'SEPARATE_COLOR' in used: n.image = L('rough.jpg', 'Non-Color')
            else: n.image = L('skin.jpg', 'sRGB')
        el = mats['Mat_Frog_Eyelid'].node_tree
        for n in el.nodes:
            if n.type == 'TEX_IMAGE': n.image = L('eyelid.jpg', 'sRGB')

# ---------- hats ----------
bpy.ops.import_scene.gltf(filepath=R + 'art/frog-hat-kit.glb')
hats = {o.name: o for o in bpy.data.objects if o.parent is None and o.name in HATS}
def tree(o): return [o] + [c for ch in o.children for c in tree(ch)]
for h in hats.values():
    h.matrix_world = HEAD
    for o in tree(h): o.hide_render = True
def set_hat(hid):
    for k, h in hats.items():
        for o in tree(h): o.hide_render = k != hid

# ---------- pond ----------
def mat(name, col, rough=0.5, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = rough
    for k, v in kw.items(): b.inputs[k].default_value = v
    return m
dg = bpy.context.evaluated_depsgraph_get()
def wverts(objs):
    out = []
    for o in objs:
        if o.type != 'MESH': continue
        e = o.evaluated_get(dg); me = e.to_mesh(); out += [e.matrix_world @ v.co for v in me.vertices]; e.to_mesh_clear()
    return out
fb = wverts(frog); zmin = min(v.z for v in fb)
print('FROGBOX', [min(v[i] for v in fb) for i in range(3)], [max(v[i] for v in fb) for i in range(3)])
print('HEADPOS', HEAD.translation, [ (h.name, wverts(tree(h))[:1]) for h in list(hats.values())[:2]])
cx = sum(v.x for v in fb) / len(fb); cy = sum(v.y for v in fb) / len(fb)
PAD_Z = zmin
# water
bpy.ops.mesh.primitive_plane_add(size=60, location=(cx, cy, PAD_Z - 0.06))
water = bpy.context.object; water.name = 'Water'
wm = mat('Water', (0.05, 0.22, 0.2), 0.08); nt = wm.node_tree
noise = nt.nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 6
bump = nt.nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.08
nt.links.new(noise.outputs['Fac'], bump.inputs['Height']); nt.links.new(bump.outputs['Normal'], nt.nodes['Principled BSDF'].inputs['Normal'])
water.data.materials.append(wm)
# lily pads
padm = mat('LilyPad', (0.16, 0.42, 0.1), 0.45)
def pad(x, y, r, rot, z=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=0.03, location=(x, y, (PAD_Z - 0.015) if z is None else z))
    p = bpy.context.object; p.rotation_euler.z = rot; p.data.materials.append(padm)
    # notch
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, p.location.z)); cut = bpy.context.object
    cut.scale = (r * 1.1, r * 0.18, 0.2); cut.rotation_euler.z = rot + math.radians(45)
    cut.location = (x + math.cos(rot + math.radians(45)) * r * 0.55, y + math.sin(rot + math.radians(45)) * r * 0.55, p.location.z)
    mod = p.modifiers.new('notch', 'BOOLEAN'); mod.object = cut; mod.operation = 'DIFFERENCE'
    cut.hide_render = True; cut.hide_viewport = True
    return p
pad(cx, cy, 0.85, 0.3)
for x, y, r, a in [(-1.6, 1.8, 0.55, 1.2), (1.9, 2.6, 0.7, 2.5), (2.4, 0.2, 0.45, 4.0), (-2.5, -0.4, 0.5, 5.2), (-0.6, 4.2, 0.8, 0.7), (3.8, 4.8, 0.9, 3.3), (-3.6, 3.6, 0.7, 2.0)]:
    pad(cx + x, cy + y, r, a, PAD_Z - 0.05)
# reeds in the back
reedm = mat('Reed', (0.22, 0.38, 0.12), 0.6)
import random; random.seed(3)
for i in range(40):
    x = cx + random.uniform(-7, 7); y = cy + random.uniform(7, 10); h = random.uniform(1.2, 2.6)
    bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.04, radius2=0.005, depth=h, location=(x, y, PAD_Z + h / 2))
    o = bpy.context.object; o.rotation_euler = (random.uniform(-.15, .15), random.uniform(-.15, .15), 0); o.data.materials.append(reedm)
# world: soft sky
w = bpy.data.worlds.new('Sky'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.72, 0.85, 1)
w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
# sun + fill
bpy.ops.object.light_add(type='SUN', rotation=(math.radians(40), math.radians(-15), math.radians(-30)))
bpy.context.object.data.energy = 3.2; bpy.context.object.data.angle = math.radians(8)
bpy.context.object.data.color = (1, 0.95, 0.85)
bpy.ops.object.light_add(type='AREA', location=(cx - 2, cy - 3, PAD_Z + 3)); a = bpy.context.object
a.data.energy = 150; a.data.size = 4; a.rotation_euler = (math.radians(50), 0, math.radians(-35))

# ---------- camera ----------
# frog faces -Y in Blender (glTF +Z forward); camera front-three-quarter, slightly above, framed to fit tallest hat
bpy.ops.object.camera_add(); cam = bpy.context.object; sc.camera = cam
cam.data.lens = 72
tgt = Vector((cx, cy, PAD_Z + 0.5))
FACE = Vector((0, -1, 0))  # adjusted below if needed
FACE = Vector(json.loads(os.environ.get('FROG_FACE', '[0,-1,0]')))
dirv = (FACE + Vector((FACE.y, -FACE.x, 0)) * 0.35).normalized() * 3.9 + Vector((0, 0, 1.55))
cam.location = tgt + dirv
cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.dof.use_dof = True; cam.data.dof.focus_distance = (tgt - cam.location).length; cam.data.dof.aperture_fstop = 4

sc.render.engine = 'CYCLES'; sc.cycles.samples = 64; sc.cycles.use_denoising = True
try: sc.cycles.device = 'GPU'; bpy.context.preferences.addons['cycles'].preferences.compute_device_type = 'METAL'; bpy.context.preferences.addons['cycles'].preferences.get_devices()
except Exception: pass
sc.render.resolution_x, sc.render.resolution_y = 800, 600
sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 80
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Punchy'

set_skin('classic'); set_hat(None)
bpy.ops.wm.save_as_mainfile(filepath=R + 'art/shop-preview.blend')

def render(path):
    os.makedirs(os.path.dirname(path), exist_ok=True); sc.render.filepath = path; bpy.ops.render.render(write_still=True)
if which in ('hats', 'all'):
    for h in HATS:
        if only and h not in only: continue
        set_skin('classic'); set_hat(h); render(R + f'public/previews/hats/{h}.jpg')
if which in ('skins', 'all'):
    for s in list(TINTS) + TEX:
        if only and s not in only: continue
        set_hat(None); set_skin(s); render(R + f'public/previews/skins/{s}.jpg')
