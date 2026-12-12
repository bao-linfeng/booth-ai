"""Serve image-only layouts worked out in the current ChatGPT review."""
import base64
import binascii
import io
import json
from functools import lru_cache
from pathlib import Path

from layout_chatgpt import InferenceError, make_editable
from layout_cetaphil import build_cetaphil
from layout_cetaphil_037 import build_cetaphil_037
from layout_getein import build_getein
from layout_model import integer, wall_connections

REFERENCE = Path(__file__).parent / 'assets' / 'layout-reference-edifier.jpg'
REFERENCE_URL = '/assets/layout-reference-edifier.jpg'
GETEIN_SIGNATURE = Path(__file__).with_name('inference-reference-getein.json')
CETAPHIL_SIGNATURES = Path(__file__).with_name('inference-reference-cetaphil.json')
CETAPHIL_037_SIGNATURES = Path(__file__).with_name('inference-reference-cetaphil-037.json')
# Top-down footprints in thousandths of the 6 x 3 m assumed demonstration floor.
# The uploaded sheet is the only geometric reference; no SketchUp or CAD is used.
PROPOSAL = {
    'walls': [
        {'name':'后墙陈列背墙','kind':'wall','axis':'x','finish':'purple','x':21,'y':12,'width':579,'depth':21},
        {'name':'左侧陈列墙','kind':'wall','axis':'y','finish':'purple','x':10,'y':33,'width':11,'depth':827},
        {'name':'左前短折返形象墙','kind':'portal','axis':'x','finish':'white','x':21,'y':839,'width':165,'depth':21},
        {'name':'右后高画面塔','kind':'tower','axis':'x','finish':'white','x':600,'y':12,'width':331,'depth':165},
    ],
    'fixtures': [
        {'name':'后墙陈列柜','kind':'display','x':107,'y':36,'width':486,'depth':115},
        {'name':'左侧陈列柜','kind':'display','x':21,'y':150,'width':61,'depth':603},
        {'name':'中央洽谈区','kind':'meeting','x':282,'y':419,'width':222,'depth':320},
        {'name':'右前接待台','kind':'counter','x':793,'y':746,'width':188,'depth':197},
    ],
    'floor_width_mm':None,
    'floor_depth_mm':None,
}
CHECKS = [
    '主视角可见左、后两排陈列格在同一内角相接，推定为 L 形。',
    '左前形象面沿入口边横向折返。右后浅色塔体只有短进深，右侧通道保持开放。',
    '接待台独立放在右前方，塔体与接待台之间为右侧通道。中央浅灰区域表示洽谈区。',
    '原图只显示透视关系。地台长宽、墙厚、塔高及入口净宽均待现场尺寸核对。',
]
NOMINAL_WALL_HEIGHTS = (3472, 3472, 3472, 3968)


def sample_signature(image):
    from PIL import Image, ImageOps
    sample=ImageOps.exif_transpose(image).convert('RGB')
    miniature=sample.resize((40,24),Image.Resampling.LANCZOS)
    return sample.width/sample.height,miniature.tobytes()


@lru_cache(maxsize=1)
def reference_signatures():
    from PIL import Image
    with Image.open(REFERENCE) as image:
        edifier = sample_signature(image)
    getein = json.loads(GETEIN_SIGNATURE.read_text(encoding='utf-8'))
    cetaphil = json.loads(CETAPHIL_SIGNATURES.read_text(encoding='utf-8'))
    cetaphil_037 = json.loads(CETAPHIL_037_SIGNATURES.read_text(encoding='utf-8'))
    return [('edifier',edifier),('getein',(getein['ratio'],base64.b64decode(getein['colors']))),
            *[(name,(view['ratio'],base64.b64decode(view['colors'])))
              for name,views in (('cetaphil-037',cetaphil_037),('cetaphil',cetaphil)) for view in views]]


