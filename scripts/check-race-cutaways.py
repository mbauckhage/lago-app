"""Check local underground compositing in the running, fictitious race demo."""
import argparse
import io
import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright


URL = "http://127.0.0.1:5183/?view=race"
# Compare the same camera and terrain with the real GPU composite on, off and
# fully opaque. Only this test browser can override that one draw.
PROBE = """const gl=WebGL2RenderingContext.prototype,programs=new WeakSet(),active=new WeakMap();
window.cut={opacity:null,draws:0,rect:null,frames:[]};
const link=gl.linkProgram,use=gl.useProgram,draw=gl.drawElements,clear=gl.clear;
gl.linkProgram=function(p){link.call(this,p);
  if(this.getAttachedShaders(p).some(s=>this.getShaderSource(s).includes('#define SHADER_NAME AtlasTunnelCutaway')))programs.add(p)};
gl.useProgram=function(p){active.set(this,p);use.call(this,p)};
gl.drawElements=function(){const p=active.get(this);
  if(!programs.has(p))return draw.apply(this,arguments);
  cut.draws++;cut.rect=Array.from(this.getUniform(p,this.getUniformLocation(p,'rect')));
  const u=this.getUniformLocation(p,'strength'),v=this.getUniform(p,u);
  if(cut.opacity===null)return draw.apply(this,arguments);
  this.uniform1f(u,cut.opacity);draw.apply(this,arguments);this.uniform1f(u,v)};
gl.clear=function(){if(this.canvas.matches?.('.viewport')&&!this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)){
  cut.rect=null;cut.frames.push(performance.now())}return clear.apply(this,arguments)};"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--flight", action="store_true", help="Also watch the unaccelerated moving passes over both underground positions")
    args = parser.parse_args()
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw, pw.chromium.launch(channel="chromium") as browser:
        for phone in [False, True]:
            device = pw.devices["Pixel 7"] if phone else {"viewport": {"width": 1080, "height": 720}}
            context = browser.new_context(**device, reduced_motion="reduce", service_workers="block")
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if "Shader Error" in m.text else None)
            page.add_init_script(PROBE)
            page.clock.set_fixed_time(datetime(2026, 10, 28, 11, tzinfo=timezone.utc))
            # Keep cartography and lights still for pixel-exact comparisons, with
            # no dependency on network conditions or which year the demo runs.
            def members(r):
                rows = r.fetch().json()
                for row in rows:
                    row["race_year"] = 2026
                r.fulfill(json=rows)
            page.route(re.compile(r"/api/members(?:\?|$)"), members)
            page.route("**/api/race/weather/*", lambda r: r.fulfill(status=503, json={"message": "offline"}))
            page.route("https://**/*", lambda r: r.abort())
            page.goto(URL, wait_until="networkidle")
            page.wait_for_selector("[data-phase=overview]")
            assert page.evaluate("cut.draws===0")
            canvas = page.locator("canvas.viewport")

            def focus(who):
                page.get_by_role("button", name="Crew Points").click()
                page.get_by_role("button", name=who).click()
                page.wait_for_selector("[data-phase=focus]")

            def image(opacity):
                count = page.evaluate("cut.draws")
                page.evaluate("a=>{cut.opacity=a;document.dispatchEvent(new Event('visibilitychange'))}", opacity)
                page.wait_for_function("i=>cut.draws>i", arg=count)
                return np.asarray(Image.open(io.BytesIO(canvas.screenshot(scale="css"))).convert("RGB"), dtype=float)

            for name, kind in [("Platz 1, Alva", "Vereinatunnel"), ("Platz 2, Nilo", "Streckentunnel")]:
                focus(name)
                page.get_by_role("button", name=f"im {kind}").first.wait_for()
                assert page.locator(".locator svg").get_attribute("aria-description") == f"Kameraposition: {kind}"
                assert page.locator(".rider-status span").count() == (1 if kind == "Vereinatunnel" else 2)
                page.wait_for_timeout(650)
                terrain, solid, actual = image(0), image(1), image(None)
                h, w, _ = actual.shape
                y, x = np.where(np.max(np.abs(actual-terrain), axis=2)>3)
                l, b, r, t = page.evaluate("cut.rect")
                assert 100 < len(x) < w*h*.27 and x.min() >= (1+l)*w/2-2 and x.max() <= (1+r)*w/2+2
                assert y.min() >= (1-t)*h/2-2 and y.max() <= (1-b)*h/2+2
                signal = np.abs(solid-terrain)>20
                ratio = np.median((actual-terrain)[signal]/(solid-terrain)[signal])
                assert .80 < ratio < .91, f"not translucent: {ratio}"
                print(f"{kind}, {'phone' if phone else 'desktop'}: {len(x)/(w*h):.2%} of viewport changed; blend {ratio:.2f}", flush=True)
                if args.evidence:
                    page.screenshot(path=args.evidence/f"{'phone' if phone else 'desktop'}-{kind}.png", scale="css")
            if phone:
                # Exercise the first gesture out of rider focus and repeated zoom
                # while the underground layer and transparent terrain are visible.
                cdp = context.new_cdp_session(page)
                start = page.evaluate("[cut.draws,cut.frames.length]")
                for a, b in [(32,66),(64,32)]*2:
                    for i in range(24):
                        gap = a+(b-a)*i/23
                        cdp.send("Input.dispatchTouchEvent", {"type":"touchMove" if i else "touchStart",
                            "touchPoints":[{"x":195-gap,"y":400,"id":1},{"x":195+gap,"y":400,"id":2}]})
                        page.wait_for_timeout(16)
                    cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
                times = page.evaluate("i=>cut.frames.slice(i)",start[1])
                assert len(times)>20 and page.evaluate("cut.draws")-start[0]>20
                print(f"Phone pinch: {1000*(len(times)-1)/(times[-1]-times[0]):.1f} actual renders/s", flush=True)
            # Advance the actual season on this open page (no recreated scene):
            # through the shuttle exit, back inside the bore, then the year reset.
            focus("Platz 1, Alva")
            for date, buried in [((2026,11,2),False),((2026,10,27),True),((2027,1,1),False)]:
                page.clock.set_fixed_time(datetime(*date,11,tzinfo=timezone.utc))
                page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                page.wait_for_function("on=>(cut.rect!==null)===on",arg=buried)
            if args.flight:
                page.clock.set_fixed_time(datetime(2026,10,28,11,tzinfo=timezone.utc))
                page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                page.get_by_role("button",name="Rundflug starten").click()
                for who in ["Lumi See","Alva Licht"]:
                    page.wait_for_function("""who=>document.querySelector('[data-phase=rider] .rider-status')?.textContent.includes(who)
                        && +document.querySelector('.flight').dataset.flightDip>.97 && cut.rect!==null
                        && [...document.querySelectorAll('.pin')].some(p=>p.textContent.includes(who.split(' ')[0])&&getComputedStyle(p).visibility==='visible')""",arg=who,timeout=240000)
                    start=float(page.locator(".flight").get_attribute("data-course-km"))
                    page.wait_for_timeout(700)
                    assert float(page.locator(".flight").get_attribute("data-clearance"))>=.249
                    assert float(page.locator(".flight").get_attribute("data-course-km"))>start+.05, "Underground pass stopped"
                    assert page.locator(".pin:visible").filter(has_text=who.split()[0]).count()
                    assert not page.locator(".atlas-label").filter(has_text="Tunnelportal").count()
                    if args.evidence:
                        page.screenshot(path=args.evidence/f"flight-{'phone' if phone else 'desktop'}-{who.split()[0]}.png",scale="css")
                page.wait_for_selector("[data-phase=overview]",timeout=30000)
                assert page.evaluate("cut.rect===null")
            assert not errors, errors
            context.close()


if __name__ == "__main__":
    main()
