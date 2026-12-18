"""Exercise onboarding with an isolated, mocked API on a running Vite server."""
import json
import base64
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


def account(crew=False, approved=True):
    return {
        "id": 17, "name": "Alex", "approved": approved, "admin": False, "photo": "",
        "crewEnabled": crew, "birthday": None, "nicknames": [], "email_updates": True,
        "push_updates": False, "calendar_prompt_seen": False, "calendar_token": "fixture",
        "onboarding_stage": "profile",
    }


def check(browser, crew, viewport, admin_link=False):
    user = account(crew)
    user["admin"] = admin_link
    failures = {"profile": True, "complete": True}
    requests = []
    context = browser.new_context(viewport=viewport, reduced_motion="reduce", service_workers="block")
    context.add_init_script("""
      delete window.PushManager;
      window.EventSource = class { addEventListener() {} close() {} };
    """)

    def api(route):
        request = route.request
        path = urlparse(request.url).path
        body = request.post_data_json if request.post_data else {}
        requests.append((request.method, path))
        status = 200
        if path == "/api/me" and request.method == "PATCH":
            if failures["profile"]:
                failures["profile"] = False
                status, result = 400, {"message": "Profil konnte nicht gespeichert werden."}
            else:
                user.update(body)
                result = user
        elif path == "/api/me":
            result = user
        elif path == "/api/me/onboarding":
            stage = body["stage"]
            if stage == "complete" and failures["complete"]:
                failures["complete"] = False
                status, result = 500, {"message": "Einführung konnte nicht gespeichert werden."}
            else:
                user["onboarding_stage"] = stage
                result = {"onboarding_stage": stage}
        elif path == "/api/me/home":
            result = {"address": None}
        elif path.endswith("/points"):
            result = {"attendance": 0, "hosting": 0}
        elif path == "/api/me/calendar/prompt":
            raise AssertionError("Tour must not consume the calendar prompt")
        else:
            result = []
        route.fulfill(status=status, content_type="application/json", body=json.dumps(result))

    context.route("**/api/**", api)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://127.0.0.1:5187" + ("?view=members" if admin_link else ""), wait_until="networkidle")
    dialog = page.get_by_role("dialog", name="Richte dein Profil ein")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_text("Was ist neu?")).to_have_count(0)
    dialog.get_by_label("Anzeigename").fill("Alex Neu")
    if crew:
        dialog.get_by_label("Geburtstag (optional)").fill("1990-05-04")
        dialog.get_by_label("Spitznamen (optional)").fill("Lex")
    dialog.get_by_role("button", name="Weiter zur Einführung").click()
    expect(dialog.get_by_role("alert")).to_have_text("Profil konnte nicht gespeichert werden.")
    assert user["onboarding_stage"] == "profile"
    if not crew:
        image = page.evaluate("""() => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 8;
          canvas.getContext('2d').fillRect(0, 0, 8, 8);
          return canvas.toDataURL('image/png').split(',')[1];
        }""")
        dialog.locator('input[type="file"]').set_input_files({
            "name": "photo.png", "mimeType": "image/png", "buffer": base64.b64decode(image),
        })
        expect(dialog.get_by_role("button", name="Foto entfernen")).to_be_visible()
        assert user["photo"].startswith("data:image/")
    dialog.get_by_role("button", name="Weiter zur Einführung").click()
    tour = page.get_by_role("dialog", name="Deine Übersicht")
    expect(tour).to_be_visible()
    assert user["name"] == "Alex Neu" and user["onboarding_stage"] == "tour"
    if crew:
        assert user["birthday"] == "1990-05-04" and user["nicknames"] == ["Lex"]
    if not admin_link:
        page.reload(wait_until="networkidle")
        tour = page.get_by_role("dialog", name="Deine Übersicht")
        expect(tour).to_be_visible()
    for title in ["Im Gespräch bleiben", "Alles im Kalender"] + (["Deine Crew"] if crew else []) + ["Dein Profil"]:
        tour.get_by_role("button", name="Weiter").click()
        tour = page.get_by_role("dialog", name=title)
        expect(tour).to_be_visible()
    tour.get_by_role("button", name="Zurück").click()
    tour = page.get_by_role("dialog", name="Deine Crew" if crew else "Alles im Kalender")
    expect(tour).to_be_visible()
    if crew:
        tour.get_by_role("button", name="Weiter").click()
        tour = page.get_by_role("dialog", name="Dein Profil")
    finish = "Los geht’s" if crew else "Überspringen"
    tour.get_by_role("button", name=finish).click()
    expect(tour.get_by_role("alert")).to_have_text("Einführung konnte nicht gespeichert werden.")
    assert user["onboarding_stage"] == "tour"
    tour.get_by_role("button", name=finish).click()
    expect(tour).to_have_count(0)
    assert user["onboarding_stage"] == "complete"
    if admin_link:
        expect(page.get_by_role("heading", name="Mitglieder verwalten")).to_be_visible()
    page.reload(wait_until="networkidle")
    expect(page.get_by_role("dialog", name="Richte dein Profil ein")).to_have_count(0)
    expect(page.get_by_role("dialog", name="Deine Übersicht")).to_have_count(0)
    assert not errors, errors
    context.close()


def check_pending(browser):
    user = account(approved=False)
    context = browser.new_context(reduced_motion="reduce", service_workers="block")
    context.route("**/api/**", lambda route: route.fulfill(
        status=200, content_type="application/json", body=json.dumps(user if urlparse(route.request.url).path == "/api/me" else [])))
    page = context.new_page()
    page.goto("http://127.0.0.1:5187", wait_until="networkidle")
    expect(page.get_by_role("heading", name="Freigabe ausstehend")).to_be_visible()
    expect(page.get_by_role("dialog", name="Richte dein Profil ein")).to_have_count(0)
    context.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    try:
        check(browser, False, {"width": 1280, "height": 800})
        check(browser, True, {"width": 390, "height": 844})
        check(browser, False, {"width": 1280, "height": 800}, admin_link=True)
        check_pending(browser)
        print("Onboarding checks passed on desktop and mobile.")
    finally:
        browser.close()
