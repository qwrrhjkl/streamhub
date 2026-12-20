"""Render complete RGBA frames off the live path."""
import sys, json, os
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 24000000
cfg = json.load(sys.stdin)
base = Image.new('RGBA', (1920,1080))
def put(canvas, item, opts, slide=False):
    with Image.open(item['path']) as src:
        img = src.convert('RGBA')
    layout = opts.get('layout') or {}
    w = int(layout.get('width',1920))
    h = round(w * (9/16 if slide or not layout else img.height/img.width))
    if not (0 < w <= 7680 and 0 < h <= 7680 and w*h <= 16000000):
        raise ValueError('invalid size')
    size = (w,h)
    img = ImageOps.pad(img,size,color=(0,0,0,0)) if slide else img.resize(size,Image.Resampling.LANCZOS)
    opacity = 100 if item.get('letter') else float(opts.get('opacity',100))
    if opacity < 100:
        img.putalpha(img.getchannel('A').point(lambda a: round(a*opacity/100)))
    crop = opts.get('crop') or {}
    l,t,r,b = [float(crop.get(k,0)) for k in ('left','top','right','bottom')]
    x,y = round(l*w),round(t*h)
    img = img.crop((x,y,round(w*(1-r)),round(h*(1-b))))
    canvas.alpha_composite(img,(int(layout.get('x',0))+x,int(layout.get('y',0))+y))
for item in cfg['watermarks']:
    put(base,item,item)
slides = cfg['slideshow']
for i,item in enumerate(slides['images'] or [None]):
    frame = base.copy()
    if item:
        put(frame,item,slides,True)
    frame.save(os.path.join(sys.argv[1],str(i)+'.png'),compress_level=2)
