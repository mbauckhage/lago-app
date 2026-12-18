"""Bake Rapperswil-Jona's survey. Requires numpy, Pillow, pyproj, rasterio, shapely >=2.1 and mapbox-vector-tile."""
import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import shutil
import struct
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import rasterio
import shapely
from mapbox_vector_tile.Mapbox.vector_tile_pb2 import tile as VectorTile
from PIL import Image,ImageDraw
from pyproj import Geod, Transformer
from shapely.geometry import Polygon, box, mapping, shape
from shapely.ops import transform

OUT=Path(__file__).resolve().parents[1]/"src"/"crew-race"/"assets"/"rapperswil"
CATALOGUE=Path(__file__).resolve().parents[1]/"server"/"data"/"rapperswil.json.gz"
CAT="https://data.geo.admin.ch/api/stac/v1/collections/"
BUILDINGS="ch.swisstopo.swissbuildings3d_3_0"
ADDRESSES="https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip"
BOUNDARY="https://api3.geo.admin.ch/rest/services/api/MapServer/ch.swisstopo.swissboundaries3d-gemeinde-flaeche.fill/3340-2026?sr=4326&geometryFormat=geojson"
TERRAIN=[8.784,47.200,8.932,47.261]
# The surrounding atlas exaggerates the lake's 406 m elevation by 45%.
# Translate the whole survey by the same amount, never scale an individual axis.
DATUM=182.7
CELL=512
QUANT=20  # 5 cm in all three dimensions
LV=Transformer.from_crs(4326,2056,always_xy=True)
LL=Transformer.from_crs(2056,4326,always_xy=True)
GEOD=Geod(ellps="WGS84")
SP,CP=math.sin(math.radians(46.82)),math.cos(math.radians(46.82))
GML="{http://www.opengis.net/gml}"
BLDG="{http://www.opengis.net/citygml/building/2.0}"


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"Lago-Rennatlas/1.0"}),timeout=120)


def cached(path,url):
    if not path.exists():
        path.parent.mkdir(parents=True,exist_ok=True)
        tmp=path.with_suffix(".partial")
        with fetch(url) as r,tmp.open("wb") as out: shutil.copyfileobj(r,out)
        tmp.replace(path)
    return path


def save(path,data):
    path.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n",encoding="utf-8")


def catalog(cache,collection,bounds,suffix,area):
    if cache.exists(): return json.loads(cache.read_text())
    query=urllib.parse.urlencode({"bbox":",".join(map(str,bounds)),"limit":100})
    url=CAT+collection+"/items?"+query;latest={}
    while url:
        with fetch(url) as r: page=json.load(r)
        for item in page["features"]:
            key=item["id"].split("_")[-1]
            asset=next((v["href"] for n,v in item["assets"].items() if n.endswith(suffix)),None)
            if asset and not asset.startswith(f"https://data.geo.admin.ch/{collection}/"):raise ValueError("Unexpected survey asset host")
            if "-" in key and asset and shape(item["geometry"]).intersects(area) and (key not in latest or item["id"]>latest[key][0]):
                latest[key]=[item["id"],asset]
        url=next((l["href"] for l in page["links"] if l["rel"]=="next"),None)
    if not latest: raise ValueError(f"No {collection} sheets for municipality")
    save(cache,latest);return latest


def address_ids(cache):
    addresses=defaultdict(set)
    with zipfile.ZipFile(cached(cache/"address-register.zip",ADDRESSES)) as z:
        member=next(f for f in z.infolist() if f.filename.endswith(".csv"))
        with io.TextIOWrapper(z.open(member),encoding="utf-8-sig") as src:
            for r in csv.DictReader(src,delimiter=";"):
                if r["COM_FOSNR"]!="3340" or r["ADR_STATUS"]!="real": continue
                if r["ADR_NUMBER"] and r["BDG_EGID"]:
                    name=unicodedata.normalize("NFC",r["STN_LABEL"]+" "+r["ADR_NUMBER"])
                    addresses[name].add(int(r["BDG_EGID"]))
    if not addresses:raise ValueError("Empty municipal address register")
    return addresses,"-".join(f"{n:02}" for n in member.date_time[:3])


