"""Check the unified chat badge on desktop and mobile with an isolated API."""
import json
import os
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

ACTIVITY = 'ab3be7e6-3a2c-4bd2-94bd-a78d333fe000'

def check(browser, viewport):
    user = {
        'id': 17, 'name': 'Alex', 'approved': True, 'admin': False, 'photo': '',
        'crewEnabled': False, 'push_updates': False, 'email_updates': True,
        'calendar_prompt_seen': True, 'onboarding_stage': 'complete'
    }
    def event(id, title, time):
        return dict(id=id, title=title, mine=True, finished=True, cancelled=False, date='2027-01-01',
                    time='18:00', startsAt=0, finishesAt=1, guests=[], host='Alex', host_id=17,
                    unread=0, unread_reactions=0,
                    latest_message={'id': id, 'sender': 'Alex', 'sender_id': 17, 'body': 'Bis dann!',
                                    'sent_at': time})

    old_chat = event(1, 'Skiweekend', '2027-01-01T08:00:00Z')
    old_chat.update(unread_reactions=1, latest_reaction={
        'sender': 'Nina', 'sender_id': 2, 'emoji': '❤️', 'reacted_at': '2027-01-02T12:00:00Z'
    })
    recent_chat = event(2, 'Abendessen', '2027-01-02T11:00:00Z')
    recent_chat['unread'] = 2
    quiet_chat = event(3, 'Wanderung', '2027-01-01T07:00:00Z')
    events = [recent_chat, quiet_chat, old_chat]
    acknowledged = []
    context = browser.new_context(viewport=viewport, reduced_motion='reduce', service_workers='block')
    context.add_init_script("""
      localStorage.setItem('lago.whats-new:17', '100');
      delete window.PushManager;
      navigator.setAppBadge = async value => { window.badgeValue = value; };
      navigator.clearAppBadge = async () => { window.badgeValue = 0; };
      window.EventSource = class {
        constructor() { window.feedSource = this; }
        addEventListener() {}
        close() {}
      };
    """)
    def api(route):
        path = urlparse(route.request.url).path
        if path == '/api/me':
            result = user
        elif path == '/api/events':
            result = events
        elif path == '/api/events/1/chat':
            result = {'messages': [{'id': 1, 'sender_id': 17, 'name': 'Alex', 'body': 'Bis dann!',
                'sent_at': '2027-01-01T08:00:00Z', 'reactions': []}], 'more': False,
                'reactionIds': [ACTIVITY] if old_chat['unread_reactions'] else []}
        elif path == '/api/events/1/chat/reactions/read':
            assert route.request.post_data_json == {'ids': [ACTIVITY]}
            acknowledged.append(ACTIVITY)
            old_chat['unread_reactions'] = 0
            result = {'ok': True}
        else:
            result = []
        route.fulfill(status=200, content_type='application/json', body=json.dumps(result))

    context.route('**/api/**', api)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto('http://127.0.0.1:5187', wait_until='networkidle')
    page.get_by_role('button', name='Chat', exact=False).last.click()
    ski = page.get_by_role('button', name='Skiweekend', exact=False)
    dinner = page.get_by_role('button', name='Abendessen', exact=False)
    quiet = page.get_by_role('button', name='Wanderung', exact=False)
    expect(ski).to_contain_text('Nina reagierte mit ❤️')
    expect(ski).to_contain_text('1 neue Chat-Aktivität')
    expect(dinner).to_contain_text('2 neue Chat-Aktivitäten')
    expect(ski.get_by_text('Skiweekend', exact=True)).to_have_css('font-weight', '700')
    expect(quiet.get_by_text('Wanderung', exact=True)).to_have_css('font-weight', '400')
    assert ski.bounding_box()['y'] < dinner.bounding_box()['y']
    assert page.evaluate('window.badgeValue') == 3
    with page.expect_response(lambda response: response.url.endswith('/chat/reactions/read')) as read:
        ski.click()
    assert read.value.ok
    expect(page.get_by_role('heading', name='Skiweekend')).to_be_visible()
    page.wait_for_function('window.feedSource && window.feedSource.onmessage')
    # Simulate the server notification emitted after the persisted acknowledgement.
    assert acknowledged == [ACTIVITY], acknowledged
    page.evaluate('window.feedSource.onmessage()')
    page.wait_for_function('window.badgeValue === 2')
    page.get_by_role('button', name='Alle Chats').click()
    expect(ski.get_by_text('Skiweekend', exact=True)).to_have_css('font-weight', '400')
    expect(ski).not_to_contain_text('neue Chat-Aktivität')
    assert not errors, errors
    context.close()

with sync_playwright() as playwright:
    executable = os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
    browser = playwright.chromium.launch(headless=True, **({'executable_path': executable} if executable else {}))
    try:
        check(browser, {'width': 1280, 'height': 800})
        check(browser, {'width': 390, 'height': 844})
        print('Unified chat activity checks passed on desktop and mobile.')
    finally:
        browser.close()
