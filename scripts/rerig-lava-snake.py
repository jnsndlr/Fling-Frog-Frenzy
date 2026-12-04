"""Rebuild the Hell Bone Snake skin. Run Blender -b --python this_script -- input.glb output.glb."""
import bisect
import sys

import bpy
from mathutils import Quaternion, Vector

source, destination = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)
armature, = [o for o in bpy.context.scene.objects if o.type == 'ARMATURE']
mesh, = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.find_armature() == armature]
mesh.vertex_groups.clear()

# Measured along the vertebral column, clear of the projecting ribs and dorsal spines.
# Coordinates are (forward, height) in the Y-up source GLB. Blender forward is -Y.
spine = [
    (-6.50, .59), (-5.85, .37), (-5.20, .38), (-4.55, .40), (-3.90, .39),
    (-3.25, .38), (-2.60, .40), (-1.95, .56), (-1.30, .62), (-.65, .56),
    (0, .42), (.65, .43), (1.30, .57), (1.95, .63), (2.60, .63),
    (3.25, .48), (3.90, .42), (4.55, .56), (5.20, .96),
]
names = [f'Spine_{i:02d}' for i in range(len(spine) - 1)] + ['Skull']
hinge = (5.50, .91)
upper_lip, lower_lip = (6.44, 1.23), (6.26, .33)
arm_inv = armature.matrix_world.inverted()
bpy.context.view_layer.objects.active = armature
bpy.ops.object.mode_set(mode='EDIT')
bones = armature.data.edit_bones
for bone in list(bones):
    bones.remove(bone)


def bone_at(name, start, end, parent=None, connected=False):
    bone = bones.new(name)
    bone.head = arm_inv @ Vector((0, -start[0], start[1]))
    bone.tail = arm_inv @ Vector((0, -end[0], end[1]))
    bone.parent = parent
    bone.use_connect = connected
    return bone


parent = None
for name, start, end in zip(names, spine, spine[1:] + [upper_lip]):
    parent = bone_at(name, start, end, parent, parent is not None)
jaw = bone_at('Mandible', hinge, lower_lip, parent)
# Markers at the lips give the game a contact point in every pose.
bone_at('UpperLip', upper_lip, (6.49, 1.23), parent, True)
bone_at('LowerLip', lower_lip, (6.31, .33), jaw, True)
bpy.ops.object.mode_set(mode='OBJECT')

groups = [mesh.vertex_groups.new(name=name) for name in names]
jaw_group = mesh.vertex_groups.new(name='Mandible')
# Blend adjacent segments about their shared joint, keeping each segment's middle rigid.
centres = [(a[0] + b[0]) / 2 for a, b in zip(spine, spine[1:])] + [spine[-1][0] + .25]


def smooth(t):
    t = max(0, min(1, t))
    return t * t * (3 - 2 * t)


for vertex in mesh.data.vertices:
    p = mesh.matrix_world @ vertex.co
    forward, height = -p.y, p.z
    # Follow the gap between the jaws. At the snout the split passes between the upper
    # fangs and lower teeth. A short blend behind the hinge keeps the cheek attached.
    split = 1.06 - .39 * max(0, min(1, (forward - 5.65) / .65))
    mandible = smooth((forward - 5.28) / .30) * smooth((split + .045 - height) / .09)
    if mandible:
        jaw_group.add([vertex.index], mandible, 'REPLACE')
    i = max(0, min(len(centres) - 2, bisect.bisect_right(centres, forward) - 1))
    t = smooth((forward - centres[i]) / (centres[i + 1] - centres[i]))
    for group, weight in ((groups[i], 1 - t), (groups[i + 1], t)):
        if weight and mandible < 1:
            group.add([vertex.index], weight * (1 - mandible), 'REPLACE')

# A one-second bite at 60 fps. Pitching the last neck joint carries both jaws together.
# The mandible opens relative to it and closes over the last four frames before contact.
scene = bpy.context.scene
scene.render.fps = 60
scene.frame_start, scene.frame_end = 0, 60
keys = [
    # frame, neck pitch, jaw pitch (radians about the model's right axis)
    (0,   0.00, -.86),
    (7,   -.03, -.88),
    (18,  -.16, -.12),
    (24,  -.14,  .08),
    (28,  -.06,  .08),
    (30,   .05, -.36),
    (32,   .16, -1.00),
    (37,   .09, -1.00),
    (46,   .06, -1.00),
    (60,   .00, -.86),
]
for i, name in enumerate(('Spine_17', 'Mandible'), start=1):
    pose = armature.pose.bones[name]
    rest = armature.matrix_world @ pose.bone.matrix_local
    axis = rest.to_quaternion().inverted() @ Vector((1, 0, 0))
    for key in keys:
        pose.rotation_quaternion = Quaternion(axis, key[i])
        pose.keyframe_insert(data_path='rotation_quaternion', frame=key[0])
armature.animation_data.action.name = 'Bite'
scene.frame_set(0)

bpy.ops.object.select_all(action='DESELECT')
for obj in (armature, mesh):
    obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=destination, use_selection=True, export_format='GLB',
                          export_animations=True, export_force_sampling=False,
                          export_rest_position_armature=True)
