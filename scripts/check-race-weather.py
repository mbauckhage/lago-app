"""Mobile stress/rare-condition checks for the real race renderer using explicitly synthetic provider responses."""
import argparse
import base64
import statistics
from datetime import datetime,timedelta,timezone
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright


def watch_cloud_draws(page):
    page.add_init_script("""{window.renders=0;window.cloudDraws={};const gl=WebGL2RenderingContext.prototype,
      tags=new WeakMap(),active=new WeakMap(),link=gl.linkProgram,use=gl.useProgram,clear=gl.clear;
      gl.linkProgram=function(p){link.call(this,p);const src=this.getAttachedShaders(p).map(s=>this.getShaderSource(s)).join(' ');
        const name=src.match(/#define SHADER_NAME (AtlasCloud\\w+)/)?.[1];
        if(name)tags.set(p,{p,name,alpha:this.getUniformLocation(p,'wxOpacity')})};
      gl.useProgram=function(p){active.set(this,tags.get(p));return use.apply(this,arguments)};
      gl.clear=function(){if(this.canvas.matches?.('.viewport')&&!this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)){
        window.renders++;window.cloudDraws={};window.upperCalls=0}return clear.apply(this,arguments)};
      for(const method of ['drawElements','drawElementsInstanced']){
        const draw=gl[method];gl[method]=function(...args){
          const s=active.get(this);
          if(s)window.cloudDraws[s.name]=s.alpha?this.getUniform(s.p,s.alpha):1;
          if(s?.name!=='AtlasCloudHigh')return draw.apply(this,args);
          window.upperCalls++;
          if(!window.captureUpper)return draw.apply(this,args);
          window.captureUpper=false;
          const count=args[4],origins=new Float32Array(count*3),last=this.getParameter(this.COPY_READ_BUFFER_BINDING);
          this.bindBuffer(this.COPY_READ_BUFFER,this.getVertexAttrib(this.getAttribLocation(s.p,'origin'),this.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
          this.getBufferSubData(this.COPY_READ_BUFFER,0,origins);this.bindBuffer(this.COPY_READ_BUFFER,last);
          const heights=Array.from({length:count},(_,i)=>Math.round(1000*(Math.hypot(origins[i*3],6371+origins[i*3+1],origins[i*3+2])-6371)));
          const w=this.drawingBufferWidth,h=this.drawingBufferHeight,before=new Uint8Array(w*h*4),after=new Uint8Array(w*h*4);
          this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,before);draw.apply(this,args);this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,after);
          let changed=0;for(let i=0;i<before.length;i+=4)if(Math.abs(before[i]-after[i])+Math.abs(before[i+1]-after[i+1])+Math.abs(before[i+2]-after[i+2])>6)changed++;
          window.upperResult={heights,count,triangles:args[1]*count/3,changed};
        }
      }}""")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence",type=Path)
    parser.add_argument("--fog-only",action="store_true",help="Check only the fog layer at a fixed camera position")
    parser.add_argument("--upper-only",action="store_true",help="Check high-cloud pixels, altitude and draw budget without replaying the tour")
    args=parser.parse_args()
    if args.evidence: args.evidence.mkdir(exist_ok=True,parents=True)
    url="http://127.0.0.1:5183/?view=race&diagnostics=1"
    initial=datetime(2026,7,12,21,0,tzinfo=timezone.utc)
    stamp=int(initial.timestamp()*1000)
    def encoded(v):return base64.b64encode(v).decode()
    def forecast():
        frame=bytearray()
        for j in range(76):
            for i in range(122):
                x,y=5.84+i*.04,45.68+j*.03
                if x<6.9: values=[28,98,0,0,0,124]
                elif x>9.6: values=[19,86,80,63,38,103]
                elif x<8 and y<46.32: values=[18,82,91,68,31,112]
                elif y<46.32: values=[24,91,97,90,64,142]
                else: values=[17,74,85,55,47,131]
                frame.extend(values)
        tops=bytes(top if frame[k]==28 else 255 for top in (38,18,255,255) for k in range(0,len(frame),6))
        heights=bytes(z for z in (76,108,255,255) for _ in range(35))
        return dict(version=1,start=stamp,issuedAt=stamp,hours=4,pointCount=5,usedPoints=5,values=encoded(frame*4),fogTops=encoded(tops),upperHeights=encoded(heights))
    f=forecast()
    # This positive POH fixture is exclusively for the test browser. No fixture
    # endpoint or weather override exists in the app or the local demo middleware.
    def radar_grid(value):
        x,y=8.951,46.006;p=(y*3600-169028.66)/10000;l=(x*3600-26782.5)/10000
        east=2600072.37+211455.93*l-10938.51*l*p-.36*l*p*p-44.54*l**3
        north=1200147.07+308807.95*p+3745.25*l*l+76.63*p*p-194.56*l*l*p+119.79*p**3
        return dict(time=stamp,step=1000,west=int(east)-12000,north=int(north)+12000,width=24,height=24,values=encoded(bytes([value])*576))
    radar=dict(version=1,rain=radar_grid(69),hail=radar_grid(93),hailStatus="available",rainStatus="available")
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel="chromium")
        ctx=b.new_context(**pw.devices["Pixel 7"],reduced_motion="reduce" if args.fog_only or args.upper_only else "no-preference");page=ctx.new_page()
        page.clock.set_fixed_time(initial)
        errors=[];images=[];page.on("pageerror",lambda e: errors.append(str(e)))
        page.on("request",lambda r:images.append(urlsplit(r.url).path) if r.resource_type=="image" else None)
        page.on("console",lambda m:errors.append(m.text) if m.type=="error" else None)
        page.route("**/api/race/weather/forecast",lambda r:r.fulfill(json=f))
        page.route("**/api/race/weather/radar",lambda r:r.fulfill(json=radar))
        page.add_init_script("""window.wetPoints=0;window.frames=[];const proto=WebGL2RenderingContext.prototype,bound=new WeakMap();
          const inst=proto.drawArraysInstanced,clear=proto.clear,bind=proto.bindFramebuffer;
          proto.bindFramebuffer=function(t,fb){if(t===this.FRAMEBUFFER||t===this.DRAW_FRAMEBUFFER)bound.set(this,fb);return bind.apply(this,arguments)};
          proto.drawArraysInstanced=function(mode,start,count,instances){if(mode===this.POINTS && instances>0)window.wetPoints++;return inst.apply(this,arguments)};
          proto.clear=function(){if(this.canvas.matches?.('.viewport')&&!bound.get(this))window.frames.push(performance.now());return clear.apply(this,arguments)};
        """)
        # Inspect a fog-deck vertex near Geneva in the compact atlas, not just
        # the panel text. The model exaggerates this region's elevations 1.45×.
        page.add_init_script("""{const gl=WebGL2RenderingContext.prototype,link=gl.linkProgram,use=gl.useProgram,draw=gl.drawElements;
          const attrs=new WeakMap(),active=new WeakMap();
          gl.linkProgram=function(p){link.call(this,p);if(this.getAttachedShaders(p).some(s=>this.getShaderSource(s).includes('#define SHADER_NAME AtlasFogDeck')))
            attrs.set(p,this.getAttribLocation(p,'position'))};
          gl.useProgram=function(p){active.set(this,attrs.get(p));return use.apply(this,arguments)};
          gl.drawElements=function(){const a=active.get(this);if(window.readFog && a>=0){window.readFog=false;
            const last=this.getParameter(this.COPY_READ_BUFFER_BINDING),p=new Float32Array(3);
            this.bindBuffer(this.COPY_READ_BUFFER,this.getVertexAttrib(a,this.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
            this.getBufferSubData(this.COPY_READ_BUFFER,(9*62+4)*12,p);this.bindBuffer(this.COPY_READ_BUFFER,last);
            window.fogMetres=(Math.hypot(p[0],p[1]+6371,p[2])-6371)*1000/1.45;}
            return draw.apply(this,arguments)};
        }""")
        if args.fog_only:
            # Colour-code the real fog material's terrain clearance in this test
            # browser only; read its draw before labels or other layers cover it.
            page.add_init_script("""{const gl=WebGL2RenderingContext.prototype,source=gl.shaderSource,
              use=gl.useProgram,link=gl.linkProgram,draw=gl.drawElements,tags=new WeakSet(),active=new WeakMap();
              gl.shaderSource=function(s,text){
                if(text.includes('float clearance=') && text.includes('AtlasFogDeck'))
                  text=text.replace('gl_FragColor=vec4(tone,a);',
                    'float contact=smoothstep(.008,.14,clearance);gl_FragColor=vec4(contact,1.-contact,.5,1.);');
                return source.call(this,s,text)};
              gl.linkProgram=function(p){link.call(this,p);
                if(this.getAttachedShaders(p).some(s=>this.getShaderSource(s).includes('float contact=')))tags.add(p)};
              gl.useProgram=function(p){active.set(this,tags.has(p));return use.apply(this,arguments)};
              gl.drawElements=function(){
                const result=draw.apply(this,arguments);
                if(window.captureContact && active.get(this)){
                  window.captureContact=false;
                  const pixels=new Uint8Array(this.drawingBufferWidth*this.drawingBufferHeight*4);
                  this.readPixels(0,0,this.drawingBufferWidth,this.drawingBufferHeight,this.RGBA,this.UNSIGNED_BYTE,pixels);
                  let feather=0;
                  for(let i=0;i<pixels.length;i+=4)
                    if(Math.abs(pixels[i+2]-128)<2 && Math.abs(pixels[i]+pixels[i+1]-255)<3 && pixels[i]>15 && pixels[i]<240)feather++;
                  window.contactPixels=feather;
                }
                return result;
              }}""")
        if args.upper_only:watch_cloud_draws(page)
        page.goto(url,wait_until="networkidle")
        if not (args.fog_only or args.upper_only):page.get_by_role("button",name="Ganze Strecke zeigen").tap()
        page.wait_for_selector('[data-phase="overview"]')
        wide=page.locator(".atlas-label").count();assert wide<=6,wide
        def place(name,expected,record=True):
            page.locator("summary.weather-line").tap()
            page.get_by_role("button",name=f"Wetter in {name} zeigen").tap()
            page.wait_for_selector(f'[data-weather="{expected}"]')
            assert not errors,errors
            page.locator(f'.locator svg[aria-description="Kameraposition: {name}"]').wait_for()
            if record and args.evidence: page.screenshot(path=args.evidence/f"fixture-{name}.jpg",quality=82,scale="css")
        if args.upper_only:
            assert page.evaluate("!cloudDraws.AtlasCloudHigh")
            place("Rapperswil","Regen",False)
            for _ in range(4): page.get_by_role("button",name="Verkleinern").tap()
            page.wait_for_timeout(1200)
            page.locator("summary.weather-line").tap()
            for hour,metres in enumerate([7600,10800,9000]):
                page.clock.set_fixed_time(initial+timedelta(hours=hour))
                page.evaluate("window.captureUpper=true;document.dispatchEvent(new Event('visibilitychange'))")
                page.wait_for_function("!window.captureUpper")
                result=page.evaluate("window.upperResult")
                assert metres in result["heights"] and result["changed"]>100,result
                assert page.evaluate("upperCalls===1") and result["count"]<=49,result
                page.locator(".weather-card").get_by_text("Höhe der hohen Wolken unbekannt" if hour==2 else f"Schwerpunkt ca. {metres/1000} km",exact=False).wait_for()
                print(f"High layer: {metres} m MSL, {result['count']} instances, {result['triangles']} triangles, {result['changed']} visibly changed pixels")
            page.get_by_role("button",name="Ganze Strecke zeigen").tap()
            page.wait_for_function("Number(document.querySelector('.flight').dataset.distance)>240 && !cloudDraws.AtlasCloudHigh")
            assert not errors,errors
            b.close();return
        place("Genève","Nebel")
        if args.fog_only:
            page.evaluate("window.captureContact=true;document.dispatchEvent(new Event('visibilitychange'))")
            page.wait_for_function("!window.captureContact")
            for _ in range(5):
                if page.evaluate("window.contactPixels>100"): break
                page.get_by_role("button",name="Verkleinern").tap()
                page.wait_for_timeout(250)
                page.evaluate("window.captureContact=true;document.dispatchEvent(new Event('visibilitychange'))")
                page.wait_for_function("!window.captureContact")
            assert page.evaluate("window.contactPixels>100"),page.evaluate("window.contactPixels")
            print(f"Fog contact: {page.evaluate('window.contactPixels')} pixels inside the soft terrain transition.")
            place("Genève","Nebel",False)
        # With the exact same camera, the hourly top moves from above to below the eye.
        mist="Number(document.querySelector('.mist').style.opacity)"
        assert page.evaluate(mist)<.05
        for _ in range(11):page.get_by_role("button",name="Vergrössern").tap()
        page.wait_for_function(mist+">.6 && Number(document.querySelector('.flight').dataset.distance)<.253")
        distance=float(page.locator(".flight").get_attribute("data-distance"))
        card=page.locator(".weather-card")
        page.locator("summary.weather-line").tap()
        for hour,label in [(0,"ca. 950 m ü. M."),(1,"ca. 450 m ü. M."),(2,"Nebelobergrenze unbekannt")]:
            page.clock.set_fixed_time(initial+timedelta(hours=hour))
            page.evaluate("window.readFog=true;document.dispatchEvent(new Event('visibilitychange'))")
            card.get_by_text(label,exact=False).first.wait_for()
            if hour<2:
                page.wait_for_function("top=>!window.readFog && Math.abs(window.fogMetres-top)<1",arg=950 if hour==0 else 450)
            if hour==1:
                page.wait_for_function(mist+"<.05")
                assert abs(float(page.locator(".flight").get_attribute("data-distance"))-distance)<.02
        if args.fog_only:
            assert not errors,errors
            print("Fog: above, inside, then clear at the same camera after the top falls; unknown height labelled.")
            b.close();return
        page.clock.set_fixed_time(initial);page.locator("summary.weather-line").tap()
        for name,expected in [("Scuol","Schnee"),("Zermatt","Schneeregen"),("Rapperswil","Regen"),("Lugano","Hagelsignal")]:
            place(name,expected)
        assert page.evaluate("window.wetPoints>0"),"No instanced precipitation draw reached WebGL"
        assert page.evaluate("Number(document.querySelector('.flight').dataset.night)>.6")
        first=page.evaluate("window.frames.length")
        cdp=ctx.new_cdp_session(page)
        for a,z in [(24,95),(26,88),(80,28),(24,94)]:
            for i in range(30):
                gap=a+(z-a)*i/29
                cdp.send("Input.dispatchTouchEvent",{"type":"touchMove" if i else "touchStart","touchPoints":[
                    {"x":190-gap,"y":405+i*.15,"id":1},{"x":190+gap,"y":405+i*.15,"id":2}]})
                page.wait_for_timeout(14)
            cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        times=page.evaluate("(i)=>window.frames.slice(i)",first)
        ms=[v-u for u,v in zip(times,times[1:]) if v>u];assert len(ms)>60
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
        close=page.locator(".atlas-label").count();assert close<=15
        w,h=page.locator("canvas.viewport").evaluate("c=>[c.width,c.height]");assert w*h<=1355000
        assert any(p.endswith('/mobile/alpine-field.webp') for p in images) and not any(p.endswith('/alpine-field.png') for p in images),images
        if args.evidence: page.screenshot(path=args.evidence/"fixture-hail-close.jpg",quality=86,scale="css")
        metrics={"fixture":"summer hail, overcast, lit streets","phone":"Pixel 7 emulation","meanPinchFPS":round(1000/statistics.mean(ms),1),
                 "pinchP95FrameMs":round(sorted(ms)[int(.95*(len(ms)-1))],1),"maxFrameMs":round(max(ms),1),"canvasPixels":w*h,
                 "labelCounts":[wide,close],"precipitationDraws":page.evaluate("window.wetPoints")}
        page.locator(".places > summary").tap()
        assert page.get_by_role("button",name="Wendekurve abfliegen").count()==0
        page.get_by_role("checkbox",name="Ganze Rennstrecke anzeigen").check()
        page.get_by_role("button",name="Wendekurve abfliegen").tap()
        page.wait_for_selector('[data-phase="course"]')
        start=page.evaluate("window.frames.length");page.wait_for_timeout(4400)
        times=page.evaluate("i=>window.frames.slice(i)",start)
        assert len(times)>25 and float(page.locator(".flight").get_attribute("data-solar-phase"))>0
        metrics["snowyFlightFPS"]=round(1000*(len(times)-1)/(times[-1]-times[0]),1)
        print(metrics,flush=True)
        if args.evidence: page.screenshot(path=args.evidence/"fixture-flight-snow.jpg",quality=86,scale="css")
        page.locator("canvas.viewport").tap(position={"x":160,"y":330})
        page.locator(".places > summary").tap()
        page.get_by_role("button",name="Jetzt",exact=True).wait_for()
        held=page.locator(".clock-line time").inner_text();page.wait_for_timeout(420)
        assert page.locator(".clock-line time").inner_text()==held
        page.get_by_role("button",name="Jetzt",exact=True).tap()
        page.wait_for_function("document.querySelector('.clock-line time').textContent==='23:00'")
        page.locator(".places > summary").tap()
        page.clock.set_fixed_time(initial+timedelta(minutes=21))
        page.get_by_role("button",name="Ganze Strecke zeigen").tap()
        place("Lugano","Regen",False)  # expired hail disappears, but the currently valid forecast survives
        page.clock.set_fixed_time(initial+timedelta(hours=7))
        page.get_by_role("button",name="Ganze Strecke zeigen").tap()
        page.wait_for_selector('[data-weather="Keine aktuellen Wetterdaten"]')
        # A fresh load with no provider data must not fabricate conditions. Once
        # connectivity resumes, the same view obtains both feeds without a reload.
        landscape=b.new_context(viewport={"width":844,"height":390},device_scale_factor=2,is_mobile=True,has_touch=True,reduced_motion="reduce")
        side=landscape.new_page();side.clock.set_fixed_time(initial);online=False
        # Inspect actual indexed WebGL submissions, not just the published camera range.
        watch_cloud_draws(side)
        side.on("pageerror",lambda e: errors.append(str(e)))
        def replay(r,data):
            if online:r.fulfill(json=data)
            else:r.fulfill(status=503,json={"message":"Weather fixture unavailable"})
        side.route("**/api/race/weather/forecast",lambda r:replay(r,f))
        side.route("**/api/race/weather/radar",lambda r:replay(r,radar))
        side.goto(url,wait_until="networkidle");side.wait_for_selector('[data-weather="Keine aktuellen Wetterdaten"]')
        online=True;side.evaluate("window.dispatchEvent(new Event('online'))")
        side.wait_for_selector('[data-weather="Regen"]')
        side.locator("summary.weather-line").tap()
        link=side.get_by_role("button",name="Wetter in Scuol zeigen");link.scroll_into_view_if_needed();link.tap()
        side.wait_for_selector('[data-weather="Schnee"]')
        assert side.locator(".locator svg").get_attribute("aria-description")=="Kameraposition: Scuol"
        assert side.evaluate("document.documentElement.scrollWidth===innerWidth")
        assert not side.locator(".locator").inner_text().strip()
        side.get_by_label("Kartenquellen",exact=True).tap()
        credit=side.get_by_role("link",name="© OpenStreetMap-Mitwirkende")
        credit.scroll_into_view_if_needed()
        assert credit.evaluate("""e=>{const r=e.getClientRects()[0];return e.contains(document.elementFromPoint(r.x+2,r.y+r.height/2))}""")
        side.get_by_label("Kartenquellen",exact=True).tap()
        side.wait_for_timeout(1200);still=side.evaluate("window.renders");side.wait_for_timeout(700)
        assert side.evaluate("window.renders")==still,"Reduced-motion snow kept the GPU active"
        if args.evidence: side.screenshot(path=args.evidence/"fixture-landscape.jpg",quality=84,scale="css")
        assert side.evaluate("cloudDraws.AtlasCloudDeck===1 && cloudDraws.AtlasCloudHigh===1"),side.evaluate("cloudDraws")
        faded=[]
        for _ in range(12):
            before=float(side.locator(".flight").get_attribute("data-distance"))
            side.locator("canvas.viewport").press("-")
            side.wait_for_function("old=>+document.querySelector('.flight').dataset.distance>old*1.1",arg=before)
            faded.append(side.evaluate("cloudDraws.AtlasCloudDeck??0"))
        assert any(0<a<1 for a in faded) and faded[-1]==0 and not side.evaluate("cloudDraws"),faded
        for name,title in [("Weltkugel",None),("Streckentunnel · Tessin","Streckentunnel"),("Vereina · Südportal","Vereinatunnel")]:
            side.locator(".places > summary").tap()
            if name=="Streckentunnel · Tessin":
                assert side.get_by_role("button",name=name,exact=True).count()==0
                assert side.get_by_role("button",name="Vereina · Südportal",exact=True).count()==0
                side.get_by_role("checkbox",name="Ganze Rennstrecke anzeigen").check()
            side.get_by_role("button",name=name,exact=True).tap()
            if title:
                side.locator(f'.locator svg[aria-description="Kameraposition: {title}"]').wait_for()
                assert not side.locator(".atlas-label").filter(has_text="Tunnelportal").count()
                assert side.evaluate("cloudDraws.AtlasCloudHigh===1")
            else:
                side.wait_for_function("+document.querySelector('.flight').dataset.distance>10000")
                assert not side.evaluate("cloudDraws")
        side.get_by_role("button",name="Crew Points").tap()
        side.get_by_role("button",name="Platz 1, Alva").tap()
        side.wait_for_selector('[data-phase="focus"]');assert side.locator(".locator svg").get_attribute("aria-description")=="Kameraposition: Streckentunnel"
        assert "Alva Licht" in side.locator(".rider-status").text_content()
        assert not errors,errors
        landscape.close();ctx.close();b.close()


if __name__=="__main__":main()