def basis(lon,lat):
    l,p=math.radians(lon-8.22),math.radians(lat)
    c=math.cos(p)*math.cos(l)
    up=np.array([math.cos(p)*math.sin(l),CP*c+SP*math.sin(p),SP*c-CP*math.sin(p)])
    east=np.array([math.cos(l),-CP*math.sin(l),-SP*math.sin(l)])
    return east,np.cross(up,east),up


def world(lon,lat,z):
    return basis(lon,lat)[2]*(6371+(z+DATUM)*.001)-[0,6371,0]


def polygons(surface):
    polys=surface.findall(".//"+GML+"Polygon")
    if not polys: raise ValueError("Surface without a polygon")
    exterior=GML+"exterior/"+GML+"LinearRing/"+GML+"posList"
    texts=[p.findtext(exterior) for p in polys]
    flat=np.fromstring(" ".join(texts),sep=" ")
    if flat.size==12*len(polys) and not any(p.find(GML+"interior") is not None for p in polys):
        rings=flat.reshape(-1,4,3)
        if np.array_equal(rings[:,0],rings[:,3]): return rings[:,:3]
    faces=[]
    for poly in polys:
        rings=[np.fromstring(t.text,sep=" ").reshape(-1,3)[:-1] for t in poly.findall(".//"+GML+"posList")]
        outer=rings[0];normal=np.cross(outer-outer[0],np.roll(outer,-1,axis=0)-outer[0]).sum(axis=0)
        axes=np.delete(np.arange(3),np.argmax(abs(normal)))
        points={tuple(pt[axes]):pt for ring in rings for pt in ring}
        polygon=Polygon(outer[:,axes],[r[:,axes] for r in rings[1:]])
        for tri in shapely.constrained_delaunay_triangles(polygon).geoms:
            a,b,c=[points[xy] for xy in list(tri.exterior.coords)[:3]]
            faces.append((a,b,c) if np.dot(np.cross(b-a,c-a),normal)>0 else (a,c,b))
    return np.asarray(faces).reshape(-1,3,3)


def pack(path,parts):
    # Keep every building independent, regardless of whether a crew bookmarks
    # it. Public mesh bytes never encode the private selection.
    vertices=[];indices=[];ranges=defaultdict(list);start=0
    for tris,egid in parts:
        v,i=np.unique(tris.reshape(-1,4),axis=0,return_inverse=True)
        i=i.reshape(-1,3)
        i=i[(i[:,0]!=i[:,1])&(i[:,1]!=i[:,2])&(i[:,0]!=i[:,2])]
        vertices.append(v);indices.append(i+start)
        if egid>0:ranges[egid].append([start,len(v),len(i)])
        start+=len(v)
    vertices=np.concatenate(vertices);idx=np.concatenate(indices)
    size=2 if len(vertices)<=65535 else 4
    xyz=vertices[:,:3].astype(float)
    faces=np.cross(xyz[idx[:,1]]-xyz[idx[:,0]],xyz[idx[:,2]]-xyz[idx[:,0]])
    normals=np.zeros_like(xyz)
    for corner in idx.T:np.add.at(normals,corner,faces)
    normals/=np.maximum(1e-10,np.linalg.norm(normals,axis=1,keepdims=True))
    packed_normals=np.zeros((len(vertices),4),dtype="int8");packed_normals[:,:3]=np.rint(normals*127)
    # Keep eaves, ridges and surface boundaries, not the survey's internal triangulation.
    _,spatial=np.unique(vertices[:,:3],axis=0,return_inverse=True)
    ends=idx[:,[[0,1],[1,2],[2,0]]].reshape(-1,2)
    endpoints=np.sort(spatial[ends],axis=1)
    order=np.lexsort((endpoints[:,1],endpoints[:,0]));pairs=endpoints[order]
    starts=np.r_[0,np.flatnonzero(np.any(np.diff(pairs,axis=0),axis=1))+1]
    counts=np.diff(np.r_[starts,len(pairs)]);keep=counts!=2
    two=starts[counts==2];a,b=order[two]//3,order[two+1]//3
    fn=faces/np.maximum(np.linalg.norm(faces,axis=1,keepdims=True),1e-10)
    keep[counts==2]=(np.abs(np.sum(fn[a]*fn[b],axis=1))<.89)|(vertices[idx[a,0],3]!=vertices[idx[b,0],3])
    edges=ends[order[starts[keep]]];dtype="<u2" if size==2 else "<u4"
    header=struct.pack("<4sIIII",b"RJB2",len(vertices),idx.size,size,edges.size)
    data=header+vertices.astype("<i2").tobytes()+packed_normals.tobytes()+idx.astype(dtype).tobytes()+edges.astype(dtype).tobytes()
    path.write_bytes(gzip.compress(data,compresslevel=8,mtime=0))
    return len(idx),len(data),path.stat().st_size,ranges


