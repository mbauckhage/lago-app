import test from 'node:test';
import assert from 'node:assert/strict';
import { gestures } from '../src/crew-race/atlas-camera.js';

test('map touch gestures follow the active fingers and preserve mouse controls', t => {
  const surface=new EventTarget(), calls=[];
  surface.setPointerCapture=()=>{};
  let tick;
  globalThis.requestAnimationFrame=fn=>{tick=fn;return 1;};
  globalThis.cancelAnimationFrame=()=>{tick=null;};
  t.after(()=>{delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame;});
  const record=name=>(...args)=>calls.push([name,...args]);
  gestures(surface,surface,{begin(){},pan:record('pan'),orbit:record('orbit'),
    zoom:record('zoom'),rotate:record('rotate')},new AbortController().signal);
  const send=(type,pointerId,clientX,clientY,pointerType='touch')=>
    surface.dispatchEvent(Object.assign(new Event('pointer'+type),{pointerId,clientX,clientY,pointerType,button:0}));
  send('down',1,0,0);
  send('move',1,10,20);
  send('down',2,110,20);
  send('move',1,10,50);
  send('move',2,110,50);
  tick();
  send('move',1,60,0);
  send('move',2,60,100);
  tick();
  send('move',1,60,-50);
  send('move',2,60,150);
  send('up',2);
  send('move',1,61,-48);
  send('cancel',1);
  send('down',3,0,0,'mouse');
  send('move',3,4,5,'mouse');
  assert.deepEqual(calls,[['pan',10,20],['orbit',0,30],['orbit',Math.PI/2,0],
    ['zoom',.5,true],['pan',1,2],['rotate',4,5]]);
});
