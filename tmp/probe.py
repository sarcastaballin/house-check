import sys,re
src=open('scripts/build_claims.py').read().rsplit('\nmain(',1)[0]; exec(src)
from collections import Counter
def ids(u,lay,f):
    o={};
    while True:
        p=get(u+f'/{lay}/query',{"where":"STATE='48' AND COUNTY='201'","outFields":f"GEOID,{f}","orderByFields":"GEOID","returnGeometry":"false","resultOffset":len(o),"resultRecordCount":1000,"f":"json"})
        if 'features' not in p: print(p); break
        p=p['features']; o.update({x['attributes']['GEOID']:x['attributes'][f] for x in p})
        if len(p)<1000: break
    return o
B="https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/"
m=get(B+'tigerWMS_Census2010/MapServer',{'f':'json'}); L=[(l['id'],l['name']) for l in m['layers'] if 'Block Group' in l['name']]; print(L)
h20=ids(B+'tigerWMS_Census2020/MapServer',8,'HU100')
lay=[i for i,n in L if n=='Census Block Groups'][0]; h10=ids(B+'tigerWMS_Census2010/MapServer',lay,'HU100')
print(len(h20),len(h10),'shared',len(set(h20)&set(h10)))
rows=0; C=Counter(); Y=Counter(); ex=Counter()
while True:
    d=get(FEMA,{"$filter":"countyCode eq '48201' and dateOfLoss ge '2015-01-01'","$orderby":"id","$top":5000,"$skip":rows,"$select":"id,dateOfLoss,netBuildingPaymentAmount,netContentsPaymentAmount,censusGeoid"})["NfipClaims"]
    for c in d:
        if (c["netBuildingPaymentAmount"] or 0)+(c["netContentsPaymentAmount"] or 0)<=0: continue
        g=c['censusGeoid'] or ''; k=('20' if g in h20 else '')+('10' if g in h10 else '') or ('blank' if not g else 'neither')
        C[k]+=1; Y[c['dateOfLoss'][:4],k]+=1
        if k=='neither': ex[g]+=1
    rows+=len(d)
    if len(d)<5000: break
print(C); print(sorted(Y.items())); print(ex.most_common(12)); print('5110',[g for g in h10 if g[5:9]=='5110'],[g for g in h20 if g[5:9]=='5110'])
only20=[g for g in h20 if g not in h10]; only10=[g for g in h10 if g not in h20]; print(len(only20),len(only10))
