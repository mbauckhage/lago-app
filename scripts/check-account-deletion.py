"""Exercise account deletion on desktop/mobile against a mocked API."""
import json
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

def check(browser, approved, owner=False, mobile=False):
    context = browser.new_context(
        viewport={"width": 390, "height": 844} if mobile else {"width": 1280, "height": 800},
        reduced_motion="reduce", service_workers="block"
    )
    context.add_init_script("""
      delete window.PushManager;
      window.EventSource = class { addEventListener() {} close() {} };
      localStorage.setItem('lago.whats-new:17', '9999');
    """)
    user = dict(id=17, name="Alex", approved=approved, admin=owner, owner=owner, photo="",
                crewEnabled=False, email_updates=False, push_updates=False, calendar_prompt_seen=True,
                calendar_token="fixture", onboarding_stage="complete")
    deletes = []
    def api(route):
        req = route.request
        path = urlparse(req.url).path
        status = 200
        if path == '/api/me' and req.method == 'DELETE':
            deletes.append(req.post_data_json)
            assert deletes[-1]['accountId'] == 17
            if deletes[-1]['password'] != 'correct-password':
                status, data = 400, {"message": "Das Passwort ist falsch."}
            else:
                route.fulfill(status=204)
                return
        elif path == '/api/me':
            data = user
        elif path.endswith('/points'):
            data = {"attendance": 0, "hosting": 0}
        else:
            data = []
        route.fulfill(status=status, content_type="application/json", body=json.dumps(data))
    context.route("**/api/**", api)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto("http://127.0.0.1:5187", wait_until="networkidle")
    if approved:
        page.get_by_role('button', name='Profil', exact=True).click()
        page.get_by_role('button', name='Einstellungen').click()
    button = page.get_by_role('button', name='Konto löschen', exact=True)
    if owner:
        expect(button).to_have_count(0)
    else:
        button.click()
        sheet = page.get_by_role('dialog', name='Konto endgültig löschen?')
        expect(sheet).to_be_visible()
        field = sheet.get_by_label('Aktuelles Passwort')
        field.fill('do-not-delete')
        sheet.get_by_role('button', name='Abbrechen').click()
        expect(sheet).not_to_be_visible()
        assert not deletes
        button.click()
        expect(field).to_have_value('')
        field.fill('wrong-password')
        sheet.get_by_role('button', name='Konto endgültig löschen', exact=True).click()
        expect(sheet.get_by_role('alert')).to_have_text('Das Passwort ist falsch.')
        field.fill('correct-password')
        sheet.get_by_role('button', name='Konto endgültig löschen', exact=True).click()
        expect(page.get_by_text('Dein Konto wurde gelöscht.', exact=False)).to_be_visible()
        expect(page.get_by_role('button', name='Anmelden', exact=True)).to_be_visible()
        assert len(deletes) == 2
    assert not errors, errors
    context.close()

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    try:
        check(browser, True)
        check(browser, True, mobile=True)
        check(browser, False, mobile=True)
        check(browser, True, owner=True)
        print("Account deletion UI passed on desktop and mobile, including pending accounts and owner protection.")
    finally:
        browser.close()
