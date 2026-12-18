"""Check label motion against the actual WebGL camera and survey anchors. Run with the race demo open."""
import argparse
import json
import math
import re
import statistics
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image

ASSETS=Path(__file__).resolve().parents[1]/"src"/"crew-race"/"assets"


def anchors(small,places):
    """Ground survey points and model roof points are distinct, even when they share a name."""
    data=json.loads((ASSETS/"names"/"index.json").read_text(encoding="utf-8"))
    rows=list(data["core"])
    for path in (ASSETS/"names").glob("*-*.json"):
        x,y=map(int,path.stem.split("-"))
        if 16<=x<=21 and 92<=y<=95: rows+=json.loads(path.read_text(encoding="utf-8"))
    image=Image.open(ASSETS/"mobile"/"alpine-field.webp" if small else ASSETS/"alpine-field.png").convert("RGB")
    alps=json.loads((ASSETS/"atlas.json").read_text())["alps"]
    city=json.loads((ASSETS/"rapperswil"/"index.json").read_text(encoding="utf-8"));local=city["terrain"]
    town=Image.open(ASSETS/"rapperswil"/"terrain.webp").convert("RGB")
    sp,cp=math.sin(math.radians(46.82)),math.cos(math.radians(46.82))
    def sample(img,bounds,lon,lat):
        w,s,e,n=bounds;u=(lon-w)/(e-w)*(img.width-1);v=(n-lat)/(n-s)*(img.height-1)
        i,j=int(u),int(v);metres=0
        for dy in (0,1):
            for dx in (0,1):
                r,g,_=img.getpixel((i+dx,j+dy));metres+=(r*256+g)*(1-abs(u-i-dx))*(1-abs(v-j-dy))
        return metres
    def height(lon,lat):
        old=.00145*sample(image,alps,lon,lat);w,s,e,n=local["bounds"];dx,dy=local["fade"]
        f=min(1,(lon-w)/dx,(e-lon)/dx,(lat-s)/dy,(n-lat)/dy)
        if f<=0:return old
        f=f*f*(3-2*f)
        return (1-f)*old+f*(.0001*sample(town,local["bounds"],lon,lat)+local["datum"]*.001)
    def local_floor(x,z):
        radius=6371.
        for _ in range(2):
            y=math.sqrt(radius*radius-x*x-z*z)
            lon=8.22+math.degrees(math.atan2(x,cp*y+sp*z))
            lat=math.degrees(math.asin((sp*y-cp*z)/radius));radius=6371+height(lon,lat)
        return math.sqrt(radius*radius-x*x-z*z)-6371
    out={}
    for name,lon,lat,kind,*_ in rows:
        if not (8<lon<10.8 and 46.3<lat<47.7): continue
        key=data["kinds"][kind]+"/"+name
        radius=6371+height(lon,lat)+.025
        p,l=math.radians(lat),math.radians(lon-8.22);c=math.cos(p)*math.cos(l)
        out.setdefault(key,[]).append([radius*math.cos(p)*math.sin(l),radius*(cp*c+sp*math.sin(p))-6371,radius*(sp*c-cp*math.sin(p)),-18])
    js="import{landmarks}from'./src/crew-race/models.js';import{worldXZ}from'./src/crew-race/geodesy.js';import{createRaceCourse,unproject}from'./src/crew-race/illustration.js';console.log(JSON.stringify([...landmarks,{name:'pin/105',xz:worldXZ(unproject(createRaceCourse().places.home)),height:.16}]))"
    for feature in json.loads(subprocess.check_output(["node","--input-type=module","-e",js],cwd=ASSETS.parents[2])):
        x,z=feature["xz"];pin=feature["name"]=="pin/105"
        if pin:
            k=math.hypot(x,6371+local_floor(x,z),z)/6371;x*=k;z*=k
        out.setdefault(feature["name"] if pin else "site/"+feature["name"],[]).append([x,local_floor(x,z)+feature["height"],z,0 if pin else 10])
    for a in places:out["address/"+a["name"]]=[[*a["anchor"],-20]]
    return out


