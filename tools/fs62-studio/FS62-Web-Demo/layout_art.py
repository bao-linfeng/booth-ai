"""Lay out editable exhibition artwork at the proportions of the FS62 surfaces."""

import base64
import binascii
import io
import math
import random
import re
import textwrap
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from urllib.error import HTTPError

from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps, ImageStat

from layout_model import artwork_surfaces as catalog, plan_frame, wall_plan_length, wall_post_inset
from layout_gpt_image import ARTWORK_SAMPLE_PROMPT, DEFAULT_IMAGE_MODEL, ArtworkSampleUnavailable, openai_image

ASSETS = Path(__file__).with_name('assets')
ARTWORK_SAMPLES = ('chatgpt-medical-round-1.png','chatgpt-medical-round-2.png')
FONT_ROOT = Path('C:/Windows/Fonts')
STYLES = {
    'coast': {'name':'极简杂志','description':'留白 · 细线','ink':'#102D37','paper':'#F3F0E7','accent':'#72C6AF',
              'marks':'#62938F','hero':'向水而生','tag':'COASTLINE EDIT',
              'body':'#375D61','light':[1.,.91,.78],'product':'coast'},
    'launch': {'name':'大字撞色','description':'粗体 · 几何色块','ink':'#172785','paper':'#F1F3FD','accent':'#FF684E',
               'marks':'#718CFF','hero':'跃入今夏','tag':'SPLASH SEASON',
              'body':'#3A4BB8','light':[.84,.91,1.],'product':'launch'},
    'collage': {'name':'复古拼贴','description':'纸张 · 网点','ink':'#3D262C','paper':'#EDE0C7','accent':'#C44E39',
                'marks':'#806047','hero':'拾起夏日','tag':'THE SUMMER ARCHIVE',
                'body':'#78443B','light':[1.,.87,.72],'product':'launch'},
    'gradient': {'name':'霓虹渐变','description':'光晕 · 层次','ink':'#111732','paper':'#F0F1FF','accent':'#8470FD',
                 'marks':'#5F6FDF','hero':'入水频率','tag':'BEYOND THE SURFACE',
                 'body':'#34306B','light':[.86,.92,1.],'product':'coast'},
}
AI_STYLE = {'name':'AI 自定义画面','ink':'#16323B','paper':'#F2F5F1','accent':'#73B4A6',
            'marks':'#74978F','body':'#335963','light':[.93,.96,1.],'product':None}
BOARD_BRIEFS = {
    'hero':'Main identity wall: strong memorable focal element, quiet upper-left area for headline.',
    'interior-left':'Left interior information wall: subtle imagery on the left, clean right side for copy.',
    'interior-right':'Right or rear interior information wall: imagery on the right, clean left side for copy.',
    'exterior':'Aisle-facing identity wall: bold distant silhouette and simple geometric shapes, quiet upper area.',
    'accent':'Compact accent panel for exhibit furniture or overhead trim: graphic texture, restrained detail.',
}
ART_DIRECTIONS = (
    'Use an asymmetric focal group, with one large element and generous open space.',
    'Use a diagonal composition with several layered clusters that lead the eye across the surface.',
    'Use a broad ring composition with open space around the centre and sparse peripheral detail.',
    'Use a precise, modular grid with alternating density and scale.',
)


@lru_cache(maxsize=160)
def font(size, chinese=False, bold=False, serif=False):
    if serif:
        name='simsun.ttc' if chinese else ('georgiab.ttf' if bold else 'georgia.ttf')
        if not (FONT_ROOT/name).exists():
            return font(size,chinese,bold)
    else:
        name = ('msyhbd.ttc' if bold else 'msyh.ttc') if chinese else ('segoeuib.ttf' if bold else 'segoeui.ttf')
    return ImageFont.truetype(str(FONT_ROOT/name), max(9,size))


def text_value(source,key,limit):
    value=source.get(key,'')
    if not isinstance(value,str) or len(value)>limit:
        raise ValueError('画面文字过长或格式有误。')
    return ' '.join(value.split())


def read_image(value):
    if not value:
        return None
    if not isinstance(value,str) or len(value)>2_700_000:
        raise ValueError('单张画面素材处理后须小于 2 MB。')
    try:
        with Image.open(io.BytesIO(base64.b64decode(value,validate=True))) as source:
            if source.format not in ('PNG','JPEG','WEBP') or source.width*source.height>9_000_000:
                raise ValueError('请上传 PNG、JPG 或 WebP 格式的画面素材。')
            return ImageOps.exif_transpose(source).convert('RGBA')
    except (OSError,binascii.Error,Image.DecompressionBombError) as exc:
        raise ValueError('画面图片无法读取。') from exc


def mix(a,b,weight):
    a=ImageColor.getrgb(a) if isinstance(a,str) else a
    b=ImageColor.getrgb(b) if isinstance(b,str) else b
    return tuple(round(x*(1-weight)+y*weight) for x,y in zip(a,b))


