"""Build zoom-ranked labels from swisstopo survey anchors and Natural Earth (requires pyproj)."""
import csv
import io
import json
import math
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen
from pyproj import Transformer

OUT=Path(__file__).resolve().parents[1]/"src"/"crew-race"/"assets"/"names"
SURVEY="https://data.geo.admin.ch/ch.swisstopo.swissnames3d/swissnames3d_2026/swissnames3d_2026_2056.csv.zip"
NE="https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_"
KINDS=["country","place","peak","pass","water","river","site","land"]
major_lakes={"lac léman","le léman","bodensee","zürichsee","lac de neuchâtel","vierwaldstättersee","lago maggiore","lago di lugano"}
major_rivers={"rhein","rhone","rhône","le rhône","aare","reuss","limmat","ticino","inn","vorderrhein","hinterrhein"}
famous={"matterhorn","jungfrau","eiger","piz bernina","dufourspitze","säntis","pilatus","rigi"}
def key(s): return unicodedata.normalize("NFC",s.strip()).lower()

def main():
    OUT.mkdir(exist_ok=True)
    labels={}
    def add(name,lon,lat,kind,level,priority=0,elevation=0):
        if not name or len(name)>70 or not math.isfinite(lon+lat): return
        ident=(key(name),kind,round(lon*45),round(lat*65))
        item=[name,round(lon,4),round(lat,4),KINDS.index(kind),level,priority]
        if elevation: item.append(elevation)
        if ident not in labels or (level,-priority)<(labels[ident][4],-labels[ident][5]): labels[ident]=item
    trans=Transformer.from_crs(2056,4326,always_xy=True)
    archive=zipfile.ZipFile(io.BytesIO(urlopen(SURVEY,timeout=90).read()))
    for path in archive.namelist():
        for r in csv.DictReader(io.TextIOWrapper(archive.open(path),encoding="utf-8-sig"),delimiter=";"):
            name=r["NAME"].strip();k=key(name);t=r["OBJEKTART"];alt=0;priority=0
            if r["NAMEN_TYP"]=="Exonym": continue
            if t=="Ort" and "_PKT" in path:
                cat=r.get("EINWOHNERKATEGORIE","");kind="place"
                if cat in ("> 100'000","50'000 bis 100'000"): level=1;priority=92 if cat.startswith(">") else 82
                elif cat=="10'000 bis 49'999": level=2;priority=73
                elif cat=="2'000 bis 9'999": level=3;priority=60
                elif cat in ("1'000 bis 1'999","100 bis 999"): level=4;priority=45
                else: level=5;priority=22
            elif t in ("Hauptgipfel","Alpiner Gipfel","Gipfel"):
                kind="peak";alt=int(float(r["HOEHE"] or r["Z"] or 0));priority=min(88,max(10,alt//55))
                level=1 if k in famous else 2 if t!="Gipfel" and alt>=3700 else 3 if t!="Gipfel" and alt>=1800 else 4
            elif t=="See":
                kind="water";level=1 if k in major_lakes else 2 if k in {"walensee","thunersee","brienzersee","zugersee","lac de bienne","lac de morat","lac de la gruyère","sihlsee","obersee"} else 4;priority=88 if level<3 else 37
            elif t=="Fliessgewaesser":
                kind="river";level=2 if k in major_rivers else 4;priority=85 if level==2 else 32
            elif t in ("Pass","Strassenpass"):
                kind="pass";level=3 if t=="Strassenpass" else 4;priority=49
            elif "_PKT" in path and t in ("Quartier","Quartierteil","Ortsteil"):
                kind="place";level=5;priority=39 if t=="Quartier" else 29
            elif t in ("Haltestelle Bahn","Haltestelle Schiff","Quelle","Brunnen"):
                kind="site";level=5;priority=45 if t=="Haltestelle Schiff" else 26
            elif t in ("Haupttal","Massiv","Gletscher","Tal","Seeinsel"):
                kind="land";level=2 if t in ("Haupttal","Massiv") else 4;priority=42
            elif t in ("Denkmal","Wasserfall","Klosterareal","Historisches Areal","Staumauer","Aussichtspunkt","Kapelle","Sakrales Gebaeude","Turm"):
                kind="site";level=3 if t in ("Wasserfall","Klosterareal","Staumauer") else 5;priority=47
            elif t=="Gebaeude" and r.get("GEBAEUDENUTZUNG") in ("Observatorium","Aussichtsturm","Schutzhuette"):
                kind="site";level=4;priority=43
            else: continue
            if k in ("kapelle","kirche","k_w","unbenannt") or not r["E"] or not r["N"]: continue
            lon,lat=trans.transform(float(r["E"]),float(r["N"]))
            add(name,lon,lat,kind,level,priority,alt)
    for feature in json.load(urlopen(NE+"admin_0_countries.geojson"))["features"]:
        r=feature["properties"]
        add(r["NAME_DE"] or r["NAME"],r["LABEL_X"],r["LABEL_Y"],"country",0,95-int(r["LABELRANK"])*8)
    for f in json.load(urlopen(NE+"populated_places_simple.geojson"))["features"]:
        r=f["properties"];lon,lat=f["geometry"]["coordinates"][:2];pop=r.get("pop_max",0)
        if 5.85<lon<10.65 and 45.7<lat<47.86 and r.get("adm0name")=="Switzerland": continue
        if not (pop>1_000_000 or (r.get("adm0cap") and pop>150_000) or (3<lon<16 and 43<lat<51)): continue
        add(r.get("name_de") or r["name"],lon,lat,"place",1 if pop>300000 else 2 if pop>50000 else 3, min(98,round(math.log10(max(10,pop))*13)))
    core=[];tiles=defaultdict(list);density=defaultdict(int)
    for row in sorted(labels.values(),key=lambda r:(r[4],-r[5],r[0])):
        name,lo,la,k,level,pr=row[:6]
        if level<=2: core.append(row);continue
        # Retain different feature families within a village; avoid hundreds of
        # minor variants of the same kind competing for a few screen pixels.
        cell=(math.floor(lo*75),math.floor(la*105),k,level)
        if density[cell]>=3: continue
        density[cell]+=1;tiles[f"{math.floor(lo*2)}-{math.floor(la*2)}"].append(row)
    def save(name,data):
        (OUT/name).write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
    save("index.json",{"kinds":KINDS,"core":core})
    for tile,rows in tiles.items():save(tile+".json",rows)
    print(len(core),"overview/region anchors;",sum(map(len,tiles.values())),"local anchors;",len(tiles),"tiles")

if __name__=="__main__": main()
