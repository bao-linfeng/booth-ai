"""Photo-reviewed FS62 draft of TW36_BK_037_BEAU from its three marketing views."""
from layout_model import DECK, UNIT, validate_layout


def build_cetaphil_037(height_limit=4500):
    full_height=min(4464,(height_limit-DECK)//UNIT*UNIT)
    back_height=min(3472,full_height)
    def wall(name,x,y,length,height,finish,angle=0,arches=(),thickness=62):
        return dict(name=name,x=x,y=y,length=length,height=height,finish=finish,
                    angle=angle,thickness=thickness,arches=list(arches))

    walls=[
        wall('左段厚展示墙',0,0,1984,back_height,'white',thickness=434),
        wall('后侧产品陈列背墙',1984,372,3968,back_height,'green'),
        wall('右侧主画面墙',5890,434,2480,full_height,'green',90,
             [dict(side=1,span=992,reach=3472,offset=1488)]),
    ]
    fixtures=[
        dict(name='左前接待台',kind='counter',x=135,y=2140,width=1160,depth=580,angle=0),
        *(dict(name=f'后墙陈列柜 {i+1}',kind='display',x=2170+i*1100,y=468,width=1030,depth=430,angle=0)
          for i in range(3)),
        dict(name='右前洽谈区',kind='meeting',x=4080,y=1630,width=1420,depth=1180,angle=0),
    ]
    layout=validate_layout(dict(width=6000,depth=3000,height=height_limit,walls=walls,fixtures=fixtures,
                                brief=dict(theme='Cetaphil 丝塔芙',decor='草本绿与白色，右墙前段连接跨入口的单条圆弧拱带。')))
    return dict(reference='cetaphil-037',mode='reviewed',method='三张效果图复核 · FS62 平面初稿',imageCount=3,
                scale='6 × 3 m 场地，墙高和拱带尺寸按效果图估算',
                layout=layout,geometryIssues=True,
                note='面对主入口，左前接待，右前洽谈，主画面墙在右。后方三组展柜紧靠连续背墙。',
                checks=['右墙前段单条拱带向左伸出，左端通过圆弧转为落地竖板，采用 992 mm 带宽、3472 mm 水平伸出。',
                        '左段厚展示墙配 310 mm 端框，外厚 434 mm。朝入口的一面与右段单排背墙齐平，接缝处连续。',
                        '独立吊牌及灯具固定方式待核对。'],
                topStructures=[dict(name='拱下品牌吊牌',kind='hanging_sign',reason='吊挂方式待核对',
                                    outline=[(2860,2550),(5510,2550),(5510,2674),(2860,2674)])])