def streets(cache,bounds):
    source=json.loads(cached(cache/"street-source.json","https://tiles.openfreemap.org/planet").read_text())["tiles"][0]
    if not source.startswith("https://tiles.openfreemap.org/planet/"):raise ValueError("Unexpected street tile source")
    w,s,e,n=bounds;side=2**14;dest=OUT/"streets";dest.mkdir(exist_ok=True)
    col=lambda lon:(lon+180)/360*side
    row=lambda lat:(1-math.asinh(math.tan(math.radians(lat)))/math.pi)*side/2
    layers={"landcover","landuse","water","waterway","transportation","place","mountain_peak","water_name","poi","transportation_name"}
    pois={"attraction","castle","museum","viewpoint","place_of_worship","monument"}
    keep_files=set()
    for y in range(math.floor(row(n)-.5),math.floor(row(s)-.5)+2):
        for x in range(math.floor(col(w)-.5),math.floor(col(e)-.5)+2):
            name=f"{x}-{y}.pbf";raw=cached(cache/"streets"/name,source.format(z=14,x=x,y=y)).read_bytes()
            doc=VectorTile.FromString(gzip.decompress(raw) if raw[:2]==b"\x1f\x8b" else raw);out=VectorTile()
            for layer in doc.layers:
                if layer.name not in layers:continue
                subset=out.layers.add();subset.name=layer.name;subset.extent=layer.extent;subset.version=layer.version
                keys={};values={}
                for f in layer.features:
                    tags=list(zip(f.tags[::2],f.tags[1::2]))
                    if layer.name=="poi" and not any(layer.keys[k]=="class" and layer.values[v].string_value in pois for k,v in tags):continue
                    g=subset.features.add();g.type=f.type;g.geometry.extend(f.geometry)
                    for k,v in tags:
                        if layer.keys[k] not in {"class","brunnel","name","name:de","ele"}:continue
                        if k not in keys:keys[k]=len(subset.keys);subset.keys.append(layer.keys[k])
                        if v not in values:values[v]=len(subset.values);subset.values.add().CopyFrom(layer.values[v])
                        g.tags.extend([keys[k],values[v]])
            (dest/name).write_bytes(out.SerializeToString());keep_files.add(name)
    for old in dest.glob("*.pbf"):
        if old.name not in keep_files:old.unlink()
    return {"template":source,"tiles":len(keep_files)}


