"""Exercise the running local demo in real Chromium. Requires Python Playwright and Chromium."""

import argparse
import json
import math
import statistics
import time
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def check_playback_selection(page):
    trigger = page.locator(".playback-rate")
    expect(trigger).to_have_text("1×")
    for speed in ("5×", "1.5×", "3×", "2×", "1×"):
        trigger.click()
        page.get_by_role("group", name="Flugtempo").get_by_role("button", name=speed, exact=True).click()
        expect(trigger).to_have_text(speed)
        expect(trigger).to_have_attribute("aria-expanded", "false")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", type=Path, help="directory for dummy-data screenshots")
    parser.add_argument("--video", type=Path, help="optional WebM recording of the desktop run")
    args = parser.parse_args()
    url = "http://127.0.0.1:5183/?view=race&diagnostics=1"
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    if args.video:
        args.video.parent.mkdir(exist_ok=True, parents=True)

    captures = {}
    def capture(page, name):
        if args.evidence:
            captures[name]=round(page.evaluate("performance.now()")/1000,2)
            page.screenshot(path=args.evidence / f"{name}.jpg", quality=86)

    def summary(times):
        ms=[b-a for a,b in zip(times,times[1:]) if b>a]
        assert len(ms)>20, "Not enough actual renders for a motion measurement"
        return {"renders":len(ms)+1,"meanFPS":round(1000/statistics.mean(ms),1),
                "medianFPS":round(1000/statistics.median(ms),1),"p95FrameMs":round(sorted(ms)[int(.95*(len(ms)-1))],1)}

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chromium", headless=True)
        errors = []

        def watch(page):
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("response", lambda r: errors.append(f"{r.status} {r.url}") if r.status >= 400 else None)
            # Count actual scene renders, not browser animation frames from the ticker or test.
            page.add_init_script("""window.draws = []; window.roadFrames=[];window.cameraTrace=[];const bound = new WeakMap();
              const bind = WebGL2RenderingContext.prototype.bindFramebuffer;
              WebGL2RenderingContext.prototype.bindFramebuffer = function(target, fb) {
                if(target === this.FRAMEBUFFER || target === this.DRAW_FRAMEBUFFER) bound.set(this,fb);
                return bind.call(this,target,fb);
              };
              const clear = WebGL2RenderingContext.prototype.clear;
              WebGL2RenderingContext.prototype.clear = function(...args) {
                if(!bound.get(this) && this.canvas.matches?.('.viewport')) {
                  const now=performance.now(), d=this.canvas.closest('.flight').dataset;
                  window.draws.push(now);
                  if(['course','rider'].includes(d.phase)) window.roadFrames.push(now);
                  if(['course','rider'].includes(d.phase) && (d.progress!==window.lastProgress || d.phase!==window.lastPhase || d.distance!==window.lastRange)) {
                    const riders=[...document.querySelectorAll('.rider-status span')].map(e=>e.textContent.split(' · ')[0]).join('/');
                    window.cameraTrace.push([now,Number(d.heading),Number(d.clearance),d.phase,Number(d.courseKm??0),d.landmark??'',Number(d.distance),Number(d.progress),Number(d.flightDip),riders]);
                    window.lastProgress=d.progress;window.lastPhase=d.phase;window.lastRange=d.distance;
                  }
                }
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
        desktop.locator(".places > summary").click()
        preview=desktop.get_by_role("checkbox",name="Ganze Rennstrecke anzeigen")
        assert not preview.is_checked()
        preview.check();desktop.locator(".places > summary").click()
        capture(desktop,"01-orbit")
        phases, stops, regions, landmarks, sunlight, visible_visits = [], [], set(), set(), set(), set()
        first = time.monotonic()
        phase_started=first
        bend_entry=False
        while time.monotonic()-first < 330:
            phase, place, riders, sight, solar_phase, altitude = atlas.evaluate("""el=>[el.dataset.phase,el.querySelector('.locator svg')?.getAttribute('aria-description')?.replace('Kameraposition: ',''),
              [...el.querySelectorAll('.rider-status span')].map(n=>n.textContent.split(' · ')[0]),el.dataset.landmark,
              Number(el.dataset.solarPhase),Number(el.dataset.sunElevation)]""")
            if not phases: assert solar_phase<.04,(phase,solar_phase)
            if phase=="course" and (altitude>9 or altitude<-12):
                shot="daylight" if altitude>9 else "night"
                if shot not in sunlight:
                    sunlight.add(shot);capture(desktop,"sun-"+shot)
            if not phases or phase != phases[-1]:
                phase_started=time.monotonic()
                phases.append(phase)
                if phase == "arrival":
                    desktop.wait_for_timeout(600)
                    capture(desktop,"02-clouds")
                if phase == "course" and stops == []:
                    capture(desktop,"03-rapperswil")
                if phase == "rider":
                    stops.append(riders)
            if phase=="rider" and riders and desktop.locator(".pin:visible").filter(has_text=riders[0].split()[0]).count():
                visible_visits.update(riders)
                if len(riders)>1 and "04-riders" not in captures and time.monotonic()-phase_started>3:
                    capture(desktop,"04-riders")
            if phase=="course" and place=="Sent" and not bend_entry:
                bend_entry=True;capture(desktop,"05a-sent-entry")
                desktop.wait_for_timeout(1250);capture(desktop,"05b-sent-turn")
            if phase == "course":
                regions.add(place)
                if sight:
                    if sight=="Bundeshaus" and sight not in landmarks: capture(desktop,"03a-landmark")
                    landmarks.add(sight)
            if phase == "overview":
                assert solar_phase==0 and sunlight=={"daylight","night"},(solar_phase,sunlight)
                assert atlas.get_attribute("data-solar-time")==desktop.evaluate("""new Intl.DateTimeFormat('en-GB',{
                  timeZone:'Europe/Zurich',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(Date.now())""")
                break
            desktop.wait_for_timeout(160)
        assert phases[:3] == ["orbit","arrival","course"] and phases[-2:] == ["pullback","overview"], phases
        assert {n for visit in stops for n in visit} == visible_visits == names and len(stops) == 4 and len(regions) >= 8 and bend_entry, (stops,regions,visible_visits)
        capture(desktop,"05-overview")
        assert "04-riders" in captures or not args.evidence, "No visible low pass over the tied riders"
        road=desktop.evaluate("window.roadFrames")
        running=[0]
        for a,b in zip(road,road[1:]):
            if b-a<1000: running.append(running[-1]+b-a)
        metrics={"roadFlight":summary(running),"visits":stops,"namedRegions":len(regions),"landmarkPasses":sorted(landmarks)}
        trace=desktop.evaluate("window.cameraTrace")
        metrics["minimumFlightClearanceKm"]=round(min(row[2] for row in trace),3)
        metrics["minimumCruiseClearanceKm"]=round(min(row[2] for row in trace if row[8]<.001),3)
        # The HUD samples the real camera, independently of the timeline's claimed heading.
        turns=[abs((b[1]-a[1]+180)%360-180) for a,b in zip(trace,trace[1:])]
        steps=[s for s,a,b in zip(turns,trace,trace[1:]) if b[0]-a[0]<170]
        metrics["maxHeadingStepUnder170Ms"]=round(max(steps),2)
        metrics["totalHeadingChangeDegrees"]=round(sum(turns))
        ordinary,scenic,passing=[],[],[]
        # Measure actual distance advance in steady wall-time windows, including
        # the low passes. A hovering close-up must fail this check.
        j=0
        for i,b in enumerate(trace):
            while j+1<i and b[0]-trace[j+1][0]>900: j+=1
            a=trace[j];ms=b[0]-a[0]
            if not 900<=ms<1200: continue
            speed=(b[4]-a[4])*1000/ms
            assert speed>.30, f"Camera stopped during the tour: {speed} km/s"
            if all(row[3]=='rider' for row in trace[j:i+1]):
                passing.append(speed)
            elif all(row[3]=='course' and row[5]==b[5] and row[8]<.01 for row in trace[j:i+1]):
                (scenic if b[5] else ordinary).append(speed)
        assert ordinary and scenic and len(landmarks)>=3
        metrics["openStretchP90MapKmPerSecond"]=round(statistics.quantiles(ordinary,n=10)[-1],2)
        metrics["landmarkMapKmPerSecond"]=round(statistics.median(scenic),2)
        lowest,advance={},{}
        for row in trace:
            if row[3]=='rider':
                lowest[row[9]]=min(lowest.get(row[9],math.inf),row[2])
                lo,hi=advance.get(row[9],(row[4],row[4]));advance[row[9]]=(min(lo,row[4]),max(hi,row[4]))
        metrics["minimumPassClearancesKm"]=[round(d,2) for d in lowest.values()]
        metrics["slowestMemberMapKmPerSecond"]=round(min(passing),2)
        metrics["distanceMovedDuringMemberPassesKm"]=[round(hi-lo,2) for lo,hi in advance.values()]
        assert 10<metrics["openStretchP90MapKmPerSecond"]<11.3 and min(scenic)<4.85 and statistics.median(scenic)<statistics.median(ordinary),metrics
        assert len(lowest)==len(stops) and min(lowest.values())<1.8 and max(lowest.values())<5,metrics
        assert .30<min(passing)<.8 and all(hi-lo>2 for lo,hi in advance.values()),metrics
        assert metrics["minimumFlightClearanceKm"]>=.249 and metrics["minimumCruiseClearanceKm"]>3,metrics
        # A track-following camera turns with the circuit; bound the rotation
        # of each moving shot rather than limiting the entire lap's bearing change.
        assert max(steps)<5,metrics
        resources=desktop.evaluate("performance.getEntriesByType('resource').map(e=>e.name)")
        assert not any(any(old in r for old in ['blue-marble','swissimage','swiss-surface','rapperswil.webp']) for r in resources)
        assert not [r for r in resources if r.startswith('http') and not r.startswith('http://127.0.0.1:5183/')], "Tour made an external tile request"
        desktop.wait_for_timeout(700)
        count = desktop.evaluate("window.draws.length")
        desktop.wait_for_timeout(700)
        assert desktop.evaluate("window.draws.length") == count, "Overview still renders while idle"
        metrics["idleRenders"]=0
        print(json.dumps(metrics,ensure_ascii=False),flush=True)

        desktop.get_by_role("button", name="Crew Points").click()
        desktop.get_by_role("button", name="Platz 2, Nilo").click()
        desktop.wait_for_selector('[data-phase="focus"]')
        assert desktop.get_by_role("dialog").count() == 0
        assert desktop.locator(".rider-status").text_content().count("57 Pkt.") == 2
        canvas = desktop.locator(".viewport")
        where = desktop.locator(".locator svg > g")
        desktop.mouse.move(655,380)
        desktop.mouse.down()
        desktop.mouse.move(736,408,steps=8)
        desktop.mouse.up()
        desktop.wait_for_selector('[data-phase="explore"]')
        pos = where.get_attribute("transform")
        canvas.press("ArrowRight")
        desktop.wait_for_function("(old)=>document.querySelector('.locator svg > g')?.getAttribute('transform')!==old",arg=pos)
        before = desktop.evaluate("window.draws.length")
        desktop.mouse.wheel(0,-230)
        desktop.wait_for_function("(n)=>window.draws.length>n",arg=before)
        canvas.press("Home")
        desktop.wait_for_selector('[data-phase="overview"]')
        desktop.get_by_role("button",name="Rundflug starten").click()
        desktop.wait_for_selector('[data-phase="orbit"]')
        check_playback_selection(desktop)
        desktop.get_by_role("button",name="Ganze Strecke zeigen").click()
        desktop.wait_for_selector('[data-phase="overview"]')
        def place(label):
            desktop.locator(".places > summary").click()
            desktop.get_by_role("button",name=label,exact=True).click()
        place("Wendekurve abfliegen")
        desktop.wait_for_selector('[data-phase="course"]')
        desktop.wait_for_timeout(1150)
        agl=atlas.get_attribute("data-clearance")
        desktop.mouse.move(586,398);desktop.mouse.down()
        desktop.wait_for_selector('[data-phase="explore"]')
        # Picking a surface pivot may change range, but must not lift or lower the eye.
        assert abs(float(atlas.get_attribute("data-clearance"))-float(agl))<.32
        desktop.mouse.move(597,400,steps=4);desktop.mouse.up()
        place("Rheintal · Vaduz")
        desktop.wait_for_selector('[data-country="Liechtenstein"]')
        capture(desktop,"08-rhine-border")
        desktop.keyboard.down("Shift")
        desktop.mouse.move(430,400);desktop.mouse.down();desktop.mouse.move(840,400,steps=20);desktop.mouse.up()
        desktop.keyboard.up("Shift")
        desktop.wait_for_function("document.querySelector('.flight').dataset.country!=='Liechtenstein'")
        place("Innsbruck · Österreich")
        desktop.wait_for_selector('[data-country="Österreich"]')
        assert abs(where.evaluate("g=>g.transform.baseVal.getItem(0).matrix.e")-(80+(11.4-5.95)*310))<.1, "Clamped to the old Swiss bounds"
        capture(desktop,"09-austria")
        place("Rapperswil · Start / Ziel")
        desktop.wait_for_timeout(400)
        # Drive continuous wheel input through the real gesture surface, from town to
        # closest zoom and back through several close ranges; measure only actual GL frames.
        times=desktop.evaluate("""async()=>{
          const el=document.querySelector('.viewport'), start=performance.now(), i=window.draws.length;
          let previous=4;
          await new Promise(resolve=>{function tick(now){
            const s=(now-start)/1000;
            const d=s<2.1 ? 4*Math.pow(.09/4,Math.min(1,s/2.1)) : .09*Math.exp(.77*(1-Math.cos((s-2.1)*3)));
            el.dispatchEvent(new WheelEvent('wheel',{deltaY:Math.log(d/previous)/.0019,bubbles:true,cancelable:true}));
            previous=d;if(s<5.4) requestAnimationFrame(tick);else resolve();
          }requestAnimationFrame(tick)});
          return window.draws.slice(i);
        }""")
        metrics["movingCloseZoom"]=summary(times)
        desktop.mouse.move(640,395)
        for _ in range(10): desktop.mouse.wheel(0,-270)
        desktop.wait_for_function("Number(document.querySelector('.flight').dataset.distance)<.096")
        desktop.wait_for_timeout(600)
        capture(desktop,"10-closest")
        metrics["closestRangeKm"]=round(float(atlas.get_attribute("data-distance")),3)
        assert math.isfinite(float(atlas.get_attribute("data-clearance")))
        place("Fuji · Japan")
        desktop.wait_for_selector('[data-country="Japan"]')
        desktop.wait_for_timeout(2000)
        capture(desktop,"11-world")
        desktop.get_by_role("button",name="Ganze Strecke zeigen").click()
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
        def camera_range():
            return float(mobile.locator(".flight").get_attribute("data-distance"))
        overview_range=camera_range()
        capture(mobile,"06-mobile")
        assert mobile.evaluate("document.documentElement.scrollWidth===innerWidth")
        mobile.get_by_role("button",name="Vergrössern").tap()
        mobile.wait_for_selector('[data-phase="explore"]')
        assert camera_range() < overview_range*.8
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
        mobile.wait_for_function("initial=>Number(document.querySelector('.flight').dataset.distance)<initial*.8",arg=overview_range)
        # Chromium can deliver touchend without a compatibility click directly
        # after a map pinch. Exercise that sequence even on a fast test machine.
        mobile.locator(".places > summary").evaluate("el=>el.addEventListener('touchend',e=>e.preventDefault(),{once:true,passive:false})")
        mobile.locator(".places > summary").tap()
        mobile.get_by_role("button",name="Rapperswil · Start / Ziel",exact=True).tap()
        mobile.wait_for_timeout(250)
        start_index=mobile.evaluate("window.draws.length")
        for start_gap,end_gap in [(24,94),(24,94),(82,31)]:
            for step in range(29):
                gap=start_gap+(end_gap-start_gap)*step/28
                cdp.send("Input.dispatchTouchEvent",{"type":"touchMove" if step else "touchStart","touchPoints":[
                    {"x":200-gap+step*.12,"y":398,"id":1},{"x":200+gap+step*.12,"y":398,"id":2}]})
                mobile.wait_for_timeout(14)
            cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        metrics["emulatedPhonePinch"]=summary(mobile.evaluate("(i)=>window.draws.slice(i)",start_index))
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
        mobile.get_by_role("checkbox",name="Ganze Rennstrecke anzeigen").check()
        fallback = mobile.get_by_role("button",name="Autozug zeigen")
        fallback.tap()
        mobile.get_by_role("button",name="Crew Points").tap()
        mobile.get_by_role("button",name="Platz 1, Alva").tap()
        assert mobile.locator("canvas:visible").count() == 1
        phone.close()
        browser.close()
        assert not errors, errors
        if args.evidence:
            (args.evidence/"measurements.json").write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding="utf-8")
            (args.evidence/"captures.json").write_text(json.dumps(captures,indent=2),encoding="utf-8")
        print(json.dumps(metrics,ensure_ascii=False),flush=True)
        print("Bend handoff, international pan, moving zoom, desktop controls, pinch, reduced motion and 2D fallback passed.")


if __name__ == "__main__":
    main()
