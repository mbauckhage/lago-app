"""Exercise the built municipal survey with dummy riders, daylight test weather, and no external map service."""
import argparse
import base64
import colorsys
import functools
import gzip
import io
import json
import math
import struct
import threading
from datetime import datetime,timezone
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image,ImageChops,ImageColor
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
DEMO="http://127.0.0.1:5183"
class StaticClient(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass

PROBE="""const gl=WebGL2RenderingContext.prototype,bind=gl.bindFramebuffer,link=gl.linkProgram,use=gl.useProgram,draw=gl.drawElements,clear=gl.clear;
 const targets=new WeakMap(),tags=new WeakMap(),active=new WeakMap();window.surveyDraw={triangles:0,edges:0};window.frames=[];
 const loc=gl.getUniformLocation,mat=gl.uniformMatrix4fv,uniforms=new WeakMap(),cam={};
 gl.getUniformLocation=function(p,n){const u=loc.call(this,p,n);if(u&&(n==='projectionMatrix'||n==='viewMatrix'))uniforms.set(u,n);return u};
 gl.uniformMatrix4fv=function(u,t,d){const n=uniforms.get(u);if(n&&!targets.get(this)&&this.canvas.matches?.('.viewport'))cam[n]=Array.from(d);return mat.apply(this,arguments)};
 const mul=(m,p)=>[0,1,2,3].map(i=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12]*p[3]);
 const project=p=>mul(cam.projectionMatrix,mul(cam.viewMatrix,[...p,1]));
 window.inFrame=points=>points.every(p=>{const [x,y,z,w]=project(p);
   return w>0&&Math.abs(z)<w&&Math.max(Math.abs(x),Math.abs(y))<.96*w});
 window.roofPixel=p=>{const [x,y,,w]=project(p),c=document.querySelector('.viewport');
   return [(1+x/w)*c.clientWidth/2,(1-y/w)*c.clientHeight/2]};
 gl.bindFramebuffer=function(t,fb){if(t===this.FRAMEBUFFER||t===this.DRAW_FRAMEBUFFER)targets.set(this,fb);return bind.apply(this,arguments)};
 gl.linkProgram=function(p){link.call(this,p);const src=this.getAttachedShaders(p).map(s=>this.getShaderSource(s)).join(' ');
   tags.set(p,src.match(/#define SHADER_NAME (RapperswilSurvey|RapperswilCreases|SurveyBuildingBloom|SeedammDeck)/)?.[1])};
 gl.useProgram=function(p){active.set(this,tags.get(p));return use.apply(this,arguments)};
 gl.clear=function(){if(!targets.get(this)&&this.canvas.matches?.('.viewport')){window.surveyDraw={triangles:0,edges:0,bloom:0,deck:0};frames.push(performance.now())}return clear.apply(this,arguments)};
 const inst=gl.drawArraysInstanced,arrays=gl.drawArrays;
 gl.drawArraysInstanced=function(){if(active.get(this)==='SurveyBuildingBloom'){surveyDraw.bloom++;if(window.muteBloom)return}return inst.apply(this,arguments)};
 gl.drawArrays=function(){if(!targets.get(this)&&active.get(this)==='SeedammDeck')surveyDraw.deck++;return arrays.apply(this,arguments)};
 gl.drawElements=function(mode,count){if(!targets.get(this)){const tag=active.get(this);
   if(tag==='RapperswilSurvey')surveyDraw.triangles+=count/3;if(tag==='RapperswilCreases')surveyDraw.edges+=count/2}
   return draw.apply(this,arguments)};"""

def shell_points(place,survey):
    points=[];tiles={t["key"]:t for t in survey["tiles"]}
    for key,spans in place["ranges"].items():
        raw=gzip.decompress((ROOT/"src"/"crew-race"/"assets"/"rapperswil"/(key+".rjb.gz")).read_bytes())
        origin=tiles[key]["origin"]
        for start,count in spans:
            for x,y,z,_ in struct.iter_unpack("<hhhh",raw[20+8*start:20+8*(start+count)]):
                points.append([o+k/(1000*survey["quant"]) for o,k in zip(origin,(x,y,z))])
    return points

def visit(page,name,touch=False):
    def activate(el):el.tap() if touch else el.click()
    activate(page.locator(".places > summary"))
    if not page.locator(".building-places").evaluate("e=>e.open"):activate(page.locator(".building-places > summary"))
    button=page.get_by_role("button",name=name,exact=True)
    swatch=button.evaluate("el=>getComputedStyle(el,'::before').backgroundColor")
    activate(button)
    return ImageColor.getrgb(swatch)

def check_roof(page,place,swatch):
    x,y=map(round,page.evaluate("p=>roofPixel(p)",place["anchor"]))
    image=Image.open(io.BytesIO(page.locator(".viewport").screenshot(scale="css",style=".atlas-label,.pin{visibility:hidden!important}"))).convert("RGB")
    hue=colorsys.rgb_to_hsv(*swatch)[0]
    matches=0
    for r,g,b in struct.iter_unpack("BBB",image.crop((x-22,y-22,x+23,y+23)).tobytes()):
        h,s,v=colorsys.rgb_to_hsv(r,g,b)
        if abs((h-hue+.5)%1-.5)<.055 and s>.32 and v>=200:matches+=1
    assert matches>18,"No brightly lit pixels matching the shortcut swatch at the surveyed roof"

def bloom_frame(page,mute):
    n=page.evaluate("value=>{window.muteBloom=value;document.dispatchEvent(new Event('visibilitychange'));return frames.length}",mute)
    page.wait_for_function("n=>frames.length>n",arg=n)
    return Image.open(io.BytesIO(page.locator(".viewport").screenshot(scale="css"))).convert("RGB")

def check_bloom(page,points):
    off,on=bloom_frame(page,True),bloom_frame(page,False)
    assert page.evaluate("surveyDraw.bloom>0")
    xs,ys=zip(*page.evaluate("ps=>ps.map(roofPixel)",points))
    left,right,top,bottom=min(xs),max(xs),min(ys),max(ys)
    lit=0
    for y in range(max(0,int(top)-24),min(on.height,math.ceil(bottom)+25)):
        for x in range(max(0,int(left)-24),min(on.width,math.ceil(right)+25)):
            # Outside the bounding box of *all* source vertices, even a bright façade
            # cannot pass this assertion without light spreading past the silhouette.
            gap=max(left-x,x-right,top-y,y-bottom)
            if gap<=1:continue
            gain=max(b-a for a,b in zip(off.getpixel((x,y)),on.getpixel((x,y))))
            if gain>5:
                assert gap<22,"Bloom leaking past the local kernel"
                lit+=1
    assert lit>20,"No bloom beyond the selected shell"


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--evidence",type=Path);args=parser.parse_args()
    if args.evidence:args.evidence.mkdir(exist_ok=True,parents=True)
    if not (ROOT/"dist"/"index.html").exists():parser.error("Run npm run build first")
    survey=json.loads((ROOT/"src"/"crew-race"/"assets"/"rapperswil"/"index.json").read_text(encoding="utf-8"))
    with ThreadingHTTPServer(("127.0.0.1",0),functools.partial(StaticClient,directory=str(ROOT/"dist"))) as server,sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with pw.chromium.launch(channel="chromium") as browser:
                api=pw.request.new_context()
                fixtures={p:api.get(DEMO+p).json() for p in ("/api/me","/api/me/groups","/api/members","/api/race/buildings")};api.dispose()
                assert {r["name"] for r in fixtures["/api/members"]}=={"Alva Licht","Miro Moos","Fina Wolke","Lumi See","Nilo Bergwind"}
                overlay=fixtures["/api/race/buildings"];places=overlay["targets"]
                assert places and overlay["revision"]==survey["revision"],"The local demo needs a matching configured building selection"
                now=datetime(2026,6,25,11,tzinfo=timezone.utc);stamp=int(now.timestamp()*1000)
                fixtures.update({"/api/events":[],"/api/push":{"endpoints":[]},
                    "/api/race/weather/forecast":{"version":1,"start":stamp,"issuedAt":stamp,"hours":4,
                     "values":base64.b64encode(bytes([1,0,0,0,0,146])*(122*76*4)).decode()},
                    "/api/race/weather/radar":{"version":1,"rain":{"time":stamp,"step":1000,"west":2704000,"north":1232000,"width":1,"height":1,"values":"AA=="},"hail":None,"hailStatus":"off-season"}})
                def serve_api(r):
                    path=urlsplit(r.request.url).path
                    if path=="/api/events/live":r.fulfill(content_type="text/event-stream",body=": fixture\n\n")
                    else:r.fulfill(json=fixtures[path])
                for mobile in (False,True):
                    options=pw.devices["Pixel 7"] if mobile else {"viewport":{"width":1100,"height":740}}
                    ctx=browser.new_context(**options,reduced_motion="reduce",service_workers="block");p=ctx.new_page()
                    p.clock.set_fixed_time(now);p.add_init_script(PROBE);fail=[];files=set();foreign=[];street_files=set()
                    p.on("pageerror",lambda e:fail.append(str(e)))
                    p.on("console",lambda m:fail.append(m.text) if m.type=="error" or "Gebäudekachel" in m.text else None)
                    p.on("request",lambda r:files.add(urlsplit(r.url).path) if ".rjb" in r.url else None)
                    ctx.on("request",lambda r:street_files.add(urlsplit(r.url).path) if urlsplit(r.url).path.endswith(".pbf") else None)
                    p.route("**/api/**",serve_api)
                    if mobile:p.add_init_script("if(navigator.connection)Object.defineProperty(navigator.connection,'saveData',{get:()=>true})")
                    def block_external(r):
                        foreign.append(r.request.url);r.abort()
                    ctx.route("https://**/*",block_external)
                    p.goto(f"http://127.0.0.1:{server.server_port}/?view=race",wait_until="networkidle")
                    p.wait_for_selector('[data-phase="overview"]');assert not files and p.evaluate("surveyDraw.triangles===0")
                    swatches=[]
                    for i,a in enumerate(places):
                        name=f"Gebäude {i+1}"
                        swatches.append(visit(p,name,mobile))
                        p.wait_for_function("surveyDraw.triangles>0 && surveyDraw.edges>0")
                        p.wait_for_timeout(260);p.wait_for_load_state("networkidle")
                        assert p.evaluate("points=>inFrame(points)",shell_points(a,survey)),f"Shell clipped in the arrival view for entry {i+1}"
                        check_roof(p,a,swatches[-1])
                        if i==0:check_bloom(p,shell_points(a,survey))
                        state=p.evaluate("surveyDraw");assert 0<state["triangles"]<=(110000 if mobile else 220000)
                        assert p.locator(".locator svg").get_attribute("aria-description")==f"Kameraposition: {name}"
                        assert not p.locator(".atlas-label-address").count()
                        markup=p.locator(".flight").inner_html()
                        assert all(place["name"] not in markup for place in places),"Street address exposed by the map or shortcuts"
                        if args.evidence:p.screenshot(path=args.evidence/f"{'phone' if mobile else 'desktop'}-building-{i+1}.jpg",quality=90,scale="css")
                    assert len(set(swatches[:5]))==min(5,len(places))
                    if mobile:
                        cdp=ctx.new_cdp_session(p);start=p.evaluate("frames.length")
                        for k in range(90):
                            gap=50+19*math.sin(k/15)
                            cdp.send("Input.dispatchTouchEvent",{"type":"touchMove" if k else "touchStart","touchPoints":[
                                {"x":195-gap,"y":410,"id":1},{"x":195+gap,"y":410,"id":2}]});p.wait_for_timeout(16)
                        cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
                        times=p.evaluate("i=>frames.slice(i)",start);assert len(times)>40
                        print(f"Phone survey pinch: {1000*(len(times)-1)/(times[-1]-times[0]):.1f} actual renders/s")
                    else:
                        p.clock.set_fixed_time(now.replace(hour=22))
                        visit(p,f"Gebäude {len(places)}")
                        p.wait_for_function("Number(document.querySelector('.flight').dataset.night)>.95 && surveyDraw.triangles>0")
                        check_roof(p,places[-1],swatches[-1])
                        check_bloom(p,shell_points(places[-1],survey))
                        scene=p.locator(".viewport").screenshot(scale="css",style=".atlas-label,.pin,.tools,.race-ticker,.locator,.weather-pop{visibility:hidden!important}")
                        rgb=Image.open(io.BytesIO(scene)).convert("RGB").tobytes()
                        assert sum(r>185 and r>1.13*g and g>1.24*b for r,g,b in zip(rgb[::3],rgb[1::3],rgb[2::3]))>75,"No cartographic night lights on the surveyed blocks"
                        if args.evidence:p.screenshot(path=args.evidence/"desktop-survey-night.jpg",quality=90,scale="css")
                        p.clock.set_fixed_time(now)
                    for _ in range(3):p.get_by_role("button",name="Vergrössern").click()
                    p.wait_for_function("Number(document.querySelector('.flight').dataset.distance)<.12 && surveyDraw.triangles>0")
                    p.locator(".places > summary").click();p.get_by_role("button",name="Rapperswil · Start / Ziel").click()
                    p.wait_for_function("Number(document.querySelector('.flight').dataset.distance)>3.9 && surveyDraw.triangles>0")
                    p.wait_for_timeout(300);p.wait_for_load_state("networkidle")
                    if args.evidence:p.screenshot(path=args.evidence/f"{'phone' if mobile else 'desktop'}-town.jpg",quality=90,scale="css")
                    p.locator(".places > summary").click();p.get_by_role("button",name="Seedamm · Strassenbrücke").click()
                    p.wait_for_function("surveyDraw.deck>0 && Number(document.querySelector('.flight').dataset.distance)<.6")
                    p.wait_for_timeout(350);p.wait_for_load_state("networkidle")
                    # The oblique view can include selected houses on the far shore.
                    # The central deck and lake must stay unchanged, even then.
                    off,on=bloom_frame(p,True),bloom_frame(p,False)
                    w,h=on.size;deck=(w//4,h*2//5,3*w//4,h*4//5)
                    assert not ImageChops.difference(off.crop(deck),on.crop(deck)).getbbox(),"The lake or bridge emits bloom"
                    if args.evidence:p.screenshot(path=args.evidence/f"{'phone' if mobile else 'desktop'}-seedamm.jpg",quality=90,scale="css")
                    p.get_by_role("button",name="Ganze Strecke zeigen").click();p.wait_for_selector('[data-phase="overview"]')
                    assert p.evaluate("surveyDraw.triangles===0 && surveyDraw.bloom===0") and not p.locator(".atlas-label-address").count()
                    assert 0<len(files)<len(survey["tiles"]),len(files)
                    assert not foreign and street_files,(foreign,street_files)
                    print("Phone" if mobile else "Desktop","verified",len(places),"surveyed roof accents;",len(files),"local mesh tiles;",len(street_files),"local street tiles; no external requests.")
                    if not mobile:
                        fixtures["/api/race/buildings"]={"revision":None,"targets":[]}
                        p.reload(wait_until="networkidle");p.wait_for_selector('[data-phase="overview"]')
                        p.locator(".places > summary").click();assert not p.locator(".building-places").count()
                        p.get_by_role("button",name="Rapperswil · Start / Ziel").click()
                        p.wait_for_function("surveyDraw.triangles>0");p.wait_for_load_state("networkidle")
                        assert not p.locator(".atlas-label-address").count() and not p.evaluate("surveyDraw.bloom")
                        if args.evidence:p.screenshot(path=args.evidence/"municipal-survey.jpg",quality=91,scale="css")
                        for _ in range(5):p.get_by_role("button",name="Vergrössern").click()
                        p.wait_for_function("Number(document.querySelector('.flight').dataset.distance)<.8 && surveyDraw.triangles>0")
                        p.locator(".atlas-label-street").first.wait_for();p.wait_for_load_state("networkidle")
                        assert not p.evaluate("surveyDraw.bloom"),"Unselected buildings must not emit bloom even at street scale"
                        if args.evidence:p.screenshot(path=args.evidence/"rapperswil-old-town.jpg",quality=91,scale="css")
                        fixtures["/api/race/buildings"]=overlay
                    assert not fail,fail;ctx.close()
        finally:server.shutdown()


if __name__=="__main__":main()