def match_reference(encoded):
    from PIL import Image
    if not isinstance(encoded,str) or len(encoded)>3_000_000:
        return None
    try:
        raw=base64.b64decode(encoded,validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            if image.format not in ('JPEG','PNG','WEBP') or image.width*image.height>28_000_000:
                return None
            ratio,colors=sample_signature(image)
    except (OSError,ValueError,binascii.Error,Image.DecompressionBombError):
        return None
    matches=[]
    for name,(target_ratio,target_colors) in reference_signatures():
        if abs(ratio/target_ratio-1)<.025:
            error=sum(abs(a-b) for a,b in zip(colors,target_colors))/len(colors)
            if error<(2.5 if name=='cetaphil-037' else 4.0):
                matches.append((error,name))
    return min(matches)[1] if matches else None


def reviewed_upload(images,footprint):
    if not isinstance(images,list) or not 1<=len(images)<=6 or not isinstance(footprint,dict):
        return None
    if footprint.get('width',6000)!=6000 or footprint.get('depth',3000)!=3000 or footprint.get('storageCorner'):
        return None
    height=footprint.get('height',4500)
    if type(height) is not int or not 1999<=height<=6000:
        return None
    if all(match_reference(image)=='cetaphil-037' for image in images):
        return build_cetaphil_037(height)
    return None


def known_footprint(footprint):
    known={}
    if isinstance(footprint,dict):
        for field,label in [('width','正面宽'),('depth','进深')]:
            if field in footprint:
                known[field]=integer(footprint[field],label,992,24000)
    return known


def build_edifier(known):
    known={**known,'height':3983}
    layout,_=make_editable(PROPOSAL,known)
    back,left,portal,tower=layout['walls']
    # Join the visibly contiguous edges after the FS62 lengths have been rounded.
    def place(wall,x,y):
        w,d=(wall['length'],wall['thickness']) if wall['axis']=='x' else (wall['thickness'],wall['length'])
        if 0<=x<=layout['width']-w and 0<=y<=layout['depth']-d:
            wall.update(x=x,y=y)
    place(back,left['x']+left['thickness'],back['y'])
    place(left,left['x'],back['y']+back['thickness'])
    place(portal,back['x'],left['y']+left['length']-portal['thickness'])
    place(tower,back['x']+back['length'],back['y'])
    for wall,nominal in zip(layout['walls'],NOMINAL_WALL_HEIGHTS):
        wall['height']=nominal
    layout['connections']=wall_connections(layout['walls'],layout['cornerParts'])
    return {'layout':layout,'checks':CHECKS,
            'note':'L 形陈列墙贴左后侧，左前有短折返，右后是独立高画面塔。右前接待台与高塔之间保留通道。'}


def demo_result(reference,known,image_count,accepted):
    build={'getein':build_getein,'edifier':build_edifier,'cetaphil':build_cetaphil}[reference]
    result=build(known)
    unmatched=image_count-accepted
    scale='地台长宽以填写尺寸为准' if {'width','depth'}<=known.keys() else '地台尺寸含照片估算，进入平面后可改'
    if reference=='cetaphil' and not known:
        scale='参考方案规格为 6 × 6 m，进入平面后可改'
    return dict(result,imageCount=image_count,method='当前对话推导 · 后台模拟',mode='simulation',scale=scale,reference=reference,
                checks=([f'本轮使用 {accepted} 张已核对的参考图，其余 {unmatched} 张待单独核对。'] if unmatched else [])
                +result['checks'])


def infer_demo(images,footprint):
    if not isinstance(images,list) or not 1<=len(images)<=6:
        raise ValueError('请选择 1 至 6 张参考图。')
    matches=[name for image in images if (name:=match_reference(image))]
    if not matches:
        raise InferenceError('后台模拟支持已推导的 Edifier、基蛋生物和丝塔芙参考图。新图片需要先在当前对话中推导。',422)
    if len(set(matches))>1:
        raise InferenceError('这组图片包含不同展台，请分别提交。',422)
    if matches[0]=='cetaphil-037':
        reviewed=reviewed_upload(images,footprint or {})
        if not reviewed:
            raise InferenceError('请使用同一套 6 × 3 m 参考图，或启用实时推导处理修改后的尺寸。',422)
        return {**reviewed,'imageCount':len(images),'method':'已核对效果图 · 复核样例'}
    return demo_result(matches[0],known_footprint(footprint),len(images),len(matches))

