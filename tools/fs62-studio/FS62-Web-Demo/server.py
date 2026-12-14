"""Local-only FS62 web demo and serial, in-memory Blender render queue."""
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen
from functools import partial
import argparse
import base64
import hmac
import json
import logging
import math
import mimetypes
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import webbrowser
from layout_chatgpt import (
    COMPANY_API_BASE, COMPANY_LAYOUT_MODEL, DEFAULT_MODEL, InferenceError, gateway_layout, gateway_model_ids, gateway_review, infer,
)
from layout_gpt_image import (
    ARTWORK_SAMPLE_PROMPT, COMPANY_IMAGE_MODEL, DEFAULT_IMAGE_MODEL, ArtworkSampleUnavailable, gateway_image,
)
from layout_ideas import generate_round, parse_brief, public_cards, simulated_conversion
from fixture_catalog import fixture_thumbnail, load_fixture_models, public_fixture_models
from layout_model import CORNER_RULE_VERSION, artwork_surfaces, check_wall_stock, validate_layout
from layout_simulation import REFERENCE_URL, demo_result, infer_demo, reviewed_upload
from layout_derucci import build_derucci
from layout_pharmacy import build_pharmacy
from layout_cetaphil_037 import build_cetaphil_037

ROOT = Path(__file__).resolve().parent
SCENE = ROOT.parent / '05_测试验收' / 'FS62_耳机展台_3x6m' / 'FS62_耳机展台_3x6m.blend'
PORT = 5032
HOST = '127.0.0.1'
BRIDGE_HOST = os.environ.get('FS62_BRIDGE_HOST', '0.0.0.0')
BRIDGE_PORT = 5033
BRIDGE_TOKEN_FILE = Path(os.environ.get('FS62_BRIDGE_TOKEN_FILE', ROOT.parent.parent.parent / '.local' / 'fs62-bridge-token'))
BRIDGE_TOKEN = ''
PLATFORM_ORIGINS = {
    'https://boothapi.baolinfeng.cn',
    'https://boothai.baolinfeng.cn',
    'https://api.lingtong.net.cn',
    'http://localhost:5030', 'http://127.0.0.1:5030',
    'http://localhost:3030', 'http://127.0.0.1:3030',
}
PLATFORM_ORIGINS.update(origin.strip().rstrip('/').lower() for origin in os.environ.get('FS62_PLATFORM_ORIGINS', '').split(',') if origin.strip())
RENDER_ORIGINS = PLATFORM_ORIGINS


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


PLATFORM_OPENER = build_opener(NoRedirect)
ASSETS = {'/', '/index.html', '/studio.css', '/app.js', '/studio.js', '/rules.js', '/preview.js', '/assets/front.webp', '/assets/left.webp', '/assets/right.webp', '/assets/hero.webp', '/assets/swim-layout.json'}
VIEWER_ASSETS = {'/vendor/three/build/three.module.min.js', '/vendor/three/build/three.core.min.js',
                 '/vendor/three/examples/jsm/loaders/GLTFLoader.js',
                 '/vendor/three/examples/jsm/controls/OrbitControls.js',
                 '/vendor/three/examples/jsm/utils/BufferGeometryUtils.js'}
JOBS = {}
ARTWORK = {}
IDEAS = {}
LOCK = threading.Lock()
ART_BACKGROUND_LOCK = threading.Lock()
POOL = ThreadPoolExecutor(max_workers=1)
IDEA_POOL = ThreadPoolExecutor(max_workers=1)
WORK = None
BLENDER = None
CHAT_KEY = os.environ.get('FS62_OPENAI_API_KEY') or os.environ.get('OPENAI_API_KEY') or ''
CHAT_MODEL = os.environ.get('FS62_OPENAI_MODEL') or DEFAULT_MODEL
ARTWORK_KEY = (os.environ.get('FS62_OPENAI_IMAGE_API_KEY') or '').strip()
ARTWORK_MODEL = os.environ.get('FS62_OPENAI_IMAGE_MODEL') or DEFAULT_IMAGE_MODEL
LIVE_LAYOUT = os.environ.get('FS62_LAYOUT_MODE') == 'live'
RUNWAY_KEY = os.environ.get('RUNWAYML_API_SECRET','').strip()
COMPANY_API = ('', (), '')
COMPANY_IMAGE = ('', (), '')
CHOICES = {'width':(3,4,5,6), 'depth':(3,4), 'wings':('both','left','right','none'),
           'stations':tuple(range(1,7)), 'style':('sound','warm','mono'), 'carpet':('gray','charcoal','sand'),
           'category':('audio',),'entry':('front',)}
DEFAULT = dict(width=6, depth=3, height=2.5, wings='both', stations=6, style='sound', carpet='gray',
               category='audio', entry='front', outer=True, brand='SOUND LAB.', rearPanels=None)


def find_blender():
    paths = [os.environ.get('BLENDER_EXE'), shutil.which('blender'), 'C:/Blender/blender.exe']
    install = Path(os.environ.get('ProgramFiles', 'C:/Program Files')) / 'Blender Foundation'
    paths.extend(sorted(install.glob('Blender*/blender.exe'), reverse=True))
    return next((str(p) for p in paths if p and Path(p).is_file()), None)


