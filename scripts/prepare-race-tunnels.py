"""Find illustrative bores on the existing race spline; never infer tunnels on the real road network."""
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

root=Path(__file__).resolve().parents[1]
assets=root/"src"/"crew-race"/"assets"
read_course="""import {createRaceCourse,unproject} from './src/crew-race/illustration.js';
const c=createRaceCourse(true); console.log(JSON.stringify({ll:c.path.map(unproject),
  rail:[c.railStartIndex,c.railEndIndex],stages:Object.values(c.places).map(unproject)}));"""
c=json.loads(subprocess.check_output(["node","--input-type=module","-e",read_course],cwd=root))
ll=np.array(c["ll"])
w,s,e,n=json.loads((assets/"atlas.json").read_text())["alps"]
raw=np.asarray(Image.open(assets/"alpine-field.png")).astype(float)
dem=256*raw[:,:,0]+raw[:,:,1]
u=(ll[:,0]-w)/(e-w)*(dem.shape[1]-1);v=(n-ll[:,1])/(n-s)*(dem.shape[0]-1)
i=u.astype(int);j=v.astype(int);fx=u-i;fy=v-j
h=(1-fy)*((1-fx)*dem[j,i]+fx*dem[j,i+1])+fy*((1-fx)*dem[j+1,i]+fx*dem[j+1,i+1])
d=np.r_[0,np.cumsum(np.hypot(*(np.diff(ll,axis=0)*[76,111.2]).T))]
# Anchor the existing 200 m sampling grid at its sample 154.4 m before Sagliains.
# Moving the start line must not move or remove tunnel portals elsewhere on the course.
origin=(d[c["rail"][0]]-.1544)%.2
km=np.arange(origin,d[-1],.2);z=np.convolve(np.interp(km,d,h),[.25,.5,.25],"same")
allowed=np.ones(len(ll),dtype=bool)
allowed[c["rail"][0]:c["rail"][1]+1]=False
for lon,lat,r in [(8.385,46.478,8),(9.17,46.49,5),(9.728,46.472,7)]+[(x,y,1.3) for x,y in c["stages"]]:
    allowed &= np.hypot((ll[:,0]-lon)*76,(ll[:,1]-lat)*111.2)>r
candidates=[]
for k in np.nonzero((z[1:-1]>z[:-2])&(z[1:-1]>=z[2:]))[0]+1:
    if k<36 or k+36>=len(km): continue
    a=k-35+np.argmin(z[k-35:k]);b=k+1+np.argmin(z[k+1:k+36])
    if min(z[k]-z[a],z[k]-z[b])<350 or abs(z[b]-z[a])>80*(km[b]-km[a]): continue
    cover=z[a:b+1]-np.linspace(z[a],z[b],b-a+1)
    left=right=k-a
    while left>0 and cover[left]>65: left-=1
    while right<b-a and cover[right]>65: right+=1
    lo,hi=np.searchsorted(d,[km[a+left],km[a+right]])
    if d[hi]-d[lo]<1.4 or not allowed[lo:hi+1].all(): continue
    if np.hypot(*((ll[hi]-ll[lo])*[76,111.2]))<.82*(d[hi]-d[lo]): continue
    candidates.append((cover[k-a],int(lo),int(hi)))
spans=[]
for _,lo,hi in sorted(candidates,reverse=True):
    if all(d[lo]>d[b]+.55 or d[hi]<d[a]-.55 for a,b in spans): spans.append([lo,hi])
out={"pointCount":len(ll),"roads":sorted(spans)}
target=assets/"race-tunnels.json";content=json.dumps(out,separators=(",",":"))+"\n"
if not target.exists() or target.read_text(encoding="utf-8")!=content: target.write_text(content,encoding="utf-8")
print(f"{len(spans)} schematic ridge crossings; named passes and stations protected.")
