"""Fit image-derived orthogonal components to FS62 modules before validating layouts."""
from itertools import combinations

from layout_model import DOOR_HEIGHTS, UNIT, wall_body_height


def bounds(wall, axis):
    run = wall['length'] if wall['axis'] == axis else wall['thickness']
    return wall[axis], wall[axis] + run


def intersects(a, b, height):
    return (
        min(a.get('baseZ',0)+wall_body_height(a,height), b.get('baseZ',0)+wall_body_height(b,height))
        > max(a.get('baseZ',0), b.get('baseZ',0))
        and all(min(bounds(a,key)[1],bounds(b,key)[1]) > max(a[key],b[key]) for key in ('x','y'))
    )


def fit_supports(walls, width, depth, height):
    """Use nearby box faces as anchors. Return uncertainty when two faces cannot share a module."""
    limits = {'x':width,'y':depth}
    fixed = set()
    notes = []
    for wall in walls:
        if wall['thickness'] != 62:
            continue
        axis = wall['axis']
        cross = 'y' if axis == 'x' else 'x'
        start,end = bounds(wall,axis)
        target = wall[cross]+31
        supports = [
            (i,block) for i,block in enumerate(walls)
            if block['thickness']>62 and block['length']<=2*UNIT and not block.get('baseZ',0)
            and wall.get('baseZ',0)<wall_body_height(block,height)
            and bounds(block,cross)[0]-62 <= target <= bounds(block,cross)[1]+62
        ]
        near = min((p for p in supports if abs(bounds(p[1],axis)[1]-start)<=UNIT),
                   key=lambda p:abs(bounds(p[1],axis)[1]-start),default=None)
        far = min((p for p in supports if p!=near and abs(p[1][axis]-end)<=UNIT),
                  key=lambda p:abs(p[1][axis]-end),default=None)
        if not (near or far):
            continue
        anchors = [p[1] for p in (near,far) if p]
        cross_low = max(p[cross] for p in anchors)
        cross_high = min(bounds(p,cross)[1] for p in anchors)-62
        if cross_low > cross_high:
            notes.append(f'「{wall["name"]}」两端的支撑面未能对齐，请核对。')
            continue
        new_side = min(cross_high,max(cross_low,wall[cross]))
        left = bounds(near[1],axis)[1] if near else start
        right = far[1][axis] if far else end
        if not near:
            left = right-wall['length']
        if not far:
            right = left+wall['length']
        length = wall['length'] if wall.get('marked_length') else max(UNIT,round((right-left)/UNIT)*UNIT)
        shifts = [(near,left) if near else (far,right-length)]
        if near and far:
            shifts = [(far,left),(near,right-length)]
        for anchor, new_start in shifts:
            index, block = anchor
            face = block[axis] if anchor is far else bounds(block,axis)[1]
            align_to = new_start+length if anchor is far else new_start
            shift = align_to-face
            if abs(shift)>UNIT//2 or (shift and index in fixed):
                continue
            candidate = {**wall,axis:new_start,cross:new_side,'length':length}
            moved = {**block,axis:block[axis]+shift}
            if not (0<=new_start<=limits[axis]-length and 0<=moved[axis] and bounds(moved,axis)[1]<=limits[axis]):
                continue
            other_supports = [other for _,other in supports if other is not block]
            if intersects(candidate,moved,height) or any(intersects(candidate,other,height) for other in other_supports):
                continue
            if shift and any(other is not block and other is not wall and
                             intersects(moved,other,height) and not intersects(block,other,height) for other in walls):
                continue
            if length!=wall['length']:
                notes.append(f'「{wall["name"]}」为贴合转角墩，估算墙长由 {wall["length"]} 调整为 {length} mm。')
            wall.update(candidate)
            block.update(moved)
            fixed.update(anchor[0] for anchor in (near,far) if anchor)
            break
        else:
            notes.append(f'「{wall["name"]}」与相邻立边的净距无法按 496 mm 模数同时贴合，保留待核对。')
    return notes


def room_partitions(name, x, y, w, d, door_side, height, finish):
    """Return 62 mm room partitions and a stock door if the entrance side is known."""
    faces = [('front','x',x+62,y+d+62,w),('back','x',x+62,y,w),
             ('left','y',x,y+62,d),('right','y',x+w+62,y+62,d)]
    walls = []
    labels = {'front':'前隔墙','back':'后隔墙','left':'左隔墙','right':'右隔墙'}
    for side,axis,px,py,length in faces:
        wall = dict(name=name+' · '+labels[side],axis=axis,x=px,y=py,length=length,thickness=62,
                    height=height,kind='wall',finish=finish)
        if side==(door_side if door_side!='unknown' else 'front'):
            leg = (length-2*UNIT)//2//UNIT*UNIT
            for offset, segment in ((0,leg),(leg+2*UNIT,length-leg-2*UNIT)):
                if segment:
                    walls.append({**wall,axis:wall[axis]+offset,'length':segment})
            sku=max((code for code,h in DOOR_HEIGHTS.items() if h<=height),key=DOOR_HEIGHTS.get,default=None)
            if sku and door_side!='unknown':
                walls.append({**wall,axis:wall[axis]+leg,'name':name+' · 成品门',
                              'length':2*UNIT,'kind':'door','doorSku':sku,'height':DOOR_HEIGHTS[sku]})
        else:
            walls.append(wall)
    return walls


def collision_notes(walls, height):
    return [f'「{a["name"]}」与「{b["name"]}」实体范围重叠，请调整。'
            for a,b in combinations(walls,2) if intersects(a,b,height)]
