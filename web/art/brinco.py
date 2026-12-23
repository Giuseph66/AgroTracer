"""Brinco da entrada do site. Uso: blender -b --factory-startup -P brinco.py -- <pasta> <cabeca|placa> [amostras]
Depois: cabeça reduzida a 528 px e placa inteira, as duas em webp em web/src/assets.
Medidas em centésimos de px da tela: placa de 4,40 e cabeça de 1,68."""
import bpy, bmesh, math, sys
out, part, *rest = sys.argv[sys.argv.index('--') + 1:]
samples = int(rest[0]) if rest else 192
pct = int(rest[1]) if len(rest) > 1 else 100
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c] + [1]

def plastic(name, color, rough, sss=0, grain=.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    n = m.node_tree.nodes; b = n['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(color); b.inputs['Roughness'].default_value = rough
    b.inputs['Specular IOR Level'].default_value = .4
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (.06, .035, .008); b.inputs['Subsurface Scale'].default_value = 1
    if grain:
        t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = 55; t.inputs['Detail'].default_value = 3
        g = n.new('ShaderNodeBump'); g.inputs['Strength'].default_value = grain; g.inputs['Distance'].default_value = .01
        co = n.new('ShaderNodeTexCoord'); l = m.node_tree.links
        l.new(co.outputs['Object'], t.inputs['Vector']); l.new(t.outputs['Fac'], g.inputs['Height']); l.new(g.outputs['Normal'], b.inputs['Normal'])
    return m

yellow = plastic('amarelo', 'ffd012', .42, .25, .10) if part == 'cabeca' else plastic('amarelo', 'ffd203', .42)
black = plastic('preto', '1e1f21', .40, 0, .06)

def lathe(profile, mat, steps=256):
    """Peça torneada: perfil (raio, altura) girado em volta do eixo."""
    bm = bmesh.new(); vs = [bm.verts.new((r, 0, z)) for r, z in profile]
    es = [bm.edges.new(p) for p in zip(vs, vs[1:])]
    bmesh.ops.spin(bm, geom=vs + es, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=steps)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh(bm, mat)

def mesh(bm, mat):
    me = bpy.data.meshes.new('m'); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new('o', me); o.data.materials.append(mat); sc.collection.objects.link(o); return o

def arc(cx, cz, r, a, b, n=10):
    return [(cx + r * math.cos(math.radians(a + (b - a) * i / n)), cz + r * math.sin(math.radians(a + (b - a) * i / n))) for i in range(n + 1)]

def slab(points, z, h, bevel, mat):
    """Chapa de contorno livre com borda arredondada."""
    c = bpy.data.curves.new('c', 'CURVE'); c.dimensions = '2D'; c.fill_mode = 'BOTH'
    s = c.splines.new('POLY'); s.points.add(len(points) - 1); s.use_cyclic_u = True
    for p, q in zip(s.points, points): p.co = (*q, 0, 1)
    c.extrude = h / 2 - bevel; c.bevel_depth = bevel; c.bevel_resolution = 8; c.offset = -bevel
    o = bpy.data.objects.new('s', c); o.location.z = z + h / 2; c.materials.append(mat); sc.collection.objects.link(o); return o

def head():
    R, H = .84, .17
    lathe([(0, 0), (R - .05, 0)] + arc(R - .05, .05, .05, -90, 0) + arc(R - .075, H - .075, .075, 0, 82) + [(R - .13, H + .002), (.45, H + .002)]
          + arc(.45, H + .022, .02, -90, -180, 5)[::1] + [(.40, H + .03), (.36, H - .02), (0, H - .02)], yellow)
    # lingueta por onde o plástico entrou no molde
    k = R / 405; P = lambda x, y: ((x - 478) * k, (483 - y) * k)
    a, d = P(100, 490), P(280, 810)
    aa, ad = (math.degrees(math.atan2(p[1], p[0])) % 360 for p in (a, d))
    rim = [(.765 * math.cos(math.radians(t)), .765 * math.sin(math.radians(t))) for t in [aa + (ad - aa) * i / 40 for i in range(41)]]
    slab(rim + [P(462, 702), P(420, 640), P(276, 440), P(272, 384)], H - .03, .052, .014, yellow)
    # pino: flange larga, degrau, anel de cima
    z = H
    lathe([(.30, z), (.405, z)] + arc(.395, z + .035, .022, -40, 80, 8) + [(.372, z + .064)] + arc(.372, z + .084, .02, -90, -180, 6)
          + [(.346, z + .17)] + arc(.326, z + .177, .018, 0, 90, 8) + arc(.300, z + .183, .012, 90, 180, 6) + [(.284, z + .02), (.30, z)], black)
    # raios e cubo em cone
    for ang in (90, 210, 330):
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, verts=bm.verts, vec=(.21, .085, .09)); bmesh.ops.bevel(bm, geom=bm.edges[:], offset=.009, segments=3, affect='EDGES')
        o = mesh(bm, black); [setattr(f, 'use_smooth', False) for f in o.data.polygons]; t = math.radians(ang); o.location = (.21 * math.cos(t), .21 * math.sin(t), z + .13); o.rotation_euler.z = t
    lathe([(0, z)] + [(.172, z), (.176, z + .10)] + arc(.163, z + .113, .013, 0, 50, 5) + [(.080, z + .20)] + arc(.066, z + .20, .012, 30, 90, 4) + [(.060, z + .212), (.054, z + .226), (0, z + .226)], black)

def plate():
    def bez(p0, p1, p2, p3, n=40):
        return [tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d for a, b, c, d in zip(p0, p1, p2, p3)) for t in [i / n for i in range(n + 1)]]
    # x a partir do centro, y para baixo a partir do topo da cabeça
    side = [(.70, .70)] + bez((.70, 1.10), (.78, 1.60), (1.28, 1.72), (1.82, 1.93)) + bez((1.82, 1.93), (2.08, 2.03), (2.2, 2.16), (2.2, 2.44))[1:]
    side += [(2.2, 3.66)] + [(2.2 - .34 + .34 * math.cos(math.radians(a)), 3.66 + .34 * math.sin(math.radians(a))) for a in range(6, 91, 6)]
    pts = [(x, -y) for x, y in side]; pts += [(-x, y) for x, y in pts[::-1]]
    slab(pts, -.12, .12, .045, yellow)