def contrast(color):
    r,g,b=ImageColor.getrgb(color) if isinstance(color,str) else color
    return '#152532' if (r*299+g*587+b*114)/1000>145 else '#FFFFFF'


@lru_cache(maxsize=20)
def soft_field(base,tint):
    """A low-resolution light field scales cleanly on long print surfaces."""
    field=Image.new('RGB',(96,96))
    values=[]
    for y in range(96):
        for x in range(96):
            w=.84*math.exp(-(((x-73)/38)**2+((y-43)/35)**2))
            w+=.27*math.exp(-(((x-20)/38)**2+((y-82)/29)**2))
            values.append(mix(base,tint,min(w,.91)))
    field.putdata(values)
    return field


def raster_size(surface):
    w,h=surface['w'],surface['h']
    scale=min(.90,2048/max(w,h))
    return max(80,round(w*scale)),max(80,round(h*scale))


def artwork_directions(layout,surfaces):
    walls={wall['id']:wall for wall in layout['walls']}
    main=next((s for s in surfaces if s['role']=='hero'),None)
    if main is None:
        main=max((s for s in surfaces if s['role'] not in ('arch','counter')),
                 key=lambda s:s['w']*s['h'],default=None)
    directions={}
    for face in surfaces:
        kind=face['role']
        position='center'
        wall=walls.get(face['key'].split('-',1)[0])
        if wall:
            length,thickness=wall_plan_length(wall),wall['thickness']
            x,y,c,s=plan_frame(wall['x'],wall['y'],length,thickness,wall['angle'])
            along,across=length/2,thickness/2
            if kind=='arch':
                arch=wall['arches'][face['index']-1]
                along=wall_post_inset(wall)+arch['offset']+arch['span']/2
                across=(thickness if arch['side']==1 else 0)+arch['side']*arch['reach']
            elif face.get('wallEnd'):
                along=0 if face['wallEnd']=='start' else length
            u=(x+along*c-across*s)/layout['width']
            v=(y+along*s+across*c)/layout['depth']
            distance={'left':u,'right':1-u,'rear':v,'entry':1-v}
            nearest=min(distance,key=distance.get)
            if distance[nearest]<.48:
                position=nearest
        if face is main:
            board='hero'
        elif kind=='counter' or (kind=='arch' and face['section']!='leg'):
            board='accent'
        elif kind=='exterior' or (kind=='arch' and face['face']=='outer'):
            board='exterior'
        else:
            board='interior-left' if position=='left' else 'interior-right'
        directions[face['key']]=(board,position)
    return directions


def artwork_palette(prompt, reference=None):
    rng=random.Random(prompt)
    palettes={'蓝':('#102C52','#1CA4CF'),'绿':('#193A37','#6DAB65'),
              '橙':('#5A2F24','#E39059'),'红':('#502241','#D56372'),
              '紫':('#2D2048','#A178D2'),'金':('#493B27','#D8B46F'),
              '青':('#113B49','#55C6B8'),'粉':('#55294C','#DD8CAD'),
              '黑':('#161F2C','#63788C')}
    requested=min((c for c in palettes if c in prompt),key=prompt.index,default=None)
    ink,tint=palettes[requested] if requested else rng.choice(list(palettes.values()))
    bright=any(word in prompt for word in ('浅','白','清新','明亮','留白'))
    if reference is not None:
        samples=reference.resize((40,40)).quantize(colors=6)
        counts=samples.getcolors()
        colors=samples.getpalette()
        swatches=[(count,tuple(colors[idx*3:idx*3+3])) for count,idx in counts]
        _,tint=max(swatches,key=lambda item:(max(item[1])-min(item[1]))*math.sqrt(item[0]))
        ink=mix(tint,'#0A1A30',.77)
        bright=sum(ImageStat.Stat(reference.resize((32,32))).mean)/3>143
    return ink,tint,bright


