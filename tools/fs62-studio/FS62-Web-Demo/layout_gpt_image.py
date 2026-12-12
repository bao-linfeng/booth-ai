"""OpenAI image generation for the custom artwork workflow."""

import base64
import io
import ipaddress
import json
import socket
import uuid
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, urlopen

from layout_chatgpt import COMPANY_API_BASE, NoRedirect

DEFAULT_IMAGE_MODEL = 'gpt-image-2.5-sunburst'
COMPANY_IMAGE_MODEL = 'gpt-image-2.5-sunburst-sp'
MAX_IMAGE_BYTES = 20_000_000
ARTWORK_SAMPLE_PROMPT = '医药展，蓝白色调，简笔画'


class ArtworkSampleUnavailable(RuntimeError):
    pass


def openai_image(key, model, prompt, size, reference=None):
    from PIL import Image

    payload = dict(model=model,prompt=prompt,size=size,n=1,quality='medium',
                   output_format='webp',output_compression=88)
    request = image_request('https://api.openai.com/v1',key,payload,reference)
    with urlopen(request,timeout=210) as response:
        encoded=json.load(response)['data'][0]['b64_json']
    with Image.open(io.BytesIO(base64.b64decode(encoded,validate=True))) as image:
        return image.convert('RGB')


def image_request(base, key, payload, reference=None, filename='identity.webp', mime='image/webp'):
    endpoint = 'generations'
    content_type = 'application/json'
    if reference is None:
        data = json.dumps(payload,ensure_ascii=False).encode('utf-8')
    else:
        endpoint = 'edits'
        boundary = uuid.uuid4().hex
        content_type = 'multipart/form-data; boundary='+boundary
        parts = [
            (f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"\r\n\r\n'
             f'{value}\r\n').encode('utf-8')
            for field,value in payload.items()
        ]
        parts.extend((
            (f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{filename}"\r\n'
             f'Content-Type: {mime}\r\n\r\n').encode('ascii'),
            reference,
            f'\r\n--{boundary}--\r\n'.encode('ascii'),
        ))
        data = b''.join(parts)
    return Request(f'{base}/images/{endpoint}',data=data,
                   headers={'Authorization':'Bearer '+key,'Content-Type':content_type})


def download_image(url, opener):
    parsed=urlsplit(url)
    if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None,443):
        raise ValueError('Invalid image URL')
    addresses=socket.getaddrinfo(parsed.hostname,443,type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(address[4][0]).is_global for address in addresses):
        raise ValueError('Image URL must resolve to a public address')
    # Do not send the gateway credential to the result host.
    with opener.open(Request(url,headers={'Accept':'image/*'}),timeout=25) as response:
        return response.read(MAX_IMAGE_BYTES+1)


def gateway_image(key, model, prompt, size, reference=None):
    from PIL import Image, ImageOps

    payload=dict(model=model,prompt=prompt,size=size,n=1)
    if reference is None:
        payload['response_format']='b64_json'
    else:
        with Image.open(io.BytesIO(reference)) as source:
            normalized=ImageOps.exif_transpose(source).convert('RGB')
            normalized.thumbnail((1024,1024),Image.Resampling.LANCZOS)
            stream=io.BytesIO()
            normalized.save(stream,'PNG')
            reference=stream.getvalue()
    opener=build_opener(NoRedirect())
    request=image_request(COMPANY_API_BASE,key,payload,reference,'reference.png','image/png')
    with opener.open(request,timeout=300) as response:
        raw=response.read(28_000_001)
    if len(raw)>28_000_000:
        raise ValueError('Image response exceeds size limit')
    result=json.loads(raw)['data'][0]
    encoded=result.get('b64_json')
    data=base64.b64decode(encoded,validate=True) if encoded else download_image(result['url'],opener)
    if len(data)>MAX_IMAGE_BYTES:
        raise ValueError('Image exceeds size limit')
    with Image.open(io.BytesIO(data)) as image:
        if image.width*image.height>24_000_000:
            raise ValueError('Image resolution exceeds limit')
        return ImageOps.exif_transpose(image).convert('RGB')
