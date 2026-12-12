"""FS62 layout inferred from the supplied Getein Biotech corner photograph."""

from layout_chatgpt import make_editable
from layout_model import DECK, UNIT, validate_layout


# Positions and footprints are in thousandths of the estimated site dimensions.
PROPOSAL = {
    'floor_width_mm': 5000,
    'floor_depth_mm': 8000,
    'walls': [
        {'name':'后侧主形象墙','kind':'wall','axis':'x','finish':'white','x':0,'y':0,'width':992,'depth':8},
        {'name':'左后门楣端柱','kind':'tower','axis':'y','finish':'white','x':0,'y':8,'width':99,'depth':124},
        {'name':'左前双面形象柱','kind':'tower','axis':'y','finish':'white','x':0,'y':876,'width':99,'depth':124},
        {'name':'分子诊断展板','kind':'wall','axis':'y','finish':'white','x':190,'y':600,'width':12,'depth':248},
        {'name':'化学发光展板','kind':'wall','axis':'x','finish':'white','x':240,'y':370,'width':198,'depth':8},
    ],
    'fixtures': [
        {'name':'左前仪器展台','kind':'other','x':124,'y':856,'width':332,'depth':103},
        {'name':'右侧仪器展台','kind':'other','x':790,'y':350,'width':166,'depth':191},
        {'name':'内侧白色仪器柜','kind':'other','x':222,'y':544,'width':188,'depth':63},
        {'name':'前场接待台','kind':'counter','x':730,'y':861,'width':250,'depth':89},
        {'name':'内侧洽谈桌椅','kind':'meeting','x':224,'y':386,'width':206,'depth':140},
        {'name':'后侧洽谈桌椅','kind':'meeting','x':430,'y':146,'width':246,'depth':140},
    ],
}

CHECKS = [
    '以大幅品牌墙为后场，照片右侧与近端各留一条开放边。较长的一边是带直线门楣的开放展面。',
    '主墙、门楣两端的高柱、两块低展板、两处仪器展台及前场接待台均可在照片中辨认。室内展板的位置和两组洽谈桌椅的占地为估算。',
    '橙色虚线仅标注原图门楣投影。净跨、宽度、加固与连接规格待核对，本次三维布局不生成此跨空构件。',
    '原图没有尺寸。正面宽、进深、限高、墙厚与通道净宽以现场提供的尺寸为准。',
]


def build_getein(known):
    tall = 9 * UNIT
    layout, _ = make_editable(PROPOSAL, {'height':tall+DECK, **known})
    main, rear, front, *_ = layout['walls']
    rear['y'] = min(main['thickness'], layout['depth']-rear['length'])
    front['y'] = layout['depth']-front['length']
    for index, wall in enumerate(layout['walls']):
        wall['height'] = tall if index < 3 else 4 * UNIT
    layout['brief'] = {
        'theme':'基蛋生物 · 医疗检测设备展示',
        'decor':'白底配蓝绿品牌色与淡山水纹，后侧主形象墙集中展示产品系列。前场和右侧开放，保留灰色短绒地毯与蓝色台布。直线门楣按照片标注，构件和加固待确认。',
    }
    layout = validate_layout(layout)
    return {
        'layout':layout,
        'note':'保留后侧大幅品牌墙、左侧长门楣的两端高柱、内部产品分区及前场接待。入口从前方与右侧进入。',
        'checks':CHECKS,
        'overhead':{'from':rear['id'],'to':front['id'],'label':'直线门楣'},
    }