def validate(body):
    if not isinstance(body, dict):
        raise ValueError('配置必须是一个对象。')
    if 'layout' in body:
        layout = validate_layout(body['layout'])
        if not layout['walls'] and not layout.get('columns'):
            raise ValueError('请至少添加一道墙体或一根立柱。')
        return {'layout':layout}
    body = body.get('config', body)
    if not isinstance(body, dict):
        raise ValueError('配置格式错误。')
    c = {key: body.get(key, fallback) for key, fallback in DEFAULT.items()}
    for key, allowed in CHOICES.items():
        if isinstance(c[key], bool) or c[key] not in allowed:
            raise ValueError(f'不支持的配置选项 {key}。')
    if c['rearPanels'] is not None:
        if type(c['rearPanels']) is not int or not 2 <= c['rearPanels'] < c['width']:
            raise ValueError('后墙片数超出当前展位支持的范围。')
    height = c['height']
    if isinstance(height, bool) or not isinstance(height, (float, int)) or not math.isfinite(height) or not 0 < height <= 20:
        raise ValueError('请输入有效的展位限高。')
    limit_mm = round(height * 1000)
    if limit_mm < 2495:
        raise ValueError(f'含地面总高为 2495 mm，超出所选限高 {2495 - limit_mm} mm。')
    if not isinstance(c['outer'], bool):
        raise ValueError('请选择有效的外侧画面设置。')
    if not isinstance(c['brand'], str) or len(c['brand']) > 60:
        raise ValueError('品牌名称最长为 60 个字符。')
    c['brand'] = ' '.join(c['brand'].split()).strip() or DEFAULT['brand']
    c['stations'] = int(c['stations'])
    if c['width'] == 3 and c['stations'] > 3:
        raise ValueError('3 米正面的样板只配置 1 张试听台，最多 3 个试听位。')
    return c


def update(token, **new):
    with LOCK:
        JOBS[token].update(new)


def render(token, config):
    folder = WORK / token
    try:
        folder.mkdir()
        artwork_files = config.pop('artworkFiles', {})
        if artwork_files:
            files = {}
            if not isinstance(artwork_files, dict) or len(artwork_files) > 56:
                raise ValueError('画面稿格式无效。')
            for key, data_url in artwork_files.items():
                if not re.fullmatch(r'w\d+-(?:front|back)', key) or not isinstance(data_url, str):
                    raise ValueError('画面稿格式无效。')
                match = re.fullmatch(r'data:image/jpeg;base64,([A-Za-z0-9+/=]+)', data_url)
                if not match:
                    raise ValueError('画面稿必须为 JPEG 图片。')
                image = base64.b64decode(match.group(1), validate=True)
                if not image or len(image) > 4_000_000:
                    raise ValueError('画面稿文件超过大小限制。')
                image_path = folder / f'{key}.jpg'
                image_path.write_bytes(image)
                files[key] = str(image_path)
            config['artwork'] = {'files': files}
        (folder / 'config.json').write_text(json.dumps(config, ensure_ascii=False), encoding='utf-8')
        update(token, state='running')
        script = 'render_layout.py' if 'layout' in config else 'render_booth.py'
        cmd = [BLENDER, '--background', str(SCENE), '--disable-autoexec', '--python-exit-code', '1',
               '--python', str(ROOT/script), '--', str(folder)]
        with (folder/'render.log').open('wb') as log:
            subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=900,
                           creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if config.get('structure'):
            if not (folder/'structure.glb').is_file():
                raise RuntimeError('缺少框架模型输出')
            bom=json.loads((folder/'bom.json').read_text(encoding='utf-8'))
            update(token,state='done',model=f'/api/render/{token}/structure.glb',bom=bom)
            return
        if not all((folder / (v+'.png')).is_file() for v in ('front','left','right')):
            raise RuntimeError('缺少机位输出')
        model = f'/api/render/{token}/model.glb' if (folder/'model.glb').is_file() else None
        update(token, state='done', model=model, assemblyVersion=CORNER_RULE_VERSION if 'layout' in config else None,
               images={view:f'/api/render/{token}/{view}.png' for view in ('front','left','right')})
    except Exception as exc:
        print(f'Render {token} failed: {exc}. See {folder}/render.log', file=sys.stderr, flush=True)
        message='框架图和清单生成失败' if config.get('structure') else '本机渲染未完成'
        update(token, state='error', error=message+'。请检查 Blender 是否可用后再重试。')


def runway_error(exc):
    return {
        400:'Runway 无法处理本次需求，请调整后再试。',
        401:'Runway 密钥无效，请检查工作站配置。',
        402:'Runway 工作区额度不足。',
        403:'当前 Runway 工作区没有生图权限。',
        429:'Runway 正忙，请稍后再生成。',
    }.get(exc.code,'Runway 服务暂时不可用，请稍后再试。')


def company_image_error(exc):
    return {
        400:'公司生图网关拒绝了请求。请核对该模型支持的图片尺寸及参考图接口。',
        401:'公司生图密钥未通过验证，请在「公司 API」更新。',
        402:'公司生图额度不足。',
        403:'公司生图密钥没有该模型或接口的使用权限。',
        404:'公司生图接口或模型不可用。带参考图的请求需要图片编辑接口。',
        405:'公司生图网关不支持此操作。请确认模型是否支持带参考图生成。',
        429:'公司生图达到调用限额，请稍后重试。',
    }.get(exc.code,f'公司生图请求失败（HTTP {exc.code}），请查看网关任务记录。')


def run_ideas(token,brief,round_index,key,model=None):
    problem=None
    try:
        generate_round(WORK/token,brief,round_index,key,model)
    except InferenceError as exc:
        problem=str(exc)
    except HTTPError as exc:
        problem=company_image_error(exc) if model else runway_error(exc)
    except (URLError,TimeoutError):
        problem='生图请求超时。请先核对网关任务记录。' if model else 'Runway 生图连接超时。'
    except Exception:
        problem='生图服务没有返回完整的三张概念图，请核对网关结果。' if model else '无法从 Runway 获取完整的三张概念图，请重试。'
    with LOCK:
        job=IDEAS[token]
        if problem:
            job['public']={'id':token,'state':'error','error':problem}
        else:
            job['public'].update(state='done')


