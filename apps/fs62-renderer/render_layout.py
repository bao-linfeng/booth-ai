"""Render the walls, columns and fixtures confirmed in the FS62 layout editor."""
import json
import math
import sys
from urllib.request import urlopen
from collections import Counter
from itertools import product
from pathlib import Path
import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
from fixture_catalog import ASSET_COLLECTION, configure_fixture_models
from layout_model import (
    TOP_CAP, BOTTOM_CAP, HAS_TOP_CAP, HAS_BOTTOM_CAP, MIDDLE_THRESHOLD, COLUMN_SIZE, DECK, DOOR_HEIGHTS, FINISHES, UNIT,
    check_wall_stock, column_artwork_extensions, layer_sizes, panel_spans, plan_frame, portal_mount_seats,
    portal_sections, thick_wall_posts, wall_body_height, wall_end_sections, wall_plan_length, wall_post_inset,
)

job = Path(sys.argv[-1])
config = json.loads((job / 'config.json').read_text(encoding='utf-8'))
layout = config['layout']
check_wall_stock(layout)
structure = config.get('structure',False)
artwork = config.get('artwork')
preview_faces = config.get('preview_faces',{})
column_prints = column_artwork_extensions(layout)
surface_options = layout.get('surfaceOptions',{})
deleted_faces = {key for key,setting in surface_options.items() if setting.get('deleted')}
renderer_assets = config.get('renderer_assets', {})
fixture_models_config = config.get('fixture_models', {})
blend_assets = config.get('blend_assets', {})
if isinstance(fixture_models_config, list):
    fixture_models_config = {
        item['modelId']: {
            'id': item['modelId'],
            'kind': item.get('kind', 'other'),
            'name': item.get('name', item['modelId']),
            'width': item['width'],
            'depth': item['depth'],
            'height': item.get('height', 1000),
            'path': blend_assets[item['modelId']]['path'],
        }
        for item in fixture_models_config
        if item.get('modelId') in blend_assets
    }
elif isinstance(fixture_models_config, dict):
    fixture_models_config = {
        mid: {**item, 'height': item.get('height', blend_assets.get(mid, {}).get('height', 1000))}
        for mid, item in fixture_models_config.items()
    }