(head if part == 'cabeca' else plate)()

def area(loc, size, power):
    l = bpy.data.lights.new('l', 'AREA'); l.energy = power; l.size = size; o = bpy.data.objects.new('l', l); sc.collection.objects.link(o)
    o.location = loc; from mathutils import Vector; o.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
sun = bpy.data.lights.new('s', 'SUN'); sun.energy = 2.55; sun.angle = math.radians(28); so = bpy.data.objects.new('s', sun); sc.collection.objects.link(so)
so.rotation_euler = (math.radians(-38), math.radians(-34), 0)
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (1, .98, .94, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .42
if part == 'cabeca': area((-3, 4, 4), 1.6, 70)

cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co
if part == 'cabeca':
    # vista de leve por baixo: o pino sobe na imagem e mostra a lateral
    tx, ty = math.radians(-9), math.radians(2.5); from mathutils import Euler, Vector
    e = Euler((-tx, ty, 0)); co.rotation_euler = e; co.location = e.to_matrix() @ Vector((0, 0, 8)) + Vector((0, 0, .1)); cam.ortho_scale = 1.76; size = (1056, 1056)
else:
    co.location = (0, -2, 8); cam.ortho_scale = 4.4; size = (1320, 1200)
r = sc.render; r.engine = 'CYCLES'; sc.cycles.samples = samples; sc.cycles.use_denoising = True; sc.cycles.device = 'CPU'
r.threads_mode = 'FIXED'; r.threads = 8
r.resolution_x, r.resolution_y = size; r.resolution_percentage = pct; r.film_transparent = True
sc.view_settings.view_transform = 'Standard'; r.image_settings.file_format = 'PNG'; r.image_settings.color_mode = 'RGBA'
r.filepath = f'{out}/{part}.png'; bpy.ops.render.render(write_still=True)
