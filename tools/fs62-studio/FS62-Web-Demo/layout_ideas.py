"""Runway booth concepts and the optional local simulation of their FS62 layouts."""

import base64
import io
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import UUID

from layout_chatgpt import InferenceError, make_editable
from layout_model import integer, validate_layout
from layout_gpt_image import gateway_image

RUNWAY_API = 'https://api.dev.runwayml.com/v1'
# Layouts for the six sample photos were reviewed against the finished Runway outputs.
SAMPLES = [
    ('深海试听展台','L 形展示背景，中央布置两张试听台。','right','blue','aisles'),
    ('暖陶体验展台','浅色门楣围合暖色背景，右侧设接待。','both','sand','bench'),
    ('蓝绿分区展台','主展示与洽谈分区，以独立竖向画面组织动线。','split','blue','meeting'),
    ('亮青体验展台','高亮陈列背墙，右侧设体验区，前方布置展台。','right','white','aisles'),
    ('靛蓝发布展台','L 形品牌背景，前场集中接待、内侧留洽谈。','left','purple','meeting'),
    ('勃艮第品牌展台','浅色背景结合短屏分区，设接待台与产品台。','split','white','bench'),
]
LIVE_DIRECTIONS = [
    ('开放陈列','一面直线背墙，前方和两侧开放；低展台分散陈列。','open','blue','aisles'),
    ('侧墙引导','后墙连一面短左侧墙，保留前方和右侧入口。','left','sand','bench'),
    ('分区体验','后墙与独立短屏留开口，区分展示台与洽谈区。','split','white','meeting'),
]
PROMPT_DIRECTIONS = [
    'One straight rear wall, open front and sides, two separate freestanding product tables.',
    'L-shaped booth with straight rear and short left wall, open front and right, one reception desk and a rear product display.',
    'Main rear wall and a separate short screen on the rear right with a visible gap, one display island and a small meeting table.',
]


def parse_brief(body):
    if not isinstance(body,dict):
        raise ValueError('生成需求格式无效。')
    area=body.get('area')
    if type(area) not in (int,float) or not 1<=area<=576:
        raise ValueError('请输入 1 至 576 m² 的展台面积。')
    description=body.get('description','')
    if not isinstance(description,str) or len(description)>300:
        raise ValueError('文字需求最多 300 字。')
    reference=body.get('reference','')
    if reference:
        from PIL import Image
        if not isinstance(reference,str) or not reference.startswith('data:image/jpeg;base64,') or len(reference)>4_000_000:
            raise ValueError('请选择可读取的 JPG、PNG 或 WebP 作为参考图。')
        try:
            raw=base64.b64decode(reference.split(',',1)[1],validate=True)
            with Image.open(io.BytesIO(raw)) as image:
                if image.format!='JPEG' or image.width*image.height>8_000_000:
                    raise ValueError()
                image.verify()
        except (OSError,ValueError,Image.DecompressionBombError) as exc:
            raise ValueError('参考图片无法读取，请重新选择。') from exc
    if not description.strip() and not reference:
        raise ValueError('请写展台需求，或上传一张参考图。')

    width,depth,height=(body.get(name) for name in ('width','depth','height'))
    for value,label,minimum,maximum in [(width,'正面宽',.992,24),(depth,'进深',.992,24),(height,'场馆限高',.511,6)]:
        if value is not None and (type(value) not in (int,float) or not minimum<=value<=maximum):
            raise ValueError(f'{label}应在 {minimum:g} 至 {maximum:g} m 之间。')
    inferred=width is None or depth is None
    if width is None and depth is None:
        width=min(24,area/.992,max(.992,math.sqrt(area*2)))
    if width is None:
        width=area/depth
    if depth is None:
        depth=area/width
    if not (.992<=width<=24 and .992<=depth<=24):
        raise ValueError('面积与输入尺寸配合后超出工作台支持的长宽范围，请调整尺寸。')
    if not inferred and not math.isclose(area,width*depth,rel_tol=.02,abs_tol=.08):
        raise ValueError('面积与正面宽 × 进深不一致，请核对。')
    dimensions={key:round(value*1000) for key,value in [('width',width),('depth',depth),('height',height or 2.5)]}
    return dict(area=area,footprint=dimensions,estimated=inferred,description=description.strip(),reference=reference or '')


