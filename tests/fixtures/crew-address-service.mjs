// Only the test API subprocess loads this adapter: never send fixture addresses to public services.
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  const layer = 'ch.swisstopo.amtliches-gebaeudeadressverzeichnis';
  if (url.hostname === 'api3.geo.admin.ch' && url.pathname.endsWith('/SearchServer')) {
    return Response.json({ results: [{ attrs: {
      origin: 'address', featureId: '999999991_0', label: '<b>Testweg 1</b>', lon: 8.5, lat: 47.3,
      links: [{ title: layer, href: `/${layer}/101` }]
    } }] });
  }
  if (url.hostname === 'api3.geo.admin.ch' && url.pathname.includes(`/MapServer/${layer}/`)) {
    const id = Number(url.pathname.split('/').pop());
    return Response.json({ feature: {
      attributes: { adr_egaid: id === 999 ? -1 : id, bdg_egid: 999999991, stn_label: 'Testweg', adr_number: '1' },
      geometry: { x: 8.5, y: 47.3 }
    } });
  }
  if (url.hostname === 'overpass-api.de' && options.method === 'POST') return Response.json({ elements: [] });
  throw new Error('Unexpected request in the crew API test');
};