def idea_reference(body):
    choice=body.get('concept')
    if not isinstance(choice,dict) or not isinstance(choice.get('id'),str) or type(choice.get('index')) is not int or choice['index'] not in range(3):
        raise ValueError('请重新选择要转化的概念图。')
    with LOCK:
        job=IDEAS.get(choice['id'])
        if not job or job['public']['state']!='done':
            raise ValueError('此概念方案会话已过期，请回到生图入口重新选择。')
    images=body.get('images')
    if not isinstance(images,list) or not 1<=len(images)<=6:
        raise ValueError('请选择 1 至 6 张参考图。')
    return job,choice['index'],images


def company_status(layout=None,image=None,*,catalogs=None):
    if layout is None:
        with LOCK:
            layout,image=COMPANY_API,COMPANY_IMAGE
    layout_key,layout_models,model=layout
    image_key,image_models,image_model=image
    if catalogs is not None:
        layout_models,image_models=(entry[1] for entry in catalogs)
    return {'models':layout_models,'layoutModels':layout_models,'imageModels':image_models,
            'model':model,'imageModel':image_model,'base':COMPANY_API_BASE,
            'layoutHasKey':bool(layout_key),'imageHasKey':bool(image_key),
            'targetLayoutModel':COMPANY_LAYOUT_MODEL,'targetImageModel':COMPANY_IMAGE_MODEL}


def company_token(value,label):
    if not isinstance(value,str) or not re.fullmatch(r'[!-~]{8,500}',value.strip()):
        raise ValueError(f'请输入有效的{label}密钥。')
    return value.strip()


COMPANY_ROLES=(
    ('layoutKey','layoutModel','识图推理',COMPANY_LAYOUT_MODEL),
    ('imageKey','imageModel','生图',COMPANY_IMAGE_MODEL),
)


def read_company_catalogs(body,previous):
    checked={}
    catalogs=[]
    for (key_field,_,label,_),config in zip(COMPANY_ROLES,previous):
        supplied=body.get(key_field,'')
        if not isinstance(supplied,str):
            raise ValueError(f'{label}密钥格式无效。')
        key=company_token(supplied,label) if supplied.strip() else config[0]
        if key and key not in checked:
            try:
                checked[key]=gateway_model_ids(key)
            except InferenceError as exc:
                raise InferenceError(label+'模型列表读取失败。'+str(exc),exc.status) from exc
        catalogs.append((key,checked.get(key,())))
    if not any(key for key,_ in catalogs):
        raise ValueError('请先填写至少一个公司 API 密钥。')
    return catalogs


def configure_company(body,previous_layout,previous_image):
    previous=(previous_layout,previous_image)
    catalogs=read_company_catalogs(body,previous)
    configs=[]
    for (_,model_field,label,default),prev,(key,models) in zip(COMPANY_ROLES,previous,catalogs):
        requested=body.get(model_field,'')
        if not isinstance(requested,str):
            raise ValueError(f'{label}模型格式无效。')
        if not key and not requested:
            configs.append(('',(), ''))
            continue
        if not key:
            raise ValueError(f'请填写{label}密钥。')
        model=requested or next((item for item in (prev[2],default) if item in models),'')
        if not model and len(models)==1:
            model=models[0]
        if model not in models:
            raise InferenceError(f'请选择{label}密钥当前开放的模型。点「刷新模型」获取最新列表。',422)
        configs.append((key,models,model))
    return tuple(configs)


