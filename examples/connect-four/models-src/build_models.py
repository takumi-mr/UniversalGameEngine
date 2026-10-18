"""四目並べの 3D モデル（盤と石）を作って glb に書き出す Blender のスクリプト。

    blender -b --factory-startup -P models-src/build_models.py

src/assets/models/board.glb と disc.glb を作り直す（このファイルの隣の ../src/assets/models/ に書く）。
寸法は src/three/ConnectFour3D.ts の座標と合わせてある: マスの間隔 1、盤の中心が原点、足の底が y = -4.15。
石の色は画面で席ごとに付けるので、石は白で書き出す。
"""

import math
import os

import bmesh
import bpy
from mathutils import Matrix

COLS, ROWS, PITCH = 7, 6, 1.0
HOLE_R = 0.43
PANEL_W, PANEL_H, PANEL_D = COLS * PITCH + 0.5, ROWS * PITCH + 0.5, 0.5
DISC_R, DISC_T = 0.4, 0.26
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "assets", "models")


def fresh_scene():
    scene = bpy.data.scenes.new("ConnectFourModels")
    bpy.context.window.scene = scene
    return scene


def plastic(name, rgb, rough):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    return mat


def box(scene, name, size, loc, mat, bevel):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect="EDGES", profile=0.5)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    scene.collection.objects.link(ob)
    return ob


def build_board(scene):
    frame = plastic("C4Frame", (0.05, 0.22, 0.75), 0.35)
    stand = plastic("C4Stand", (0.03, 0.13, 0.5), 0.45)
    panel = box(scene, "Panel", (PANEL_W, PANEL_D, PANEL_H), (0, 0, 0), frame, 0.05)

    # 42 個の穴を Boolean で開ける（外側の角は穴を開ける前に丸めておく。穴の縁まで丸めると重くなる）
    hm = bpy.data.meshes.new("Holes")
    bm = bmesh.new()
    for c in range(COLS):
        for r in range(ROWS):
            x = (c - (COLS - 1) / 2) * PITCH
            z = (r - (ROWS - 1) / 2) * PITCH
            bmesh.ops.create_cone(
                bm, cap_ends=True, segments=28, radius1=HOLE_R, radius2=HOLE_R, depth=PANEL_D * 3,
                matrix=Matrix.Translation((x, 0, z)) @ Matrix.Rotation(math.radians(90), 4, "X"),
            )
    bm.to_mesh(hm)
    bm.free()
    holes = bpy.data.objects.new("Holes", hm)
    scene.collection.objects.link(holes)
    mod = panel.modifiers.new("holes", "BOOLEAN")
    mod.object = holes
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    bpy.context.view_layer.objects.active = panel
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(holes, do_unlink=True)

    # 左右の柱と足（足の底が柱の底と同じ高さ）
    post_h = PANEL_H + 0.9
    bottom = -PANEL_H / 2 - 0.9
    parts = [panel]
    for side in (-1, 1):
        x = side * (PANEL_W / 2 + 0.15)
        parts.append(box(scene, f"Post{side}", (0.3, 0.6, post_h), (x, 0, bottom + post_h / 2), stand, 0.05))
        parts.append(box(scene, f"Foot{side}", (0.5, 2.4, 0.25), (x, 0, bottom + 0.125), stand, 0.05))
    return parts


def build_disc(scene):
    me = bpy.data.meshes.new("Disc")
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=48, radius1=DISC_R, radius2=DISC_R, depth=DISC_T,
        matrix=Matrix.Rotation(math.radians(90), 4, "X"),
    )
    # 両面に浅い溝（リング）を付ける
    for cap in [f for f in bm.faces if abs(f.normal.y) > 0.99]:
        bmesh.ops.inset_region(bm, faces=[cap], thickness=0.05, depth=0)
        bmesh.ops.inset_region(bm, faces=[cap], thickness=0.03, depth=-0.03)
        bmesh.ops.inset_region(bm, faces=[cap], thickness=0.03, depth=0.03)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(plastic("C4Disc", (0.9, 0.9, 0.9), 0.3))
    disc = bpy.data.objects.new("Disc", me)
    scene.collection.objects.link(disc)
    bevel = disc.modifiers.new("bevel", "BEVEL")
    bevel.width = 0.03
    bevel.segments = 3
    bevel.limit_method = "ANGLE"
    for ob in scene.objects:
        ob.select_set(ob is disc)
    bpy.context.view_layer.objects.active = disc
    bpy.ops.object.shade_auto_smooth(angle=0.6)
    return disc


def export(scene, objects, filename):
    for ob in scene.objects:
        ob.select_set(ob in objects)
    bpy.context.view_layer.objects.active = objects[0]
    path = os.path.join(OUT, filename)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, use_active_scene=True,
        export_apply=True, export_yup=True, export_cameras=False, export_lights=False,
        export_texcoords=False,
    )
    print(f"{filename}: {os.path.getsize(path)} bytes")


os.makedirs(OUT, exist_ok=True)
scene = fresh_scene()
board = build_board(scene)
disc = build_disc(scene)
export(scene, board, "board.glb")
export(scene, [disc], "disc.glb")
