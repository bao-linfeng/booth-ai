"""Shared validation and dimensions for the FS62 floor-plan editor."""

import math
from collections import defaultdict
from itertools import combinations

from fixture_catalog import KINDS, load_fixture_models

UNIT = 496
WALL_ANGLES = (0, 45, 60, 90, 135, 180, 225, 270, 315, -45, -60, -90)
DECK: int
# Width and height are nominal product dimensions. The imported mesh includes the hardware.
DOOR_HEIGHTS = {f'FS62-992x{height}M': height for height in (1984, 2418, 2480, 2976)}
ARCH_SPANS = (UNIT, 2 * UNIT)
ARCH_MIN_REACH = 2 * UNIT
ARCH_MAX_REACH = 4000
# Side profiles sampled from the two contact surfaces of FS62-4Y992×496.
ARC_LENGTH = {}
ARTWORK_SKU = 'MCZ-02'
CORNER_PARTS = ('FS62-AC0014','FS62-AC0015','FS62-AC0016','FS62-AC0017')
CORNER_RULE_VERSION = 7
CLOSED_WALL_DEPTHS = (434, 620, 1116)
THICKNESSES = (62, *CLOSED_WALL_DEPTHS)
LEGACY_WALL_DEPTHS = (124, 248, 496)
COLUMN_SIZE = 62
TOP_CAP: int
BOTTOM_CAP: int
COLUMN_PRINT_EXTENSION: int
SPLITTING: dict
MIDDLE_THRESHOLD: float


def configure_calculation(settings):
    """Blender runs one job per process. Configure before validation and mesh imports."""
    global DECK, TOP_CAP, BOTTOM_CAP, COLUMN_PRINT_EXTENSION, SPLITTING, MIDDLE_THRESHOLD
    global HAS_TOP_CAP, HAS_BOTTOM_CAP
    DECK = settings['deckMm']
    HAS_TOP_CAP = settings['topCaps'] > 0
    HAS_BOTTOM_CAP = settings['bottomCaps'] > 0
    TOP_CAP = settings['columnCapExposureMm'] if HAS_TOP_CAP else 0
    BOTTOM_CAP = settings['columnCapExposureMm'] if HAS_BOTTOM_CAP else 0
    COLUMN_PRINT_EXTENSION = settings['cornerGraphicExtensionMm']
    ARC_LENGTH.update(outer=settings['archOutsideGraphicMm'], inner=settings['archInsideGraphicMm'])
    SPLITTING = settings['splitting']
    MIDDLE_THRESHOLD = settings['longEdgeThresholdMm'] if settings['middleBolt'] else math.inf


def split_lengths(length, key):
    parts = []
    for size in SPLITTING[key]:
        count, length = divmod(length, size)
        parts.extend([size] * count)
    if length:
        raise ValueError(f'Incomplete frame split: {key}')
    return parts


FINISHES = {
    'purple': ('靛紫画面', '373279'),
    'white': ('浅色画面', 'E6E6EC'),
    'blue': ('海军蓝画面', '294F73'),
    'gray': ('炭灰画面', '4C5057'),
    'sand': ('暖砂画面', 'BA9274'),
    'green': ('草本绿画面', '537C22'),
    'brown': ('铜棕画面', '8F5537'),
    'teal': ('青蓝画面', '11A3B3'),
    'bare': ('铝框外露', '9BA9B4'),
}


def integer(value, label, low, high):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f'{label}应为 {low} 至 {high} mm 范围内的整数。')
    return value


def position(value,label,limit):
    if type(value) not in (int,float) or not -1e-7<=value<=limit+1e-7:
        raise ValueError(f'{label}应在地台范围内。')
    return max(0,min(limit,value))


def wall_body_height(wall, limit):
    if wall.get('doorSku'):
        return DOOR_HEIGHTS[wall['doorSku']]
    available = (limit - DECK - wall.get('baseZ',0)) // UNIT * UNIT
    return min(available, wall.get('height', available))

