"""Photo-reviewed draft for the TW66_BK_050_PHAR booth."""
from layout_model import validate_layout


def build_pharmacy():
    def wall(name, axis, x, y, length, finish, height, *, thickness=62, base=0, kind='wall'):
        return dict(name=name,axis=axis,x=x,y=y,length=length,thickness=thickness,finish=finish,
                    height=height,baseZ=base,kind=kind)

    walls=[
        wall('后侧单层展示墙','x',372,0,4960,'white',3472),
        wall('左侧单层展示墙','y',310,0,4960,'white',3472),
        wall('正面左端转角墩','x',0,4960,992,'teal',4464,thickness=620,kind='tower'),
        wall('正侧入口共用转角墩','x',4960,4960,992,'teal',4464,thickness=620,kind='tower'),
        wall('右侧外端转角墩','y',5332,0,992,'teal',4464,thickness=620,kind='tower'),
        wall('正面入口 · 门楣','x',992,5518,3968,'teal',992,base=3472,kind='portal'),
        wall('右侧入口 · 门楣','y',5890,992,3968,'teal',992,base=3472,kind='portal'),
        wall('储藏间 · 内侧隔墙','y',1860,62,1488,'teal',2480),
        wall('储藏间 · 正面门口右侧','x',1364,1550,496,'teal',2480),
        {**wall('储藏间 · 成品门','x',372,1550,992,'bare',2480),'doorSku':'FS62-992x2480M'},
    ]
    fixtures=[
        dict(name='后墙产品陈列柜',kind='display',x=2280,y=220,width=2460,depth=520,angle=0),
        dict(name='左侧陈列柜',kind='display',x=500,y=2060,width=480,depth=2100,angle=0),
        dict(name='体验区洽谈桌椅',kind='meeting',x=2540,y=2200,width=1330,depth=1240,angle=0),
        dict(name='正面接待台',kind='counter',x=1225,y=4470,width=1040,depth=520,angle=0),
    ]
    layout=validate_layout(dict(width=6000,depth=6000,height=4500,walls=walls,fixtures=fixtures,
                                brief=dict(theme='PHARMACY 医疗展台',decor='青蓝与白色，左后设置储藏间。')))
    return {
        'reference':'pharmacy','mode':'reviewed','method':'多角度照片复核 · FS62 布局草案',
        'imageCount':3,'scale':'场地和限高沿用测试输入，构件尺寸按照片视角估算',
        'layout':layout,'geometryIssues':True,
        'note':'保留靠左后的储藏间、单层背墙和侧墙、三个转角墩及两个入口。',
        'checks':[
            '储藏间借用左墙及背墙，前侧放入 FS62-992x2480M 成品门。实测墙长、门向和连接孔位待核对。',
            '三个转角墩与相邻墙端或门楣按几何贴合。连接件、加固及圆角弧形料号待核对。',
        ]
    }
