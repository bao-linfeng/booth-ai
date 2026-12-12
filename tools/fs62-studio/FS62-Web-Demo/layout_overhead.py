"""Fit photo-derived top structures to the supported FS62 arch geometry."""

from layout_model import (
    ARCH_MAX_REACH, ARCH_MIN_REACH, ARCH_SPANS, COLUMN_SIZE, UNIT, inside, overlaps,
    plan_frame, portal_mount_seats, projection_rect, wall_body_height,
)

SIDES={'x':{'front':1,'back':-1},'y':{'left':1,'right':-1}}
TOP_LABELS={
    'wall_arch':'依墙单弧拱带','double_arch':'双端圆弧拱带',
    'flat_bridge':'平放横接顶段','upright_fascia':'竖放造型挂眉',
    'canopy':'顶棚','hanging_sign':'吊挂顶招','other':'异形顶部',
}


def wall_frame(wall):
    return plan_frame(wall['x'],wall['y'],wall['length'],wall['thickness'],0 if wall['axis']=='x' else 90)


def rectangle(x,y,w,d):
    return [(x,y),(x+w,y),(x+w,y+d),(x,y+d)]


def arch_projection(wall,arch,*,leg=False):
    depth=COLUMN_SIZE if leg else arch['reach']
    start=wall['thickness']+arch['reach']-depth if arch['side']==1 else -arch['reach']
    return projection_rect(wall_frame(wall),arch['offset'],start,arch['span'],depth)


def fit_arch(wall,item,box,walls,width,depth,limit):
    axis=wall['axis']
    direction=item.get('direction')
    side=SIDES[axis].get(direction) if isinstance(direction,str) else None
    height=wall_body_height(wall,limit)
    if not side or wall['thickness']!=COLUMN_SIZE or height<2*UNIT:
        return None
    x,y,w,d=box
    across,reach,along,cross=(w,d,x,y) if axis=='x' else (d,w,y,x)
    axis_sense=side if axis=='x' else -side
    cross_axis='y' if axis=='x' else 'x'
    face=wall[cross_axis]+(wall['thickness'] if axis_sense==1 else 0)
    near=cross if axis_sense==1 else cross+reach
    if abs(near-face)>UNIT//2 or not ARCH_MIN_REACH-UNIT//2<=reach<=ARCH_MAX_REACH:
        return None
    span=min(ARCH_SPANS,key=lambda size:abs(size-across))
    if abs(span-across)>UNIT//2 or wall['length']<span:
        return None
    length=min(ARCH_MAX_REACH//UNIT*UNIT,max(ARCH_MIN_REACH,round(reach/UNIT)*UNIT))
    desired=along+(across-span)/2-wall[axis]
    if not -UNIT//2<=desired<=wall['length']-span+UNIT//2:
        return None
    offsets=sorted(range(0,wall['length']-span+1,COLUMN_SIZE),key=lambda offset:abs(offset-desired))
    existing=[arch_projection(host,arch) for host in walls for arch in host.get('arches',[])]
    supports=[other for other in walls if other is not wall]
    for offset in offsets:
        if abs(offset-desired)>UNIT//2:
            break
        arch=dict(span=span,reach=length,side=side,offset=offset)
        start=wall['thickness'] if side==1 else -length
        if not inside(width,depth,wall_frame(wall),offset,start,span,length) or not portal_mount_seats(wall,arch):
            continue
        roof=arch_projection(wall,arch)
        foot=arch_projection(wall,arch,leg=True)
        if any(overlaps(roof,other) for other in existing):
            continue
        possible_leg=None
        for other in supports:
            base=other.get('baseZ',0)
            top=base+wall_body_height(other,limit)
            footprint=projection_rect(wall_frame(other),0,0,other['length'],other['thickness'])
            if base<height and overlaps(foot,footprint):
                # The model may have recorded the arch leg as a wall. Require an explicit
                # association and the same module footprint before replacing it.
                if (type(item.get('leg_wall')) is int and other.get('sourceIndex')==item['leg_wall']
                        and not base and not other.get('doorSku') and not other.get('arches')
                        and not other.get('marked_length') and other['kind']=='wall'
                        and other['axis']==axis and other['thickness']==COLUMN_SIZE and other['length']==span
                        and all(abs(a-b)<=COLUMN_SIZE for ab,bb in zip(foot[0],footprint[0]) for a,b in zip(ab,bb))):
                    possible_leg=other
                    continue
                break
            if base<height and top>height-COLUMN_SIZE and overlaps(roof,footprint):
                break
        else:
            return arch,possible_leg
    return None


def add_top_structures(walls,structures,width,depth,height,parse_box,notes):
    remarks=[]
    if not isinstance(structures,list):
        return remarks
    remaining=280
    for item in structures[:16]:
        kind=item.get('kind') if isinstance(item,dict) else None
        if not isinstance(kind,str) or kind not in TOP_LABELS:
            continue
        title=item.get('name')
        name=title[:32] if isinstance(title,str) and title.strip() else TOP_LABELS[kind]
        try:
            box=parse_box(item,width,depth)
        except ValueError:
            notes.append(f'「{name}」已识别，平面投影位置待确认。')
            continue
        placement=None
        host_number=item.get('host_wall')
        if kind=='wall_arch' and item.get('visibility')!='unclear' and type(host_number) is int:
            candidates=[wall for wall in walls if wall.get('sourceIndex')==host_number
                        and not wall.get('baseZ') and not wall.get('doorSku')]
            for host in candidates:
                placement=fit_arch(host,item,box,walls,width,depth,height)
                if not placement:
                    continue
                arch,leg=placement
                units=arch['span']//UNIT*((arch['reach']+wall_body_height(host,height))//UNIT-1)
                if units>remaining:
                    placement=None
                    continue
                remaining-=units
                existing=host.setdefault('arches',[])
                host['angle']=0 if host['axis']=='x' else 90
                existing.append(arch)
                if leg is not None:
                    walls.remove(leg)
                notes.append(f'「{name}」已接到「{host["name"]}」，宽 {arch["span"]} mm，伸出 {arch["reach"]} mm。')
                break
        if not placement:
            reason='依附墙、孔位、跨度或落地位置待核对' if kind=='wall_arch' else '顶部结构及固定方式待核对'
            remarks.append(dict(name=name,kind=kind,outline=rectangle(*box),reason=reason))
    return remarks
