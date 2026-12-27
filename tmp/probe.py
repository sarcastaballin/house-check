import sys,csv,io,math,statistics as st,urllib.request,urllib.parse,json,datetime as dt
from collections import Counter,defaultdict
sys.path.insert(0,'scripts'); import build_crime as B
H={'User-Agent':'house-check'}
def fetch(y): return urllib.request.urlopen(urllib.request.Request(B.URL.format(y),headers=H),timeout=300).read().decode('utf-8','replace')
PROP={'23F':'carbreak','240':'carstolen','220':'burglary'}
R=[];seen=False
for y in (2025,2026):
    r=csv.reader(io.StringIO(fetch(y).lstrip('\ufeff'))); h=next(r)
    if not seen: print('COLUMNS',h); seen=True
    c={k:B.pick(h,*v) for k,v in dict(d=['rmsoccurrencedate','occurrencedate'],hr=['occurrencehour'],k=['nibrsclass'],x=['maplongitude'],y=['maplatitude'],m=['premise'],s=['streetname'],t=['streettype'],b=['blockrange','streetnumber']).items()}
    try: c['sf']=B.pick(h,'suffix')
    except SystemExit: c['sf']=None
    for w in r:
        if len(w)<=max(v for v in c.values() if v is not None): continue
        d=B.day(w[c['d']])
        if not d or not dt.date(2025,7,1)<=d<=dt.date(2026,6,30): continue
        try:x,yy=float(w[c['x']]),float(w[c['y']])
        except ValueError:x=yy=None
        R.append((w[c['k']].strip().upper().zfill(3),x,yy,w[c['m']].strip(),w[c['b']].strip(),' '.join(filter(None,[(w[c['sf']].strip() if c['sf'] is not None else ''),w[c['s']].strip(),w[c['t']].strip()])).upper(),(w[c['x']],w[c['y']])))
g=lambda k:B.group(k)
S=[r for r in R if g(r[0]) is not None]
print('rows',len(R),'grouped',len(S),'no point',sum(r[1] is None for r in S),'no block',sum(not r[4] for r in S),'no street',sum(not r[5].strip() for r in S),'no premise',sum(not r[3] for r in S))
print('sample block/coords (property)',[(r[4],r[5],r[6],r[3]) for r in S if r[0] in PROP and r[1]][:4])
nn=[num0 for r in S for num0 in [r[4]]]
print('street number: ends 00',sum(str(b).endswith('00') for b in nn),'has dash',sum('-' in b for b in nn),'other',sum(1 for b in nn if b and not b.endswith('00') and '-' not in b),'endings',Counter(b[-2:] for b in nn).most_common(6))
P=Counter(r[3] for r in S if g(r[0])>=3); print('PREMISES property',P.most_common(45))
m=lambda a,b:math.hypot((a[0]-b[0])*B.M_LON,(a[1]-b[1])*B.M_LAT)
bl=defaultdict(list)
for r in S:
    if r[1] and r[4] and r[5]: bl[(r[4],r[5])].append((r[1],r[2]))
sp=[];un=[]
for v in bl.values():
    if len(v)>=3:
        cx,cy=st.median(p[0] for p in v),st.median(p[1] for p in v); sp+= [m(p,(cx,cy)) for p in v]; un.append(len(set(v))/len(v))
sp.sort(); q=lambda a,p:round(a[int(len(a)*p)]) 
print('blocks',len(bl),'spread from block centre m p50/75/90/95/99',[q(sp,p) for p in(.5,.75,.9,.95,.99)],'distinct pts per report',round(st.mean(un),2))
# against Census address ranges
import random; random.seed(1)
def num(b):
    try:return int(str(b).split('-')[0])
    except ValueError:return None
cand=[k for k,v in bl.items() if len(v)>=3 and num(k[0])]
pick=random.sample(cand,250); rowsc='\n'.join(f'{i},"{num(b)+50} {s}",Houston,TX,' for i,(b,s) in enumerate(pick))
bd='x1y2'; body=(f'--{bd}\r\nContent-Disposition: form-data; name="benchmark"\r\n\r\nPublic_AR_Current\r\n--{bd}\r\nContent-Disposition: form-data; name="addressFile"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n{rowsc}\r\n--{bd}--\r\n').encode()
try:
    t=urllib.request.urlopen(urllib.request.Request('https://geocoding.geo.census.gov/geocoder/locations/addressbatch',data=body,headers={**H,'Content-Type':f'multipart/form-data; boundary={bd}'}),timeout=400).read().decode()
    ds=[]
    for w in csv.reader(io.StringIO(t)):
        if len(w)>5 and w[2]=='Match':
            x,yy=map(float,w[5].split(',')); v=bl[pick[int(w[0])]]; ds.append(m((x,yy),(st.median(p[0] for p in v),st.median(p[1] for p in v))))
    ds.sort(); print('census matched',len(ds),'of 250; metres from mid-block p50/75/90/95',[q(ds,p) for p in(.5,.75,.9,.95)])
except Exception as e: print('census failed',e)
for name,la,lo in (('1703 Droxford',29.79866,-95.43029),('508 W 23rd',29.80499,-95.40497),('9814 Foxrun',29.81402,-95.53624)):
    near=[r for r in S if r[1] and m((r[1],r[2]),(lo,la))<=B.HALF_MILE]
    for lab,f in (('3 home types',lambda r:r[0] in PROP),('all property',lambda r:g(r[0])>=3),('violent',lambda r:g(r[0])<3)):
        C=Counter((r[4],r[5]) for r in near if f(r)); tot=sum(C.values()); top=C.most_common(8)
        print(name,lab,'total',tot,'blocks',len(C),'top5 share',round(sum(n for _,n in C.most_common(5))/max(tot,1),2),'top counts',[n for _,n in top],'' if lab=='violent' else top[:6])
    J=Counter((r[4]) for r in near if 'JESTER' in r[5] and g(r[0])>=3)
    if J: print(name,'TC Jester by block',J.most_common(12))
    b=Counter((r[4],r[5]) for r in near if r[0] in PROP).most_common(1)[0][0]; print(name,'top block detail',b,Counter((PROP[r[0]],r[3]) for r in near if (r[4],r[5])==b and r[0] in PROP).most_common(8))
