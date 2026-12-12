"""Create three ordinary perspective views from the company's read-only FS62 template."""
import json
import math
import os
import re
import sys
from collections import Counter
from pathlib import Path
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

job = Path(sys.argv[sys.argv.index('--')+1])
c = json.loads((job/'config.json').read_text(encoding='utf-8'))
s = bpy.context.scene
width,depth,seats = int(c['width']),int(c['depth']),c['stations']
left,right = c['wings'] in ('both','left'), c['wings'] in ('both','right')
wings = int(left)+int(right)
rear = c.get('rearPanels') or width-1
module = .992
start = (width-rear*module-.062*wings)/2 + .062*left
end = start+rear*module
old_start = (6 - 5*module)/2
rear_dy = depth-3
dx_left,dx_right = start-old_start,end-(old_start+5*module)
desk_count = math.ceil(seats/3)
span = min(width-.55,4.496)
new_centre = [width/2] if desk_count==1 else [width/2-(span-1.556)/2,width/2+(span-1.556)/2]
allcols = {group.name[:2]:group for group in s.collection.children}

def shift(o,x=0,y=0):
    o.location += Vector((x,y,0))

def sku_count():
    return Counter(o.get('料号') for o in s.objects if o.get('料号') and not o.hide_render)

def visible(o):
    while o is not None:
        if o.hide_render:
            return False
        o = o.parent
    return True

floor = next(o for o in allcols['01'].objects if o.type=='MESH')
floor.scale.x *= width/6
floor.scale.y *= depth/3
floor.location.x=width/2
floor.location.y=depth/2
if c['carpet']!='gray':
    ramp=next(n.color_ramp for n in floor.data.materials[0].node_tree.nodes if n.type=='VALTORGB')
    palette={'sand':[(.14,.095,.054),(.27,.207,.139),(.44,.354,.24)],
             'charcoal':[(.006,.008,.01),(.017,.021,.023),(.043,.049,.052)]}
    for element,col in zip(ramp.elements,palette[c['carpet']]):
        element.color=(*col,1)

for key in ('02','03','08'):
    for o in allcols[key].objects:
        side = o.name[0]
        if side in ('左','右'):
            keep,offset = (left,dx_left) if side=='左' else (right,dx_right)
            o.hide_render=not keep
            shift(o,offset,rear_dy)
        else:
            # Back-wall frames are numbered 01..05; each seam belongs to its left frame.
            index = int(re.search(r'\d+',o.name).group())
            o.hide_render=index>(rear-1 if o.get('料号')=='FS62-AC0001' else rear)
            shift(o,dx_left,rear_dy)

PALETTES = {'sound':('354c70','273e54','a5d7d5','f3f6f6','cadbdc'),
            'warm':('9e5345','765247','f4c297','fff6df','e9d6c3'),
            'mono':('34373b','35393b','d8e3a8','fbfbf3','bfc5bd')}
wall,case,accent,ivory,muted=PALETTES[c['style']]
def rgba(hexcode):
    rgb=[int(hexcode[i:i+2],16)/255 for i in (0,2,4)]
    return (*(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in rgb),1)