def public_cards(token,mode,round_index,brief):
    specs=SAMPLES[3*(round_index%2):3*(round_index%2+1)] if mode=='sample' else LIVE_DIRECTIONS
    cards=[]
    for index,spec in enumerate(specs):
        image=f'/assets/idea-runway-{3*(round_index%2)+index+1}.webp' if mode=='sample' else f'/api/ideas/{token}/{index}.jpg'
        cards.append(dict(title=spec[0],description=spec[1] if mode=='sample' else '查看生成图，可带入 FS62 转化。',image=image))
    return {'mode':mode,'cards':cards,'footprint':brief['footprint'],'area':brief['area'],'estimated':brief['estimated']}


def prompt_for(brief,index,round_index,*,gateway=False):
    width,depth,height=(brief['footprint'][name]/1000 for name in ('width','depth','height'))
    reference=('Match relevant visual cues from the attached reference image. ' if gateway else
               'Match relevant visual cues from @reference. ') if brief['reference'] else ''
    direction=PROMPT_DIRECTIONS[index]
    palette=('balanced, restrained retail styling','distinctive brand colors and material contrast','airy lighting and minimal finishes')
    requirements=brief['description']
    # Gen-4 Image counts text length in UTF-16 code units.
    role=(f'Single realistic {brief["area"]:g} m² exhibition booth inside an indoor convention hall, {width:g} m frontage × {depth:g} m depth, '
          f'maximum height {height:g} m. Trade show floor, full booth and carpet boundary in a three-quarter front view. '
          'Physical modular straight-frame fabric walls, buildable low fixtures, visible aisles; no suspended rig or multi-storey elements. ')
    tail=f' {direction} {palette[(index+round_index)%len(palette)]}. {reference}Show only an indoor trade show booth, no collage.'
    budget=(1800 if gateway else 1000)-len((role+tail+'Client display preferences: .').encode('utf-16-le'))//2
    text=requirements.encode('utf-16-le')[:budget*2].decode('utf-16-le',errors='ignore')
    return role+('Client display preferences: '+text+'.' if text else '')+tail


def runway_request(path,key,payload=None):
    headers={'Authorization':'Bearer '+key,'X-Runway-Version':'2024-11-06'}
    data=json.dumps(payload).encode('utf-8') if payload is not None else None
    if data is not None:
        headers['Content-Type']='application/json'
    with urlopen(Request(RUNWAY_API+path,data=data,headers=headers),timeout=25) as response:
        return json.load(response)


def runway_image(key,payload):
    from PIL import Image, ImageOps
    task_id=str(UUID(runway_request('/text_to_image',key,payload)['id']))
    deadline=time.monotonic()+250
    while time.monotonic()<deadline:
        time.sleep(5)
        try:
            task=runway_request('/tasks/'+task_id,key)
        except HTTPError as exc:
            if exc.code==429 or exc.code>=500:
                continue
            raise
        except (TimeoutError,URLError):
            continue
        if task.get('status') in ('FAILED','CANCELED'):
            raise InferenceError('Runway 未完成生图，请调整描述后重试。',502)
        if task.get('status')=='SUCCEEDED':
            url=task['output'][0]
            if urlsplit(url).scheme!='https':
                raise ValueError('Unexpected image output')
            with urlopen(url,timeout=40) as response:
                data=response.read(18_000_001)
            if len(data)>18_000_000:
                raise ValueError('Size limit')
            with Image.open(io.BytesIO(data)) as image:
                image=ImageOps.exif_transpose(image).convert('RGB')
                image.thumbnail((1800,1800),Image.Resampling.LANCZOS)
                return image
    raise InferenceError('Runway 生图等待超时，可以稍后再试。',504)


