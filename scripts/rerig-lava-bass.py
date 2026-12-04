# Re-rig the Hell Bone Fish jaw (Blender, background):
#   Blender -b --python scripts/rerig-lava-bass.py -- <in.glb> <out.glb> -36
# Folds the lower jaw (was mostly on the pectoral-fin bone Bone_007) onto Bone_020 with a soft
# hinge blend, merges the jaw-chain strays, moves Bone_020's head to the hinge, rotates the jaw
# shut by the given degrees about X and applies that as the rest pose (mouth starts closed).
import bpy, sys, math
from mathutils import Vector, Matrix
args=sys.argv[sys.argv.index('--')+1:]
src, out, ANG = args[0], args[1], float(args[2])
HY, HZ = -0.80, 0.48          # jaw hinge (Blender: -Y is forward, Z up)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
arm=[o for o in bpy.data.objects if o.type=='ARMATURE'][0]
mesh=max([o for o in bpy.data.objects if o.type=='MESH'], key=lambda o:len(o.data.vertices))
mw=mesh.matrix_world
VG=mesh.vertex_groups
def grp(n): return VG.get(n) or VG.new(name=n)
low=grp('Bone_020'); up=grp('Bone_018')
idx={g.index:g for g in VG}
def split_z(y):
    # mouth line: flat through the open gap, dipping toward the hinge
    if y < -0.95: return 0.53
    t=(y+0.95)/0.33; return 0.53 - 0.08*min(max(t,0),1)
def smooth(a,b,x):
    t=min(max((x-a)/(b-a),0),1); return t*t*(3-2*t)
merge_low={'Bone_019','Bone_021','Bone_022','Bone_023'}
merge_up={'Bone_017'}
n_low=0
for v in mesh.data.vertices:
    co=mw@v.co; y,z=co.y,co.z
    # lower-jaw membership: forward of the hinge, below the mouth line
    w = (1-smooth(-0.80,-0.62,y)) * (1-smooth(split_z(y)-0.04, split_z(y)+0.04, z))
    if abs(co.x) > 0.45: w = 0
    # fold stray jaw-chain bones into their jaw
    gs={idx[g.group].name:g.weight for g in v.groups}
    for n in list(gs):
        if n in merge_low: low.add([v.index], gs.pop(n), 'ADD'); idx_n=VG[n]; idx_n.remove([v.index])
        elif n in merge_up: up.add([v.index], gs.pop(n), 'ADD'); VG[n].remove([v.index])
    if w <= 0.001: continue
    n_low+=1
    gs={idx[g.group].name:g.weight for g in v.groups}
    tot=sum(gs.values()) or 1
    for n,wt in gs.items():
        if n=='Bone_020': continue
        VG[n].add([v.index], wt/tot*(1-w), 'REPLACE')
    low.add([v.index], w + gs.get('Bone_020',0)/tot*(1-w), 'REPLACE')
# hinge: move Bone_020's head to the jaw joint
bpy.context.view_layer.objects.active=arm
bpy.ops.object.mode_set(mode='EDIT')
ai=arm.matrix_world.inverted()
eb=arm.data.edit_bones['Bone_020']
eb.use_connect=False
eb.head = ai @ Vector((eb.head.x if False else (arm.matrix_world@eb.head).x, HY, HZ))
bpy.ops.object.mode_set(mode='POSE')
# close: rotate the lower jaw up about the hinge (about world X)
pb=arm.pose.bones['Bone_020']
h=Vector(((arm.matrix_world@pb.head).x, HY, HZ))
R=Matrix.Translation(h) @ Matrix.Rotation(math.radians(ANG),4,'X') @ Matrix.Translation(-h)
pb.matrix = ai @ R @ arm.matrix_world @ pb.matrix
bpy.context.view_layer.update()
bpy.ops.object.mode_set(mode='OBJECT')
# bake the closed pose into the mesh and make it the rest pose
bpy.context.view_layer.objects.active=mesh
mod=[m for m in mesh.modifiers if m.type=='ARMATURE'][0]
modname=mod.name
bpy.ops.object.modifier_apply(modifier=modname)
bpy.context.view_layer.objects.active=arm
bpy.ops.object.mode_set(mode='POSE')
bpy.ops.pose.select_all(action='SELECT')
bpy.ops.pose.armature_apply(selected=False)
bpy.ops.object.mode_set(mode='OBJECT')
m=mesh.modifiers.new('Armature','ARMATURE'); m.object=arm
for o in bpy.data.objects: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_skins=True, export_animations=False, export_yup=True, export_apply=False)
print('DONE low verts', n_low)
