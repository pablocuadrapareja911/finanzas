#!/usr/bin/env python3
"""Logo de Finanzas: barras de gráfica blancas que crecen y moneda
verde con € sobre degradado índigo -> violeta (paleta Home Stuff).
Escribe resources/ (Android) y public/ (web/PWA)."""
from PIL import Image, ImageDraw, ImageFont
import os
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
SS=4; S=1024*SS
def lerp(a,b,t): return tuple(round(a[i]+(b[i]-a[i])*t) for i in range(3))
def bg(size):
    small=Image.new("RGB",(256,256)); px=small.load()
    for y in range(256):
        for x in range(256): px[x,y]=lerp((99,102,241),(124,58,237),(x+y)/510)
    return small.resize((size,size),Image.BICUBIC).convert("RGBA")
def draw(size, maskable=False):
    img=bg(size); d=ImageDraw.Draw(img); u=size/1024
    pad=180*u if maskable else 120*u
    base=800*u; bw=130*u; gap=70*u; x0=pad+40*u
    heights=[300,460,620]; colors=[(255,255,255),(167,243,208),(253,224,171)]
    for i,h in enumerate(heights):
        x=x0+i*(bw+gap)
        d.rounded_rectangle([x,base-h*u,x+bw,base],radius=36*u,fill=colors[i]+(255,))
    d.rounded_rectangle([pad,base+30*u,size-pad,base+58*u],radius=14*u,fill=(255,255,255,220))
    # moneda verde con euro
    cx,cy,r=size-300*u,300*u,170*u
    d.ellipse([cx-r,cy-r,cx+r,cy+r],fill=(5,150,105,255),outline=(255,255,255,255),width=int(18*u))
    try: font=ImageFont.truetype(FONT,int(210*u))
    except: font=ImageFont.load_default()
    d.text((cx,cy-12*u),"€",font=font,fill=(255,255,255,255),anchor="mm")
    return img
def save(img,path,size):
    os.makedirs(os.path.dirname(path),exist_ok=True)
    img.resize((size,size),Image.LANCZOS).save(path); print(path,size)
full=draw(S); mask=draw(S,True)
for name,size in [("resources/icon.png",1024),("resources/icon-only.png",1024),
                  ("resources/icon-foreground.png",1024),("public/favicon.png",64),
                  ("public/apple-touch-icon.png",180),("public/icons/icon-192.png",192),
                  ("public/icons/icon-512.png",512)]:
    save(full,os.path.join(APP,name),size)
save(mask,os.path.join(APP,"public/icons/icon-maskable-512.png"),512)
# fondo de icono adaptativo y splash sencillos
save(bg(S),os.path.join(APP,"resources/icon-background.png"),1024)
splash=Image.new("RGBA",(1024,1024),(255,255,255,255))
icon=full.resize((420,420),Image.LANCZOS); splash.paste(icon,(302,302),icon)
save(splash,os.path.join(APP,"resources/splash.png"),1024)
splash_dark=Image.new("RGBA",(1024,1024),(0,0,0,255)); splash_dark.paste(icon,(302,302),icon)
save(splash_dark,os.path.join(APP,"resources/splash-dark.png"),1024)
