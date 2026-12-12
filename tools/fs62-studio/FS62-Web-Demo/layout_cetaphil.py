"""FS62 layout inferred from the two supplied TW66_BK_032_BEAU perspectives."""

from layout_chatgpt import InferenceError
from layout_model import DECK, UNIT, basis, inside, overlaps, plan_frame, projection_rect, validate_layout


def build_cetaphil(known):
    width, depth = known.get('width', 6000), known.get('depth', 6000)
    span, thickness = 2*UNIT, 62
    core = span + thickness
    height = 7*UNIT + DECK
    c, s = basis(45)

    def project(u, v):
        return width/2+u*c-v*s, depth/2+u*s+v*c

    def footprint(u, v, w, d, angle):
        x, y = project(u, v)
        ac, as_ = basis(angle)
        return {'x':x-(abs(w*ac)+abs(d*as_))/2, 'y':y-(abs(w*as_)+abs(d*ac))/2}

    half = core/2
    reach = min(8, int(((min(width,depth)/2-120)/c-half-span/2)//UNIT))*UNIT
    if reach<2*UNIT:
        raise InferenceError('四向拱形需要更多地台空间，请增大正面宽和进深。',422)

    walls=[]
    occupied=[]
    fixtures=[]
    # Pinwheel joints keep the four frame ends flush without occupying the same space.
    sides = (
        ('右后', -thickness/2, -half+thickness/2, 45, -1, 0, -1),
        ('右前', half-thickness/2, -thickness/2, -45, 1, 1, 0),
        ('左前', thickness/2, half-thickness/2, 45, 1, 0, 1),
        ('左后', -half+thickness/2, thickness/2, -45, -1, -1, 0),
    )
    for index,(label,u,v,angle,side,du,dv) in enumerate(sides,1):
        wall={'id':f'w{index}','name':f'中央展示核 · {label}拱带','length':span,'thickness':thickness,
              'angle':angle,'finish':'green','kind':'wall',**footprint(u,v,span,thickness,angle),
              'arches':[{'side':side,'reach':reach,'span':span,'offset':0}]}
        walls.append(wall)
        frame=plan_frame(wall['x'],wall['y'],span,thickness,angle)
        occupied.extend([projection_rect(frame,0,0,span,thickness),
                         projection_rect(frame,0,reach if side==1 else -reach,span,thickness)])
        facing_core=(angle+(180 if side==1 else 0))%360
        for name,distance,rotation in (('外侧',half+reach-240,facing_core),('中央',half+180,(facing_core+180)%360)):
            w,d=760,320
            fixtures.append({'kind':'display','name':f'{label}{name}陈列架','width':w,'depth':d,'angle':rotation,
                             **footprint(du*distance,dv*distance,w,d,rotation)})

    for label,x,y,w,d,angle,kind in (
        ('前场接待台',.48,.88,1050,580,0,'counter'),
        ('左侧洽谈',.16,.49,1100,820,90,'meeting'),
        ('右侧洽谈',.84,.49,1100,820,90,'meeting'),
    ):
        fixtures.append({'kind':kind,'name':label,'x':width*x-(w if angle==0 else d)/2,
                         'y':depth*y-(d if angle==0 else w)/2,'width':w,'depth':d,'angle':angle})

    priority={'counter':0,'display':1,'meeting':2}
    placed=set()
    for i in sorted(range(len(fixtures)),key=lambda i:priority[fixtures[i]['kind']]):
        fixture=fixtures[i]
        w,d=fixture['width'],fixture['depth']
        frame=plan_frame(fixture['x'],fixture['y'],w,d,fixture['angle'])
        rect=projection_rect(frame,0,0,w,d)
        if inside(width,depth,frame,0,0,w,d) and not any(overlaps(rect,part) for part in occupied):
            placed.add(i)
            occupied.append(rect)
    layout=validate_layout({'width':width,'depth':depth,'height':height,'walls':walls,
                            'fixtures':[fixture for i,fixture in enumerate(fixtures) if i in placed],
                            'brief':{'theme':'Cetaphil 丝塔芙 · 护肤品体验岛',
                                     'decor':'白色与草本绿，绿色连续拱带，外侧用 CLASSIC 与 FUZZY BEDDING 交替展示。中央品牌核四面陈列，前场白色接待台，两侧保留洽谈，灰色植绒地毯。'}})
    crown=min(half+2*UNIT,(min(width,depth)/2-120)/(2*c))
    checks=[
        '两张图按同一座四面开放的岛式展台还原。四条顶部拱带分别从中央展示核向四角伸出。',
        f'拱带宽 {span} mm，伸出 {reach} mm。总高 {height} mm 是按 FS62 模数拟合的初稿。',
        '拱端与中央保留产品陈列，近侧保留独立接待台。洽谈桌椅与展具尺寸为估算。',
        '上方环形品牌带按橙色虚线标识照片投影。悬挂、灯具与支撑没有足够依据，三维和清单暂按下方结构测试。',
    ]
    if len(placed)<len(fixtures):
        checks.append('按填写的地台尺寸省去一部分放不下的展具，保留四向拱带和开放入口。')
    return {'layout':layout,'checks':checks,'overhead':{'label':'环形品牌带',
            'outline':[project(u*crown,v*crown) for u,v in ((-1,-1),(1,-1),(1,1),(-1,1))]},
            'note':'中央四面展示核连接四条对角拱带，四条边保持开放。主接待在近侧，拱端和核心两处均有展品。'}