def custom_background(prompt,surface,direction,palette,boards,round_index=None,full_bleed=False):
    """Build an individual flat composition at the exact proportions of its print surface."""
    board,position=direction
    seed=f"{prompt}:{surface['edit']}:{position}"
    rng=random.Random(seed if round_index is None else f'{seed}:{round_index}')
    composition=(round_index or 0)%len(ART_DIRECTIONS)
    ink,tint,bright=palette
    w,h=raster_size(surface)
    if full_bleed and boards:
        photo=boards.get(board) or next(iter(boards.values()))
        center={'interior-left':.31,'interior-right':.69,'exterior':.60}.get(board,.53)
        return ImageOps.fit(photo,(w,h),Image.Resampling.LANCZOS,centering=(center,.53))
    short=min(w,h)
    hero=board=='hero'
    exterior=board=='exterior'
    accent=board=='accent'
    motif_left=board=='interior-left' or (exterior and position in ('left','entry'))
    pale=bright and not exterior
    tint_share={'left':.15,'right':.36,'entry':.22,'rear':.08}.get(position,.25) if exterior else (
        .34 if board=='interior-left' else .20 if board=='interior-right' else .09
    )
    paper=.80 if board=='interior-left' else .95 if board=='interior-right' else .92
    base=mix(tint,'#FFFFFF',paper) if pale else mix(ink,tint,tint_share)
    wash=mix(base,tint,.17 if pale else .55)
    pigment=mix(tint,ink,.25) if pale else mix(tint,'#FFFFFF',.53)
    image=soft_field(base,wash).resize((w,h),Image.Resampling.BICUBIC)
    photo=boards.get(board)
    if hero and photo is not None:
        return ImageOps.fit(photo,(w,h),Image.Resampling.LANCZOS,centering=(.52,.52))
    d=ImageDraw.Draw(image,'RGBA')
    mark=max(2,round(short*.005))
    if accent:
        # The bands are independently cut on top, bend, leg and on both sides of the arch.
        section=surface.get('section')
        width=(.10 if section in ('top','bend') else .22)+composition*.027
        left,right=(0,width) if surface.get('face')=='inner' else (1-width,1)
        d.rectangle((left*w,0,right*w,h),fill=(*pigment,199))
        d.line((w*.25,h*.85,w*.77,h*.85),fill=(*pigment,142),width=mark)
        if surface['role']=='counter' and photo is not None:
            band=ImageOps.fit(photo,(w,max(1,round(h*.32))),Image.Resampling.LANCZOS,centering=(.52,.65))
            image.paste(band,(0,h-band.height))
        return image

    # Reserve a different information zone on each side. The shared palette carries through the rails.
    wide=w>=h
    panel_width=.46 if wide else .66 if motif_left else .81
    left=.07 if motif_left else .93-panel_width
    top=(.19 if wide else .55)+rng.uniform(-.045,.045)-composition*.027
    bottom=min(.93,top+(.64 if wide else .37))
    visual=(round(left*w),round(top*h),round((left+panel_width)*w),round(bottom*h))
    if not hero:
        d.rectangle(visual,fill=(*pigment,34),outline=(*pigment,128),width=mark)
        d.rectangle((0,h*.971,w,h),fill=(*pigment,176))
        x=w*(.92 if motif_left else .08)
        d.line((x,h*.13,x,h*.33),fill=(*pigment,204),width=mark)
    if photo is not None:
        x0,y0,x1,y1=visual
        panel=ImageOps.fit(photo,(x1-x0,y1-y0),Image.Resampling.LANCZOS,
                           centering=(rng.uniform(.18,.82),rng.uniform(.19,.81)))
        image.paste(panel,(x0,y0))
        return image

    zone=visual if not hero else (round(w*.31),round(h*.22),w,h)
    x0,y0,x1,y1=zone
    zw,zh=x1-x0,y1-y0
    # Build a common visual language with a different focal scale and rhythm by face.
    nature=any(word in prompt for word in ('植物','叶','森林','山','水波','自然'))
    science=any(word in prompt for word in ('细胞','生物','显微','粒子','分子','科技','医药'))
    motif=Image.new('RGBA',(zw,zh))
    sketch=ImageDraw.Draw(motif)
    if science:
        count=28 if hero else 3 if exterior else 11
        for i in range(count):
            if composition==1:
                t=(i+.5)/count
                x,y=t+rng.uniform(-.12,.12),.22+t*.72+rng.uniform(-.19,.19)
            elif composition==2:
                angle=math.tau*i/count+rng.uniform(-.16,.16)
                x,y=.55+.37*math.cos(angle),.53+.40*math.sin(angle)
            elif composition==3:
                rows=math.ceil(count/5)
                x,y=(i%5+.5)/5,(i//5+.5)/rows
            else:
                x,y=rng.uniform(.1,.97),rng.uniform(.14,1.08)
            x,y=x*zw,y*zh
            radius=rng.uniform(.03,.24 if composition==0 else .14)*min(zw,zh)
            sketch.ellipse((x-radius,y-radius,x+radius,y+radius),
                           fill=(*pigment,12),outline=(*pigment,172 if i<3 else 93),width=mark)
            sketch.ellipse((x-mark,y-mark,x+mark,y+mark),fill=(*pigment,178))
    elif nature:
        phase=rng.uniform(-.8,.8)+composition*.9
        for row in range(12 if hero else 4 if exterior else 7,0,-1):
            curve=[(j*zw/60,zh*(.33+row*.05+.15*math.sin(j/(11+composition)+row*.19+phase)+.07*math.cos(j/6)))
                   for j in range(61)]
            sketch.polygon([*curve,(zw,zh),(0,zh)],fill=(*pigment,13+row*2))
            sketch.line(curve,fill=(*pigment,127),width=mark)
    else:
        for row in range(16 if hero else 5 if exterior else 9):
            phase=(row-8)*.07+composition*.8
            path=[(j*zw/60,zh*(.28+row*.037+.22*math.cos(j/(13+composition*2)+phase)))
                  for j in range(61)]
            sketch.line(path,fill=(*pigment,73+row*6),width=mark)
    image.paste(motif,(x0,y0),motif)
    return image


def encode_board(image):
    # Keep saved drafts small enough for the browser project storage.
    image.thumbnail((1000,1000),Image.Resampling.LANCZOS)
    for quality in (80,64,44):
        out=io.BytesIO()
        image.save(out,'WEBP',quality=quality,method=4)
        if out.tell()<=135_000:
            break
    return base64.b64encode(out.getvalue()).decode('ascii')


def sample_boards(prompt,round_index):
    normalized=re.sub(r'[^\w]','',prompt)
    if normalized not in (re.sub(r'[^\w]','',ARTWORK_SAMPLE_PROMPT),'医药展蓝白色调细胞简笔画'):
        raise ArtworkSampleUnavailable('实时 ChatGPT 生图尚未接入。可点击「试用蓝白医药展样例」查看两套 ChatGPT 生成稿。')
    filename=ARTWORK_SAMPLES[round_index%len(ARTWORK_SAMPLES)]
    with Image.open(ASSETS/filename) as source:
        artwork=source.convert('RGB')
    halfway_x,halfway_y=artwork.width//2,artwork.height//2
    # Inset each generated panel to remove the shared artboard edge.
    margin=3
    boxes=(
        (margin,margin,halfway_x-margin,halfway_y-margin),
        (halfway_x+margin,margin,artwork.width-margin,halfway_y-margin),
        (margin,halfway_y+margin,halfway_x-margin,artwork.height-margin),
        (halfway_x+margin,halfway_y+margin,artwork.width-margin,artwork.height-margin),
    )
    boards={name:artwork.crop(box) for name,box in zip(BOARD_BRIEFS,boxes)}
    accent=boards['exterior']
    boards['accent']=accent.crop((0,accent.height//2,accent.width,accent.height))
    return boards


def create_background(prompt,key,layout,raw,round_index=0,model=DEFAULT_IMAGE_MODEL,*,
                      requester=None,provider='openai',concept_reference=None):
    surfaces=catalog(layout,raw)
    if not surfaces:
        raise ValueError('请添加或恢复可印画面的墙体、拱形或接待台。')
    directions=artwork_directions(layout,surfaces)
    result={'design':2,'prompt':prompt,'mode':provider if key else 'openai-sample','boards':{},'round':round_index}
    if not key:
        result['boards']={role:encode_board(image) for role,image in sample_boards(prompt,round_index).items()}
        result['sampleCount']=len(ARTWORK_SAMPLES)
        return result

    available={directions[s['key']][0] for s in surfaces}
    families=[board for board in BOARD_BRIEFS if board in available]

    def generate(board,reference=None,*,from_concept=False):
        representative=max((s for s in surfaces if directions[s['key']][0]==board),key=lambda s:s['w']*s['h'])
        proportion=representative['w']/representative['h']
        size='1536x1024' if proportion>1.4 else '1024x1536' if proportion<.72 else '1024x1024'
        brief=(
            'Create a flat edge-to-edge 2D graphic for one position in a coordinated exhibition booth. '
            'No lettering, logo, mockup, 3D or camera perspective. '+BOARD_BRIEFS[board]+' '
        )
        guide=''
        if from_concept:
            guide=(
                'The attached image is the selected 3D exhibition concept. Study the printed wall graphics for their '
                'palette, motifs, graphic style and visual rhythm. Translate those features into a new straight-on flat '
                'artwork for this surface. Exclude the booth structure, floor, furnishings, lights, people, shadows '
                'and perspective from the artwork. Leave safe space for separately placed branding. '
            )
        elif reference:
            guide='Match the palette and visual vocabulary of the reference image while designing a distinct composition for this surface. '
        composition=ART_DIRECTIONS[round_index%len(ART_DIRECTIONS)]
        submit=requester or openai_image
        text=brief+guide+('Art direction: '+prompt+'. ' if prompt else '')+'Composition: '+composition
        try:
            image=submit(key,model,text,size,reference)
            if from_concept:
                result['referenceMode']='image'
        except HTTPError as exc:
            if provider!='company' or reference is None or exc.code not in (404,405,501):
                raise
            # Generation-only channels can still coordinate each composition using the primary artwork's palette.
            with Image.open(io.BytesIO(reference)) as source:
                ink,tint,bright=artwork_palette(prompt,source)
            accent='#'+''.join(f'{channel:02x}' for channel in tint)
            dark='#'+''.join(f'{channel:02x}' for channel in ink)
            shade='light' if bright else 'dark'
            text=text.replace(guide,f'Use a {shade} background, shared dark tone {dark}, and shared accent {accent}. ')
            image=submit(key,model,text,size,None)
            if from_concept:
                result['referenceMode']='palette'
        return encode_board(image)

    primary,*companion=families
    reference=None
    if concept_reference is not None:
        reference=base64.b64decode(encode_board(concept_reference.convert('RGB')))
    base=generate(primary,reference,from_concept=reference is not None)
    result['boards'][primary]=base
    if companion:
        with ThreadPoolExecutor(max_workers=2) as pool:
            reference=base64.b64decode(base)
            tasks={board:pool.submit(generate,board,reference) for board in companion}
            result['boards'].update({board:task.result() for board,task in tasks.items()})
    return result


def compose_custom(surface,image,direction,inputs,title,product):
    w,h=image.size
    short=min(w,h)
    board,position=direction
    hero=board=='hero'
    interior=board.startswith('interior-')
    trim=surface.get('section') in ('top','bend')
    main=title or (inputs['title'] if hero else inputs['subtitle'] if interior else '')
    copy=(('' if trim else inputs['brand'],.048 if interior else .064,True),
          (main,.117 if hero else .092,True),(inputs['subtitle'] if hero else '',.049,False))
    logo=None if trim else inputs['logo']
    show_product=product is not None and hero
    if show_product:
        box=(w*.53,h*.15,w*.40,h*.70) if w>=h else (w*.10,h*.49,w*.80,h*.43)
        paste(image,product,box)
    if not logo and not any(value for value,_,_ in copy):
        return image
    # Keep a legible area over the supplied background and size the text by the face ratio.
    wide=w>=h
    half=wide and (show_product or interior or board=='exterior')
    right=half and (board=='interior-left' or (board=='exterior' and position in ('left','entry')))
    x=round(w*(.53 if right else .065))
    y=round(h*(.27 if half and not hero else .11 if surface['role']=='counter' else .08))
    tile_w=round(w*(.405 if half else .87))
    inset=max(5,round(short*.023))
    max_width=tile_w-2*inset
    d=ImageDraw.Draw(image,'RGBA')
    lines=[]
    for value,ratio,bold in copy:
        if not value:
            continue
        chinese=bool(re.search('[^\x00-\x7f]',value))
        face=font(round(short*ratio),chinese,bold)
        width=d.textlength(value,font=face)
        if width<=max_width:
            lines.append((value,face))
            continue
        chars=max(math.ceil(len(value)/3),round(len(value)*max_width/width*.93))
        for line in textwrap.wrap(value,chars):
            measured=d.textlength(line,font=face)
            fit=face.font_variant(size=max(1,math.floor(face.size*max_width/measured))) if measured>max_width else face
            lines.append((line,fit))
    logo_h=round(short*.12) if logo else 0
    line_heights=[face.getbbox(value,anchor='lt')[3]+inset for value,face in lines]
    tile_h=2*inset+logo_h+sum(line_heights)
    max_height=round(h*.40)
    if tile_h>max_height:
        scale=max(.1,(max_height-2*inset-logo_h-len(lines)*inset)/max(1,sum(line_heights)-len(lines)*inset))
        lines=[(value,face.font_variant(size=max(4,round(face.size*scale)))) for value,face in lines]
        line_heights=[face.getbbox(value,anchor='lt')[3]+inset for value,face in lines]
        tile_h=2*inset+logo_h+sum(line_heights)
    used_width=max((d.textlength(value,font=face) for value,face in lines),default=0)
    if logo:
        used_width=max(used_width,min(max_width,logo.width*max(1,logo_h-inset)/logo.height))
    tone=ImageStat.Stat(image.crop((x,y,x+round(used_width)+2*inset,y+tile_h)))
    ink=contrast(tuple(round(i) for i in tone.mean))
    lightness=sum(channel*weight for channel,weight in zip(tone.mean,(.299,.587,.114)))
    if max(tone.stddev)>34 or 105<lightness<175:
        scrim='#F7FAF6' if ink!='#FFFFFF' else '#0F2736'
        d.rounded_rectangle((x,y,x+round(used_width)+2*inset,y+tile_h),radius=inset//2,fill=(*ImageColor.getrgb(scrim),217))
    cursor=y+inset
    if logo:
        paste(image,logo,(x+inset,cursor,max_width,logo_h-inset),align='left')
        cursor+=logo_h
    for (value,face),height in zip(lines,line_heights):
        d.text((x+inset,cursor),value,font=face,fill=ink,anchor='lt')
        cursor+=height
    return image


def compose(surface,code,style,inputs,override,product):
    w,h=raster_size(surface)
    role=surface['role']
    ink,paper,accent,marks=(style[k] for k in ('ink','paper','accent','marks'))
    launch=code=='launch'
    collage=code=='collage'
    gradient=code=='gradient'
    light=not gradient and (role in ('hero','exterior') or collage)
    bg,fg=(paper,ink) if light else (ink,paper)
    image=soft_field(ink,accent).resize((w,h),Image.Resampling.BICUBIC) if gradient else Image.new('RGB',(w,h),bg)
    d=ImageDraw.Draw(image)
    short=min(w,h)
    margin=round(w*.065)

    def line(points,color,width=1):
        d.line([(round(x*w),round(y*h)) for x,y in points],fill=color,width=max(1,round(width*short)))

    def label(value,x,y,ratio,max_width=.85,color=None,bold=False,serif=False):
        if not value:return
        size=round(ratio*short)
        chinese=bool(re.search('[^\x00-\x7f]',value))
        face=font(size,chinese,bold,serif)
        measure=d.textlength(value,font=face)
        if measure>max_width*w:
            face=font(round(size*max_width*w/measure),chinese,bold,serif)
        d.text((round(x*w),round(y*h)),value,font=face,fill=color or fg,anchor='lt')

    def brand(x,y,width=.75):
        logo=inputs['logo']
        if logo:
            paste(image,logo,(x*w,y*h,width*w,short*.16),align='left')
        else:
            label(inputs['brand'],x,y,.085,width,bold=True,serif=code=='coast')

    def block(x,y,a,b,color):
        d.rectangle((round(x*w),round(y*h),round(a*w),round(b*h)),fill=color)

    def polygon(points,color):
        d.polygon([(round(x*w),round(y*h)) for x,y in points],fill=color)

    def dots():
        rng=random.Random(29)
        for x in range(8,99,3):
            for y in range(7,99,3):
                if x+y<111 or rng.random()<.38:continue
                px,py=x*w/100,y*h/100
                r=max(1,short*(.001+rng.random()*.002))
                d.ellipse((px-r,py-r,px+r,py+r),fill=mix(paper,marks,.36))

    def orbits():
        for i in range(4):
            k=i*.035
            d.ellipse(((.42-k)*w,(.18-k)*h,(1.01+k)*w,(.72+k)*h),outline=mix(ink,accent,.66),
                      width=max(2,round(short*.002)))

    def waves(region,number=14):
        if inputs['restrained']:
            number=max(5,number//2)
        low,high=region
        for i in range(number):
            track=i/max(1,number-1)
            points=[(j/100,low+(high-low)*(.13+track*.7+
                     .13*math.sin(j/100*math.tau*(1.45 if launch else 1.12)+track*2.7))) for j in range(101)]
            color=mix(bg,marks,.26+.48*track)
            line(points,color,.0022 if launch else .0017)

    title=override['title']
    if role=='hero':
        if launch:
            polygon([(.53,0),(1,0),(1,1),(.68,1),(.47,.67)],ink)
            block(.05,.23,.49,.50,accent)
            polygon([(.63,.73),(1,.63),(1,.87),(.75,.98)],accent)
        elif collage:
            dots()
            polygon([(.47,.192),(.93,.13),(.98,.676),(.57,.729),(.50,.61)],accent)
            polygon([(.50,.23),(.86,.18),(.94,.61),(.61,.68)],mix(paper,'#FFFFFF',.45))
            polygon([(.035,.26),(.47,.23),(.46,.50),(.075,.54)],mix(paper,'#FFFFFF',.66))
            block(.085,.80,.49,.832,accent)
        elif gradient:
            orbits()
            block(.065,.32,.47,.49,ink)
            block(.065,.564,.25,.58,accent)
        else:
            block(.52,.12,.94,.62,mix(paper,accent,.62))
            block(.065,.10,.27,.115,accent)
            line([(.065,.765),(.935,.765)],accent,.006)
        if product:
            paste(image,product,(w*.51,h*.128,w*.46,h*.458))
        elif not gradient:
            d.ellipse((w*.61,h*.22,w*.86,h*.47),outline=contrast(accent) if collage else accent,
                      width=max(3,int(short*.008)))
            line([(.58,.48),(.87,.24)],fg,.0035)
        brand(.065,.16,.42)
        hero_title=title or inputs['title'] or style['hero']
        label(hero_title,.066,.31,.17 if launch else .127,.40,color=contrast(accent) if launch else None,
              bold=True,serif=code=='coast')
        label(inputs['subtitle'] or style['tag'],.067,.505,.04,.40)
        line([(.067,.59),(.23,.59)],accent,.007)
        label(inputs['category'],.067,.604,.036,.40)
        label(style['tag'],.067,.898,.032,.43,bold=True)
    elif role=='backdrop':
        if launch:
            polygon([(0,.71),(.78,.35),(.78,.58),(0,.97)],accent)
        elif collage:
            dots()
            polygon([(0,.48),(.65,.39),(.76,.68),(0,.83)],accent)
        elif gradient:
            orbits()
        else:
            waves((.26,.96),22)
        brand(.813,.11,.159)
        label(title or inputs['title'] or style['hero'],.813,.29,.105,.158,bold=True)
        label(style['tag'],.813,.47,.040,.15,color=accent)
        line([(.813,.55),(.953,.55)],accent,.007)
    elif role=='arch':
        block(0,0,.123,1,accent)
        leg=surface['section']=='leg'
        stripe_start=.14 if leg else .55
        for i in range(7):
            y=stripe_start+i*.036
            line([(.13,y),(.85,y+.028)],mix(bg,accent,.32+i*.064),.010)
        label(title or (inputs['brand'] if leg else ''),.17,.50 if leg else .25,.15 if leg else .11,.72,bold=True)
        if leg:
            label(style['tag'],.17,.64,.069,.72,color=accent,bold=True)
    elif role=='counter':
        block(0,.78,1,1,accent)
        if collage:dots()
        elif not gradient:waves((.59,.76),6)
        if title:
            label(title,.073,.22,.16,.82,bold=True)
        else:
            brand(.073,.22,.82)
        label('WELCOME',.075,.49,.082,.84,color=fg,bold=True)
    else:
        if launch:
            polygon([(.57,.49),(1,.39),(1,.88),(.80,.96)],accent)
        elif collage:
            dots()
            polygon([(.05,.69),(.83,.61),(.92,.89),(.16,.96)],accent)
        elif gradient:
            orbits()
        else:
            waves((.49,.95),17)
        brand(.067,.135,.84)
        label(title or (inputs['title'] or style['hero']),.067,.395,.132,.86,bold=True,serif=code=='coast')
        label(inputs['subtitle'] or style['tag'],.070,.55,.040,.83,color=ink if light else accent)
        d.rectangle((margin,round(h*.65),round(w*.29),round(h*.669)),fill=accent)
    if role!='arch' and role!='counter':
        block(0,.971,1,1,accent)
    return image


def paste(canvas,source,box,align='center'):
    x,y,w,h=map(round,box)
    target=ImageOps.contain(source,(max(1,w),max(1,h)),Image.Resampling.LANCZOS)
    left=x if align=='left' else x+(w-target.width)//2
    canvas.paste(target,(left,y+(h-target.height)//2),target.getchannel('A'))


def package(folder,name,product,inputs,style):
    carton=Image.new('RGB',(400,520),style['paper'])
    paste(carton,product,(36,62,328,391))
    d=ImageDraw.Draw(carton)
    d.text((24,24),inputs['brand'][:22],font=font(22,True,True),fill=style['ink'])
    d.line((24,474,376,474),fill=style['marks'],width=2)
    caption=(inputs['subtitle'] or inputs['category'] or 'COLLECTION')[:24]
    d.text((24,487),caption,font=font(13,True,True),fill=style['ink'])
    target=folder/name
    carton.save(target)
    return str(target)

def build_artwork(folder,layout,raw,settings):
    if not isinstance(settings,dict):
        raise ValueError('画面设置格式无效。')
    surfaces=catalog(layout,raw,include_deleted=True)
    if not surfaces:
        raise ValueError('请添加布画面墙或接待台，再生成画面。')
    active=[surface for surface in surfaces if not surface['deleted']]
    hero=next((s for s in active if s['role']=='hero'),active[0] if active else None)
    uploads=settings.get('overrides',{})
    if not isinstance(uploads,dict):
        raise ValueError('单面设置格式无效。')
    theme=layout['brief']['theme']
    notes=layout['brief']['decor']
    is_sample=settings.get('sample') is True
    use_sample_title=is_sample and theme in ('','泳装展示展台')
    brand_inputs=dict(logo=read_image(settings.get('logo')),brand=text_value(settings,'brand',64),
                      title=text_value(settings,'title',64),subtitle=text_value(settings,'subtitle',96))
    inputs=dict(brand_inputs,brand=brand_inputs['brand'] or ('TIDEFORM' if is_sample else 'EXHIBITION'),
                title=brand_inputs['title'] or ('' if use_sample_title else theme or '你的展会主题'),category=theme,
                restrained=any(word in notes for word in ('极简','简洁','留白')))
    custom_product=read_image(settings.get('product'))
    accent=text_value(settings,'accent',7)
    if accent and not re.fullmatch('#[0-9a-fA-F]{6}',accent):
        raise ValueError('请选择有效的画面主色。')
    visual_styles={}
    for code,style in STYLES.items():
        current=dict(style)
        if accent:
            current['accent']=accent
        if not is_sample:
            current['tag']={'coast':'EDITORIAL','launch':'HIGHLIGHTS',
                            'collage':'THE ARCHIVE','gradient':'AFTERGLOW'}[code]
        visual_styles[code]=current
    generated=settings.get('generated') or {}
    if not isinstance(generated,dict):
        raise ValueError('自定义画面格式无效。')
    round_index=generated.get('round')
    if round_index is not None and (type(round_index) is not int or not 0<=round_index<=2_147_483_647):
        raise ValueError('画面生成轮次无效。')
    boards={}
    directions={}
    if generated.get('design')==2 or generated.get('image'):
        sources=generated.get('boards',{'hero':generated.get('image')})
        if not isinstance(sources,dict) or not sources.keys()<=BOARD_BRIEFS.keys():
            raise ValueError('自定义画面格式无效。')
        for key in BOARD_BRIEFS:
            image=read_image(sources.get(key))
            if image is not None:
                boards[key]=image.convert('RGB')
        prompt=text_value(generated,'prompt',360)
        palette=artwork_palette(prompt,next(iter(boards.values()),None))
        directions=artwork_directions(layout,active)
        descriptions={'company':'公司生图 · 整套设计','openai':'ChatGPT 整套设计','openai-sample':'ChatGPT 生成样例','runway':'Runway 整体设计'}
        visual_styles['ai']=dict(AI_STYLE,description=descriptions.get(generated.get('mode'),'本机整套演示'),
                                 body='#%02x%02x%02x' % mix(*palette[:2],.46))
    mock_products={}
    if is_sample and custom_product is None:
        for code in ('coast','launch'):
            with Image.open(ASSETS/f'swim-product-{code}.webp') as photo:
                mock_products[code]=photo.convert('RGBA')
    variants=[]
    for code,styles in visual_styles.items():
        variant=folder/code
        variant.mkdir(parents=True)
        product=custom_product or mock_products.get(styles['product'])
        cartons=[]
        if product is not None:
            carton_inputs=dict(brand_inputs,category='') if code=='ai' else inputs
            cartons.append(package(variant,'carton.png',product,carton_inputs,styles))
            if mock_products and code!='ai':
                second='launch' if styles['product']=='coast' else 'coast'
                cartons.append(package(variant,'carton-alt.png',mock_products[second],inputs,styles))
        files={}
        prepared={}
        legacy_canvases={}
        for s in active:
            legacy_key=code+':'+s.get('legacyEdit','')
            edit_key=code+':'+s['edit']
            inherited=s.get('legacyEdit') and edit_key not in uploads and legacy_key in uploads
            edit=uploads.get(legacy_key if inherited else edit_key,{})
            if not isinstance(edit,dict):
                raise ValueError('单面画面设置格式无效。')
            face_code=edit.get('style') or code
            if not isinstance(face_code,str) or face_code not in visual_styles:
                raise ValueError('请选择有效的单面画面风格。')
            face_style=visual_styles[face_code]
            filename=s['key']+'.png'
            replacement=legacy_canvases.get(legacy_key) if inherited else None
            if replacement is None:
                replacement=read_image(edit.get('image'))
                if replacement is not None and inherited:
                    canvas=Image.new('RGB',raster_size(dict(s,h=s['legacyRange'][2])),face_style['paper'])
                    paste(canvas,replacement,(0,0,*canvas.size))
                    legacy_canvases[legacy_key]=replacement=canvas
            if replacement is not None and inherited:
                start,end,total=s['legacyRange']
                y0,y1=(round(value/total*replacement.height) for value in (start,end))
                canvas=replacement.crop((0,y0,replacement.width,y1)).resize(raster_size(s),Image.Resampling.LANCZOS)
            elif replacement is not None:
                canvas=Image.new('RGB',raster_size(s),face_style['paper'])
                paste(canvas,replacement,(0,0,*canvas.size))
            elif face_code=='ai':
                direction=directions[s['key']]
                canvas=custom_background(prompt,s,direction,palette,boards,round_index,
                                         full_bleed=generated.get('mode') in ('company','openai','openai-sample'))
                canvas=compose_custom(s,canvas,direction,brand_inputs,text_value(edit,'title',64),custom_product)
            else:
                face_product=custom_product or mock_products.get(face_style['product'])
                canvas=compose(s,face_code,face_style,inputs,{'title':text_value(edit,'title',64)},face_product)
            canvas.save(variant/filename,compress_level=4)
            files[s['key']]=str(variant/filename)
            prepared[s['key']]=filename
        variants.append(dict(id=code,name=styles['name'],description=styles['description'],
                             cover=prepared[hero['key']] if hero else None,faces=prepared,files=files,
                             accent=styles['accent'],defaultAccent=(AI_STYLE if code=='ai' else STYLES[code])['accent'],body=styles['body'],
                             light=([1.,.84,.66] if any(w in notes for w in ('暖白','暖光')) else
                                    [.80,.90,1.] if any(w in notes for w in ('冷白','冷光')) else styles['light']),
                             cartons=cartons))
    return surfaces,variants