def elevation(cache,roofs,boundary):
    w,s,e,n=TERRAIN;width,height=1153,673
    area=box(w,s,e,n);items=catalog(cache/"terrain-tiles.json","ch.swisstopo.swissalti3d",TERRAIN,"_2_2056_5728.tif",area)
    lon,lat=np.meshgrid(np.linspace(w,e,width),np.linspace(n,s,height));x,y=LV.transform(lon,lat)
    east=np.floor(x/1000).astype(int);north=np.floor(y/1000).astype(int);grid=np.full(x.shape,np.nan)
    for i,j in sorted(set(zip(east.ravel(),north.ravel()))):
        _,url=items[f"{i}-{j}"];p=cached(cache/"alti"/url.split("/")[-1],url);mask=(east==i)&(north==j)
        with rasterio.open(p) as ds:
            if ds.crs.to_epsg()!=2056: raise ValueError("Unexpected terrain CRS")
            z=ds.read(1);u=np.clip((x[mask]-ds.bounds.left)/ds.res[0]-.5,0,ds.width-1.00001)
            v=np.clip((ds.bounds.top-y[mask])/ds.res[1]-.5,0,ds.height-1.00001)
            a=u.astype(int);b=v.astype(int);u-=a;v-=b
            result=np.zeros_like(u)
            for dx,dy,weight in [(0,0,(1-u)*(1-v)),(1,0,u*(1-v)),(0,1,(1-u)*v),(1,1,u*v)]:
                vals=z[b+dy,a+dx]
                if np.any(~np.isfinite(vals)) or np.any(vals==ds.nodata): raise ValueError(f"Missing terrain samples in {p.name}")
                result+=vals*weight
            grid[mask]=result
    if not np.all((grid>300)&(grid<2000)): raise ValueError("Invalid local terrain extent or heights")
    h=np.rint(grid*10).astype("uint16")
    # Subpixel-sized buildings at city scale use the *same* roof survey as ink.
    # Keep it in the spare height channel, not a second imagery request.
    roof=np.concatenate(roofs)
    px,py=LL.transform(roof[:,:,0].ravel(),roof[:,:,1].ravel())
    pixels=np.stack([(px-w)/(e-w)*(width-1),(n-py)/(n-s)*(height-1)],axis=-1).reshape(-1,3,2)
    normals=np.cross(roof[:,1]-roof[:,0],roof[:,2]-roof[:,0]);normals*=np.where(normals[:,2:3]<0,-1,1)
    shade=(normals@np.array([-.45,.45,.65]))/np.maximum(np.linalg.norm(normals,axis=1),1e-10)
    palette=np.clip(105+72*shade,40,185).astype("uint8")
    plate=Image.new("L",(width,height));draw=ImageDraw.Draw(plate)
    for poly in shapely.get_parts(boundary):
        for j,ring in enumerate([poly.exterior,*poly.interiors]):
            draw.polygon([((x-w)/(e-w)*(width-1),(n-y)/(n-s)*(height-1)) for x,y,*_ in ring.coords],fill=0 if j else 1)
    # Keep vegetation off mapped streets and water. The existing thematic start
    # plate is a finer land-cover sample than the country-scale field.
    atlas=json.loads((OUT.parent/"atlas.json").read_text());aw,as_,ae,an=atlas["start"]
    start=np.asarray(Image.open(OUT.parent/"start-chart.png"));sh,sw=start.shape
    ix=np.clip(((lon-aw)/(ae-aw)*sw).astype(int),0,sw-1);iy=np.clip(((an-lat)/(an-as_)*sh).astype(int),0,sh-1)
    inside=(np.asarray(plate)>0)&(lon>=aw)&(lon<ae)&(lat>as_)&(lat<=an)
    cover=start[iy,ix];codes=np.where(cover==13,1,np.where(cover>=14,6,cover))
    plate=Image.fromarray(np.where(inside,codes+2,np.asarray(plate)).astype("uint8"));draw=ImageDraw.Draw(plate)
    for i in np.argsort(roof[:,:,2].mean(axis=1)):
        draw.polygon([tuple(pt) for pt in pixels[i]],fill=int(palette[i]))
    img=np.stack([h>>8,h&255,np.asarray(plate)],axis=-1).astype("uint8")
    Image.fromarray(img).save(OUT/"terrain.webp",lossless=True,method=6)
    return {"bounds":TERRAIN,"fade":[.009,.006],"datum":DATUM,"width":width,"height":height,
            "years":sorted({v[0].split("_")[1] for v in items.values()})}