configure_fixture_models(fixture_models_config)
carpet = bpy.data.materials['展位地毯 · 灰色短绒植绒']
carpet.use_fake_user = True
scene = bpy.context.scene
for obj in list(scene.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
for child in list(scene.collection.children):
    scene.collection.children.unlink(child)
width = layout['width'] / 1000
depth = layout['depth'] / 1000
height = layout['wallHeight'] / 1000
deck = DECK / 1000
unit = UNIT / 1000
up = Vector((0, 0, 1))

library = Path(renderer_assets['parts-library'])
codes = {'FS62-496x496','FS62-496x992','FS62-992x992','FS62-992x2480','FS62-AC0001'}
codes.update(wall['doorSku'] for wall in layout['walls'] if wall.get('doorSku'))
columns=[*layout.get('columns',[]),*(post for wall in layout['walls'] for post in thick_wall_posts(wall,layout['height']))]
column_code,cap_code,column_screw_code='W3094','FS62-AC0031','FS62-AC0027'
if columns:
    codes.update((column_code,cap_code,column_screw_code))
joint_parts={joint['part'] for joint in layout['connections']
             if joint['angle']==90 and joint['part'] and joint['part']!=column_screw_code}
if joint_parts:
    codes.update(joint_parts|{'FS62-AC0002'})
end_stock = {wall['id']:wall_end_sections(wall['thickness'],wall_body_height(wall,layout['height']))
             for wall in layout['walls']}
if any(end_stock[wall['id']] and not wall_post_inset(wall) for wall in layout['walls']):
    codes.update(('FS62-AC0015','FS62-AC0002'))
codes.update(code for sections in end_stock.values() for code,_,_ in sections)
for wall in layout['walls']:
    for arch in wall['arches']:
        span=arch['span']
        codes.add(f'FS62-4Y992×{span}')
        for length in (arch['reach']-UNIT,wall_body_height(wall,layout['height'])-UNIT):
            codes.update(code for code,_,_ in portal_sections(span,length))
        if portal_mount_seats(wall,arch):
            codes.update(('FS62-AC0015','FS62-AC0002'))
with bpy.data.libraries.load(str(library),assets_only=True) as (source, imported):
    imported.collections=sorted(codes.intersection(source.collections))
assets = {col.name:col.objects[0].data for col in imported.collections}


def import_stock(code):
    source=renderer_assets.get('stl:'+code.replace('×', 'x'))
    path=job/(code+'.STL')
    if source and source.startswith(('http://','https://')):
        with urlopen(source,timeout=60) as response:
            path.write_bytes(response.read())
    elif source:
        path=Path(source)
    if not path.is_file():
        raise ValueError(f'缺少 FS62 实体零件 {code}')
    if not code.removeprefix('FS62-')[0].isdigit():
        raise ValueError(f'{code} 需使用产品库中已校准的安装方向')
    bpy.ops.wm.stl_import(filepath=str(path),global_scale=.001,forward_axis='Y',up_axis='Z')
    obj=bpy.context.object
    mesh=obj.data
    mesh.transform(obj.matrix_world)
    bpy.data.objects.remove(obj,do_unlink=True)
    vertices=np.array([tuple(v.co) for v in mesh.vertices])
    lo,hi=vertices.min(axis=0),vertices.max(axis=0)
    if code in DOOR_HEIGHTS:
        # Fit the outside frame to the wall footprint. Handles and open leaves extend beyond it.
        edge=vertices[np.abs(vertices[:,0]-hi[0])<.00005]
        y0,y1=edge[:,1].min(),edge[:,1].max()
        if not np.allclose((hi[0]-lo[0],y1-y0),(.992,.062),atol=.0001):
            raise ValueError(f'门框尺寸与料号不符 {code}')
        mesh.transform(Matrix.Translation(Vector((-lo[0],-y0,-lo[2]))))
    elif code.startswith('FS62-4Y992×'):
        expected=int(code.split('×')[1])/1000
        if abs(hi[1]-lo[1]-expected)>.0001:
            raise ValueError(f'弧形框带宽与料号不符 {code}')
        mesh.transform(Matrix.Translation(Vector(-(lo+hi)/2)))
    else:
        width,length=(int(part)/1000 for part in code.removeprefix('FS62-').split('x'))
        # SolidWorks straight-frame exports use local X for stock thickness.
        y_is_width=abs(hi[1]-lo[1]-width)<.0001
        if y_is_width:
            rotation=Matrix(((0,-1,0),(1,0,0),(0,0,1)))
        else:
            rotation=Matrix(((0,0,1),(1,0,0),(0,1,0)))
        normalized=vertices@np.array(rotation).T
        extent=np.ptp(normalized,axis=0)
        if not np.allclose(extent,(width,.062,length),atol=.0001):
            raise ValueError(f'直框尺寸与料号不符 {code}')
        mesh.transform(Matrix.Translation(Vector(-normalized.min(axis=0)))@rotation.to_4x4())
    mesh.name=code
    return mesh


for code in sorted(codes-assets.keys()):
    assets[code]=import_stock(code)

def collection(name):
    result = bpy.data.collections.new(name)
    scene.collection.children.link(result)
    return result

model = collection('FS62 带孔实体直框')
hardware = collection('直墙组合件')
surfaces = collection('画面与地毯')
studio = collection('摄影机和棚拍')
render_points = []

def principled_shader(material):
    # Blender translates node names according to the user's language.
    return next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')


def material(name, color, metallic=0, roughness=.55):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    def linear(channel):
        value = int(channel,16)/255
        return value/12.92 if value <= .04045 else ((value+.055)/1.055)**2.4
    rgba = tuple(linear(color[i:i+2]) for i in (0,2,4))+(1,)
    shader = principled_shader(result)
    shader.inputs['Base Color'].default_value = rgba
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Roughness'].default_value = roughness
    return result

aluminum=material('FS62 · 阳极氧化铝','B4C2D0',.66,.32)
bolts=material('FS62 · 紧固件','516373',.64,.36)
if structure:
    aluminum=material('FS62 · 框架','A2ABB6',.26,.49)
    bolts=material('FS62 · 连接与紧固件','446D66',.24,.55)
wall_mats={key:material(title,color,0,.71) for key,(title,color) in FINISHES.items()}
part_mats={'FS62-AC0001':bolts,column_screw_code:bolts}
if columns:
    part_mats[cap_code]=material('FS62 · 立柱封盖','3D454F',.03,.65)
for code,mesh in assets.items():
    mesh.materials.clear()
    mesh.materials.append(part_mats.get(code,bolts if structure and 'AC' in code else aluminum))

def instance(name,mesh,collection):
    obj=bpy.data.objects.new(name,mesh)
    collection.objects.link(obj)
    return obj

def part(code,name,col):
    obj=instance(name,assets[code],col)
    obj['料号']=code
    return obj

bolt_seats=set()

def add_bolt(co,axis,label):
    positive=next(value for value in axis if abs(value)>1e-6)>0
    canonical=axis if positive else -axis
    seat=tuple(round(value,5) for value in co)+tuple(round(value,6) for value in canonical)
    if seat in bolt_seats:
        return
    bolt_seats.add(seat)
    bolt=part('FS62-AC0001','FS62-AC0001 · '+label,hardware)
    bolt.location=co
    bolt.rotation_euler=up.rotation_difference(axis).to_euler()


def mesh_obj(name,vertices,faces,mat,col=surfaces):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    mesh.materials.append(mat)
    return instance(name,mesh,col)

def mapped_mesh(name,vertices,faces,mat,coordinates,col=surfaces):
    obj=mesh_obj(name,vertices,faces,mat,col)
    uv=obj.data.uv_layers.new(name='画面展开')
    for loop in obj.data.loops:
        uv.data[loop.index].uv=coordinates[loop.vertex_index]
    return obj

printed={}
def print_material(path):
    if path not in printed:
        mat=material('展台画面 · '+Path(path).stem,'FFFFFF',0,.80)
        nodes=mat.node_tree.nodes
        tex=nodes.new('ShaderNodeTexImage')
        tex.image=bpy.data.images.load(path,check_existing=True)
        tex.extension='EXTEND'
        shader=principled_shader(mat)
        mat.node_tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
        mat.node_tree.links.new(tex.outputs['Color'],shader.inputs['Emission Color'])
        shader.inputs['Emission Strength'].default_value=.10
        printed[path]=mat
    return printed[path]

def face_material(key):
    path=artwork['files'].get(key) if artwork else None
    return print_material(path) if path else None

editable_surfaces=set()
def label_face(obj,key):
    editable_surfaces.add(obj)
    if key in preview_faces:
        obj['fs62_face']=preview_faces[key]

def box(name,x,y,z,sx,sy,sz,material,col):
    vertices=[(x+a,y+b,z+c) for a,b,c in [(0,0,0),(sx,0,0),(sx,sy,0),(0,sy,0),
                                        (0,0,sz),(sx,0,sz),(sx,sy,sz),(0,sy,sz)]]
    return mesh_obj(name,vertices,[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],material,col)

deck_object=box('灰色植绒地台',0,0,0,width,depth,deck,carpet,surfaces)
render_points.extend(Vector((x,y,0)) for x in (0,width) for y in (0,depth))

def holes(start,end,vertical):
    count=round((end-start)/.062)
    anchors=[3,count-2]
    if count * COLUMN_SIZE > MIDDLE_THRESHOLD:
        anchors.insert(1,count//2+(1 if vertical or count%2 else 0))
    return [start+(idx-.5)*.062 for idx in anchors]

def corner_section(mesh):
    # Rotate the stock bend into its 496 mm square and sample both fabric faces.
    v=np.array([vertex.co[:] for vertex in mesh.vertices])
    section=np.column_stack((v[:,0]-v[:,2],-v[:,0]-v[:,2]))/math.sqrt(2)
    origin=section.min(axis=0)
    section-=origin
    edges=np.array([edge.vertices[:] for edge in mesh.edges])
    a,b=section[edges[:,0]],section[edges[:,1]]
    samples=[]
    for angle in np.linspace(0,math.pi/2,49)[1:-1]:
        ray=np.array((math.sin(angle),math.cos(angle)))
        normal=np.array((ray[1],-ray[0]))
        da,db=a@normal,b@normal
        crossing=(da*db<=0)&(abs(da-db)>1e-10)
        t=da[crossing]/(da[crossing]-db[crossing])
        intersections=a[crossing]+(b[crossing]-a[crossing])*t[:,None]
        radii=intersections@ray
        samples.append((ray*radii.max(),ray*radii.min()))
    skin=.062
    return origin,[((0,unit),(0,unit-skin)),*samples,((unit,0),(unit-skin,0))]

curve_profiles={code:corner_section(assets[code]) for code in codes if code.startswith('FS62-4Y992×')}
trim=material('门架 · 浅色包边','EFF1ED',0,.54)

def make_portal(wall,arch,arch_index,point,u,n,wall_height):
    sign=-arch['side']
    outward=n*sign
    mount=wall['thickness']/1000 if sign==1 else 0
    reach=arch['reach']/1000
    start=arch['offset']/1000
    span=arch['span']/1000
    skin=.062
    bend_start=reach-unit
    bend_bottom=wall_height-unit
    label=wall['name']+' · 门架'
    mat=wall_mats[wall['finish']]
    curve_code=f"FS62-4Y992×{arch['span']}"
    origin,section=curve_profiles[curve_code]
    curve_runs=[[0.] for _ in range(2)]
    for face,steps in enumerate(curve_runs):
        for a,b in zip(section,section[1:]):
            steps.append(steps[-1]+math.dist(a[face],b[face]))

    def pos(across,distance,z):
        return point(across,mount+sign*distance,z)

    def frame(code,co,axes,rotate=False):
        obj=part(code,label+' · '+code,model)
        transform=Matrix.Translation(co)@Matrix(axes).transposed().to_4x4()
        if rotate:
            transform=transform@Matrix.Translation((0,0,unit))@Matrix.Rotation(math.pi/2,4,'Y')
        obj.matrix_world=transform

    def cover(profile,stage,cursor=0,end=0):
        if structure or wall['finish']=='bare': return
        # Each straight or curved frame carries a separate inner and outer graphic.
        prints=[(face,title,f"{wall['id']}-a{arch_index}-{stage}-{side}")
                for face,title,side in ((0,'外画面','outer'),(1,'内画面','inner'))]
        prints=[(face,title,key) for face,title,key in prints if key not in deleted_faces]
        if not prints:
            return
        for face,title,face_key in prints:
            vertices=[pos(across,*pair[face]) for pair in profile for across in (start,start+span)]
            faces=[(i,i+1,i+3,i+2) for i in range(0,len(vertices)-2,2)]
            graphic=face_material(face_key)
            if graphic:
                if stage=='bend':
                    fractions=[d/curve_runs[face][-1] for d in curve_runs[face]]
                elif stage=='top':
                    fractions=[cursor/bend_start,end/bend_start]
                else:
                    fractions=[1-cursor/bend_bottom,1-end/bend_bottom]
                across=[0,1]
                if (face==0)==(sign==1):
                    across=[1-q for q in across]
                uv=[(q,1-d) for d in fractions for q in across]
                obj=mapped_mesh(label+title,vertices,faces,graphic,uv)
            else:
                obj=mesh_obj(label+title,vertices,faces,mat)
            label_face(obj,face_key)
        for across in (start-.0006,start+span+.0006):
            vertices=[pos(across,*p) for pair in profile for p in pair]
            faces=[(i,i+1,i+3,i+2) for i in range(0,len(vertices)-2,2)]
            mesh_obj(label+'包边',vertices,faces,trim)

    curve_profile_world=[]
    for outer,inner in section:
        # Offset the skins slightly outside the frame to clear the aluminum surfaces.
        pair=[]
        for (d,z),padding in ((outer,.001),(inner,-.001)):
            r=math.hypot(d,z)
            pair.append((min(reach,bend_start+d+padding*d/r),min(wall_height,bend_bottom+z+padding*z/r)))
        curve_profile_world.append(pair)
    for top,length in ((True,arch['reach']-UNIT),(False,round(wall_height*1000)-UNIT)):
        cursor=0.
        for code,size,rotate in portal_sections(arch['span'],length):
            end=cursor+size/1000
            if top:
                axes=(-outward.cross(up),up,outward)
                co=pos(start+(span if sign==1 else 0),cursor,wall_height-skin)
                profile=[((d,wall_height),(d,wall_height-skin-.001)) for d in (cursor,end)]
                seats=[pos(a,end,wall_height-skin/2) for a in holes(start,start+span,False)]
            else:
                axes=(outward.cross(up),outward,up)
                co=pos(start+(span if sign==-1 else 0),reach-skin,cursor)
                profile=[((reach,z),(reach-skin-.001,z)) for z in (cursor,end)]
                seats=[pos(a,reach-skin/2,end) for a in holes(start,start+span,False)]
            frame(code,co,axes,rotate)
            cover(profile,'top' if top else 'leg',cursor,end)
            for seat in seats:
                add_bolt(seat,axes[2],label+' · '+('顶段接缝' if top else '落地段接缝'))
            cursor=end
    co=pos(start+span/2,bend_start-origin[0],bend_bottom-origin[1])
    frame(curve_code,co,((outward-up).normalized(),sign*u,(-outward-up).normalized()))
    cover(curve_profile_world,'bend')
    for across in portal_mount_seats(wall,arch):
        mount_corner('FS62-AC0015',pos(across/1000,0,wall_height-skin),-up,outward,seam_axis=u)
    if artwork:
        light=bpy.data.lights.new(label+' · 顶部洗光','AREA')
        light.energy=18*arch['span']/UNIT
        light.color=artwork.get('light',[.93,.96,1.])
        light.shape='RECTANGLE'
        light.size=span*.75
        light.size_y=.14
        lamp=instance(light.name,light,studio)
        lamp.location=pos(start+span/2,max(.15,bend_start*.43),wall_height-.075)
        lamp.rotation_euler.z=math.atan2(u.y,u.x)
    render_points.extend(pos(a,d,z) for a in (start,start+span) for d in (0,reach) for z in (0,wall_height))

def make_wall(line):
    x,y,length,thickness=(line[k]/1000 for k in ('x','y','length','thickness'))
    outside_length=wall_plan_length(line)/1000
    inset=wall_post_inset(line)/1000
    px,py,c,s=plan_frame(x,y,outside_length,thickness,line['angle'])
    u=Vector((c,-s,0))
    n=up.cross(u)
    origin=Vector((px-thickness*s,depth-py-thickness*c,deck+line.get('baseZ',0)/1000))
    if code:=line.get('doorSku'):
        door=part(code,line['name']+' · '+code,model)
        if line.get('doorReversed'):
            door.matrix_world=Matrix.Translation(origin+u*length+n*thickness)@Matrix((-u,-n,up)).transposed().to_4x4()
        else:
            door.matrix_world=Matrix.Translation(origin)@Matrix((u,n,up)).transposed().to_4x4()
        render_points.extend(origin+u*a+n*b+up*z for a in (0.,length) for b in (0.,thickness)
                             for z in (0.,DOOR_HEIGHTS[code]/1000))
        return
    spans=panel_spans(line['length'])
    fitted_height=wall_body_height(line,layout['height'])
    wall_height=fitted_height/1000
    total=fitted_height//UNIT
    mat=wall_mats[line['finish']]
    label=line['name']
    frame_depth=COLUMN_SIZE/1000

    def point(a,b,c):
        return origin+u*a+n*b+up*c

    def main_point(a,b,z):
        return point(inset+a,b,z)

    end_sections=end_stock[line['id']]
    end_intervals=[]
    for lane in ((0.,thickness-frame_depth) if end_sections else (0.,)):
        offset=0.
        previous=[]
        rotation=Matrix((u,n,up)).transposed().to_4x4()
        for span in spans:
            intervals=[]
            z=0.
            for modules in layer_sizes(span,total):
                h=modules*unit
                w=span*unit
                direction=rotation
                if span==2 and modules==1:
                    sku='FS62-496x992'
                    direction=rotation@Matrix.Translation((0,0,unit))@Matrix.Rotation(math.pi/2,4,'Y')
                else:
                    sku=f'FS62-{span*UNIT}x{modules*UNIT}'
                obj=part(sku,label+' · '+sku,model)
                obj.matrix_world=Matrix.Translation(main_point(offset,lane,z))@direction
                if z>0:
                    for xh in holes(0,w,False):
                        add_bolt(main_point(offset+xh,lane+.031,z),up,label)
                intervals.append((z,z+h))
                z+=h
            for a,b in previous:
                for c,d in intervals:
                    low,high=max(a,c),min(b,d)
                    if high-low>=unit-.000001:
                        for zh in holes(low,high,True):
                            add_bolt(main_point(offset,lane+.031,zh),u,label)
            offset+=span*unit
            previous=intervals
            if lane==0 and end_sections and len(end_intervals)==0:
                end_intervals.append(intervals)
        if lane==0 and end_sections:
            end_intervals.append(previous)

    if end_sections:
        end_width=thickness-2*frame_depth
        end_rotation=Matrix((n,-u,up)).transposed().to_4x4()
        for index,(label_end,along,corner,inward) in enumerate((
            ('起点端框',frame_depth,frame_depth,u),
            ('终点端框',outside_length,outside_length-frame_depth,-u),
        )):
            z=0.
            sections=[]
            for sku,height_mm,turn in end_sections:
                h=height_mm/1000
                rotation=end_rotation
                if turn:
                    rotation=rotation@Matrix.Translation((0,0,h))@Matrix.Rotation(math.pi/2,4,'Y')
                obj=part(sku,label+' · '+label_end+' · '+sku,model)
                obj.matrix_world=Matrix.Translation(point(along,frame_depth,z))@rotation
                if z>0:
                    for seat in holes(0,end_width,False):
                        add_bolt(point(along-frame_depth/2,frame_depth+seat,z),up,label_end)
                sections.append((z,z+h))
                z+=h
            if inset:
                main_seats=[seat for low,high in end_intervals[index] for seat in holes(low,high,True)]
                end_seats=[seat for low,high in sections for seat in holes(low,high,True)]
                half=frame_depth/2
                for across,toward,main_lane in ((frame_depth,n,half),(thickness-frame_depth,-n,thickness-half)):
                    mount_column_screws(point(corner,main_lane,0),inward,main_seats)
                    mount_column_screws(point(along-half,across,0),toward,end_seats)
            else:
                for across,toward in ((frame_depth,n),(thickness-frame_depth,-n)):
                    for seat in shared_edge_seats(end_intervals[index],sections):
                        mount_corner('FS62-AC0015',point(corner,across,seat),inward,toward)

    if not structure and line['finish']!='bare':
        def extensions(face,face_key):
            values=column_prints.get((line['id'],face),(0,0))
            return [value/1000 for value in values] if surface_options.get(face_key,{}).get('coverColumn',True) else (0,0)

        for face,side in [('front',-.001),('back',thickness+.001)]:
            face_key=f"{line['id']}-{face}"
            if face_key in deleted_faces:
                continue
            graphic=face_material(face_key)
            first,last=extensions(face,face_key)
            print_width=length+first+last
            if not graphic:
                vertices=[main_point(a,side,z) for a,z in [(-first,0),(length+last,0),
                                                      (length+last,wall_height),(-first,wall_height)]]
                label_face(mesh_obj(label+' · 画面',vertices,[(0,1,2,3)],mat),face_key)
                continue
            offset=0.
            for span in spans:
                z=0.
                for modules in layer_sizes(span,total):
                    end=offset+span*unit
                    top=z+modules*unit
                    bleed=.00065
                    left=-first if first and offset==0 else offset+bleed
                    right=length+last if last and math.isclose(end,length) else end-bleed
                    corners=[(left,z+bleed),(right,z+bleed),(right,top-bleed),(left,top-bleed)]
                    xy=[((a+first)/print_width,b/wall_height) for a,b in corners]
                    uv=xy if face=='front' else [(1-a,b) for a,b in xy]
                    obj=mapped_mesh(label+' · 分框画面',[main_point(a,side,b) for a,b in corners],[(0,1,2,3)],graphic,uv)
                    label_face(obj,face_key)
                    z=top
                offset+=span*unit
        if end_sections:
            for face,along in (('start',-.001),('end',outside_length+.001)):
                face_key=f"{line['id']}-{face}"
                if face_key in deleted_faces:
                    continue
                first,last=extensions(face,face_key)
                left,right=frame_depth-first,thickness-frame_depth+last
                verts=[point(along,b,z) for b,z in ((left,0),(right,0),(right,wall_height),(left,wall_height))]
                indices=[(3,2,1,0)] if face=='start' else [(0,1,2,3)]
                graphic=face_material(face_key)
                if graphic:
                    uv=[(0,0),(1,0),(1,1),(0,1)]
                    if face=='start':
                        uv=[(1-a,b) for a,b in uv]
                    obj=mapped_mesh(label+' · 端框画面',verts,indices,graphic,uv)
                else:
                    obj=mesh_obj(label+' · 端框画面',verts,indices,mat)
                label_face(obj,face_key)
    render_points.extend(point(a,b,z) for a in (0,outside_length) for b in (0,thickness) for z in (0,wall_height))
    for index,arch in enumerate(line['arches'],1):
        make_portal(line,arch,index,main_point,u,n,wall_height)

def make_column(column):
    height=column['height']/1000
    size=COLUMN_SIZE/1000
    bottom,top=BOTTOM_CAP/1000,TOP_CAP/1000
    x,y,c,s=plan_frame(column['x']/1000,column['y']/1000,size,size,column['angle'])
    centre=Vector((x+(c-s)*size/2,depth-y-(s+c)*size/2,deck+column.get('baseZ',0)/1000))
    label=column['name']
    yaw=Matrix.Rotation(-math.radians(column['angle']),3,'Z')
    upright=Matrix.Rotation(math.pi/2,3,'X')
    profile=part(column_code,label+' · '+column_code,model)
    profile.location=centre+up*((height+bottom-top)/2)
    profile.rotation_euler=(yaw@upright).to_euler()
    # W3094 is a constant extrusion along local Y, supplied at a cut length of 476 mm.
    profile.scale.y=(height-bottom-top)/.476
    for enabled,z,flip,name in ((HAS_BOTTOM_CAP,bottom,math.pi,'底封盖'),(HAS_TOP_CAP,height-top,0,'顶封盖')):
        if not enabled:
            continue
        cap=part(cap_code,label+' · '+name,hardware)
        cap.location=centre+up*z
        cap.rotation_euler=(yaw@Matrix.Rotation(flip,3,'X')).to_euler()
    render_points.extend(centre+yaw@Vector((a,b,z)) for a,b,z in product(
        (-size/2,size/2),(-size/2,size/2),(0,height)))


for column in columns:
    make_column(column)

# Rigid registration of the SU assemblies against the library meshes, in mm.
TURN=((0,1,0),(-1,0,0),(0,0,1))
MOUNTS={
    'FS62-AC0014': ((19,19,0),((-1,0,0),(0,-1,0),(0,0,1))),
    'FS62-AC0015': ((37.755,17.501,0),TURN),
    'FS62-AC0016': ((-24.25,19.75,0),TURN),
    'FS62-AC0017': ((-31,19,-19),((-1,0,0),(0,-1,0),(0,0,-1))),
}


def edge_intervals(wall,position,toward):
    x,y,c,s=plan_frame(wall['x'],wall['y'],wall['length'],wall['thickness'],wall['angle'])
    nearby=(position[0]+toward[0]*31-x)*c+(position[1]+toward[1]*31-y)*s
    spans=panel_spans(wall['length'])
    start=0
    span=spans[-1]
    for candidate in spans:
        start+=candidate*UNIT
        if nearby<start:
            span=candidate
            break
    height=wall_body_height(wall,layout['height'])//UNIT
    result=[]
    low=wall.get('baseZ',0)/1000
    for count in layer_sizes(span,height):
        high=low+count*unit
        result.append((low,high))
        low=high
    return result


def mount_corner(code,point,u,v,gap=0,seam_axis=up):
    x_axis,y_axis=-u,-v
    basis=Matrix((x_axis,y_axis,seam_axis)).transposed()
    mounting_axes=Matrix((x_axis,y_axis,x_axis.cross(y_axis))).transposed()
    insertion,orientation=MOUNTS[code]
    def at(offset):
        return point+basis@(Vector(offset)/1000)
    def thumb(offset,axis):
        screw=part('FS62-AC0002','FS62-AC0002 · '+code,hardware)
        screw.location=at(offset)
        screw.rotation_euler=Vector((1,0,0)).rotation_difference(basis@Vector(axis)).to_euler()

    connector=part(code,code+' · 直角连接',hardware)
    connector.matrix_world=Matrix.Translation(at(insertion))@(mounting_axes@Matrix(orientation)).to_4x4()
    if code=='FS62-AC0017':
        thumb((0,-42.5,-31),(0,-1,0))
        thumb((0,31,42.5),(0,0,1))
        add_bolt(at((-62,31,0)),up,code)
    elif code=='FS62-AC0016':
        thumb((-31,-43-gap,0),(0,-1,0))
        add_bolt(at((0,31,0)),x_axis,code)
    else:
        thumb((-43 if code=='FS62-AC0014' else 19,31,0),(-1,0,0))
        thumb((31,-43,0),(0,-1,0))


def shared_edge_seats(*ranges):
    for match in product(*ranges):
        low,high=max(row[0] for row in match),min(row[1] for row in match)
        if high-low>=unit-1e-7:
            yield from holes(low,high,True)


def mount_column_screws(contact,direction,seats):
    # The source template places the AC0027 mesh centre 34 mm into the frame.
    screw_origin=contact+direction*.034002
    for seat in seats:
        screw=part(column_screw_code,column_screw_code+' · 立柱连接',hardware)
        screw.location=screw_origin+up*seat
        screw.rotation_euler.z=math.atan2(direction.y,direction.x)


def make_joint(joint):
    code=joint['part']
    if not code:return
    if code==column_screw_code:
        dx,dy=joint['directions'][0]
        x,y=joint['point']
        contact=Vector((x/1000,depth-y/1000,deck))
        mount_column_screws(contact,Vector((dx,-dy,0)),(seat/1000 for seat in joint['seats']))
        return
    a,b=(wall_lookup[joint[key]] for key in ('a','b'))
    va,vb=joint['directions']
    u,v=(Vector((dx,-dy,0)) for dx,dy in (va,vb))
    x,y=joint['point']
    contact=Vector((x/1000,depth-y/1000,deck))
    if code=='FS62-AC0017':
        for height in joint['seats']:
            mount_corner(code,contact+height/1000*up,u,v)
        return
    ranges=[edge_intervals(a,(x,y),va),edge_intervals(b,(x,y),vb)]
    if code=='FS62-AC0016':
        peer=wall_lookup[joint['peer']] if 'peer' in joint else a
        ranges.append(edge_intervals(peer,(x,y),tuple(-value for value in va)))
    for height in shared_edge_seats(*ranges):
        point=contact+height*up
        if code=='FS62-AC0001':
            add_bolt(point,u,'墙端接缝')
        else:
            mount_corner(code,point,u,v,joint.get('gap',0))


for wall in layout['walls']:
    make_wall(wall)

wall_lookup={wall['id']:wall for wall in layout['walls']}
for joint in layout['connections']:
    make_joint(joint)


def export_model(filename,collections):
    deck_object.data.materials[0]=material('FS62 · 地台预览','A9B5B0' if structure else '858785',0,.94)
    try:
        for col in collections:
            for obj in col.objects:
                obj.select_set(True)
        target=job/filename
        staging=target.with_suffix('.pending.glb')
        result=bpy.ops.export_scene.gltf(filepath=str(staging),export_format='GLB',
                                         use_selection=True,export_extras=True,export_yup=True,
                                         export_gpu_instances=True,export_image_format='JPEG',
                                         export_jpeg_quality=87)
        if 'FINISHED' not in result or not staging.is_file():
            raise RuntimeError(f'Model export failed: {filename}')
        staging.replace(target)
    finally:
        deck_object.data.materials[0]=carpet


if structure:
    from layout_bom import estimate
    quantities=Counter(obj['料号'] for group in (model,hardware) for obj in group.objects)
    (job/'bom.json').write_text(json.dumps(estimate(layout,quantities),ensure_ascii=False),encoding='utf-8')
    export_model('structure.glb',(model,hardware,surfaces))
    sys.exit(0)


fixtures=collection('功能模块 · 展具')
blend_assets=config.get('blend_assets',{})
fixture_models={mid:{'path':Path(d['path']),'height':d.get('height',1000),'name':d.get('name',mid)} for mid,d in blend_assets.items()}
fixture_collections={}
top=material('展具 · 雾白','E5E8E6',0,.48)
body_mat=material('展具 · 柜体',artwork.get('body','#768997').lstrip('#') if artwork else '768997',0,.57)
seat_mat=material('椅面 · 青灰','81968C',0,.68)
cartons=[print_material(p) for p in artwork.get('cartons',[])] if artwork else []
strip=material('展柜层板灯','F5F6EF',0,.48) if artwork else None
if strip:
    shader=principled_shader(strip)
    shader.inputs['Emission Color'].default_value=(.98,.95,.85,1)
    shader.inputs['Emission Strength'].default_value=1.7
levels={'counter':.95,'display':1.48,'meeting':.74,'other':.68}

def make_fixture(prop,index):
    x,y,a,b=(prop[key]/1000 for key in ('x','y','width','depth'))
    px,py,c,s=plan_frame(x,y,a,b,prop['angle'])
    cx=px+(a*c-b*s)/2
    cy=py+(a*s+b*c)/2
    transform=Matrix.Translation((cx,depth-cy,deck)) @ Matrix.Rotation(-math.radians(prop['angle']),4,'Z')
    label=prop['name']+' · '
    kind=prop['kind']
    model_id=prop.get('modelId')
    if model_id:
        asset=fixture_models[model_id]
        if model_id not in fixture_collections:
            with bpy.data.libraries.load(str(asset['path'])) as (source, imported):
                if ASSET_COLLECTION not in source.collections:
                    raise ValueError(f'展具库缺少可用集合：{asset["name"]}')
                imported.collections=[ASSET_COLLECTION]
            meshes=[ob for ob in imported.collections[0].all_objects if ob.type=='MESH']
            if not meshes:
                raise ValueError(f'展具模型没有可用网格：{asset["name"]}')
            fixture_collections[model_id]=meshes
        for source in fixture_collections[model_id]:
            obj=source.copy()
            obj.name=label+source.name
            obj.parent=None
            obj.matrix_world=transform@source.matrix_world
            obj['fs62_fixture_model']=model_id
            fixtures.objects.link(obj)
        h=asset['height']/1000
        render_points.extend(transform@Vector((u,v,h)) for u in (-a/2,a/2) for v in (-b/2,b/2))
        return
    h=min(levels[kind],height)
    def block(name,u,v,z,sx,sy,sz,mat):
        obj=box(label+name,u,v,z,sx,sy,sz,mat,fixtures)
        obj.matrix_world=transform
    def graphic_quad(name,vertices,mat):
        obj=mapped_mesh(label+name,vertices,[(0,1,2,3)],mat,[(0,0),(1,0),(1,1),(0,1)],fixtures)
        obj.matrix_world=transform
        return obj
    def disc(name,cx,cy,z,r,thick,mat):
        count=36
        ring=[(cx+r*math.cos(2*math.pi*i/count),cy+r*math.sin(2*math.pi*i/count)) for i in range(count)]
        vertices=[(px,py,z+dz) for dz in (0,thick) for px,py in ring]
        faces=[tuple(reversed(range(count))),tuple(range(count,count*2))]
        for i in range(count):
            j=(i+1)%count
            faces.append((i,j,j+count,i+count))
        obj=mesh_obj(label+name,vertices,faces,mat,fixtures)
        obj.matrix_world=transform
    if kind=='display':
        block('背板',-a/2,b*.44,0,a,b*.06,h,body_mat)
        for side in (-.5,.47):
            block('侧板',a*side,-b/2,0,a*.03,b,h,top)
        for level in (0,.32,.64,.96):
            block('层板',-a/2,-b/2,h*level,a,b,h*.04,top)
        if artwork:
            for row in range(3):
                elevation=h*(.04+.32*row)
                block('内嵌灯条',-a*.43,-b*.40,h*(.32*(row+1))-.011,a*.86,.012,.008,strip)
                if cartons:
                    for i in range(4):
                        cx=(i-1.5)*a*.202
                        pw,ph=min(a*.15,h*.17),h*(.223 if i%2 else .253)
                        y=b*(.04 if i%2 else -.12)
                        block('陈列包装',cx-pw/2,y,elevation,pw,min(.052,b*.18),ph,top)
                        graphic_quad('商品正面',[(cx-pw/2,y-.002,elevation),(cx+pw/2,y-.002,elevation),
                                                  (cx+pw/2,y-.002,elevation+ph),(cx-pw/2,y-.002,elevation+ph)],
                                     cartons[(i//2+row+index)%len(cartons)])
    elif kind=='counter':
        block('柜体',-a*.47,-b*.45,0,a*.94,b*.90,h*.945,body_mat)
        block('台面',-a/2,-b/2,h*.945,a,b,h*.055,top)
        face_key=f'f{index}-front'
        graphic=face_material(face_key)
        if face_key not in deleted_faces and (graphic or face_key in preview_faces):
            y=-b*.45-.001
            obj=graphic_quad('正面画面',[(-a*.47,y,.002),(a*.47,y,.002),
                                         (a*.47,y,h*.945),(-a*.47,y,h*.945)],graphic or body_mat)
            label_face(obj,face_key)
    elif kind=='meeting':
        radius=min(a*.225,b*.40)
        disc('圆桌台面',0,0,h*.94,radius,h*.06,top)
        disc('桌柱',0,0,0,radius*.12,h*.94,body_mat)
        disc('桌脚',0,0,0,radius*.54,h*.035,body_mat)
        for sign in (-1,1):
            chair=min(a*.20,b*.64)
            cx=sign*(a-chair)/2
            block('椅座',cx-chair/2,-chair/2,h*.55,chair,chair,h*.08,seat_mat)
            back=cx+(chair*.43 if sign==1 else -chair*.5)
            block('椅背',back,-chair/2,h*.63,chair*.07,chair,h*.37,seat_mat)
            for u in (-.38,.31):
                for v in (-.38,.31):
                    block('椅脚',cx+u*chair,v*chair,0,chair*.07,chair*.07,h*.55,body_mat)
    else:
        block('示意',-a/2,-b/2,0,a,b,h,top)
    render_points.extend(transform@Vector((u,v,h)) for u in (-a/2,a/2) for v in (-b/2,b/2))

for index,prop in enumerate(layout.get('fixtures',[]),1):
    make_fixture(prop,index)

# Export the assembled meshes and print UVs before adding the studio backdrop.
if 'preview_faces' in config:
    try:
        export_model('model.glb',(model,hardware,surfaces,fixtures))
    except Exception as exc:
        print(f'Interactive preview export failed: {exc}',flush=True)

scale=max(width,depth,height,3)
ground=material('棚拍 · 中性色','D5D5DA',0,.87)
box('棚拍背景',-500,-500,-.082,1000,1000,.079,ground,studio)
world=bpy.data.worlds.new('FS62 平面推导 · 棚拍环境')
world.use_nodes=True
background=next(node for node in world.node_tree.nodes if node.type == 'BACKGROUND')
background.inputs['Color'].default_value=(.65,.68,.74,1)
background.inputs['Strength'].default_value=.55
scene.world=world

def area(name,x,y,z,strength,size):
    data=bpy.data.lights.new(name,'AREA')
    data.energy=strength*scale**2
    data.size=size*scale
    obj=instance(name,data,studio)
    obj.location=(x*width,y*depth,z*scale)
    obj.rotation_euler=(Vector((width/2,depth/2,height/2))-obj.location).to_track_quat('-Z','Y').to_euler()

area('棚拍主光',.13,-.72,1.35,49,1.0)
area('棚拍填充',1.21,-.19,.9,31,.85)
area('棚拍轮廓光',.86,1.72,1.49,60,1.01)

scene.render.engine='CYCLES'
scene.cycles.samples=48 if artwork else 36
scene.cycles.use_denoising=True
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.render.image_settings.color_mode='RGB'
scene.render.film_transparent=False
prefs=bpy.context.preferences.addons['cycles'].preferences
for platform in ('OPTIX','CUDA','HIP','ONEAPI'):
    try:
        prefs.compute_device_type=platform
        prefs.refresh_devices()
        available=[d for d in prefs.devices if d.type==platform]
        if not available: continue
        for d in prefs.devices: d.use=d.type==platform
        scene.cycles.device='GPU'
        break
    except (TypeError,RuntimeError):
        continue

supplements=None
if config.get('supplements') is True:
    from render_supplements import Supplements
    supplements=Supplements(scene,job,config.get('executionId'),editable_surfaces)

def render(view,bearing,fov,pitch):
    if artwork:
        pixels=(1600,1050) if view!='right' else (1500,1500)
    else:
        pixels=(1280,840) if view!='right' else (1200,1200)
    scene.render.resolution_x,scene.render.resolution_y=pixels
    camdata=bpy.data.cameras.new(view)
    camdata.type='PERSP'
    camdata.sensor_fit='HORIZONTAL'
    camdata.lens=18/math.tan(math.radians(fov)/2)
    camdata.clip_end=2000
    cam=instance(view,camdata,studio)
    theta=math.radians(bearing)
    aim=Vector((width/2,depth/2,max(.75,height*.36)))
    def locate(distance):
        cam.location=aim+Vector((distance*math.sin(theta),-distance*math.cos(theta),0))
        if pitch:
            cam.location.z+=distance*math.tan(math.radians(pitch))
        elif view=='left':
            cam.location.z=min(1.10,max(.65,height*.46))
        cam.rotation_euler=(aim-cam.location).to_track_quat('-Z','Y').to_euler()
        bpy.context.view_layer.update()
        coords=[world_to_camera_view(scene,cam,p) for p in render_points]
        return min(p.x for p in coords),max(p.x for p in coords),min(p.y for p in coords),max(p.y for p in coords)
    lo,hi=scale,scale*12
    for _ in range(20):
        m=(lo+hi)/2
        a,b,c,d=locate(m)
        if b-a>.86 or d-c>.83: lo=m
        else: hi=m
    a,b,c,d=locate(hi)
    camdata.shift_x=(a+b)/2-.5
    camdata.shift_y=((c+d)/2-.5)*pixels[1]/pixels[0]
    scene.camera=cam
    scene.render.filepath=str(job/(view+'.png'))
    bpy.ops.render.render(write_still=True)
    if supplements:
        supplements.mask(view)

print('LAYOUT',layout['width'],layout['depth'],layout['wallHeight'],len(layout['walls']),len(model.objects),flush=True)
for args in [('front',0,38,0),('left',-45,30,0),('right',43,42,42)]:
    render(*args)
if supplements:
    supplements.drawings(width,depth,max(p.z for p in render_points),studio)