def color_material(material,hexcode):
    col=rgba(hexcode)
    material.diffuse_color=col
    shader=next(n for n in material.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value=col
    if shader.inputs['Emission Strength'].default_value:
        shader.inputs['Emission Color'].default_value=col
def mat(name,col):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    color_material(m,col)
    return m

if c['style']!='sound':
    for m in bpy.data.materials:
        if m.name.startswith('设备柜 ·'): color_material(m,case)
        elif m.name.startswith('品牌线条'): color_material(m,accent)

def move_fixture(o):
    tag=o.name
    if tag.startswith(('01   LISTEN','02   COMPARE')):
        index=0 if tag.startswith('01') else 1
        if index>=desk_count: o.hide_render=True
        else: shift(o,new_centre[index]-(1.53,4.47)[index])
    elif tag.startswith(('试听位','吊牌')):
        num=int(re.search(r'\d+',tag).group())
        if num>seats:
            o.hide_render=True
            return
        index,slot=divmod(num-1,3)
        count=min(3,seats-index*3)
        old_x=(1.53,4.47)[index]+(slot-1)*.48
        new_x=new_centre[index]+(slot-(count-1)/2)*.48
        if not o.parent:
            shift(o,new_x-old_x)
    elif tag.startswith(('咨询台','主推样品')) and not o.parent:
        shift(o,width/2-3,rear_dy)

for key in ('05','06'):
    for obj in allcols[key].objects:
        move_fixture(obj)
# Show the back of unprinted fabric through the physical frame on single-sided wings.
def blank_reverse(material):
    tree=material.node_tree
    out=next(n for n in tree.nodes if n.type=='OUTPUT_MATERIAL')
    face=out.inputs['Surface'].links[0].from_socket
    geom=tree.nodes.new('ShaderNodeNewGeometry')
    back=tree.nodes.new('ShaderNodeBsdfPrincipled')
    back.inputs['Base Color'].default_value=rgba('c8ced0')
    back.inputs['Roughness'].default_value=.85
    mix=tree.nodes.new('ShaderNodeMixShader')
    tree.links.new(geom.outputs['Backfacing'],mix.inputs[0])
    tree.links.new(face,mix.inputs[1])
    tree.links.new(back.outputs[0],mix.inputs[2])
    tree.links.new(mix.outputs[0],out.inputs['Surface'])

custom = c['brand']!='SOUND LAB.' or c['style']!='sound'
if custom:
    art=bpy.data.collections.new('Artwork')
    s.collection.children.link(art)
    inks={k:mat('Art '+k,v) for k,v in [('panel',wall),('ink',ivory),('accent',accent),('minor',muted)]}
    fontfile=Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'/'Dengb.ttf'
    facefont=bpy.data.fonts.load(str(fontfile)) if fontfile.is_file() else None
    def draw_art(o,index):
        verts=[o.matrix_world @ v.co for v in o.data.vertices]
        origin,u,v=verts[0],verts[1]-verts[0],verts[3]-verts[0]
        w,h=u.length,v.length
        u.normalize(); v.normalize()
        n=u.cross(v).normalized()
        rot=Matrix((u,v,n)).transposed().to_quaternion()
        def pos(x,y,offset): return origin+u*x+v*y+n*offset
        def label(body,x,y,size,ink,maxw):
            curve=bpy.data.curves.new(body,'FONT')
            curve.body=body
            curve.size=size
            if facefont: curve.font=facefont
            obj=bpy.data.objects.new('Print · '+body,curve)
            art.objects.link(obj)
            obj.rotation_mode='QUATERNION'
            obj.rotation_quaternion=rot
            obj.location=pos(x,y,.0015)
            curve.materials.append(inks[ink])
            bpy.context.view_layer.update()
            length=max(p[0] for p in obj.bound_box)-min(p[0] for p in obj.bound_box)
            if length>maxw: obj.scale *= maxw/length
        def lines(name,paths,radius,ink):
            curve=bpy.data.curves.new(name,'CURVE')
            curve.dimensions='3D'
            curve.bevel_depth=radius
            curve.bevel_resolution=1
            for points in paths:
                line=curve.splines.new('POLY')
                line.points.add(len(points)-1)
                for handle,xy in zip(line.points,points): handle.co=(*pos(*xy,.001),1)
            obj=bpy.data.objects.new(name,curve)
            art.objects.link(obj)
            curve.materials.append(inks[ink])
        o.data.materials[0]=inks['panel'].copy()
        if index==1:
            label('PERSONAL AUDIO   /   LISTENING STUDIO',w*.041,h*.875,.072,'accent',w*.73)
            words=c['brand'].split()
            cut=max(1,len(words)//2)
            chunks=[' '.join(words[:cut]),' '.join(words[cut:])] if len(words)>1 else words
            for i,word in enumerate(chunks): label(word,w*.039,h*(.625-.20*i),.56,'ink',w*.47)
            label('Give sound your full attention.',w*.043,h*.28,.075,'minor',w*.47)
            cx,cy=w*.785,h*.53
            rad=min(w*.171,h*.40)
            paths=[[(cx+rad*j/8*math.cos(t*math.tau/100),cy+rad*j/8*math.sin(t*math.tau/100)) for t in range(101)] for j in range(1,9)]
            lines('Frequency rings',paths,.0022,'accent')
            wave=[(w*(.52+.475*i/159),cy+math.sin(i*.28)*math.exp(-((i-87)/43)**2)*h*.083) for i in range(160)]
            lines('Wave', [wave], .006,'accent')
        else:
            label(c['brand'],w*.06,h*.88,.072,'accent',w*.87)
            label('LISTEN' if index in (2,4) else 'COMPARE',w*.06,h*.72,.15,'ink',w*.87)
            paths=[]
            for i in range(21):
                x=w*(.10+.038*i)
                extent=(.02+.16*math.exp(-((i-10)/5)**2))*h
                paths.append([(x,h*.47-extent),(x,h*.47+extent)])
            lines('Meter',paths,.0045,'accent')

for o in allcols['04'].objects:
    index=int(re.search(r'MCZ-02-(\d+)',o.name).group(1))
    if index==1:
        for vertex in o.data.vertices:
            vertex.co.x=start+(vertex.co.x-old_start)*rear/5
        shift(o,0,rear_dy)
        o['画面尺寸_mm']=[rear*992,2480]
    else:
        is_left=index in (2,4)
        o.hide_render=not (left if is_left else right) or (index>3 and not c['outer'])
        shift(o,dx_left if is_left else dx_right,rear_dy)
    if not o.hide_render:
        bpy.context.view_layer.update()
        if custom: draw_art(o,index)
        if index in (2,3) and not c['outer']: blank_reverse(o.data.materials[0])

bpy.context.view_layer.update()
assert sku_count()=={
    k:v for k,v in {'FS62-992x2480':rear+wings,'W3094':wings,'FS62-AC0031':wings*2,
                    'FS62-AC0001':(rear-1)*3,'FS62-AC0027':6*wings,'W3092':wings,
                    'MCZ-02':1+wings*(2 if c['outer'] else 1)}.items() if v
},sku_count()
assert sum(o.type=='EMPTY' and visible(o) for o in allcols['06'].objects)==seats+1
points=[]
for key in ('01','02','03','04','05','06','08'):
    for o in allcols[key].objects:
        if o.type in ('MESH','FONT','CURVE') and visible(o):
            points.extend(o.matrix_world@Vector(p) for p in o.bound_box)
bounds=[(min(v[i] for v in points),max(v[i] for v in points)) for i in range(3)]
assert all(abs(low)<.0001 and abs(high-goal)<.0001 for (low,high),goal in zip(bounds,(width,depth,2.495))),bounds
for obj in s.objects:
    if obj.type=='LIGHT': shift(obj,width/2-3, rear_dy*.6)
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGB'
s.render.resolution_percentage=100
s.cycles.samples=36
s.cycles.use_denoising=True
try:
    prefs=bpy.context.preferences.addons['cycles'].preferences
    for backend in ('OPTIX','CUDA','HIP','METAL','ONEAPI'):
        try:
            prefs.compute_device_type=backend
            prefs.refresh_devices()
        except (RuntimeError,TypeError): continue
        devices=[d for d in prefs.devices if d.type==backend]
        if devices:
            for dev in prefs.devices: dev.use=dev.type==backend
            s.cycles.device='GPU'
            break
except (AttributeError,RuntimeError): pass
# Only outside silhouette corners affect the framing; use the hull of physical objects.
from mathutils.geometry import convex_hull_2d
silhouette=[]
for z in [0,2.495]:
    rows=[p for p in points if abs(p.z-z)<.0001]
    ix=convex_hull_2d([Vector((p.x,p.y)) for p in rows])
    silhouette.extend(rows[i] for i in ix)
def make_view(name,bearing,fov,pitch):
    s.render.resolution_x,s.render.resolution_y=(1400,1400) if name=='right' else (1600,900)
    cam=next(obj for obj in allcols['07'].objects if obj.name.startswith({'front':'01','left':'02','right':'03'}[name]))
    cam.data.shift_x=cam.data.shift_y=0
    cam.data.lens=18/math.tan(math.radians(fov)/2)
    angle=math.radians(bearing)
    target=Vector((width/2,depth/2-.02,{'front':1.245,'left':1.14,'right':1.0}[name]))
    def fit(distance):
        cam.location=target+Vector((math.sin(angle)*distance,-math.cos(angle)*distance,0))
        cam.location.z=target.z+distance*math.tan(math.radians(pitch)) if pitch else (1.05 if name=='left' else 1.245)
        cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
        bpy.context.view_layer.update()
        xy=[world_to_camera_view(s,cam,p) for p in silhouette]
        return min(p.x for p in xy),max(p.x for p in xy),min(p.y for p in xy),max(p.y for p in xy)
    low,high=3.,25.
    for _ in range(18):
        d=(low+high)/2
        x0,x1,y0,y1=fit(d)
        if x1-x0>.865 or y1-y0>.82: low=d
        else: high=d
    x0,x1,y0,y1=fit(high)
    cam.data.shift_x=(x0+x1)/2-.5
    cam.data.shift_y=((y0+y1)/2-.50)*s.render.resolution_y/s.render.resolution_x
    s.camera=cam
    s.render.filepath=str(job/(name+'.png'))
    bpy.ops.render.render(write_still=True)

print('FS62',dict(sku_count()),bounds,flush=True)
for values in [('front',0,39,0),('left',-45,30,0),('right',43,40,43)]: make_view(*values)

