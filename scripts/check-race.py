"""Exercise the running local demo in real Chromium. Requires Python Playwright and Chromium."""

import argparse
import json
import statistics
import time
from pathlib import Path
from playwright.sync_api import sync_playwright


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", type=Path, help="directory for dummy-data screenshots")
    parser.add_argument("--video", type=Path, help="optional WebM recording of the desktop run")
    args = parser.parse_args()
    url = "http://127.0.0.1:5183/?view=race"
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    if args.video:
        args.video.parent.mkdir(exist_ok=True, parents=True)

    def capture(page, name):
        if args.evidence:
            page.screenshot(path=args.evidence / f"{name}.jpg", quality=86)

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chromium", headless=True)
        errors = []

        def watch(page):
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("response", lambda r: errors.append(f"{r.status} {r.url}") if r.status >= 400 else None)
            # Count actual scene renders, not browser animation frames from the ticker or test.
            page.add_init_script("""window.draws = []; const bound = new WeakMap();
              const bind = WebGL2RenderingContext.prototype.bindFramebuffer;
              WebGL2RenderingContext.prototype.bindFramebuffer = function(target, fb) {
                if(target === this.FRAMEBUFFER || target === this.DRAW_FRAMEBUFFER) bound.set(this,fb);
                return bind.call(this,target,fb);
              };
              const clear = WebGL2RenderingContext.prototype.clear;
              WebGL2RenderingContext.prototype.clear = function(...args) {
                if(!bound.get(this) && this.canvas.matches?.('.viewport')) window.draws.push(performance.now());
                return clear.apply(this,args);
              };""")

        record = {"record_video_dir":args.video.parent,"record_video_size":{"width":1280,"height":800}} if args.video else {}
        desktop = browser.new_page(viewport={"width":1280, "height":800},**record)
        watch(desktop)
        roster = desktop.request.get(url.split("?")[0]+"api/members").json()
        names = {r["name"] for r in roster}
        assert names == {"Alva Licht","Miro Moos","Fina Wolke","Lumi See","Nilo Bergwind"}, "Not the isolated fixture API"
        desktop.goto(url, wait_until="networkidle")
        atlas = desktop.locator(".flight")
        desktop.wait_for_selector('[data-phase="orbit"]')
        capture(desktop,"01-orbit")
        phases, stops, regions = [], [], set()
        first = time.monotonic()
        while time.monotonic()-first < 165:
            phase, place, riders = atlas.evaluate("""el=>[el.dataset.phase,el.querySelector('h3')?.textContent,
              [...el.querySelectorAll('.occupants span')].map(n=>n.textContent.split(' · ')[0])]""")
            if not phases or phase != phases[-1]:
                phases.append(phase)
                if phase == "arrival":
                    desktop.wait_for_timeout(600)
                    capture(desktop,"02-clouds")
                if phase == "course" and stops == []:
                    capture(desktop,"03-rapperswil")
                if phase == "rider":
                    stops.append(riders)
                    if len(riders) > 1:
                        capture(desktop,"04-riders")
            if phase == "course":
                regions.add(place)
            if phase == "overview":
                break
            desktop.wait_for_timeout(160)
        assert phases[:3] == ["orbit","arrival","course"] and phases[-2:] == ["pullback","overview"], phases
        assert {n for visit in stops for n in visit} == names and len(stops) == 4 and len(regions) >= 8, (stops,regions)
        capture(desktop,"05-overview")
        times = desktop.evaluate("window.draws.slice(1)")
        intervals = [b-a for a,b in zip(times,times[1:]) if b>a]
        tiles = desktop.evaluate("""performance.getEntriesByType('resource').filter(r=>r.name.includes('/detail/') && r.name.endsWith('webp')).length""")
        desktop.wait_for_timeout(700)
        count = desktop.evaluate("window.draws.length")
        desktop.wait_for_timeout(700)
        assert desktop.evaluate("window.draws.length") == count, "Overview still renders while idle"
        print(json.dumps({"phases":phases,"visits":stops,"namedRegions":len(regions),"renders":len(times),
            "medianFPS":round(1000/statistics.median(intervals),1), "meanFPS":round(1000/statistics.mean(intervals),1),
            "p95FrameMs":round(sorted(intervals)[int(.95*(len(intervals)-1))],1),"detailRequests":tiles,
            "idleRenders":0},ensure_ascii=False),flush=True)

        desktop.get_by_role("button", name="Crew Points").click()
        desktop.get_by_role("button", name="Platz 2, Nilo").click()
        desktop.wait_for_selector('[data-phase="focus"]')
        assert desktop.get_by_role("dialog").count() == 0
        assert desktop.locator(".occupants").inner_text().count("57 Pkt.") == 2
        canvas = desktop.locator(".viewport")
        where = desktop.locator(".coordinates")
        desktop.mouse.move(655,380)
        desktop.mouse.down()
        desktop.mouse.move(736,408,steps=8)
        desktop.mouse.up()
        desktop.wait_for_selector('[data-phase="explore"]')
        pos = where.inner_text()
        canvas.press("ArrowRight")
        desktop.wait_for_function("(old)=>document.querySelector('.coordinates')?.textContent!==old",arg=pos)
        before = desktop.evaluate("window.draws.length")
        desktop.mouse.wheel(0,-230)
        desktop.wait_for_function("(n)=>window.draws.length>n",arg=before)
        canvas.press("Home")
        desktop.wait_for_selector('[data-phase="overview"]')
        desktop.get_by_role("button",name="Rundflug starten").click()
        desktop.wait_for_selector('[data-phase="orbit"]')
        desktop.get_by_role("button",name="Flug überspringen").click()
        desktop.wait_for_selector('[data-phase="overview"]')
        desktop.get_by_role("button",name="5 Mitglieder").click()
        assert desktop.get_by_role("button",name="Profil von Alva Licht").is_visible()
        desktop.get_by_role("button",name="5 Mitglieder").click()
        assert atlas.is_visible()
        video = desktop.video
        desktop.close()
        if video:
            video.save_as(args.video)
            video.delete()

        phone = browser.new_context(**p.devices["Pixel 7"],reduced_motion="reduce")
        mobile = phone.new_page()
        watch(mobile)
        mobile.goto(url,wait_until="networkidle")
        mobile.wait_for_selector('[data-phase="overview"]')
        def km_per_pixel():
            return mobile.locator(".map-scale").evaluate("""el=>parseFloat(el.textContent)*
                (el.textContent.includes('km')?1:.001)/el.querySelector('i').getBoundingClientRect().width""")
        overview_scale=km_per_pixel()
        capture(mobile,"06-mobile")
        assert mobile.evaluate("document.documentElement.scrollWidth===innerWidth")
        mobile.get_by_role("button",name="Vergrössern").tap()
        mobile.wait_for_selector('[data-phase="explore"]')
        assert km_per_pixel() < overview_scale*.8
        mobile.get_by_role("button",name="Ganze Strecke zeigen").tap()
        mobile.wait_for_selector('[data-phase="overview"]')
        # One finger starts on a real kart label; the other starts on the map.
        pair=mobile.evaluate("""()=>{
          for(const pin of document.querySelectorAll('.pin')) {
            const r=pin.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
            if(!document.elementFromPoint(x,y)?.closest('.pin')) continue;
            for(const sign of [-1,1]) {
              const x2=x+sign*(r.width/2+17);
              if(x2>45 && x2<innerWidth-45 && document.elementFromPoint(x2,y)?.matches('canvas')) return [x,x2,y];
            }
          }
        }""")
        assert pair, "No visible kart/canvas touch pair"
        x1,x2,y=pair
        center=(x1+x2)/2
        cdp = phone.new_cdp_session(mobile)
        for kind,factor in [("touchStart",1),("touchMove",1.3),("touchMove",1.8),("touchEnd",0)]:
            cdp.send("Input.dispatchTouchEvent",{"type":kind,"touchPoints":
                [{"x":center+(x-center)*factor,"y":y,"id":i+1} for i,x in enumerate((x1,x2))] if factor else []})
        mobile.wait_for_selector('[data-phase="explore"]')
        mobile.wait_for_function("""initial=>{
          const el=document.querySelector('.map-scale');
          return parseFloat(el.textContent)*(el.textContent.includes('km')?1:.001)/el.querySelector('i').getBoundingClientRect().width<initial*.8;
        }""",arg=overview_scale)
        mobile.get_by_role("button",name="Ganze Strecke zeigen").tap()
        mobile.locator(".pin").first.tap()
        mobile.wait_for_selector('[data-phase="focus"]')
        mobile.get_by_role("button",name="Crew Points").tap()
        assert mobile.locator("dialog[open]").evaluate("d=>d.scrollWidth<=d.clientWidth")
        mobile.get_by_role("button",name="Platz 1, Alva").tap()
        mobile.wait_for_selector('[data-phase="focus"]')
        capture(mobile,"07-mobile-focus")
        # A lost or disabled WebGL context must leave an operable race and standings sheet.
        mobile.locator(".viewport").evaluate("c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
        mobile.get_by_text("3D nicht verfügbar · Illustrierte Rennkarte").wait_for()
        fallback = mobile.get_by_role("button",name="Autozug zeigen")
        fallback.tap()
        mobile.get_by_role("button",name="Crew Points").tap()
        mobile.get_by_role("button",name="Platz 1, Alva").tap()
        assert mobile.locator("canvas:visible").count() == 1
        phone.close()
        browser.close()
        assert not errors, errors
        print("Desktop controls, mobile pinch, roster, reduced motion and context-loss fallback passed.")


if __name__ == "__main__":
    main()