def generate_picture(index,folder,brief,round_index,key):
    payload={'model':'gen4_image','ratio':'1920:1080','promptText':prompt_for(brief,index,round_index)}
    if brief['reference']:
        payload['referenceImages']=[{'tag':'reference','uri':brief['reference']}]
    runway_image(key,payload).save(folder/f'{index}.jpg','JPEG',quality=90)


def generate_gateway_picture(index,folder,brief,round_index,key,model):
    reference=base64.b64decode(brief['reference'].split(',',1)[1]) if brief['reference'] else None
    prompt=prompt_for(brief,index,round_index,gateway=True)
    image=gateway_image(key,model,prompt,'1536x1024',reference)
    image.thumbnail((1800,1800))
    image.save(folder/f'{index}.jpg','JPEG',quality=90)


def generate_round(folder,brief,round_index,key,model=None):
    folder.mkdir()
    worker=generate_gateway_picture if model else generate_picture
    args=(model,) if model else ()
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures=[pool.submit(worker,index,folder,brief,round_index,key,*args) for index in range(3)]
        for future in futures:
            future.result()


def simulated_conversion(mode,round_index,index,brief,footprint,image_count):
    spec=(SAMPLES[3*(round_index%2)+index] if mode=='sample' else LIVE_DIRECTIONS[index])
    title,_,shape,finish,arrangement=spec
    known=dict(brief['footprint'])
    if isinstance(footprint,dict):
        for axis in ('width','depth'):
            if axis in footprint:
                known[axis]=integer(footprint[axis],'地台尺寸',992,24000)

    def wall(name,x,y,length,axis='x'):
        across=known['depth'] if axis=='x' else known['width']
        thickness=max(1,round(62_000/across))
        width,depth=(length,thickness) if axis=='x' else (thickness,length)
        return dict(name=name,x=x,y=y,width=width,depth=depth,axis=axis,kind='wall',finish=finish)

    def fixture(name,kind,x,y,width,depth):
        return dict(name=name,kind=kind,x=x,y=y,width=width,depth=depth)

    walls=[wall('品牌形象背墙',18,14,940)]
    sides=[]
    if shape in ('left','both'):
        walls.append(wall('左侧展示墙',18,42,500,'y'))
        sides.append('left')
    if shape in ('right','both'):
        walls.append(wall('右侧展示墙',915,42,480,'y'))
        sides.append('right')
    if shape=='split':
        walls.append(wall('独立产品主题屏',640,334,275))
    fixtures=[fixture('产品体验台','other',130,410,310,185)]
    if arrangement=='aisles':
        fixtures.append(fixture('第二体验台','other',575,440,285,180))
    else:
        fixtures.append(fixture('接待台','counter',635 if shape!='split' else 685,705,240,155))
    if arrangement=='meeting':
        fixtures.append(fixture('洽谈桌椅','meeting',475,410,230,265))
    layout,_=make_editable({'walls':walls,'fixtures':fixtures},known)
    back,*other=layout['walls']
    for side,wing in zip(sides,other):
        wing['x']=back['x'] if side=='left' else back['x']+back['length']-wing['thickness']
        wing['x']=max(0,min(wing['x'],layout['width']-wing['thickness']))
        wing['y']=min(back['y']+back['thickness'],layout['depth']-wing['length'])
    description=brief['description']
    layout['brief']={'theme':(description.splitlines()[0][:80] if description else title),'decor':description}
    layout=validate_layout(layout)
    notes=['根据平面尺寸按 FS62 的 496 mm 模数排布，可拖动墙体和展具进行复核。']
    if mode=='sample':
        notes.append('布局来自已核对的 Runway 样图。异形门楣、悬空结构和特殊灯具另核。')
    else:
        notes.append('当前按概念生成方向模拟排布，墙形、展具位置和数量请对照图片核对。')
    if image_count>1:
        notes.append('当前模拟按选中的概念方向推导，其余参考图可在平面中打开比对。')
    return dict(layout=layout,mode='simulation',imageCount=image_count,method='Runway 概念转化 · 后台模拟',
                scale='尺寸已带入平面，可继续调整',note=title,checks=notes)