PROBE="""const gl=WebGL2RenderingContext.prototype,bind=gl.bindFramebuffer,loc=gl.getUniformLocation,mat=gl.uniformMatrix4fv,clear=gl.clear;
 const targets=new WeakMap(),names=new WeakMap();window.mapCam={frame:0};
 gl.bindFramebuffer=function(t,fb){if(t===this.FRAMEBUFFER||t===this.DRAW_FRAMEBUFFER)targets.set(this,fb);return bind.apply(this,arguments)};
 gl.getUniformLocation=function(p,n){const u=loc.call(this,p,n);if(u&&(n==='projectionMatrix'||n==='viewMatrix'))names.set(u,n);return u};
 gl.uniformMatrix4fv=function(u,t,d){const n=names.get(u);if(n&&!targets.get(this)&&this.canvas.matches?.('.viewport'))mapCam[n]=Array.from(d);return mat.apply(this,arguments)};
 gl.clear=function(){if(!targets.get(this)&&this.canvas.matches?.('.viewport'))mapCam.frame++;return clear.apply(this,arguments)};
 window.beginTrace=(phase)=>{const canvas=document.querySelector('.viewport'),bounds=canvas.getBoundingClientRect();
   const mul=(m,p)=>[0,1,2,3].map(i=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12]*p[3]);
   let last=null,frame=-1,previousTime=0;const matched=new WeakMap(),seen=new Map();
   window.trace={frames:0,stuck:0,swaps:0,errors:[],offsetSteps:[],keys:new Set()};window.tracing=true;
   function sample(t){if(!window.tracing)return;
     const {projectionMatrix:P,viewMatrix:V}=mapCam;
     if(P&&V&&mapCam.frame!==frame && canvas.closest('.flight').dataset.phase===phase){
       const current=new Map();let moved=false,common=0;
       const project=a=>{const v=mul(P,mul(V,[a[0],a[1],a[2],1]));return [bounds.left+(1+v[0]/v[3])*bounds.width/2,bounds.top+(1-v[1]/v[3])*bounds.height/2]};
       for(const el of document.querySelectorAll('.atlas-label,.pin')){
         const pin=el.dataset.racer,key=pin?'pin/'+pin:el.dataset.kind+'/'+el.textContent.replace(/ · [\\d]+ m$/,'');
         const candidates=window.survey[key];if(!candidates||getComputedStyle(el).visibility==='hidden')continue;
         const r=el.getBoundingClientRect(),cx=r.x+r.width/2,cy=pin?r.bottom+parseFloat(el.style.getPropertyValue('--stem')):r.top;
         let a=matched.get(el);
         if(!a){let best=Infinity;for(const choice of candidates){const [x,y]=project(choice),d=Math.hypot(cx-x,cy-y-choice[3]);if(d<best){best=d;a=choice}}matched.set(el,a)}
         const [x,y]=project(a),dx=cx-x,dy=cy-y;
         const prior=seen.get(key);
         if(prior&&prior.a!==a&&t-prior.time<200){const [px,py]=project(prior.a);if(Math.hypot(px-x,py-y)>2)trace.swaps++}
         seen.set(key,{a,time:t});current.set(el,{cx,cy,x,y,dx,dy});const old=last?.get(el);
         if(!old||t-previousTime>85||Math.hypot(x-old.x,y-old.y)<.12)continue;
         common++;trace.keys.add(key);moved ||= Math.hypot(cx-old.cx,cy-old.cy)>.04;
         trace.errors.push(Math.abs(dx));trace.offsetSteps.push(Math.hypot(dx-old.dx,dy-old.dy));
       }
       if(common){trace.frames++;if(!moved)trace.stuck++}
       last=current;frame=mapCam.frame;previousTime=t;
     }requestAnimationFrame(sample)
   }requestAnimationFrame(sample);
 };"""


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video",type=Path,help="optional recording of the desktop flight and drag")
    args=parser.parse_args()
    if args.video:args.video.parent.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        with pw.chromium.launch(channel="chromium") as browser:
            for small in (False,True):
                options=pw.devices["Pixel 7"] if small else {"viewport":{"width":1000,"height":650}}
                video={"record_video_dir":args.video.parent,"record_video_size":options["viewport"]} if not small and args.video else {}
                ctx=browser.new_context(**options,**video,reduced_motion="reduce");page=ctx.new_page()
                url="http://127.0.0.1:5183/";rows=page.request.get(url+"api/members").json()
                assert {r["name"] for r in rows}=={"Alva Licht","Miro Moos","Fina Wolke","Lumi See","Nilo Bergwind"},"Not the isolated race demo"
                points=anchors(small,page.request.get(url+"api/race/buildings").json()["targets"])
                rider=next(r for r in rows if r["id"]==105 and r["name"]=="Fina Wolke");rider["race_points"]=0
                page.route(re.compile(r"^http://127\.0\.0\.1:5183/api/members(?:\?.*)?$"),lambda r:r.fulfill(json=rows))
                page.add_init_script(PROBE);page.goto(url+"?view=race&diagnostics=1",wait_until="networkidle")
                page.wait_for_selector('[data-phase="overview"]');page.evaluate("s=>{window.survey=s}",points)
                page.locator(".places > summary").click()
                bend=page.get_by_role("button",name="Wendekurve abfliegen")
                if not bend.count():page.get_by_role("checkbox",name="Ganze Rennstrecke anzeigen").check()
                bend.click()
                failures=[]
                for mode in ("course","drag","zoom"):
                    phase="course" if mode=="course" else "explore"
                    if mode!="course":
                        page.locator(".places > summary").click()
                        page.get_by_role("button",name="Rapperswil · Start / Ziel").click()
                        # Orbit about a nearby point, not the test rider itself.
                        for _ in range(3):page.locator(".viewport").press("ArrowRight")
                    page.wait_for_selector(f'[data-phase="{phase}"]');page.wait_for_timeout(450)
                    page.evaluate("phase=>beginTrace(phase)",phase)
                    if mode=="course":page.wait_for_timeout(4400)
                    else:
                        size=options["viewport"];x,y=size["width"]*.46,size["height"]*.48;page.mouse.move(x,y)
                        if mode=="drag":
                            page.mouse.down()
                            for k in range(1,111):
                                page.mouse.move(x+1.15*k,y+8*math.sin(k/30));page.wait_for_timeout(14)
                            page.mouse.up()
                        elif small:
                            cdp=ctx.new_cdp_session(page)
                            for k in range(110):
                                gap=45+18*math.sin(k/24)
                                cdp.send("Input.dispatchTouchEvent",{"type":"touchMove" if k else "touchStart","touchPoints":[
                                    {"x":x-gap,"y":y,"id":1},{"x":x+gap,"y":y,"id":2}]});page.wait_for_timeout(14)
                            cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
                        else:
                            for k in range(110):
                                page.mouse.wheel(0,7*math.cos(k/24));page.wait_for_timeout(14)
                    stats=page.evaluate("()=>{window.tracing=false;return {...trace,keys:trace.keys.size,pin:trace.keys.has('pin/105')}}")
                    errors=stats["errors"];steps=stats["offsetSteps"]
                    assert stats["frames"]>35 and len(errors)>80 and stats["keys"]>=2,(mode,stats["frames"],len(errors),stats["keys"])
                    if mode!="course":assert stats["pin"],"The rider pin was not exercised"
                    p99=statistics.quantiles(errors,n=100)[98]
                    print(f"{'Phone' if small else 'Desktop'} {mode}: {stats['stuck']}/{stats['frames']} stuck moving frames; "
                          f"{stats['keys']} anchors; {stats['swaps']} anchor swaps; p99 horizontal error {p99:.2f} px; "
                          f"maximum frame-to-frame drift {max(steps):.3f} px",flush=True)
                    if stats["stuck"]/stats["frames"]>.12 or stats["swaps"] or max(errors)>1 or max(steps)>1:failures.append(mode)
                recording=page.video;ctx.close()
                if recording:recording.save_as(args.video);recording.delete()
                assert not failures,f"Labels did not stay pinned during: {failures}"


if __name__=="__main__":main()
