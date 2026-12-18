"""Verify seasonal route visibility in the running race demo and the built production client."""
import argparse
import base64
import functools
import threading
from datetime import datetime,timezone
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


class StaticClient(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence",type=Path)
    args=parser.parse_args()
    if args.evidence: args.evidence.mkdir(exist_ok=True,parents=True)
    dist=Path(__file__).resolve().parents[1]/"dist"
    if not (dist/"index.html").exists(): parser.error("Run npm run build first")
    demo="http://127.0.0.1:5183"
    with ThreadingHTTPServer(("127.0.0.1",0),functools.partial(StaticClient,directory=str(dist))) as server,sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with pw.chromium.launch(channel="chromium") as browser:
                api=pw.request.new_context()
                fixtures={path:api.get(demo+path).json() for path in ("/api/me","/api/me/groups","/api/members","/api/race/buildings")}
                api.dispose()
                assert {r["name"] for r in fixtures["/api/members"]}=={"Alva Licht","Miro Moos","Fina Wolke","Lumi See","Nilo Bergwind"}
                fixed=datetime(2026,3,16,11,tzinfo=timezone.utc);stamp=int(fixed.timestamp()*1000)
                fixtures.update({"/api/events":[],"/api/push":{"endpoints":[]},
                    "/api/race/weather/forecast":{"version":1,"start":stamp,"issuedAt":stamp,"hours":4,
                        "values":base64.b64encode(bytes([1,0,0,0,0,136])*(122*76*4)).decode()},
                    "/api/race/weather/radar":{"version":1,"rain":{"time":stamp,"step":1000,"west":2600000,"north":1200000,"width":1,"height":1,"values":"AA=="},"hail":None,"hailStatus":"off-season"}})
                def serve_api(r):
                    path=urlsplit(r.request.url).path
                    if path=="/api/events/live":r.fulfill(content_type="text/event-stream",body=": fixture\n\n")
                    else:r.fulfill(json=fixtures[path])
                outlines=[]
                for development,url in [(True,demo),(False,f"http://127.0.0.1:{server.server_port}")]:
                    page=browser.new_page(viewport={"width":960,"height":680},reduced_motion="reduce",service_workers="block")
                    page.clock.set_fixed_time(fixed);page.route("**/api/**",serve_api);errors=[]
                    page.on("pageerror",lambda e:errors.append(str(e)))
                    page.add_init_script("""const draw=CanvasRenderingContext2D.prototype.drawImage;
                      CanvasRenderingContext2D.prototype.drawImage=function(src,...args){
                        if(src instanceof HTMLCanvasElement&&src.width===3200&&src.height===2000&&this.canvas.isConnected)window.plate=src;
                        return draw.call(this,src,...args)};""")
                    page.goto(url+"/?view=race",wait_until="networkidle");page.wait_for_selector('[data-phase="overview"]')
                    assert not page.locator(".locator").inner_text().strip()
                    assert page.locator(".locator :is(summary,button,a),.flight :is(h2,h3,.caption,.coordinates,.timeline)").count()==0
                    assert page.locator(".weather-line").is_visible() and page.get_by_role("button",name="Crew Points").is_visible()
                    sources=page.get_by_label("Kartenquellen",exact=True)
                    sources.click()
                    link=page.get_by_role("link",name="© OpenStreetMap-Mitwirkende");link.wait_for()
                    link.focus();page.keyboard.press("Escape")
                    assert not link.is_visible() and sources.evaluate("e=>e===document.activeElement")
                    path=page.locator('.locator svg path[stroke="#ef9a73"]')
                    limited=path.get_attribute("d");outlines.append(limited)
                    assert path.evaluate("""p=>{const d=p.parentNode.querySelectorAll(':scope > circle'),lead=d[d.length-1],tip=p.getPointAtLength(p.getTotalLength());
                      return Math.hypot(tip.x-lead.cx.baseVal.value,tip.y-lead.cy.baseVal.value)<1}""")
                    if args.evidence and development: page.screenshot(path=args.evidence/"season.jpg",quality=90)
                    page.locator(".places > summary").click()
                    toggle=page.get_by_role("checkbox",name="Ganze Rennstrecke anzeigen")
                    assert page.get_by_role("button",name="Sent · Wendepunkt",exact=True).count()==0
                    if development:
                        assert not toggle.is_checked();toggle.check()
                        page.get_by_role("button",name="Vereina · Südportal").wait_for()
                        assert len(path.get_attribute("d"))>4*len(limited)
                        page.locator(".places > summary").click()
                        if args.evidence: page.screenshot(path=args.evidence/"full-preview.jpg",quality=90)
                        page.locator(".places > summary").click();toggle.uncheck()
                        page.wait_for_function("s=>document.querySelector('.locator svg path[stroke=\"#ef9a73\"]').getAttribute('d')===s",arg=limited)
                    else: assert toggle.count()==0
                    page.locator(".places > summary").click()
                    if not development:
                        # Same open map at the season boundary: scores for the old
                        # year become zero, so all five members share the new leader.
                        page.clock.set_fixed_time(datetime(2027,1,1,10,tzinfo=timezone.utc))
                        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                        page.wait_for_function("document.querySelectorAll('.locator svg > circle').length===1")
                        assert len(path.get_attribute("d"))<len(limited)/4
                        page.evaluate("""window.farthest=0;const f=document.querySelector('.flight');
                          new MutationObserver(()=>{window.farthest=Math.max(window.farthest,Number(f.dataset.progress)||0)})
                            .observe(f,{attributes:true,attributeFilter:['data-progress','data-phase']})""")
                        page.get_by_role("button",name="Rundflug starten").click()
                        page.wait_for_selector('[data-phase="rider"]',timeout=25000)
                        assert page.locator(".rider-status span").count()==5
                        page.wait_for_selector('[data-phase="pullback"]')
                        page.wait_for_selector('[data-phase="overview"]')
                        assert abs(page.evaluate("window.farthest")-1/365)<1e-8
                        page.clock.set_fixed_time(fixed)
                        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                        page.wait_for_function("s=>document.querySelector('.locator svg path[stroke=\"#ef9a73\"]').getAttribute('d')===s",arg=limited)
                    page.locator(".viewport").evaluate("c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
                    page.wait_for_function("!!window.plate")
                    count_road="""()=>{const p=window.plate;if(!p.width||!p.height)return 0;const d=p.getContext('2d').getImageData(0,0,p.width,p.height).data;
                        let n=0;for(let i=0;i<d.length;i+=4)if(d[i]===249&&d[i+1]===174&&d[i+2]===117)n++;return n}"""
                    partial=page.evaluate(count_road);assert partial>0
                    assert page.get_by_role("button",name="Autozug zeigen").count()==0
                    if development:
                        toggle.check();page.get_by_role("button",name="Autozug zeigen").wait_for()
                        page.wait_for_function(f"n=>({count_road})()>3*n",arg=partial)
                        toggle.uncheck();page.wait_for_function(f"n=>({count_road})()===n",arg=partial)
                    else: assert toggle.count()==0
                    page.get_by_role("link",name="3D erneut laden").click()
                    page.wait_for_selector('.flight[data-phase="overview"] canvas.viewport')
                    assert page.locator('.viewport').evaluate("c=>!c.getContext('webgl2').isContextLost()")
                    assert not errors,errors
                    page.close()
                assert outlines[0]==outlines[1],"Production disclosed a different route than the default demo"
        finally:server.shutdown()
    print("Development toggle, exact leader endpoint, illustrated fallback and production-only visibility passed.")


if __name__=="__main__":main()
