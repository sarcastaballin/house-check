import sys,csv,io,urllib.request,datetime as dt
from collections import Counter,defaultdict
sys.path.insert(0,'scripts'); import build_crime as B
H=defaultdict(Counter);raw=Counter();D=Counter();desc=defaultdict(Counter)
for y in (2025,2026):
    r=csv.reader(io.StringIO(urllib.request.urlopen(urllib.request.Request(B.URL.format(y),headers={'User-Agent':'house-check'}),timeout=300).read().decode('utf-8','replace').lstrip('\ufeff'))); h=next(r)
    c=[B.pick(h,*v) for v in (['rmsoccurrencedate','occurrencedate'],['occurrencehour'],['nibrsclass'],['nibrsdescription'])]
    for w in r:
        if len(w)<=max(c): continue
        d=B.day(w[c[0]]);k=w[c[2]].strip().upper().zfill(3);g=B.group(k)
        if not d or g is None or not dt.date(2025,7,1)<=d<=dt.date(2026,6,30): continue
        t=w[c[1]].strip(); raw[t if len(t)<4 else t[:8]]+=1
        try:t=int(float(t.split(':')[0]))
        except ValueError:t=-1
        H[g][t]+=1; desc[k][w[c[3]].strip()]+=1; D[d.day]+=1
print('raw values',raw.most_common(30))
for g in sorted(H): print(B.TYPES[g],[H[g][i] for i in range(-1,24)])
print({k:(v.most_common(1)[0]) for k,v in desc.items()})
print('day of month',[D[i] for i in range(1,32)])