def bake(cache):
    OUT.mkdir(exist_ok=True,parents=True);cache.mkdir(exist_ok=True,parents=True)
    boundary=cache/"boundary-4326.json"
    if not boundary.exists():
        with fetch(BOUNDARY) as r: feat=json.load(r)["feature"]
        if feat["properties"]["gde_nr"]!=3340: raise ValueError("Wrong municipality")
        save(boundary,feat["geometry"])
    geo=shape(json.loads(boundary.read_text()));area=transform(LV.transform,geo);shapely.prepare(area)
    sheets=catalog(cache/"tiles.json",BUILDINGS,geo.bounds,".citygml.zip",geo)
    addresses,date=address_ids(cache);tiles={};records={};seen=set();count=Counter();egids=set();roof_ink=[];max_error=0.
    for item,url in sorted(sheets.values(),reverse=True):
        archive=cached(cache/url.split("/")[-1],url);added=0
        with zipfile.ZipFile(archive) as z,z.open(next(f for f in z.namelist() if f.endswith(".gml"))) as src:
            for _,b in ET.iterparse(src,events=("end",)):
                if b.tag!=BLDG+"Building": continue
                uid=b.attrib[GML+"id"]
                if uid in seen: b.clear();continue
                eg=int(b.findtext('./{*}intAttribute[@name="EGID"]/{*}value') or b.findtext('./{*}stringAttribute[@name="EGID"]/{*}value') or 0)
                groups=defaultdict(list)
                for surf in b.findall("./"+BLDG+"boundedBy/*"):
                    kind={"WallSurface":0,"RoofSurface":1,"GroundSurface":2,"OuterCeilingSurface":2,"OuterFloorSurface":2,"ClosureSurface":0}[surf.tag.split("}")[-1]]
                    groups[kind].append(polygons(surf))
                if not groups and b.find(BLDG+"lod2Solid") is not None:
                    solid=polygons(b.find(BLDG+"lod2Solid"))
                    normals=np.cross(solid[:,1]-solid[:,0],solid[:,2]-solid[:,0])
                    horizontal=abs(normals[:,2])>.12*np.linalg.norm(normals,axis=1)
                    kinds=np.where(horizontal,np.where(solid[:,:,2].mean(axis=1)>solid[:,:,2].min()+.15,1,2),0)
                    for kind in np.unique(kinds):groups[int(kind)].append(solid[kinds==kind])
                b.clear()
                if not groups: raise ValueError(f"No exterior surfaces in {uid}")
                faces=np.concatenate([f for group in groups.values() for f in group])
                lo=faces.min(axis=(0,1));hi=faces.max(axis=(0,1));mid=(lo+hi)/2
                if not shapely.contains_xy(area,*mid[:2]):
                    if not area.intersects(box(*lo[:2],*hi[:2])): continue
                    if not any(area.intersects(Polygon(f[:,:2])) for f in faces if abs(np.linalg.det(f[1:,:2]-f[0,:2]))>.001): continue
                seen.add(uid);added+=1
                if eg>0: egids.add(eg)
                key=tuple(np.floor(mid[:2]/CELL).astype(int));filename=f"{key[0]}-{key[1]}"
                if key not in tiles:
                    tilell=LL.transform(*((np.asarray(key)+.5)*CELL));tiles[key]={"name":filename,"origin":world(*tilell,450),"parts":[],"buildings":0}
                tile=tiles[key];tile["buildings"]+=1
                lon,lat=LL.transform(*mid[:2]);east,north,up=basis(lon,lat)
                az=math.radians(GEOD.inv(lon,lat,*LL.transform(mid[0],mid[1]+10))[0])
                # One rigid transform per entire shell. Do not drape individual
                # vertices or multiply the measured building height by relief exaggeration.
                frame=np.stack([east*math.cos(az)-north*math.sin(az),north*math.cos(az)+east*math.sin(az),up])
                origin=world(lon,lat,mid[2]);offset=(origin-tile["origin"])*1000
                xyz=(faces-mid)@frame+offset;quant=np.rint(xyz*QUANT)
                if np.abs(quant).max()>32767: raise ValueError(f"Tile quantization overflow: {uid}")
                before=np.linalg.norm(faces-np.roll(faces,1,axis=1),axis=2)
                after=np.linalg.norm(quant-np.roll(quant,1,axis=1),axis=2)/QUANT
                max_error=max(max_error,float(np.max(abs(before-after))))
                if max_error>math.sqrt(3)/QUANT+1e-6: raise ValueError(f"Survey edge length changed beyond quantization: {uid}")
                styles=np.concatenate([np.full(sum(len(f) for f in group),k) for k,group in groups.items()])
                if 1 in groups:roof_ink.append(np.concatenate(groups[1]))
                packed=np.empty((len(faces),3,4),dtype="int16");packed[:,:,:3]=quant;packed[:,:,3]=styles[:,None]
                tile["parts"].append((packed,eg))
                if eg>0:
                    record=records.setdefault(eg,{"ranges":{},"triangles":0})
                    if 0 in groups and 1 in groups and hi[2]>record.get("top",-np.inf):
                        roofs=np.concatenate(groups[1]);centres=roofs.mean(axis=1)
                        top=centres[np.argmin(np.sum((centres[:,:2]-mid[:2])**2,axis=1))];ll=LL.transform(*top[:2])
                        record.update(top=float(hi[2]),ll=list(ll),anchor=(origin+(top-mid)@frame*.001).tolist(),
                                      size=np.round(hi-lo,2).tolist())
                count["sourceTriangles"]+=len(faces)
        print(item,added,"municipal objects",flush=True)
    if not records: raise ValueError("No municipal buildings matched the survey boundary")
    listing=[];valid=set();digest=hashlib.sha256()
    for tile in sorted(tiles.values(),key=lambda t:t["name"]):
        name=tile["name"];path=OUT/(name+".rjb.gz");valid.add(path.name)
        triangles,decoded,compressed,ranges=pack(path,tile["parts"]);count["triangles"]+=triangles;count["bytes"]+=compressed
        digest.update(path.read_bytes())
        for eg,spans in ranges.items():
            records[eg]["ranges"][name]=[[start,n] for start,n,_ in spans]
            records[eg]["triangles"]+=sum(n for _,_,n in spans)
        coords=np.concatenate([p for p,_ in tile["parts"]]).reshape(-1,4)[:,:3]/(QUANT*1000)
        lo=coords.min(axis=0);hi=coords.max(axis=0);centre=(hi+lo)/2
        listing.append({"key":name,"origin":np.round(tile["origin"],8).tolist(),"centre":np.round(tile["origin"]+centre,6).tolist(),
                        "radius":round(float(np.linalg.norm(hi-lo)/2)+.001,5),"buildings":tile["buildings"],"triangles":triangles,"bytes":decoded})
    for old in OUT.glob("*.rjb.gz"):
        if old.name not in valid:old.unlink()
    perimeter=transform(LL.transform,area.simplify(1,preserve_topology=True))
    outline=mapping(perimeter)["coordinates"]
    if perimeter.geom_type=="Polygon":outline=[outline]
    revision=digest.hexdigest()[:24]
    info={"version":1,"revision":revision,"municipality":3340,"boundaryYear":2026,"quant":QUANT,"tileSize":CELL,"bounds":list(geo.bounds),
          "boundary":[[[[round(x,6),round(y,6)] for x,y,*_ in ring] for ring in poly] for poly in outline],
          "modelItems":sorted(i for i,_ in sheets.values()),"addressDate":date,"objects":len(seen),"registeredBuildings":len(egids),
          **count,"maxEdgeErrorMetres":round(max_error,5),"terrain":elevation(cache,roof_ink,geo),"streets":streets(cache,geo.bounds),
          "attribution":"©swisstopo · OpenFreeMap / OpenMapTiles / © OpenStreetMap contributors (ODbL 1.0)","tiles":listing}
    save(OUT/"index.json",info)
    buildings={eg:r for eg,r in records.items() if "anchor" in r}
    # Never resolve an ambiguous house number by picking the nearest roof.
    names={name:next(iter(ids)) for name,ids in addresses.items() if len(ids)==1 and next(iter(ids)) in buildings}
    catalogue={"revision":revision,"addresses":names,"buildings":buildings}
    CATALOGUE.parent.mkdir(exist_ok=True,parents=True)
    CATALOGUE.write_bytes(gzip.compress(json.dumps(catalogue,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode(),mtime=0))
    print(len(seen),"survey objects,",len(egids),"registered buildings,",len(listing),"tiles,",dict(count),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path,required=True,help="local source archive cache; not part of the deployed app")
    bake(parser.parse_args().cache)
