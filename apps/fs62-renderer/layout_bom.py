"""Material quantities and artwork dimensions for the current FS62 draft."""

from collections import Counter, defaultdict
import re

from fixture_catalog import load_fixture_models
from layout_model import TOP_CAP, BOTTOM_CAP, COLUMN_SIZE, DOOR_HEIGHTS, artwork_surfaces, portal_mount_seats, thick_wall_posts, wall_post_inset

PARTS = {
    'FS62-AC0001': ('连接与紧固件', '大螺栓组合件', '框间拼接与对应转角', '套'),
    'FS62-AC0002': ('连接与紧固件', '转角连接螺丝', '用于直角连接件', '个'),
    'FS62-AC0027': ('连接与紧固件', '立柱连接大螺丝', '墙端与立柱连接，按短边孔位计量', '个'),
    'FS62-AC0031': ('立柱与封盖', '62 立柱封盖', '每根立柱上、下各装 1 个，每端外露 10 mm', '个'),
}


def dimensions(width,height):
    return f'{width:g} × {height:g} mm'


def estimate(layout,quantities):
    rows=[]

    def add(group,name,spec,qty,unit,code=''):
        rows.append(dict(group=group,name=name,spec=spec,qty=qty,unit=unit,code=code))

    for code,qty in sorted(quantities.items(),key=lambda item:('AC' in item[0],item[0])):
        if code in DOOR_HEIGHTS:
            add('门模块','FS62 成品门',dimensions(992,DOOR_HEIGHTS[code]),qty,'樘',code)
            continue
        straight=re.fullmatch(r'FS62-(\d+)x(\d+)',code)
        if straight:
            add('实体直框','带孔铝直框',dimensions(*map(int,straight.groups())),qty,'片',code)
            continue
        curved=re.fullmatch(r'FS62-4Y992×(\d+)',code)
        if curved:
            add('实体弧形框','带孔弧形框',f'{curved[1]} mm 带宽 · 门架弯段',qty,'片',code)
            continue
        if code=='W3094':
            lengths=Counter(column['height']-TOP_CAP-BOTTOM_CAP for column in layout.get('columns',[]))
            lengths.update(post['height']-TOP_CAP-BOTTOM_CAP for wall in layout['walls']
                           for post in thick_wall_posts(wall,layout['height']))
            for cut,count in sorted(lengths.items()):
                add('立柱与封盖','62 立柱',f'截面 {dimensions(COLUMN_SIZE,COLUMN_SIZE)} · 下料长 {cut} mm',count,'根',code)
            continue
        group,name,spec,unit=PARTS.get(code,('连接与紧固件','90° 转角连接件','按平面所选形式','件'))
        add(group,name,spec,qty,unit,code)

    art=artwork_surfaces(layout,layout)
    for surface in art:
        add('画面排版',surface['name'],dimensions(surface['w'],round(surface['h'],1)),1,'面',surface['code'])

    models=load_fixture_models() if any(prop.get('modelId') for prop in layout['fixtures']) else {}
    for prop in layout['fixtures']:
        model=models.get(prop.get('modelId'))
        spec=dimensions(prop['width'],prop['depth'])
        if model:
            size=f"{prop['width']} × {prop['depth']} × {model['height']} mm"
            spec=(model['name']+' · ' if model['name']!=prop['name'] else '')+size
        add('展具',prop['name'],spec,1,'组' if prop['kind']=='meeting' else '件',model.get('sku','') if model else '')

    area=round(layout['width']*layout['depth']/1_000_000,3)
    add('地面','灰色植绒地毯',dimensions(layout['width'],layout['depth'])+' · 净铺设面积',area,'m²')
    notes=[]
    if art:
        notes.append('画面包边及裁切损耗待下单前复核。')
    if any(surface.get('section')=='bend' for surface in art):
        notes.append('弧形框按每片框的内、外侧独立展开和计量。')
    if any(surface.get('columnExtension') for surface in art):
        notes.append('带柱 90° 转角的外侧画面尺寸已按每个柱端计入 58 mm 外延。')
    mounted=defaultdict(list)
    column_joints=[joint for joint in layout['connections'] if joint.get('kind')=='column']
    for joint in column_joints:
        if joint['part']=='FS62-AC0027':
            mounted[joint['b']].append(joint)
    arches=[(wall,arch) for wall in layout['walls'] for arch in wall['arches']]
    if arches:
        notes.append('拱带内部直框和弧框按同轴孔位计入 AC0001。拱带接墙按已对齐的孔位计入 AC0015 和 AC0002。')
    if any(not portal_mount_seats(wall,arch) for wall,arch in arches):
        notes.append('部分拱带接墙处未找到可固定的共同孔位，需调整拱带位置并复核。')
    if any(wall['thickness']>62 and not wall_post_inset(wall) for wall in layout['walls']):
        notes.append('AC0015 厚墙的端面画面按中间端框计量，两侧 62 mm 型材外露。')
    if any(wall_post_inset(wall) for wall in layout['walls']):
        notes.append('四角立柱厚墙已计入 W3094、上下封盖及各框端的 AC0027。')
    if any(wall.get('doorSku') for wall in layout['walls']):
        notes.append('门模块计入实体门，门扇画面、开向、专用连接件和实际孔位待核对。')
    door_connectors=sorted({joint['doorConnector'] for joint in layout['connections'] if joint.get('doorConnector')})
    if door_connectors:
        notes.append('门连接按接触形式待核：'+ '、'.join(door_connectors)+'。')
    if any('doorConnector' not in joint and not joint['part'] and joint['angle']==0 for joint in layout['connections']):
        notes.append('有墙端外部拼接待核对，相应配件尚未计量。')
    if any(not joint['part'] and joint.get('kind')!='column' and joint['angle']==90 for joint in layout['connections']):
        notes.append('有直角贴合方式或孔位待核对，相应配件尚未计量。')
    if any(not joint['part'] and joint['angle'] not in (0,90) for joint in layout['connections']):
        notes.append('非 90° 斜接目前按贴合示意，专用连接和加固件待核。')
    if any(not joint['part'] for joint in column_joints):
        notes.append('有墙端与立柱之间的有效螺孔待核对，相应螺丝尚未计量。')
    if any(column['id'] not in mounted for column in layout.get('columns',[])):
        notes.append('未匹配到可安装孔位的立柱仅计入立柱和封盖。')
    unsupported=set(w['id'] for w in layout['walls'] if w.get('baseZ',0))
    unsupported.difference_update(j['b'] for j in layout['connections'] if j['part']=='FS62-AC0017')
    unsupported.difference_update(j['a'] for sides in mounted.values() for j in sides)
    if unsupported:
        notes.append('有抬高的侧接框尚未匹配固定孔位，固定方式待核对。')
    notes.append('现场固定、加固和用电配件按搭建条件另核。')
    return dict(rows=rows,notes=notes,fixtures=len(layout['fixtures']),columns=quantities.get('W3094',0),
                frames=sum(row['qty'] for row in rows if row['group'] in ('实体直框','实体弧形框')),area=area)