def panel_spans(length):
    return [size // UNIT for size in split_lengths(length, 'horizontal')]

def layer_sizes(span,total):
    return [size // UNIT for size in split_lengths(total * UNIT, 'narrow' if span == 1 else 'wide')]


def wall_end_sections(thickness, height):
    """Stock end frames for a closed wall, between its two 62 mm faces."""
    if thickness not in CLOSED_WALL_DEPTHS:
        return []
    width = thickness - 2 * COLUMN_SIZE
    return [
        (f'FS62-{min(width, length)}x{max(width, length)}', length, length < width)
        for length in split_lengths(height, 'end')
    ]


def check_wall_stock(layout):
    for wall in layout['walls']:
        thickness = wall['thickness']
        if thickness in LEGACY_WALL_DEPTHS:
            raise ValueError(f'「{wall["name"]}」的旧墙厚 {thickness} mm 无对应实体端框，请在平面布局改选 434 mm 或其他可拼装厚度。')
        if thickness > COLUMN_SIZE and not wall_end_sections(thickness, wall_body_height(wall, layout['height'])):
            raise ValueError(f'「{wall["name"]}」没有匹配墙高的实体端框，请检查墙高及端框规格。')


def portal_sections(span, length):
    for reach in split_lengths(length, 'arch'):
        yield f'FS62-{min(span,reach)}x{max(span,reach)}', reach, reach < span


def portal_mount_seats(wall,arch):
    """Use common, coaxial bolt positions across the supporting wall's top panels."""
    pitch=62
    start=arch['offset']
    if start%pitch:
        return []
    end=start+arch['span']
    seats=[]
    left=0
    for span in panel_spans(wall['length']):
        right=left+span*UNIT
        low,high=max(start,left),min(end,right)
        if high-low>=6*pitch:
            seats.extend((low+2.5*pitch,high-2.5*pitch))
        left=right
    return seats


def basis(angle):
    if angle % 90 == 0:
        return ((1, 0), (0, 1), (-1, 0), (0, -1))[int(angle // 90) % 4]
    radians = math.radians(angle)
    return math.cos(radians), math.sin(radians)


def plan_frame(x, y, w, d, angle):
    c, s = basis(angle)
    return x - min(0, w*c) - min(0, -d*s), y - min(0, w*s) - min(0, d*c), c, s


def wall_post_inset(wall):
    return COLUMN_SIZE if wall.get('cornerMode')=='posts' else 0


def wall_plan_length(wall):
    return wall['length']+2*wall_post_inset(wall)


def thick_wall_posts(wall,limit):
    if not wall_post_inset(wall):
        return []
    length,depth=wall_plan_length(wall),wall['thickness']
    frame=plan_frame(wall['x'],wall['y'],length,depth,wall['angle'])
    posts=[]
    for along in (0,length-COLUMN_SIZE):
        for across in (0,depth-COLUMN_SIZE):
            corners,_=projection_rect(frame,along,across,COLUMN_SIZE,COLUMN_SIZE)
            posts.append(dict(x=min(x for x,_ in corners),y=min(y for _,y in corners),
                              angle=wall['angle'],height=wall_body_height(wall,limit),
                              baseZ=wall.get('baseZ',0),name=f"{wall['name']} · 角柱 {len(posts)+1}"))
    return posts


def column_artwork_extensions(layout):
    """Locate the coplanar exterior fabric at each supported two-wall post corner."""
    columns={column['id']:column for column in layout.get('columns',[])}
    walls={wall['id']:wall for wall in layout['walls']}
    contacts=defaultdict(list)
    for joint in layout.get('connections',[]):
        if joint.get('kind')=='column':
            contacts[joint['b']].append(joint)

    extensions={
        (wall['id'],face):(COLUMN_PRINT_EXTENSION,)*2
        for wall in walls.values() if wall_post_inset(wall) and wall['finish']!='bare'
        for face in ('front','back','start','end')
    }
    for column_id,sides in contacts.items():
        if len(sides)!=2 or any(joint['part']!='FS62-AC0027' for joint in sides):
            continue
        a,b=sides
        if abs(sum(x*y for x,y in zip(a['directions'][0],b['directions'][0])))>1e-6:
            continue
        for joint,other in ((a,b),(b,a)):
            wall=walls[joint['a']]
            top=wall.get('baseZ',0)+wall_body_height(wall,layout['height'])
            if wall['finish']=='bare' or columns[column_id]['height']<top:
                continue
            x,y,c,s=plan_frame(wall['x'],wall['y'],wall['length'],wall['thickness'],wall['angle'])
            dx,dy=other['directions'][0]
            face='back' if -dx*s+dy*c>0 else 'front'
            # The post's edge lane must be flush with the wall's selected fabric face.
            px,py=joint['point']
            lane=wall['thickness']-COLUMN_SIZE/2 if face=='front' else COLUMN_SIZE/2
            if abs(-(px-x)*s+(py-y)*c-lane)>1e-5:
                continue
            dx,dy=joint['directions'][0]
            end=0 if dx*c+dy*s>0 else 1
            extensions.setdefault((wall['id'],face),[0,0])[end]=COLUMN_PRINT_EXTENSION
    return extensions


def artwork_surfaces(layout,raw,*,include_deleted=False):
    result=[]
    walls=layout['walls']
    extensions=column_artwork_extensions(layout)
    options=layout.get('surfaceOptions',{})
    exposed=[w for w in walls if not w['arches'] and w['finish']!='bare']
    candidate=exposed or [w for w in walls if w['finish']!='bare']
    hero=max(candidate,key=lambda w:w['length']*wall_body_height(w,layout['height']),default=None)
    for i,(wall,original) in enumerate(zip(walls,raw['walls']),1):
        if wall['finish']=='bare':
            continue
        width=wall['length']
        height=wall_body_height(wall,layout['height'])
        x,y,c,s=plan_frame(wall['x'],wall['y'],wall_plan_length(wall),wall['thickness'],wall['angle'])
        inside=(layout['width']/2-x)*-s+(layout['depth']/2-y)*c>=wall['thickness']/2
        extended_faces={face for face in ('front','back') if (wall['id'],face) in extensions}
        for face in ('front','back'):
            inward=face not in extended_faces if extended_faces and not wall_post_inset(wall) else (face=='front')==inside
            role=('hero' if wall is hero else 'backdrop' if wall['arches'] else 'feature') if inward else 'exterior'
            label=('正面' if face=='front' else '背面') if len(extended_faces)==2 else ('内侧' if inward else '外侧')
            key=f'w{i}-{face}'
            available=sum(extensions.get((wall['id'],face),()))
            extra=available if options.get(key,{}).get('coverColumn',True) else 0
            result.append(dict(key=key,edit=f"{original.get('id',f'w{i}')}-{face}",name=f"{wall['name']} · {label}",
                               role=role,w=width+extra,h=height,columnExtension=extra,columnCoverage=available))
        if wall['thickness'] in CLOSED_WALL_DEPTHS:
            for face,label in (('start','起点端面'),('end','终点端面')):
                key=f'w{i}-{face}'
                available=sum(extensions.get((wall['id'],face),()))
                extra=available if options.get(key,{}).get('coverColumn',True) else 0
                result.append(dict(key=key,edit=f"{original.get('id',f'w{i}')}-{face}",name=f"{wall['name']} · {label}",
                                   role='exterior',wallEnd=face,w=wall['thickness']-2*COLUMN_SIZE+extra,h=height,
                                   columnExtension=extra,columnCoverage=available))
        raw_arches=original.get('arches',[original['arch']] if 'arch' in original else [])
        for a,(arch,src) in enumerate(zip(wall['arches'],raw_arches),1):
            identity=f'w{i}-a{a}'
            edit_id=src.get('id',identity)
            top,leg=arch['reach']-UNIT,height-UNIT
            for face,curve in ARC_LENGTH.items():
                total=top+curve+leg
                side='外侧' if face=='outer' else '内侧'
                for section,label,start,length in (('top','顶段',0,top),('bend','弧形框',top,curve),
                                                    ('leg','落地段',top+curve,leg)):
                    result.append(dict(key=f'{identity}-{section}-{face}',edit=f'{edit_id}-{section}-{face}',
                                       name=f"{wall['name']} · 拱形 {a} {label} · {side}",
                                       role='arch',section=section,w=arch['span'],h=length,
                                       index=a,face=face,legacyEdit=f'{edit_id}-{face}',
                                       legacyRange=[start,start+length,total]))
    for i,(prop,raw_prop) in enumerate(zip(layout['fixtures'],raw.get('fixtures',[])),1):
        if prop['kind']=='counter' and not prop.get('modelId'):
            result.append(dict(key=f'f{i}-front',edit=f"{raw_prop.get('id',f'f{i}')}-front",
                               name=prop['name']+' · 正面',role='counter',w=prop['width'],
                               h=min(950,layout['wallHeight'])*.945))
    surfaces=[]
    for surface in result:
        deleted=options.get(surface['key'],{}).get('deleted',False)
        if include_deleted or not deleted:
            surfaces.append(dict(surface,code=ARTWORK_SKU,deleted=deleted))
    return surfaces


def normalize_surface_options(layout,source):
    raw=source.get('surfaceOptions',{})
    if not isinstance(raw,dict):
        raise ValueError('单面画面设置格式无效。')
    if not raw:
        return {}
    options={}
    for surface in artwork_surfaces(layout,source):
        setting=raw.get(surface['edit'],{})
        if not isinstance(setting,dict):
            raise ValueError('单面画面设置格式无效。')
        cover=setting.get('coverColumn',True)
        deleted=setting.get('deleted',False)
        if type(cover) is not bool or type(deleted) is not bool:
            raise ValueError('请选择有效的立柱覆盖和画面状态。')
        if not cover or deleted:
            options[surface['key']]={**({} if cover else {'coverColumn':False}),
                                     **({'deleted':True} if deleted else {})}
    return options


def inside(width, depth, frame, a, b, w, d):
    x, y, c, s = frame
    return all(-1e-7 <= x + u*c - v*s <= width + 1e-7 and
               -1e-7 <= y + u*s + v*c <= depth + 1e-7
               for u in (a,a+w) for v in (b,b+d))


def projection_rect(frame,a,b,w,d):
    x,y,c,s=frame
    corners=[(x+u*c-v*s,y+u*s+v*c) for u in (a,a+w) for v in (b,b+d)]
    return corners, ((c,s),(-s,c))


def overlaps(first,second):
    a,axes_a=first
    b,axes_b=second
    for x,y in (*axes_a,*axes_b):
        left=[u*x+v*y for u,v in a]
        right=[u*x+v*y for u,v in b]
        if min(max(left),max(right))-max(min(left),min(right))<=1e-6:
            return False
    return True


def boundary_hit(frame,w,d,point):
    x,y,c,s=frame
    dx,dy=point[0]-x,point[1]-y
    u,v=dx*c+dy*s,-dx*s+dy*c
    e=1e-5
    return -e<=u<=w+e and -e<=v<=d+e and min(abs(u),abs(w-u),abs(v),abs(d-v))<=e


def right_angle(host,branch,throughs,limit):
    # Work in (host-run, branch-run) axes, keeping the two frame footprints distinct.
    c,s=basis(host['angle'])
    def ext(wall,axis):
        length,thickness=wall_plan_length(wall),wall['thickness']
        frame=plan_frame(wall['x'],wall['y'],length,thickness,wall['angle'])
        corners,_=projection_rect(frame,0,0,length,thickness)
        p,q=(c,s) if axis==0 else (-s,c)
        values=[x*p+y*q for x,y in corners]
        return min(values),max(values)
    hr=ext(host,0); br=ext(branch,0)
    hn=ext(host,1); bn=ext(branch,1)
    eps=1e-5
    run=min(hr[1],br[1])-max(hr[0],br[0])
    if run < -eps:
        return None
    sign=1 if bn[0]>=hn[1]-eps else -1 if bn[1]<=hn[0]+eps else 0
    if not sign:
        return None
    near=bn[0] if sign==1 else bn[1]
    face=hn[1] if sign==1 else hn[0]
    gap=abs(near-face)
    if gap>1.05:
        return None

    def coords(r,t):
        return r*c-t*s,r*s+t*c
    def result(code,r,direction,**data):
        return {'a':host['id'],'b':branch['id'],'angle':90,'part':code,'point':coords(r,face),
                'directions':(coords(direction,0),coords(0,sign)),**data}
    if host['thickness']!=62 or branch['thickness']!=62 or host.get('baseZ',0):
        return result(None,sum(br)/2,1,reason='双排或抬高主墙的连接待核对') if gap<eps else None
    sizes=panel_spans(host['length'])
    boundaries=[hr[0]]
    for span in sizes:
        boundaries.append(boundaries[-1]+span*UNIT)
    if branch.get('baseZ',0):
        if gap>eps or abs(run-62)>eps or limit is None:
            return result(None,sum(br)/2,1,reason='核对侧接框与主框的贴合面')
        mid=sum(br)/2
        for index,(begin,end) in enumerate(zip(boundaries,boundaries[1:])):
            low,high=sorted((begin,end))
            if not low<mid<high:
                continue
            # AC0017 has a fixed handedness. Set the adjacent bolt on its calibrated side.
            toward=sign
            adjacent=mid-62*toward
            aligned=abs((mid-low)%62-31)<eps and low<adjacent<high
            seam=0
            seats=[]
            bottom=branch['baseZ']
            top=bottom+wall_body_height(branch,limit)
            for count in layer_sizes(sizes[index],wall_body_height(host,limit)//UNIT)[:-1]:
                seam+=count*UNIT
                if aligned and bottom<seam<top and (seam-bottom)%62==0:
                    seats.append(seam)
            if seats:
                return result('FS62-AC0017',mid,-toward,seats=seats)
        return result(None,mid,1,reason='侧接框须对齐主框上下横缝和相邻孔位')
    if abs(run)<eps:
        if gap>eps:
            return None
        tip=min(hr[1],br[1])
        return result('FS62-AC0014',tip,1 if abs(tip-hr[0])<eps else -1)
    if abs(run-62)>eps:
        return result(None,sum(br)/2,1,reason='端面未覆盖一个完整的 62 mm 接触宽度') if gap<eps else None
    for tip in br:
        toward=1 if tip==br[0] else -1
        if any(abs(tip-p)<eps for p in boundaries[1:-1]):
            return result('FS62-AC0016',tip,toward,gap=gap)
        if all(abs(tip-p)>eps for p in hr):
            continue
        for peer in throughs:
            if peer is host or peer is branch or peer['thickness']!=62 or peer.get('baseZ',0) or peer['angle']%180!=host['angle']%180:
                continue
            pr=ext(peer,0)
            if abs(pr[1 if toward==1 else 0]-tip)<eps and all(abs(x-y)<eps for x,y in zip(ext(peer,1),hn)):
                return result('FS62-AC0016',tip,toward,gap=gap,peer=peer['id'])
        if gap<eps:
            return result('FS62-AC0015',tip+62*toward,toward)
    return result(None,sum(br)/2,1,reason='侧接位置需对齐端部或实际的直框竖缝') if gap<eps else None


def flush_end_lane(a,fa,b,fb,point):
    """Locate a 62 mm straight frame aligned with one outer row of a closed thick wall."""
    if a['thickness']==COLUMN_SIZE:
        a,fa,b,fb=b,fb,a,fa
    if a['thickness'] not in CLOSED_WALL_DEPTHS or b['thickness']!=COLUMN_SIZE or wall_post_inset(a):
        return None
    cx,cy=point
    nx,ny=-fa[3],fa[2]
    center=(fb[0]-fb[3]*COLUMN_SIZE/2,fb[1]+fb[2]*COLUMN_SIZE/2)
    across=(center[0]-fa[0])*nx+(center[1]-fa[1])*ny
    if min(abs(across-COLUMN_SIZE/2),abs(across-a['thickness']+COLUMN_SIZE/2))>1e-5:
        return None
    delta=(center[0]-cx)*nx+(center[1]-cy)*ny
    return (cx+delta*nx,cy+delta*ny)


def wall_connections(walls,parts=None,limit=None):
    shapes=[]
    for wall in walls:
        w,d=wall_plan_length(wall),wall['thickness']
        f=plan_frame(wall['x'],wall['y'],w,d,wall['angle'])
        shapes.append((wall,f,projection_rect(f,0,0,w,d)))
    result=[]
    for (a,fa,ra),(b,fb,rb) in combinations(shapes,2):
        if overlaps(ra,rb):
            if (wall_post_inset(a) or wall_post_inset(b)) and limit is not None:
                top_a=a.get('baseZ',0)+wall_body_height(a,limit)
                top_b=b.get('baseZ',0)+wall_body_height(b,limit)
                if min(top_a,top_b)>max(a.get('baseZ',0),b.get('baseZ',0)):
                    raise ValueError(f'「{a["name"]}」与「{b["name"]}」重叠，请为厚墙的四角立柱留出空间。')
            continue
        delta=abs(a['angle']-b['angle'])%180
        angle=min(delta,180-delta)
        if angle==90:
            first,second=(b,a) if a.get('baseZ',0) else (a,b)
            corner=right_angle(first,second,walls,limit) or right_angle(second,first,walls,limit)
            if corner:
                result.append(corner)
            continue
        points=[p for p in ra[0] if boundary_hit(fb,wall_plan_length(b),b['thickness'],p)]
        points.extend(p for p in rb[0] if boundary_hit(fa,wall_plan_length(a),a['thickness'],p))
        if not points:
            continue
        px,py=points[0]
        if angle==0 and not any(math.hypot(x-px,y-py)>1e-5 for x,y in points):
            continue
        if angle==0:
            def along(p):
                return (p[0]-fa[0])*fa[2]+(p[1]-fa[1])*fa[3]
            u=along(points[0])
            if min(abs(u),abs(u-wall_plan_length(a)))>1e-5 or any(abs(along(p)-u)>1e-5 for p in points):
                continue
        midpoint=tuple(sum(p[axis] for p in points)/len(points) for axis in (0,1))
        def inward(wall,frame):
            x,y,c,s=frame
            projection=(midpoint[0]-x)*c+(midpoint[1]-y)*s
            sign=1 if projection<=wall_plan_length(wall)/2 else -1
            return (c*sign,s*sign)
        ua,ub=inward(a,fa),inward(b,fb)
        part=None
        if angle==0 and not (a.get('baseZ',0) or b.get('baseZ',0)):
            if a['thickness']==b['thickness']==COLUMN_SIZE:
                part='FS62-AC0001'
            elif lane:=flush_end_lane(a,fa,b,fb,midpoint):
                part='FS62-AC0001'
                midpoint=lane
        result.append({'a':a['id'],'b':b['id'],'angle':angle,'part':part,
                       'point':midpoint,'directions':(ua,ub)})
    shared={frozenset((j['peer'],j['b'])) for j in result if j.get('peer')}
    return [j for j in result if j['part']!='FS62-AC0014' or frozenset((j['a'],j['b'])) not in shared]


def column_frame_contacts(column_rect, wall_frames):
    """Yield intact 62 mm upright rail ends touching a post face."""
    bounds, axes = column_rect
    for wall, frame, _ in wall_frames:
        if wall_post_inset(wall):
            continue
        x,y,c,s=frame
        if not any(abs(abs(c*u+s*v)-1)<1e-8 for u,v in axes):
            continue
        along=[(u-x)*c+(v-y)*s for u,v in bounds]
        across=[-(u-x)*s+(v-y)*c for u,v in bounds]
        low,high=min(across),max(across)
        length,thickness=wall['length'],wall['thickness']
        lanes=(0,thickness-COLUMN_SIZE) if thickness>COLUMN_SIZE else (0,)
        if not any(abs(low-lane)<1e-5 and abs(high-lane-COLUMN_SIZE)<1e-5 for lane in lanes):
            continue
        if abs(max(along))<1e-5:
            end,direction=0,1
        elif abs(min(along)-length)<1e-5:
            end,direction=length,-1
        else:
            continue
        center=(low+high)/2
        yield wall,end,(x+end*c-center*s,y+end*s+center*c),(direction*c,direction*s)


def column_screw_seats(wall,end,column_height,limit):
    """Select the matching wall hole axes on each mounted frame edge."""
    spans=panel_spans(wall['length'])
    span=spans[-1] if end else spans[0]
    bottom=wall.get('baseZ',0)
    seats=[]
    for units in layer_sizes(span,wall_body_height(wall,limit)//UNIT):
        top=bottom+units*UNIT
        common=min(top,column_height)-bottom
        if common>=UNIT:
            last=min(top-COLUMN_SIZE//2,column_height-TOP_CAP)
            holes=range(bottom+COLUMN_SIZE//2,last+1,COLUMN_SIZE)
            seats.extend([holes[2],*([holes[len(holes)//2]] if common>MIDDLE_THRESHOLD else []),holes[-3]])
        bottom=top
    return seats


def validate_columns(items,walls,width,depth,height):
    if not isinstance(items,list) or len(items)>28:
        raise ValueError('最多支持 28 根立柱。')
    if not items:
        return [],[],set()
    columns=[]
    joints=[]
    shared=set()
    wall_frames=[]
    for wall in walls:
        length=wall_plan_length(wall)
        frame=plan_frame(wall['x'],wall['y'],length,wall['thickness'],wall['angle'])
        wall_frames.append((wall,frame,projection_rect(frame,0,0,length,wall['thickness'])))
    wall_rects=[rect for _,_,rect in wall_frames]
    post_rects=[]
    for index,item in enumerate(items,1):
        if not isinstance(item,dict):
            raise ValueError(f'第 {index} 根立柱格式无效。')
        angle=item.get('angle',0)
        if type(angle) is not int or angle not in WALL_ANGLES:
            raise ValueError(f'第 {index} 根立柱的角度无效。')
        x=position(item.get('x'),f'第 {index} 根立柱的横向位置',width)
        y=position(item.get('y'),f'第 {index} 根立柱的纵向位置',depth)
        frame=plan_frame(x,y,COLUMN_SIZE,COLUMN_SIZE,angle)
        if not inside(width,depth,frame,0,0,COLUMN_SIZE,COLUMN_SIZE):
            raise ValueError(f'第 {index} 根立柱伸出地台，请移动立柱。')
        rect=projection_rect(frame,0,0,COLUMN_SIZE,COLUMN_SIZE)
        if any(overlaps(rect,other) for other in post_rects):
            raise ValueError(f'第 {index} 根立柱与另一根立柱重叠，请调整位置。')
        if any(overlaps(rect,other) for other in wall_rects):
            raise ValueError(f'第 {index} 根立柱与墙体重叠，请将立柱对齐墙端。')
        post_rects.append(rect)
        contacts=list(column_frame_contacts(rect,wall_frames))
        requested=item.get('height')
        if requested is None:
            resolved=max((wall.get('baseZ',0)+wall_body_height(wall,height) for wall,*_ in contacts),
                         default=(height-DECK)//UNIT*UNIT)
        else:
            resolved=integer(requested,f'第 {index} 根立柱含封盖高度',UNIT,height-DECK)
        identifier=f'p{index}'
        name=item.get('name')
        columns.append({'id':identifier,'name':name.strip()[:32] if isinstance(name,str) and name.strip() else f'立柱 {index}',
                        'x':x,'y':y,'angle':angle,'height':resolved})
        for wall,end,point,direction in contacts:
            seats=column_screw_seats(wall,end,resolved,height)
            joint={'a':wall['id'],'b':identifier,'kind':'column','angle':90,'part':'FS62-AC0027' if seats else None,
                   'point':point,'directions':(direction,),'seats':seats}
            if not seats:
                joint['reason']='立柱与框边没有足够的共同螺孔区间'
            joints.append(joint)
        shared.update(frozenset((a[0]['id'],b[0]['id'])) for a,b in combinations(contacts,2))
    return columns,joints,shared


def validate_layout(source):
    if not isinstance(source, dict):
        raise ValueError('平面布局格式无效。')
    width = integer(source.get('width'), '正面宽', 992, 24000)
    depth = integer(source.get('depth'), '进深', 992, 24000)
    height = integer(source.get('height'), '限高', DECK + UNIT, 6000)
    items = source.get('walls', [])
    if not isinstance(items, list) or len(items) > 28:
        raise ValueError('最多支持 28 道墙体。')
    walls = []
    wall_ids={}
    arch_rectangles=[]
    arch_units=0
    for i, wall in enumerate(items, 1):
        if not isinstance(wall, dict):
            raise ValueError(f'第 {i} 道墙体格式无效。')
        axis = wall.get('axis')
        legacy = 'angle' not in wall
        angle = wall.get('angle', {'x':0,'y':90}.get(axis) if isinstance(axis,str) else None)
        if type(angle) is not int or angle not in WALL_ANGLES:
            raise ValueError(f'第 {i} 道墙的角度须为 0° 到 315° 的 45° 倍数，或 60°、-45°、-60°、-90°。')
        x = position(wall.get('x'),f'第 {i} 道墙的横向位置',width)
        y = position(wall.get('y'),f'第 {i} 道墙的纵向位置',depth)
        length = integer(wall.get('length'), f'第 {i} 道墙的长度', UNIT, math.floor(math.hypot(width,depth)))
        thickness = wall.get('thickness')
        finish = wall.get('finish')
        if length % UNIT or type(thickness) is not int or thickness not in (*THICKNESSES, *LEGACY_WALL_DEPTHS) or not isinstance(finish,str) or finish not in FINISHES:
            raise ValueError(f'第 {i} 道墙的模数、墙厚或面材无效。')
        corner_mode=wall.get('cornerMode','connectors')
        if corner_mode not in ('connectors','posts') or (corner_mode=='posts' and thickness not in CLOSED_WALL_DEPTHS):
            raise ValueError(f'第 {i} 道墙体需要可拼装的厚度才能使用四角立柱。')
        plan_length=wall_plan_length(wall)
        frame = plan_frame(x,y,plan_length,thickness,angle)
        if not inside(width,depth,frame,0,0,plan_length,thickness):
            raise ValueError(f'第 {i} 道墙伸出地台，请移动墙体或扩大地台。')
        name = wall.get('name')
        kind = wall.get('kind')
        item = {
            'id':f'w{i}', 'name':name[:32] if isinstance(name, str) and name.strip() else f'墙体 {i}',
            'x':x, 'y':y, 'length':length, 'thickness':thickness, 'angle':angle, 'axis':'y' if angle%180==90 else 'x', 'finish':finish,
            'kind':kind if kind in ('tower','portal') else 'wall',
        }
        if corner_mode=='posts':
            item['cornerMode']='posts'
        if isinstance(wall.get('id'),str):
            wall_ids[wall['id']]=item['id']
        door_sku=wall.get('doorSku')
        if door_sku is not None:
            if (not isinstance(door_sku,str) or door_sku not in DOOR_HEIGHTS
                    or length!=2*UNIT or thickness!=COLUMN_SIZE or corner_mode!='connectors'
                    or wall.get('baseZ',0) or DOOR_HEIGHTS[door_sku]+DECK>height):
                raise ValueError(f'第 {i} 道门需要使用可用的 992 mm 成品门，且必须落地并满足限高。')
            item.update(kind='door',doorSku=door_sku,finish='bare',height=DOOR_HEIGHTS[door_sku])
            if wall.get('doorReversed') is True:
                item['doorReversed']=True
        base_z=integer(wall.get('baseZ',0),'框底抬高量',0,height-DECK-UNIT)
        if base_z:
            item['baseZ']=base_z
        if not door_sku and wall.get('height') is not None:
            nominal=integer(wall['height'],f'第 {i} 道墙的高度',UNIT,6000-DECK)
            if nominal%UNIT:
                raise ValueError(f'第 {i} 道墙的高度应按照 {UNIT} mm 模数设置。')
            item['height']=nominal
        arches=wall.get('arches',[wall['arch']] if 'arch' in wall else [])
        if not isinstance(arches,list) or len(arches)+len(arch_rectangles)>40:
            raise ValueError('顶部造型格式无效或超过 40 件。')
        if arches and door_sku:
            raise ValueError('成品门不能作为顶部拱形的依附墙。')
        if arches and base_z:
            raise ValueError('带顶部拱形的主框从地台面起装。')
        item['arches']=[]
        for arch in arches:
            if not isinstance(arch, dict):
                raise ValueError(f'第 {i} 道墙的顶部拱形格式无效。')
            side=arch.get('side')
            if type(side) is not int or side not in (-1,1):
                raise ValueError('请选择拱形相对于墙体的伸出方向。')
            if legacy and angle==90:
                side=-side
            reach=integer(arch.get('reach'),'门架伸出深度',1,max(width,depth))
            span=arch.get('span',min(ARCH_SPANS[-1],length))
            if 'rise' in arch and 'span' not in arch:
                # Previous drafts stored a curved canopy instead of a modular portal.
                max_reach=ARCH_MAX_REACH
                if legacy and angle==90:
                    max_reach=min(max_reach,x if side==1 else width-x-thickness)
                elif legacy:
                    max_reach=min(max_reach,depth-y-thickness if side==1 else y)
                max_reach=max_reach//UNIT*UNIT
                reach=max(ARCH_MIN_REACH,min((reach+UNIT//2)//UNIT*UNIT,max_reach))
            span=integer(span,'门架带宽',UNIT,length)
            if span not in ARCH_SPANS:
                raise ValueError('门架带宽可选择 496 或 992 mm。')
            offset=integer(arch.get('offset',length-span if angle==90 else (length-span)//2),'沿墙偏移',0,length-span)
            if not ARCH_MIN_REACH<=reach<=ARCH_MAX_REACH or reach%UNIT:
                raise ValueError('门架伸出长度按 496 mm 模数设置，最短 992 mm，最长 3968 mm。')
            b=thickness if side==1 else -reach
            start=offset+wall_post_inset(item)
            if not inside(width,depth,frame,start,b,span,reach) or wall_body_height(item,height)<2*UNIT:
                raise ValueError(f'第 {i} 道墙的门架需要足够的地台空间和至少 992 mm 墙高。')
            projection=projection_rect(frame,start,b,span,reach)
            if any(overlaps(projection,other) for other in arch_rectangles):
                raise ValueError('顶部拱形的覆盖范围有重叠，请调整摆放位置。')
            arch_rectangles.append(projection)
            arch_units+=span//UNIT*((reach+wall_body_height(item,height))//UNIT-1)
            item['arches'].append({'side':side,'reach':reach,'span':span,'offset':offset})
        walls.append(item)
    if sum(w['length']//UNIT * (2 if w['thickness'] > 62 else 1) for w in walls) > 140:
        raise ValueError('当前平面超出 Demo 的实体渲染容量，请精简墙体。')
    if arch_units>280:
        raise ValueError('当前门架超出 Demo 的实体渲染容量，请减小带宽或伸出深度。')
    columns,column_joints,shared=validate_columns(source.get('columns',[]),walls,width,depth,height)
    props = source.get('fixtures', [])
    if not isinstance(props,list) or len(props)>35:
        raise ValueError('最多支持 35 件展具示意。')
    fixtures = []
    models = load_fixture_models() if any(isinstance(prop,dict) and prop.get('modelId') for prop in props) else {}
    for prop in props:
        if not isinstance(prop,dict):
            raise ValueError('展具格式无效。')
        kind=prop.get('kind')
        if kind not in KINDS:
            raise ValueError('展具类别无效。')
        x=position(prop.get('x'),'展具横向位置',width)
        y=position(prop.get('y'),'展具纵向位置',depth)
        diagonal=math.floor(math.hypot(width,depth))
        w=integer(prop.get('width'),'展具宽',1,diagonal)
        d=integer(prop.get('depth'),'展具深',1,diagonal)
        name=prop.get('name')
        if 'angle' in prop:
            angle=prop['angle']
            if type(angle) not in (int,float) or not 0<=angle<360:
                raise ValueError('展具角度应在 0° 至 360° 以内。')
        else:
            rotation=prop.get('rotation',90 if d>w else 0)
            if type(rotation) is not int or rotation not in (0,90,180,270):
                raise ValueError('旧版展具的旋转角度无效。')
            angle=(-rotation)%360
            if rotation%180:
                w,d=d,w
        model_id=prop.get('modelId')
        asset=None
        if model_id:
            asset=models.get(model_id) if isinstance(model_id,str) else None
            if asset is None or asset['kind']!=kind or not asset['path'].is_file():
                raise ValueError('所选展具型号不可用，请在平面布局中重新选择。')
            if (w,d)!=(asset['width'],asset['depth']):
                raise ValueError(f"{asset['name']} 的占地尺寸与所选型号不符，请重新选择该型号。")
            if asset['height']+DECK>height:
                raise ValueError(f"{asset['name']} 的高度超过展台限高。")
        if not inside(width,depth,plan_frame(x,y,w,d,angle),0,0,w,d):
            raise ValueError('展具旋转后超出地台，请调整位置或角度。')
        fixture={'kind':kind,'name':name[:32] if isinstance(name,str) else '展具',
                 'x':x,'y':y,'width':w,'depth':d,'angle':angle}
        if asset:
            fixture['modelId']=model_id
        fixtures.append(fixture)
    brief=source.get('brief',{})
    if not isinstance(brief,dict):
        raise ValueError('方案要求格式无效。')
    requirements={}
    for field,limit in [('theme',80),('decor',800)]:
        value=brief.get(field,'')
        if not isinstance(value,str) or len(value)>limit:
            raise ValueError('主题或装饰要求超过可填写长度。')
        requirements[field]=value.strip()
    choices=source.get('cornerParts',{})
    if not isinstance(choices,dict):
        raise ValueError('直角连接件设置无效。')
    parts={}
    for key,part in choices.items():
        pair=key.split(':')
        if len(pair)!=2 or part not in CORNER_PARTS:
            raise ValueError('请选择产品库中的直角连接件。')
        if all(i in wall_ids for i in pair):
            parts[':'.join(sorted(wall_ids[i] for i in pair))]=part
    direct=[joint for joint in wall_connections(walls,parts,height)
            if frozenset((joint['a'],joint['b'])) not in shared]
    joints=direct+column_joints
    door_ids={wall['id'] for wall in walls if wall.get('doorSku')}
    for joint in joints:
        if door_ids.intersection((joint['a'],joint['b'],joint.get('peer'))):
            if joint.get('kind')=='column':
                expected='FS62-AC0028'
            else:
                expected={'FS62-AC0015':'FS62-AC0029','FS62-AC0016':'FS62-AC0029',
                          'FS62-AC0001':'FS62-AC0030'}.get(joint['part'],'')
            joint.update(part=None,doorConnector=expected)
    layout={'width':width,'depth':depth,'height':height,'wallHeight':(height-DECK)//UNIT*UNIT,
            'walls':walls,'columns':columns,'fixtures':fixtures,'brief':requirements,
            'cornerParts':parts,'connections':joints}
    options=normalize_surface_options(layout,source)
    if options:
        layout['surfaceOptions']=options
    return layout
