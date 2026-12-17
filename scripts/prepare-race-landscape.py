"""Rebuild the bundled race atlas (Python 3, numpy, Pillow; Node for the shared BFS geometry)."""

import io
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "src" / "crew-race" / "assets"
BOUNDS = (5.88, 45.78, 10.56, 47.86)
HOME = (8.69, 47.16, 8.92, 47.29)
GRID = (1025, 705)
TILES = 8


def image(url):
    with urlopen(url, timeout=90) as response:
        return Image.open(io.BytesIO(response.read())).copy()


def aerial(bounds, size):
    query = urlencode(dict(SERVICE="WMS", VERSION="1.1.1", REQUEST="GetMap",
                           LAYERS="ch.swisstopo.swissimage", STYLES="", SRS="EPSG:4326",
                           BBOX=",".join(map(str, bounds)), WIDTH=size[0], HEIGHT=size[1],
                           FORMAT="image/jpeg"))
    return image("https://wms.geo.admin.ch/?" + query).convert("RGB")


def polygon_mask(polygons, bounds, size):
    w, s, e, n = bounds
    result = Image.new("L", size)
    draw = ImageDraw.Draw(result)
    for polygon in polygons:
        for i, ring in enumerate(polygon):
            points = [((x - w) / (e - w) * size[0], (n - y) / (n - s) * size[1]) for x, y in ring]
            draw.polygon(points, fill=0 if i else 255)
    return result


def terrain():
    w, s, e, n = BOUNDS
    zoom = 9
    pixels = 256 * 2**zoom
    x = (np.linspace(w, e, GRID[0]) + 180) * pixels / 360 - .5
    lat = np.radians(np.linspace(n, s, GRID[1]))
    y = (1 - np.arcsinh(np.tan(lat)) / math.pi) * pixels / 2 - .5
    x0, x1 = math.floor(x[0] / 256), math.floor((x[-1] + 1) / 256)
    y0, y1 = math.floor(y[0] / 256), math.floor((y[-1] + 1) / 256)
    mosaic = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), dtype=np.float32)

    def tile(xy):
        tx, ty = xy
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{tx}/{ty}.png"
        rgb = np.asarray(image(url).convert("RGB"), dtype=np.float32)
        return (tx - x0) * 256, (ty - y0) * 256, rgb[:, :, 0] * 256 + rgb[:, :, 1] + rgb[:, :, 2] / 256 - 32768

    with ThreadPoolExecutor(4) as pool:
        for tx, ty, heights in pool.map(tile, [(i, j) for j in range(y0, y1 + 1) for i in range(x0, x1 + 1)]):
            mosaic[ty:ty + 256, tx:tx + 256] = heights
    x, y = x - x0 * 256, (y - y0 * 256)[:, None]
    i, j = x.astype(int), y.astype(int)
    fx, fy = x - i, y - j
    return np.rint((1-fy)*((1-fx)*mosaic[j, i] + fx*mosaic[j, i+1]) +
                   fy*((1-fx)*mosaic[j+1, i] + fx*mosaic[j+1, i+1])).astype(np.uint16)


def grade(rgb, lake_mask):
    rgb = np.asarray(rgb, dtype=np.float32)
    r,g,b = rgb.transpose(2,0,1)
    # Use the photograph's shoreline, not the generalised vector polygon, at close range.
    blue = np.clip((np.minimum(b,g)-r+1)/11, 0, 1)
    lake = ((np.asarray(lake_mask, dtype=np.float32)/255*.25+.75)*blue)[:, :, None]
    land = np.minimum(255, rgb * [1.02, 1.025, 1.01] + [7, 9, 8])
    water = rgb * .76 + [9, 44, 51]
    return Image.fromarray((land * (1-lake) + water * lake).astype(np.uint8))


