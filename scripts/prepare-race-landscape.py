"""Bake schematic plates from measured heights, thematic classes and vector linework.

Python 3: numpy, Pillow, rasterio, certifi, mapbox-vector-tile. No reflectance bands or photographs are read.
"""
import argparse
import gzip
import io
import json
import math
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen

import certifi
import mapbox_vector_tile
import numpy as np
import rasterio
from PIL import Image, ImageDraw, ImageFilter
from rasterio.windows import from_bounds

OUT = Path(__file__).resolve().parents[1] / "src" / "crew-race" / "assets"
WORLD = (-180, -90, 180, 90)
ALPS = (3.5, 43.5, 14.75, 50.75)
DETAIL = (5.7, 45.6, 10.74, 47.96)
NX, NY = 8, 6
NEAR = (8.715, 47.165, 8.903, 47.295)
PALETTE = ["#438394", "#6db3be", "#aec28c", "#648975", "#85a581", "#d0c995", "#d3b6a1",
           "#b5b4a7", "#f0f0e2", "#dbbd8c", "#adb383", "#96baaa", "#bfcb98", "#80aeb8", "#968c76",
           "#dfd6b7", "#b69883", "#305e79", "#396e85", "#4c8b9b", "#639da7"]
ESA = {10:3, 20:10, 30:2, 40:5, 50:6, 60:7, 70:8, 80:1, 90:11, 95:3, 100:10}
IGBP = [0,3,4,3,4,3,10,10,4,10,2,11,5,6,12,8,9,0]


def fetch(url):
    with urlopen(url, timeout=90) as r:
        return r.read()


def image(url):
    return Image.open(io.BytesIO(fetch(url)))


def geo(name):
    url = f"https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_{name}.geojson"
    return json.loads(fetch(url))["features"]