def active_inference(images, footprint, company):
    key, _, model = company
    reviewed=reviewed_upload(images,footprint)
    if model:
        return infer(images,footprint,key,model,requester=gateway_layout,reviewer=gateway_review,
                     method='公司 API · 效果图复核与平面推导',reviewed=reviewed)
    return infer(images,footprint,CHAT_KEY,CHAT_MODEL,reviewed=reviewed)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data, content_type='application/json; charset=utf-8'):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        origin = self.headers.get('Origin')
        if origin in RENDER_ORIGINS and urlsplit(self.path).path.startswith('/api/render'):
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Access-Control-Allow-Credentials', 'true')
            if self.headers.get('Access-Control-Request-Private-Network') == 'true':
                self.send_header('Access-Control-Allow-Private-Network', 'true')
            self.send_header('Vary', 'Origin')
        self.send_header('Content-Type',content_type)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-cache')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass

    def local(self):
        return self.headers.get('Host','').lower() in (f'127.0.0.1:{PORT}',f'localhost:{PORT}')

    def do_OPTIONS(self):
        origin = self.headers.get('Origin')
        if not self.local() or origin not in RENDER_ORIGINS or not urlsplit(self.path).path.startswith('/api/render'):
            return self.reply(403, {'error':'此页面无权访问本机渲染服务。'})
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Access-Control-Allow-Credentials', 'true')
        if self.headers.get('Access-Control-Request-Private-Network') == 'true':
            self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Vary', 'Origin')
        self.end_headers()

    def log_request(self, code='-', size='-'):
        if self.path!='/api/health' or code!=200:
            super().log_request(code,size)

    def do_GET(self):
        route = urlsplit(self.path).path
        if not self.local():
            return self.reply(403,{'error':'仅接受本机请求。'})
        if route == '/api/health':
            return self.reply(200,{'service':'FS62','pid':os.getpid()})
        if route == '/api/company-api':
            return self.reply(200, company_status())
        if route == '/api/status':
            company_model = COMPANY_API[2]
            image_model = COMPANY_IMAGE[2]
            live_layout = bool(company_model or LIVE_LAYOUT)
            ok = bool(BLENDER and SCENE.is_file())
            return self.reply(200,{'available':ok,'ready':ok,'renderer':'Blender','service':'FS62','version':1,
                                   'planProvider':'公司 API' if company_model else 'ChatGPT',
                                   'planMode':'live' if live_layout else 'simulation',
                                   'planReady':bool(company_model or CHAT_KEY) if live_layout else True,
                                   'planModel':company_model or (CHAT_MODEL if LIVE_LAYOUT else ''),
                                   'photoReviewAvailable':True,'topStructureInference':True,'reviewedUploadAvailable':True,
                                   'sampleImage':REFERENCE_URL if company_model or not LIVE_LAYOUT else None,
                                   'ideasMode':'company' if image_model else 'runway' if RUNWAY_KEY else 'sample',
                                   'artworkMode':'company' if image_model else 'openai' if ARTWORK_KEY or CHAT_KEY else 'openai-sample',
                                   'companyImageModel':image_model,'conceptArtworkReference':True,
                                   'artworkSamplePrompt':ARTWORK_SAMPLE_PROMPT})
        if route=='/api/fixture-models':
            try:
                return self.reply(200,{'models':public_fixture_models()})
            except (OSError, ValueError, KeyError, TypeError):
                return self.reply(503,{'error':'暂时无法读取展具模型目录。'})
        thumbnail=re.fullmatch(r'/api/fixture-models/([a-z][a-z0-9-]{0,63})/thumbnail\.webp',route)
        if thumbnail:
            try:
                item=load_fixture_models().get(thumbnail[1])
                if item and item['path'].is_file():
                    return self.reply(200,fixture_thumbnail(item).read_bytes(),'image/webp')
            except (OSError, ValueError, KeyError, TypeError):
                pass
            return self.reply(404,{'error':'未找到展具缩略图。'})
        idea=re.fullmatch(r'/api/ideas/([0-9a-f]{32})(?:/([0-2])\.jpg)?',route)
        if idea:
            token,index=idea.groups()
            with LOCK:
                result=IDEAS.get(token,{}).get('public',{}).copy()
            if result and index is None:
                return self.reply(200,result)
            if index is not None and result.get('mode') in ('runway','company') and result.get('state')=='done':
                image=WORK/token/f'{index}.jpg'
                if image.is_file():
                    return self.reply(200,image.read_bytes(),'image/jpeg')
            return self.reply(404,{'error':'概念图暂不可用。'})
        if route=='/api/infer-layout/demo/derucci':
            return self.reply(200, build_derucci())
        if route=='/api/infer-layout/demo/cetaphil-037':
            return self.reply(200,build_cetaphil_037())
        if route=='/api/infer-layout/demo/pharmacy':
            return self.reply(200, build_pharmacy())
        reference=re.fullmatch(r'/api/infer-layout/demo/(getein|cetaphil)',route)
        if reference and not LIVE_LAYOUT:
            name=reference[1]
            count=2 if name=='cetaphil' else 1
            return self.reply(200,demo_result(name,{},count,count))
        art=re.fullmatch(r'/api/artwork/([0-9a-f]{32})/([a-z]+)/([wf][a-z0-9-]+\.png)',route)
        if art:
            token,variant,name=art.groups()
            if variant in ARTWORK.get(token,{}).get('variants',{}):
                path=WORK/token/variant/name
                if path.is_file():
                    return self.reply(200,path.read_bytes(),'image/png')
            return self.reply(404,{'error':'画面稿未找到，请重新生成。'})
        job = re.fullmatch(r'/api/render/([0-9a-f]{32})(?:/(front\.png|left\.png|right\.png|model\.glb|structure\.glb))?',route)
        if job:
            token,filename = job.groups()
            with LOCK:
                info = JOBS.get(token,{}).copy()
            if not info:
                return self.reply(404,{'error':'方案任务不存在。'})
            if not filename:
                return self.reply(200,info)
            path = WORK/token/filename
            if info['state']=='done' and path.is_file():
                mime = 'model/gltf-binary' if path.suffix=='.glb' else 'image/png'
                return self.reply(200,path.read_bytes(),mime)
            return self.reply(404,{'error':'预览文件尚未就绪。'})
        # Expose only client assets; project sources and temporary logs stay local.
        public = route in ASSETS or route in VIEWER_ASSETS or re.fullmatch(r'/[a-zA-Z0-9_-]+\.(?:css|js|svg|ico)',route) or re.fullmatch(r'/assets/[a-zA-Z0-9_.-]+\.(?:webp|png|jpe?g|svg|woff2?|ico)',route)
        if public:
            filepath = ROOT / ('index.html' if route=='/' else route[1:])
            if filepath.is_file():
                mime = mimetypes.guess_type(filepath.name)[0] or 'application/octet-stream'
                if filepath.suffix=='.js': mime='text/javascript; charset=utf-8'
                if filepath.suffix=='.webp': mime='image/webp'
                return self.reply(200,filepath.read_bytes(),mime)
        self.reply(404,{'error':'未找到资源。'})

    def do_POST(self):
        global CHAT_KEY,RUNWAY_KEY,COMPANY_API,COMPANY_IMAGE
        if not self.local():
            return self.reply(403,{'error':'仅接受本机请求。'})
        route=urlsplit(self.path).path
        if route not in ('/api/render','/api/structure','/api/layout-joints','/api/infer-layout','/api/chatgpt-config','/api/artwork','/api/artwork-background','/api/ideas','/api/runway-config','/api/company-api','/api/platform-handoff'):
            return self.reply(404,{'error':'未找到接口。'})
        origin = self.headers.get('Origin')
        if origin not in (None,f'http://localhost:{PORT}',f'http://127.0.0.1:{PORT}') and not (
            route == '/api/render' and origin in RENDER_ORIGINS
        ):
            return self.reply(403,{'error':'请从本地设计工作台提交。'})
        if self.headers.get_content_type()!='application/json':
            return self.reply(415,{'error':'请提供 JSON 配置。'})
        try:
            size = int(self.headers.get('Content-Length','0'))
            maximum = 32_000_000 if route in ('/api/infer-layout','/api/artwork','/api/ideas','/api/render') else (
                2_800_000 if route=='/api/artwork-background' else 32768
            )
            if not 0 < size < maximum: raise ValueError('请求太大，请减少图片数量或缩小图片。')
            body=json.loads(self.rfile.read(size).decode('utf-8-sig'))
            if route=='/api/platform-handoff':
                if not isinstance(body,dict):
                    raise ValueError('平台交接参数无效。')
                ticket=body.get('ticket')
                api_base=body.get('apiBase')
                if not isinstance(ticket,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',ticket):
                    raise ValueError('交接链接无效或已过期。')
                if not isinstance(api_base,str):
                    raise ValueError('平台地址无效。')
                parsed=urlsplit(api_base)
                if parsed.scheme not in ('http','https') or not parsed.netloc or parsed.username or parsed.password or parsed.path not in ('','/') or parsed.query or parsed.fragment:
                    raise ValueError('平台地址无效。')
                platform_origin=parsed.scheme.lower()+'://'+parsed.netloc.lower()
                if platform_origin not in PLATFORM_ORIGINS:
                    raise ValueError('平台地址不在本机工作台允许列表中。')
                request=Request(api_base.rstrip('/')+'/api/v1/client/booth-designs/handoff/redeem',
                                data=json.dumps({'ticket':ticket}).encode('utf-8'),
                                headers={'Content-Type':'application/json'},method='POST')
                try:
                    with PLATFORM_OPENER.open(request,timeout=20) as response:
                        result=json.load(response)
                except HTTPError as exc:
                    raise ValueError('平台交接链接无效或已过期。') from exc
                except (URLError, TimeoutError) as exc:
                    raise ValueError('平台交接请求超时，请稍后重试。') from exc
                data=result.get('data') if isinstance(result,dict) and result.get('code')==0 else None
                if (not isinstance(data,dict) or not isinstance(data.get('image'),str) or len(data['image'])>40_000_000 or
                    data.get('mimeType')!='image/png' or
                    any(isinstance(data.get(name),bool) or not isinstance(data.get(name),(int,float)) or not math.isfinite(data[name]) for name in ('width','depth','height')) or
                    not 0.992<=data['width']<=24 or not 0.992<=data['depth']<=24 or not 0.511<=data['height']<=6):
                    raise ValueError('无法从平台读取选中的概念图。')
                return self.reply(200,data)
            if route=='/api/layout-joints':
                if not isinstance(body,dict):
                    raise ValueError('平面布局格式无效。')
                layout=validate_layout(body.get('layout'))
                return self.reply(200,{'joints':layout['connections'],'columns':layout.get('columns',[])})
            if route=='/api/company-api':
                if not isinstance(body,dict):
                    raise ValueError('公司 API 配置格式无效。')
                action = body.get('action')
                if action == 'refresh-models':
                    with LOCK:
                        current=COMPANY_API,COMPANY_IMAGE
                    catalogs=read_company_catalogs(body,current)
                    with LOCK:
                        if current!=(COMPANY_API,COMPANY_IMAGE):
                            raise InferenceError('配置已在其他窗口更新，请重新打开公司 API。',409)
                    return self.reply(200,company_status(*current,catalogs=catalogs))
                if action == 'configure':
                    with LOCK:
                        previous_layout,previous_image=COMPANY_API,COMPANY_IMAGE
                    layout_config,image_config=configure_company(body,previous_layout,previous_image)
                    with LOCK:
                        if previous_layout!=COMPANY_API or previous_image!=COMPANY_IMAGE:
                            raise InferenceError('配置已在其他窗口更新，请重新打开公司 API。',409)
                        COMPANY_API,COMPANY_IMAGE=layout_config,image_config
                elif action == 'connect':
                    key = company_token(body.get('key'),'公司 API')
                    models = gateway_model_ids(key)
                    with LOCK:
                        COMPANY_API = (key, models, '')
                elif action == 'select':
                    model = body.get('model')
                    with LOCK:
                        key, models, _ = COMPANY_API
                        if not key or model not in models:
                            raise ValueError('请选择当前密钥可用的模型。')
                        COMPANY_API = (key, models, model)
                elif action == 'disconnect':
                    with LOCK:
                        COMPANY_API = ('', (), '')
                        COMPANY_IMAGE = ('', (), '')
                else:
                    raise ValueError('公司 API 配置操作无效。')
                return self.reply(200, company_status())
            if route=='/api/runway-config':
                raw=body.get('apiKey','') if isinstance(body,dict) else ''
                if not isinstance(raw,str) or not re.fullmatch(r'key_[A-Za-z0-9_-]{12,400}',raw.strip()):
                    raise ValueError('请输入 Runway Developer 的 API 密钥。')
                RUNWAY_KEY=raw.strip()
                return self.reply(200,{'ideasMode':'company' if COMPANY_IMAGE[2] else 'runway'})
            if route=='/api/artwork-background':
                if not isinstance(body,dict):
                    raise ValueError('画面生成参数无效。')
                prompt=body.get('prompt','')
                use_sample=body.get('sample') is True
                reference=body.get('conceptReference')
                if reference is not None and (not isinstance(reference,str) or not reference or len(reference)>2_700_000):
                    raise ValueError('概念参考图须为 2 MB 以内的图片。')
                if not isinstance(prompt,str) or len(prompt.encode('utf-16-le'))>720 or not (prompt.strip() or reference):
                    raise ValueError('请输入 360 字以内的画面提示词，或启用选中方案的参考图。')
                if reference and (use_sample or not (COMPANY_IMAGE[2] or ARTWORK_KEY or CHAT_KEY)):
                    return self.reply(503,{'error':'启用实时生图后才能用选中方案生成画面。'})
                round_index=body.get('round',0)
                if type(round_index) is not int or not 0<=round_index<=2_147_483_647:
                    raise ValueError('画面生成轮次无效。')
                raw=body.get('layout')
                layout=validate_layout(raw)
                from layout_art import create_background, read_image
                reference=read_image(reference) if reference else None
                if not ART_BACKGROUND_LOCK.acquire(blocking=False):
                    return self.reply(429,{'error':'已有一套画面正在生成，请稍后再试。'})
                company_key,_,company_model=COMPANY_IMAGE
                company=bool(company_model and not use_sample)
                try:
                    if company:
                        generated=create_background(prompt.strip(),company_key,layout,raw,round_index,company_model,
                                                    requester=gateway_image,provider='company',concept_reference=reference)
                    else:
                        key='' if use_sample else ARTWORK_KEY or CHAT_KEY
                        generated=create_background(prompt.strip(),key,layout,raw,round_index,ARTWORK_MODEL,
                                                    concept_reference=reference)
                    return self.reply(200,generated)
                except ArtworkSampleUnavailable as exc:
                    return self.reply(503,{'error':str(exc)})
                except HTTPError as exc:
                    if company:
                        return self.reply(502,{'error':company_image_error(exc)})
                    error={
                        400:'ChatGPT 生图无法处理本次需求，请调整后重试。',
                        401:'OpenAI API 密钥无效，请检查工作站配置。',
                        403:'当前 OpenAI API 项目无法使用所选生图模型。',
                        429:'ChatGPT 生图达到调用限额或暂时繁忙，请检查用量后重试。',
                    }.get(exc.code,'ChatGPT 生图服务暂不可用，请稍后重试。')
                    return self.reply(502,{'error':error})
                except (URLError,TimeoutError):
                    return self.reply(504,{'error':'画面请求超时，请先核对生图服务的任务记录。'})
                except (OSError,AttributeError,KeyError,TypeError,IndexError,ValueError):
                    provider='公司生图服务' if company else 'ChatGPT'
                    return self.reply(502,{'error':f'{provider}未返回有效画面。'})
                finally:
                    ART_BACKGROUND_LOCK.release()
            if route=='/api/ideas':
                brief=parse_brief(body)
                round_index=body.get('round',0)
                if type(round_index) is not int or round_index<0:
                    raise ValueError('生成轮次无效。')
                company_key,_,model=COMPANY_IMAGE
                key=company_key or RUNWAY_KEY
                mode='company' if model else 'runway' if key else 'sample'
                token=uuid.uuid4().hex
                public=public_cards(token,mode,round_index,brief)
                public.update(id=token,state='running' if key else 'done')
                with LOCK:
                    if key and any(job['public']['state']=='running' for job in IDEAS.values()):
                        return self.reply(429,{'error':'上一轮还在生成，请稍后。'})
                    IDEAS[token]={'brief':{**brief,'reference':''},'round':round_index,'public':public}
                if key:
                    IDEA_POOL.submit(run_ideas,token,brief,round_index,key,model or None)
                return self.reply(202,public)
            if route=='/api/chatgpt-config':
                if not LIVE_LAYOUT:
                    return self.reply(409,{'error':'当前使用对话推导的后台模拟。'})
                key=body.get('apiKey','').strip() if isinstance(body,dict) and isinstance(body.get('apiKey'),str) else ''
                if not re.fullmatch(r'sk-[A-Za-z0-9_\-]{20,500}',key):
                    raise ValueError('请输入有效格式的 OpenAI API 密钥。')
                CHAT_KEY=key
                return self.reply(200,{'configured':True,'model':CHAT_MODEL})
            if route=='/api/infer-layout':
                company = COMPANY_API
                live_layout = bool(company[2] or LIVE_LAYOUT)
                if not isinstance(body,dict):
                    raise ValueError('参考图参数有误。')
                if 'concept' in body:
                    job,index,images=idea_reference(body)
                    if live_layout:
                        footprint=body.get('footprint',{})
                        if not isinstance(footprint,dict):
                            raise ValueError('尺寸数据无效。')
                        brief=job['brief']
                        output=active_inference(images,{**brief['footprint'],**footprint},company)
                        if brief['description']:
                            output['layout']['brief']={'theme':brief['description'].splitlines()[0][:80],'decor':brief['description']}
                        return self.reply(200,output)
                    return self.reply(200,simulated_conversion(job['public']['mode'],job['round'],index,job['brief'],
                                                               body.get('footprint'),len(images)))
                if live_layout:
                    return self.reply(200,active_inference(body.get('images'),body.get('footprint'),company))
                return self.reply(200,infer_demo(body.get('images'),body.get('footprint')))
            if route=='/api/structure':
                if not isinstance(body,dict):
                    raise ValueError('平面布局格式无效。')
                config={'layout':validate_layout(body.get('layout')),'structure':True}
            else:
                config=validate(body)
            if route in ('/api/structure','/api/render') and 'layout' in config:
                check_wall_stock(config['layout'])
            if route=='/api/artwork':
                if 'layout' not in config:
                    raise ValueError('请先完成展台平面。')
                from layout_art import build_artwork
                token=uuid.uuid4().hex
                surfaces,variants=build_artwork(WORK/token,config['layout'],body['layout'],body.get('settings',{}))
                with LOCK:
                    ARTWORK[token]={'layout':config['layout'],'variants':{v['id']:v for v in variants}}
                previews=[]
                for variant in variants:
                    base=f"/api/artwork/{token}/{variant['id']}/"
                    previews.append({'id':variant['id'],'name':variant['name'],
                                     'cover':base+variant['cover'] if variant['cover'] else None,
                                     'description':variant['description'],'defaultAccent':variant['defaultAccent'],
                                     'faces':{k:base+f for k,f in variant['faces'].items()}})
                return self.reply(200,{'id':token,'variants':previews,'surfaces':surfaces})
            if 'layout' in config and not config.get('structure'):
                config['preview_faces']={face['key']:face['edit'] for face in artwork_surfaces(config['layout'],body['layout'])}
                if body.get('artworkFiles') is not None:
                    config['artworkFiles'] = body['artworkFiles']
            if not config.get('structure') and 'artwork' in body:
                chosen=body['artwork']
                if not isinstance(chosen,dict) or not isinstance(chosen.get('id'),str) or not isinstance(chosen.get('variant'),str):
                    raise ValueError('画面版本参数无效。')
                with LOCK:
                    session=ARTWORK.get(chosen['id'])
                if not session or session['layout']!=config.get('layout') or chosen['variant'] not in session['variants']:
                    raise ValueError('请按当前平面重新生成画面稿，再提交渲染。')
                config['artwork']=session['variants'][chosen['variant']]
        except ImportError:
            return self.reply(503,{'error':'工作站缺少图片读取组件，请从「启动设计工作台」打开。'})
        except InferenceError as exc:
            return self.reply(exc.status,{'error':str(exc)})
        except (ValueError, UnicodeError):
            try: message=str(sys.exc_info()[1])
            except Exception: message='配置无效。'
            return self.reply(422,{'error':message})
        if not BLENDER or not SCENE.is_file():
            return self.reply(503,{'error':'缺少 Blender 或项目场景文件。'})
        token=uuid.uuid4().hex
        with LOCK:
            if sum(j['state'] in ('running','queued') for j in JOBS.values())>=12:
                return self.reply(429,{'error':'本机渲染排队中，请稍后再试。'})
            JOBS[token]={'id':token,'state':'queued','images':{}}
        POOL.submit(render,token,config)
        self.reply(202,{'id':token})


class BridgeHandler(BaseHTTPRequestHandler):
    def reply(self, code, data, content_type='application/json; charset=utf-8'):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass

    def authorized(self):
        supplied = self.headers.get('Authorization', '')
        return bool(BRIDGE_TOKEN) and hmac.compare_digest(supplied, f'Bearer {BRIDGE_TOKEN}')

    def do_POST(self):
        if not self.authorized():
            return self.reply(401, {'error': 'Unauthorized'})
        if urlsplit(self.path).path != '/render' or self.headers.get_content_type() != 'application/json':
            return self.reply(404, {'error': 'Not found'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 12_000_000:
                raise ValueError('Invalid request size')
            body = json.loads(self.rfile.read(size).decode('utf-8'))
            source = body.get('layout') if isinstance(body, dict) else None
            if not isinstance(source, dict):
                raise ValueError('Invalid FS62 layout')
            for index, door in enumerate(source.pop('doors', []), 1):
                source.setdefault('walls', []).append({
                    'id': f'door-{index}', 'name': door['name'], 'x': door['x'], 'y': door['y'],
                    'length': 992, 'thickness': 62, 'angle': door.get('angle', 0), 'finish': 'bare',
                    'doorSku': f"FS62-992x{door['height']}M", 'height': door['height'],
                })
            for wall in source.get('walls', []):
                wall.setdefault('finish', 'bare' if wall.get('bare') else 'purple')
            layout = validate_layout(source)
            if not layout['walls'] and not layout.get('columns'):
                raise ValueError('Add a wall or column before rendering')
            check_wall_stock(layout)
            artwork_files = body.get('artworkFiles', {})
            preview_faces = body.get('preview_faces', {})
            if not isinstance(artwork_files, dict) or len(artwork_files) > 56 or not isinstance(preview_faces, dict):
                raise ValueError('Invalid artwork payload')
            for face, data in artwork_files.items():
                if not re.fullmatch(r'w\d{1,2}-(?:front|back)', face) or not isinstance(data, str) or len(data) > 8_000_000:
                    raise ValueError('Invalid artwork payload')
                if not re.fullmatch(r'[A-Za-z0-9+/]*={0,2}', data):
                    raise ValueError('Invalid artwork image')
            config = {
                'layout': layout,
                'preview_faces': preview_faces,
                'artworkFiles': {face: f'data:image/jpeg;base64,{encoded}' for face, encoded in artwork_files.items()},
            }
        except (ValueError, UnicodeError, TypeError, AttributeError):
            return self.reply(422, {'error': 'Invalid FS62 render request'})
        if not BLENDER or not SCENE.is_file():
            return self.reply(503, {'error': 'Blender renderer is unavailable'})
        token = uuid.uuid4().hex
        with LOCK:
            if sum(job['state'] in ('running', 'queued') for job in JOBS.values()) >= 12:
                return self.reply(429, {'error': 'Render queue is full'})
            JOBS[token] = {'id': token, 'state': 'queued', 'images': {}}
        POOL.submit(render, token, config)
        return self.reply(202, {'id': token})

    def do_GET(self):
        if not self.authorized():
            return self.reply(401, {'error': 'Unauthorized'})
        route = urlsplit(self.path).path
        if route == '/health':
            return self.reply(200, {'service': 'FS62-render-bridge', 'available': bool(BLENDER and SCENE.is_file())})
        match = re.fullmatch(r'/jobs/([0-9a-f]{32})(?:/(front\.png|left\.png|right\.png|model\.glb))?', route)
        if not match:
            return self.reply(404, {'error': 'Not found'})
        token, filename = match.groups()
        with LOCK:
            job = JOBS.get(token, {}).copy()
        if not job:
            return self.reply(404, {'error': 'Render job not found'})
        if not filename:
            return self.reply(200, job)
        path = WORK / token / filename
        if job.get('state') != 'done' or not path.is_file():
            return self.reply(409, {'error': 'Render output is not ready'})
        content_type = 'model/gltf-binary' if filename.endswith('.glb') else 'image/png'
        return self.reply(200, path.read_bytes(), content_type)

    def log_message(self, fmt, *args):
        if args and str(args[1]) != '200':
            super().log_message(fmt, *args)


def bridge_is_running():
    try:
        request = Request(f'http://127.0.0.1:{BRIDGE_PORT}/health', headers={'Authorization': f'Bearer {BRIDGE_TOKEN}'})
        with urlopen(request, timeout=1.5) as response:
            result = json.load(response)
        return isinstance(result, dict) and result.get('service') == 'FS62-render-bridge'
    except (OSError, HTTPError, ValueError):
        return False


def demo_health():
    for endpoint in ('health','status'):
        try:
            with urlopen(f'http://{HOST}:{PORT}/api/{endpoint}',timeout=1.5) as response:
                result=json.load(response)
            return result if isinstance(result,dict) and result.get('service')=='FS62' else None
        except HTTPError as exc:
            if exc.code!=404:
                return None
        except (OSError,ValueError):
            return None
    return None


def demo_is_running():
    return demo_health() is not None


def spawn_server(log_path):
    command=[sys.executable,'-X','utf8','-B',str(Path(__file__).resolve()),'--port',str(PORT)]
    with log_path.open('ab') as log:
        return subprocess.Popen(command,cwd=ROOT,stdin=subprocess.DEVNULL,stdout=log,
                                stderr=subprocess.STDOUT,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))


def start_background():
    if demo_is_running():
        return True
    log_path=Path(tempfile.gettempdir())/'fs62-studio-server.log'
    child=spawn_server(log_path)
    deadline=time.monotonic()+15
    while time.monotonic()<deadline:
        if demo_is_running():
            return True
        if child.poll() is not None:
            break
        time.sleep(.2)
    print(f'FS62 did not become ready. Startup log: {log_path}',file=sys.stderr)
    return False


def supervise(log_dir=None):
    log_dir=log_dir or Path(os.environ.get('LOCALAPPDATA') or tempfile.gettempdir())/'FS62Studio'
    log_dir.mkdir(parents=True,exist_ok=True)
    logging.basicConfig(filename=log_dir/'supervisor.log',level=logging.INFO,
                        format='%(asctime)s %(message)s',encoding='utf-8')
    log_path=log_dir/'service.log'
    logging.info('Watching FS62 on port %s',PORT)
    child=None
    unhealthy=0
    while True:
        if child is not None and child.poll() is not None:
            logging.warning('Worker %s exited (%s)',child.pid,child.returncode)
            child=None
        if demo_is_running():
            unhealthy=0
        elif child is None:
            if log_path.is_file() and log_path.stat().st_size>=5_000_000:
                log_path.replace(log_dir/'service.previous.log')
            child=spawn_server(log_path)
            unhealthy=0
            logging.info('Started worker %s',child.pid)
        else:
            unhealthy+=1
            if unhealthy>=5:
                logging.warning('Worker %s is not responding; stopping it for recovery',child.pid)
                child.terminate()
                child.wait(timeout=8)
                child=None
        time.sleep(5)


def main():
    global WORK,BLENDER,PORT,BRIDGE_TOKEN
    parser=argparse.ArgumentParser()
    parser.add_argument('--open', action='store_true')
    parser.add_argument('--port',type=int,default=PORT)
    parser.add_argument('--bridge-only', action='store_true')
    modes=parser.add_mutually_exclusive_group()
    modes.add_argument('--background',action='store_true')
    modes.add_argument('--supervise',action='store_true')
    args=parser.parse_args()
    if not 1024<=args.port<=65535:
        parser.error('port must be between 1024 and 65535')
    PORT=args.port
    BRIDGE_TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
    if not BRIDGE_TOKEN_FILE.exists():
        BRIDGE_TOKEN_FILE.write_text(secrets.token_urlsafe(48), encoding='ascii')
    BRIDGE_TOKEN = BRIDGE_TOKEN_FILE.read_text(encoding='ascii').strip()
    if len(BRIDGE_TOKEN) < 48:
        parser.error('FS62 bridge token must contain at least 48 characters')
    if args.supervise:
        supervise()
        return 0
    if args.background:
        if not start_background():
            return 1
        if args.open:
            webbrowser.open(f'http://{HOST}:{PORT}/')
        return 0
    BLENDER=find_blender()
    with tempfile.TemporaryDirectory(prefix='fs62-local-render-') as temp:
        WORK=Path(temp)
        if args.bridge_only:
            with ThreadingHTTPServer((BRIDGE_HOST, BRIDGE_PORT), BridgeHandler) as bridge:
                print(f'FS62 Blender bridge listening on {BRIDGE_HOST}:{BRIDGE_PORT}', flush=True)
                try:
                    bridge.serve_forever()
                except KeyboardInterrupt:
                    pass
            return 0
        try:
            server=ThreadingHTTPServer((HOST,PORT),Handler)
        except OSError:
            if not demo_is_running():
                raise
            if args.open: webbrowser.open(f'http://{HOST}:{PORT}/')
            return
        bridge_server = None
        try:
            bridge_server = ThreadingHTTPServer((BRIDGE_HOST, BRIDGE_PORT), BridgeHandler)
        except OSError as exc:
            if not bridge_is_running():
                server.server_close()
                raise RuntimeError(f'Could not start the FS62 render bridge on port {BRIDGE_PORT}') from exc
        if bridge_server:
            threading.Thread(target=bridge_server.serve_forever, name='fs62-render-bridge', daemon=True).start()
        with server:
            if args.open: threading.Timer(.35,partial(webbrowser.open,f'http://{HOST}:{PORT}/')).start()
            print(f'FS62 http://{HOST}:{PORT}/',flush=True)
            try: server.serve_forever()
            except KeyboardInterrupt: pass
            finally:
                POOL.shutdown(wait=True,cancel_futures=True)
                IDEA_POOL.shutdown(wait=True,cancel_futures=True)
                if bridge_server:
                    bridge_server.shutdown()
                    bridge_server.server_close()

if __name__=='__main__':
    sys.exit(main())

