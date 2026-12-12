"""Image-reviewed FS62 draft for the TW66_BK_026_HOME double entrance."""
from layout_model import validate_layout


def build_derucci():
    def wall(name, axis, x, y, length, finish, height=3968, bottom=0, kind='wall'):
        return dict(name=name, axis=axis, x=x, y=y, length=length, thickness=62,
                    finish=finish, height=height, baseZ=bottom, kind=kind)

    walls = [
        wall('左侧白色外墙','y',0,0,5456,'white',4464),
        wall('后侧家纺主题墙','x',62,0,5456,'brown',3472),
        wall('正面白色立边','x',0,5456,992,'white',4464),
        wall('正面入口 · 门楣','x',992,5456,3968,'brown',496,3472,'portal'),
        wall('共用转角 · 正面','x',4960,5456,992,'brown'),
        wall('侧口白色立边','y',5890,0,992,'white',3968),
        wall('侧面入口 · 门楣','y',5890,992,3472,'brown',496,3472,'portal'),
        wall('共用转角 · 侧面','y',5890,4464,992,'brown'),
        wall('正面品牌眉头位置','x',1040,5456,3472,'brown',496,3968),
        wall('侧面品牌眉头位置','y',5890,1040,2976,'brown',496,3968),
    ]
    fixtures = [
        dict(name='后墙双列展柜',kind='display',x=3180,y=210,width=1880,depth=550,angle=0),
        dict(name='左侧双列展柜',kind='display',x=120,y=1120,width=550,depth=1880,angle=0),
        dict(name='中央洽谈桌椅',kind='meeting',x=2560,y=2050,width=1400,depth=1400,angle=0),
        dict(name='入口侧边接待台',kind='counter',x=3950,y=4530,width=925,depth=480,angle=0),
    ]
    layout = validate_layout({
        'width':6000,'depth':6000,'height':4479,'walls':walls,'fixtures':fixtures,
        'brief':{'theme':'DeRUCCI 慕思家纺','decor':'铜棕与暖白，灰色地毯，相邻两侧保留入口。'}
    })
    return {
        'reference':'derucci','mode':'reviewed','method':'多角度照片复核 · FS62 布局草案',
        'layout':layout,'imageCount':3,'scale':'6 × 6 m 按本次测试设置，其他尺寸为模数估算',
        'note':'保留两个相邻的通行门洞和共用转角体量，抬高门楣，按原图布置展柜、洽谈与接待。',
        'overhead':{'label':'双侧门楣及圆角','items':[]},
        'checks':[
            '两处门洞在相邻展台边上，挂眉与门楣的下方保留通行净空。',
            '圆弧转角、门洞内圆角及眉头外轮廓暂以直线近似，待核原案对应的弧形框和连接。',
            '总高、净宽、净高、开口加固及品牌画面下料尺寸须由产品方核对。',
        ],
    }