def detail_tiles(mask, lakes):
    dest = OUT / "detail"
    dest.mkdir(exist_ok=True)
    w,s,e,n = BOUNDS
    dw, dh = (e-w)/TILES, (n-s)/TILES
    size = (1536, 1024)
    def process(ij):
        i,j = ij
        tile = (w+i*dw, n-(j+1)*dh, w+(i+1)*dw, n-j*dh)
        grade(aerial(tile, size), polygon_mask(lakes,tile,size)).save(dest/f"{i}-{j}.webp", quality=78, method=5)
    tw,th = mask.width/TILES, mask.height/TILES
    tiles = [(i,j) for j in range(TILES) for i in range(TILES)
             if mask.crop((i*tw,j*th,(i+1)*tw,(j+1)*th)).getbbox()]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(process, tiles))
    print(len(tiles), "local detail tiles", flush=True)


def orbital_clouds():
    rng = np.random.default_rng(128)
    w,h = 1536,768
    y,x = np.mgrid[0:h,0:w]
    def noise(cols,rows):
        a = rng.integers(0,256,(rows,cols),dtype=np.uint8)
        a = np.pad(a,((0,0),(1,1)),mode="wrap")
        n = Image.fromarray(a).resize((w+2*(w//cols),h),Image.Resampling.BICUBIC)
        return (np.asarray(n)[:,w//cols:w//cols+w].astype(float)/255)-.5
    winds = noise(32,16)*53 + noise(12,6)*88
    u = np.mod(x + 33*np.sin(y/29+winds/47) + winds, w).astype(int)
    v = np.clip(y+15*np.cos(x/53+winds/22)+winds*.25,0,h-1).astype(int)
    mass = sum(a*noise(c,c//2) for c,a in [(32,.7),(64,.48),(128,.29),(256,.17),(512,.11)])
    density = np.clip((mass[v,u]+.02+.05*np.cos(y/h*8*np.pi))*2.5,0,.92)
    Image.fromarray((density*255).astype('uint8')).save(OUT/'clouds.webp',quality=83)


def main():
    OUT.mkdir(exist_ok=True)
    rings, lakes = json.loads(subprocess.check_output([
        "node", "--input-type=module", "-e",
        "import {countryRings,lakePolygons} from './src/crew-race/illustration.js';"
        "console.log(JSON.stringify([countryRings,lakePolygons]));"], cwd=ROOT))
    size = (3584, 2304)
    mask = polygon_mask([[rings[0]]], BOUNDS, size)
    water = polygon_mask(lakes, BOUNDS, size)
    raw = aerial(BOUNDS, size)
    surface = grade(raw, water)
    surface.putalpha(mask)
    surface.save(OUT / "swiss-surface.webp", quality=83, method=5)
    home_size = (1152, 960)
    grade(aerial(HOME, home_size), polygon_mask(lakes, HOME, home_size)).save(OUT / "rapperswil.webp", quality=83)

    dem = terrain()
    r, g, b = np.asarray(raw.resize(GRID), dtype=float).transpose(2, 0, 1)
    wooded = (g > b * 1.17) & (g > r * 1.08) & (r < 122) & (dem < 2100)
    inside = np.asarray(mask.resize(GRID)) > 0
    wet = np.asarray(water.resize(GRID)) > 90
    cover = np.where(inside, np.where(wet, 1, np.where(wooded, 3, 2)), 0)
    Image.fromarray(np.stack((dem >> 8, dem & 255, cover), -1).astype("uint8")).save(OUT / "swiss-height.png", optimize=True)
    # GIBS 500m level 2 is 0.140625 degrees/pixel; crop the half tile at the south pole.
    world = Image.new("RGB", (2560, 1280))
    for j in range(3):
        for i in range(5):
            url = f"https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/BlueMarble_NextGeneration/default/500m/2/{j}/{i}.jpeg"
            world.paste(image(url), (i * 512, j * 512))
    world.save(OUT / "blue-marble.webp", quality=85, method=5)
    orbital_clouds()
    detail_tiles(mask, lakes)
    (OUT / "extent.json").write_text(json.dumps(dict(bounds=BOUNDS, home=HOME, tiles=TILES), indent=2) + "\n")
    for f in sorted(p for p in OUT.iterdir() if p.is_file()):
        print(f.name, f.stat().st_size)


if __name__ == "__main__":
    main()
