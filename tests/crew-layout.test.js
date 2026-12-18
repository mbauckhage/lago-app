import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';

test('crew names and IDs never select a different menu layout or map', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  t.after(() => vite.close());
  globalThis.window = {};
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.matchMedia;
  });
  const { default: Crew } = await vite.ssrLoadModule('/src/components/Crew.vue');
  const groups = [{ id: 'Lago Nostre', name: 'Nord' }, { id: 'other', name: 'Süd' }];
  const render = props => renderToString(createSSRApp({ render: () => h(Crew, props) }));
  const menu = await render({ groups });
  assert.match(menu, /Nord/);
  assert.match(menu, /Süd/);
  assert.equal(menu, await render({ groups: groups.map((group, i) => ({ ...group, id: String(i) })) }));

  for (const [i, group] of groups.entries()) {
    const members = [{ id: i + 1, name: 'Racer' + i, race_points: 6 }];
    const race = await render({ groups, groupId: group.id, members });
    assert.match(race, /class="flight\b/);
    assert.ok(race.includes(members[0].name));
    assert.ok(!race.includes('Racer' + (1 - i)));
  }
});
