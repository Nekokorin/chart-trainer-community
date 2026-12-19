"""Build offline public UM 15m packs. Uses no exchange account, keys or private endpoints."""
import concurrent.futures as futures, csv, gzip, hashlib, io, json, math, pathlib, struct, subprocess, time, zipfile
from datetime import datetime, timezone
root = pathlib.Path(__file__).resolve().parents[1]
out, cache = root / "public" / "history", root / "data" / "public-um"
out.mkdir(exist_ok=True, parents=True)
cache.mkdir(exist_ok=True, parents=True)
symbols = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT']
months = [f'{y}-{m:02d}' for y in range(2022,2026) for m in range(1,13)]
def fetch(url):
    return subprocess.run(['curl','-fSsL','--proto','=https','--proto-redir','=https','--connect-timeout','10','--max-time','35','--retry','2',url],check=True,capture_output=True).stdout
def block(sym, month):
    name = f'{sym}-15m-{month}.zip'
    span = 'daily' if len(month)==10 else 'monthly'
    url = 'https://data.binance.vision/data/futures/um/'+span+'/klines/'+sym+'/15m/'+name
    local, checksum = cache / name, cache / (name+'.CHECKSUM')
    for n in range(3):
        try:
            expected = (checksum.read_text() if checksum.exists() else fetch(url+'.CHECKSUM').decode()).split()[0]
            b = local.read_bytes() if local.exists() and n==0 else fetch(url)
            if hashlib.sha256(b).hexdigest() != expected: raise ValueError('Binance SHA-256 mismatch')
            with zipfile.ZipFile(io.BytesIO(b)) as z:
                content=z.read(name.replace('.zip','.csv')).decode('utf-8-sig')
            rows = []
            for row in csv.reader(io.StringIO(content)):
                if not row or row[0].lower() in ('open_time','open time','opentime'):continue
                t = int(row[0])
                if t > 1e14: t //= 1000
                o,h,l,c,v = [float(x) for x in row[1:6]]
                if not (all(math.isfinite(x) for x in [o,h,l,c,v]) and h>=max(o,c) and 0<l<=min(o,c) and v>=0 and t%900000==0):
                    raise ValueError('Invalid OHLCV')
                rows.append((t, o,h,l,c,v))
            local.write_bytes(b)
            checksum.write_text(expected,encoding='ascii')
            return rows
        except Exception as e:
            if n==2: raise RuntimeError(name+' '+str(e)) from e
            time.sleep(n+1)
def build(sym):
    with futures.ThreadPoolExecutor(max_workers=5) as pool:
        rows = [r for result in pool.map(lambda m: block(sym,m),months) for r in result]
    first = int(datetime(2022,1,1,tzinfo=timezone.utc).timestamp()*1000)
    last = int(datetime(2026,1,1,tzinfo=timezone.utc).timestamp()*1000)
    by_time = {r[0]:r for r in rows}
    missing = sorted({datetime.fromtimestamp(t/1000, timezone.utc).strftime('%Y-%m-%d') for t in range(first,last,900000) if t not in by_time})
    if missing:
        print(sym,'cross-check daily files',missing[:15],flush=True)
        for date in missing:
            for row in block(sym,date):
                if row[0] in by_time and by_time[row[0]]!=row: raise ValueError('Conflict '+sym+' '+date)
                by_time[row[0]]=row
        rows=sorted(by_time.values())
    gaps=[(i,r[0]) for i,r in enumerate(rows) if first+i*900000!=r[0]]
    if gaps or len(rows)!=(last-first)//900000: raise RuntimeError(f'{sym} gap at {gaps[:1]}, {len(rows)}')
    data = gzip.compress(b''.join(struct.pack('<6d',*r) for r in rows),compresslevel=6,mtime=0)
    (out / (sym+'.bin.gz')).write_bytes(data)
    print(sym,len(rows),len(data),flush=True)
    return {'symbol':sym,'count':len(rows),'start':first,'until':last,'sha256':hashlib.sha256(data).hexdigest()}
if __name__ == '__main__':
    manifest=[]
    for symbol in symbols:
        manifest.append(build(symbol))
    (root/'src'/'history.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