def heights(bounds, size, zoom):
    w,s,e,n = bounds
    pixels = 256 * 2**zoom
    x = np.clip((np.linspace(w,e,size[0])+180)*pixels/360-.5,0,pixels-1.001)
    lat = np.radians(np.clip(np.linspace(n,s,size[1]),-85.0511,85.0511))
    y = np.clip((1-np.arcsinh(np.tan(lat))/math.pi)*pixels/2-.5,0,pixels-1.001)
    x0,x1,y0,y1 = (math.floor(v/256) for v in (x[0],x[-1]+1,y[0],y[-1]+1))
    mosaic = np.empty(((y1-y0+1)*256,(x1-x0+1)*256),np.float32)
    def tile(ij):
        i,j = ij
        rgb = np.asarray(image(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{i}/{j}.png").convert("RGB"),np.float32)
        return (i-x0)*256,(j-y0)*256,rgb[:,:,0]*256+rgb[:,:,1]+rgb[:,:,2]/256-32768
    with ThreadPoolExecutor(5) as pool:
        for i,j,data in pool.map(tile,[(i,j) for i in range(x0,x1+1) for j in range(y0,y1+1)]):
            mosaic[j:j+256,i:i+256] = data
    x,y = x-x0*256,(y-y0*256)[:,None]
    i,j = x.astype(int),y.astype(int)
    fx,fy = x-i,y-j
    h = (1-fy)*((1-fx)*mosaic[j,i]+fx*mosaic[j,i+1])+fy*((1-fx)*mosaic[j+1,i]+fx*mosaic[j+1,i+1])
    return (np.rint(np.clip(h,-11000,10000)/2)*2).astype("int16")


def land_classes():
    entries = ET.fromstring(fetch("https://gibs.earthdata.nasa.gov/colormaps/v1.3/MODIS_IGBP_Land_Cover_Type.xml"))
    codes = {tuple(map(int,e.get("rgb").split(","))): IGBP[int(e.get("sourceValue","0").split(",")[0])]
             for e in entries.findall(".//ColorMapEntry") if e.get("sourceValue","0") != "255"}
    size=(5120,2560)
    result=Image.new("L",size)
    def tile(ij):
        i,j=ij
        url=f"https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual/default/2024-01-01/500m/3/{j}/{i}.png"
        indexed=image(url).convert("RGB").convert("P",palette=Image.Palette.ADAPTIVE,colors=32)
        palette=indexed.getpalette()
        lut=[codes.get(tuple(palette[k:k+3]),0) for k in range(0,len(palette),3)]
        return i*512,j*512,Image.fromarray(np.uint8(lut)[np.array(indexed)])
    with ThreadPoolExecutor(4) as pool:
        for i,j,a in pool.map(tile,[(i,j) for j in range(5) for i in range(10)]):
            result.paste(a,(i,j))
    return result


def worldcover(bounds,size):
    w,s,e,n=bounds
    out=Image.new("L",size)
    lut=np.zeros(256,np.uint8)
    for k,v in ESA.items(): lut[k]=v
    for y in range(math.floor(s/3)*3,math.ceil(n/3)*3,3):
        for x in range(math.floor(w/3)*3,math.ceil(e/3)*3,3):
            tag=f"{'N' if y>=0 else 'S'}{abs(y):02d}{'E' if x>=0 else 'W'}{abs(x):03d}"
            url=f"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tag}_Map.tif"
            l,r,b,t=max(w,x),min(e,x+3),max(s,y),min(n,y+3)
            x0,x1=round((l-w)/(e-w)*size[0]),round((r-w)/(e-w)*size[0])
            y0,y1=round((n-t)/(n-s)*size[1]),round((n-b)/(n-s)*size[1])
            with rasterio.open(url) as ds:
                a=ds.read(1,window=from_bounds(l,b,r,t,ds.transform),out_shape=(y1-y0,x1-x0))
            out.paste(Image.fromarray(lut[a]),(x0,y0))
    return out


def chart(classes,bounds,rivers,borders,lakes):
    w,s,e,n=bounds
    width,height=classes.size
    result=classes.copy()
    draw=ImageDraw.Draw(result)
    def points(line):
        if not any(w-.2<=x<=e+.2 and s-.2<=y<=n+.2 for x,y,*_ in line):
            return []
        return [((p[0]-w)/(e-w)*width,(n-p[1])/(n-s)*height) for p in line]
    if bounds==WORLD:
        for feature in lakes:
            geom=feature["geometry"]
            for polygon in geom["coordinates"] if geom["type"]=="MultiPolygon" else [geom["coordinates"]]:
                pts=points(polygon[0])
                if pts: draw.polygon(pts,1)
    for features,ink in [(rivers,13),(borders,14)]:
        for feature in features:
            g=feature["geometry"]
            for line in g["coordinates"] if g["type"]=="MultiLineString" else [g["coordinates"]]:
                pts=points(line)
                if pts: draw.line(pts,ink,width=1)
    rgb=[int(c[k:k+2],16) for c in PALETTE for k in (1,3,5)]
    result.putpalette(rgb)
    return result


def save_field(name,bounds,size,zoom,classes):
    measured=heights(bounds,size,zoom)
    h=np.maximum(0,measured).astype("uint16")
    cover=np.asarray(classes.resize(size,Image.Resampling.NEAREST))
    Image.fromarray(np.stack((h>>8,h&255,cover),axis=-1).astype("uint8")).save(OUT/f"{name}-field.png",optimize=True)
    w,s,e,n=bounds
    dy,dx=np.gradient(h.astype(np.float32))
    dx/=np.maximum(.17,np.cos(np.radians(np.linspace(n,s,size[1]))))[:,None]*111200*(e-w)/(size[0]-1)
    dy/=111200*(n-s)/(size[1]-1)
    shade=np.clip(.53+(.82*dx+.64*dy)*(2.6 if name=="world" else 1.5),0,1)
    Image.fromarray(np.uint8(shade*255)).save(OUT/f"{name}-shade.webp",quality=81)
    print(name, "height range", int(h.min()), int(h.max()),flush=True)
    return measured


def roads(template,plate,bounds,zoom,budget):
    """Draw muted ink from a bounded OpenFreeMap extract; only the race is accented."""
    w,s,e,n=bounds
    size=2**zoom
    my=lambda lat:(1-math.asinh(math.tan(math.radians(lat)))/math.pi)*size/2
    x0,x1=math.floor((w+180)/360*size),math.floor((e+180)/360*size)
    y0,y1=math.floor(my(n)),math.floor(my(s))
    draw=ImageDraw.Draw(plate)
    if zoom>=13:
        from shapely import prepare
        from shapely.geometry import Polygon,shape
        city=shape({"type":"MultiPolygon","coordinates":json.loads((OUT/"rapperswil"/"index.json").read_text(encoding="utf-8"))["boundary"]})
        prepare(city)
    def tunnel(line):
        distance=0.
        for a,b in zip(line,line[1:]):
            dx,dy=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dy);pos=0.
            while pos<length:
                phase=distance%6;step=min(length-pos, (3-phase) if phase<3 else (6-phase))
                if phase<3:
                    draw.line([(a[0]+dx*pos/length,a[1]+dy*pos/length),
                               (a[0]+dx*(pos+step)/length,a[1]+dy*(pos+step)/length)],14,width=1)
                distance+=step;pos+=step
    def tile(ij):
        x,y=ij
        url=template.format(z=zoom,x=x,y=y)
        with urlopen(Request(url,headers={"User-Agent":"Lago-Rennatlas/1.0"}),timeout=45) as r:
            data=r.read()
        return x,y,len(data),mapbox_vector_tile.decode(gzip.decompress(data) if data[:2]==b"\x1f\x8b" else data,
                                                       default_options={"y_coord_down":True})
    with ThreadPoolExecutor(3) as pool:
        for x,y,count,layers in pool.map(tile,[(x,y) for y in range(y0,y1+1) for x in range(x0,x1+1)]):
            budget[0]+=count
            if budget[0]>48_000_000: raise ValueError("Offline extract exceeds download budget")
            for name in ("building","waterway","transportation"):
                if name not in layers: continue
                layer=layers[name];extent=layer["extent"]
                def lonlat(p):
                    lon=(x+p[0]/extent)/size*360-180
                    lat=math.degrees(math.atan(math.sinh(math.pi*(1-2*(y+p[1]/extent)/size))))
                    return lon,lat
                def point(p):
                    lon,lat=lonlat(p)
                    return ((lon-w)/(e-w)*plate.width,(n-lat)/(n-s)*plate.height)
                for f in layer["features"]:
                    kind=f["properties"].get("class","")
                    if name=="transportation" and kind in ("ferry","rail","path","track","service"): continue
                    g=f["geometry"];coords=g["coordinates"]
                    if g["type"] in ("LineString","MultiLineString"):
                        for line in coords if g["type"]=="MultiLineString" else [coords]:
                            pts=[point(p) for p in line]
                            if name=="transportation" and f["properties"].get("brunnel")=="tunnel": tunnel(pts)
                            elif len(pts)>1: draw.line(pts,13 if name=="waterway" else 15,width=1)
                    elif name=="building" and g["type"] in ("Polygon","MultiPolygon"):
                        for poly in coords if g["type"]=="MultiPolygon" else [coords]:
                            if zoom>=13 and city.intersects(Polygon([lonlat(p) for p in poly[0]])):continue
                            draw.polygon([point(p) for p in poly[0]],16)


def countries():
    width,height=1440,720
    ids=Image.new("L",(width,height))
    draw=ImageDraw.Draw(ids)
    local=Image.new("L",(1024,704))
    high=ImageDraw.Draw(local)
    w,s,e,n=ALPS
    names=["Ozean"]
    for f in geo("admin_0_countries"):
        prop=f["properties"]
        names.append(prop.get("NAME_DE") or prop["NAME"])
        g=f["geometry"]
        for poly in g["coordinates"] if g["type"]=="MultiPolygon" else [g["coordinates"]]:
            for i,ring in enumerate(poly):
                draw.polygon([((p[0]+180)*width/360,(90-p[1])*height/180) for p in ring],len(names)-1 if i==0 else 0)
                high.polygon([((p[0]-w)/(e-w)*local.width,(n-p[1])/(n-s)*local.height) for p in ring],len(names)-1 if i==0 else 0)
    ids.save(OUT/"countries.png",optimize=True)
    local.save(OUT/"alpine-countries.png",optimize=True)
    return names


def clouds():
    rng=np.random.default_rng(128)
    w,h=1536,768
    y,x=np.mgrid[0:h,0:w]
    def noise(cols,rows):
        patch=np.pad(rng.integers(0,256,(rows,cols),dtype=np.uint8),((0,0),(1,1)),mode="wrap")
        res=Image.fromarray(patch).resize((w+2*(w//cols),h),Image.Resampling.BICUBIC)
        return np.asarray(res)[:,w//cols:w//cols+w].astype(float)/255-.5
    winds=noise(32,16)*53+noise(12,6)*88
    u=np.mod(x+33*np.sin(y/29+winds/47)+winds,w).astype(int)
    v=np.clip(y+15*np.cos(x/53+winds/22)+winds*.25,0,h-1).astype(int)
    mass=sum(a*noise(c,c//2) for c,a in [(32,.7),(64,.48),(128,.29),(256,.17),(512,.11)])
    density=np.clip((mass[v,u]+.02+.05*np.cos(y/h*8*np.pi))*2.5,0,.92)
    Image.fromarray((density*255).astype("uint8")).save(OUT/"clouds.webp",quality=83)


def mobile_plates():
    dest=OUT/"mobile"
    dest.mkdir(exist_ok=True)
    for region in ("world","alpine"):
        # Sample endpoints exactly. Filtering the two packed height bytes
        # separately corrupts elevations at byte boundaries and mixes land classes.
        field=np.asarray(Image.open(OUT/f"{region}-field.png").convert("RGB"))[::2,::2]
        Image.fromarray(field).save(dest/f"{region}-field.webp",lossless=True,method=6)
        chart=Image.open(OUT/f"{region}-chart.png")
        chart.resize((chart.width//2,chart.height//2),Image.Resampling.NEAREST).save(dest/f"{region}-chart.png",optimize=True)
        shade=Image.open(OUT/f"{region}-shade.webp")
        shade.resize((field.shape[1],field.shape[0]),Image.Resampling.LANCZOS).save(dest/f"{region}-shade.webp",quality=82)
    vapour=Image.open(OUT/"clouds.webp")
    vapour.resize((vapour.width//2,vapour.height//2),Image.Resampling.LANCZOS).save(dest/"clouds.webp",quality=82)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mobile-only",action="store_true",help="derive phone textures locally from the checked-in full-size plates")
    parser.add_argument("--streets-only",action="store_true",help="rebuild just the Swiss detail and start plates")
    args=parser.parse_args()
    if args.mobile_only:
        mobile_plates()
        return
    OUT.mkdir(exist_ok=True)
    rivers,borders,lakes=geo("rivers_lake_centerlines"),geo("admin_0_boundary_lines_land"),geo("lakes")
    if not args.streets_only:
        world=land_classes()
        measured=save_field("world",WORLD,(2049,1025),3,world)
        depth=np.asarray(Image.fromarray(measured.astype("float32")).resize(world.size,Image.Resampling.BILINEAR))
        ocean=np.asarray(world)==0
        coloured=np.array(world)
        for level,ink in [(-45,20),(-420,19),(-1600,18),(-3500,17)]: coloured[ocean&(depth<level)]=ink
        chart(Image.fromarray(coloured),WORLD,rivers,borders,lakes).resize((3584,1792),Image.Resampling.NEAREST).save(OUT/"world-chart.png",optimize=True)
    template=json.load(urlopen(Request("https://tiles.openfreemap.org/planet",headers={"User-Agent":"Lago-Rennatlas/1.0"})))["tiles"][0]
    budget=[0]
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",GDAL_HTTP_TIMEOUT="45",
                      GDAL_HTTP_MAX_RETRY="3",CURL_CA_BUNDLE=certifi.where()):
        if not args.streets_only:
            alps=worldcover(ALPS,(3584,3072))
            chart(alps.filter(ImageFilter.MedianFilter(3)),ALPS,rivers,borders,lakes).resize((2560,2048),Image.Resampling.NEAREST).save(OUT/"alpine-chart.png",optimize=True)
            save_field("alpine",ALPS,(2049,1793),9,alps)
        dest=OUT/"landcover"
        dest.mkdir(exist_ok=True)
        w,s,e,n=DETAIL
        detail=worldcover(DETAIL,(NX*768,NY*768))
        plate=chart(detail.filter(ImageFilter.MedianFilter(3)),DETAIL,rivers,borders,lakes)
        roads(template,plate,DETAIL,9,budget)
        for j in range(NY):
            for i in range(NX):
                plate.crop((768*i,768*j,768*(i+1),768*(j+1))).save(dest/f"{i}-{j}.png",optimize=True)
        home=chart(worldcover(NEAR,(1536,1280)),NEAR,rivers,borders,lakes)
        roads(template,home,NEAR,13,budget)
        home.save(OUT/"start-chart.png",optimize=True)
    if args.streets_only: return
    meta=dict(alps=ALPS,detail=DETAIL,cols=NX,rows=NY,start=NEAR,countries=countries())
    clouds()
    mobile_plates()
    (OUT/"atlas.json").write_text(json.dumps(meta,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
    print("Schematic plates ready.",flush=True)


if __name__=="__main__":
    main()
