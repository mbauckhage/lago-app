import * as T from 'three';

// Ordinary geography, separate from the season's coloured race ribbon.
// The abutments are mapped; the deck, parapets, piers and banks are illustrative.
export function seedamm(crossing,network) {
  const {spans,last}=crossing,first=spans[0][0],pos=[],rgb=[],ink=new T.Color();
  function quad(a,b,c,d,colour) {
    ink.set(colour);
    for(const v of [a,b,c,a,c,d]) {pos.push(...v);rgb.push(ink.r,ink.g,ink.b);}
  }
  function at(i,side,dy=0) {
    const [x,z]=network.points[i],a=network.points[Math.max(0,i-1)],b=network.points[i+1];
    const dx=b[0]-a[0],dz=b[1]-a[1],f=side/Math.hypot(dx,dz);
    return [x-dz*f,network.deckAt(i)+dy,z+dx*f];
  }
  for(let i=first;i<last;i++) {
    const j=i+1,span=spans.find(([a,b])=>i>=a&&i<b);
    quad(at(i,-.0055),at(j,-.0055),at(j,.0055),at(i,.0055),'#63696a');
    for(const s of [-1,1]) {
      const edge=s*.0055;
      if(span) {
        quad(at(i,edge,-.0012),at(j,edge,-.0012),at(j,edge,.00085),at(i,edge,.00085),'#a6a99b');
        quad(at(i,edge,.00085),at(j,edge,.00085),at(j,s*.005,.00085),at(i,s*.005,.00085),'#d0cebb');
      } else {
        quad(at(i,edge),at(j,edge),at(j,s*.012,-.002),at(i,s*.012,-.002),'#9d9c79');
        quad(at(i,s*.012,-.002),at(j,s*.012,-.002),at(j,s*.022,-.009),at(i,s*.022,-.009),'#858677');
      }
    }
    if(span && i===Math.floor((span[0]+span[1])/2)) {
      const a=at(i,-.0048,-.001),b=at(i,.0048,-.001);
      quad(a,b,[b[0],b[1]-.010,b[2]],[a[0],a[1]-.010,a[2]],'#94988d');
    }
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));g.computeVertexNormals();
  const mesh=new T.Mesh(g,new T.MeshLambertMaterial({name:'SeedammDeck',vertexColors:true,side:T.DoubleSide}));
  mesh.receiveShadow=true;return mesh;
}
