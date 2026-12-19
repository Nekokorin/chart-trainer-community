const { app, BrowserWindow, ipcMain, net, safeStorage, session, shell } = require('electron')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { notebook, readJSON, atomicJSON, candles } = require('./library.cjs')

// All persistent content and the Chromium session have their own home.
// Test profiles can only select an isolated subfolder, never an arbitrary path.
const testRun = /^test-[a-z0-9-]{1,50}$/.test(process.env.TRAINER_TEST_PROFILE ?? '') ? process.env.TRAINER_TEST_PROFILE : ''
const root = path.join(app.getPath('appData'), 'chart-trainer-community', testRun || (app.isPackaged ? 'workspace' : 'development'))
fs.mkdirSync(root,{recursive:true})
app.setPath('userData',root)
app.setPath('sessionData',root)
app.setName('交易助手社区版')
const devUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL === 'http://127.0.0.1:5188' ? process.env.VITE_DEV_SERVER_URL : null
const entry = path.join(__dirname, '..', 'dist', 'index.html')
const trustedURL = devUrl ? devUrl+'/' : pathToFileURL(entry).href
function handle(channel,fn){
  ipcMain.handle(channel,(event,...args)=>{
    const frame=event.senderFrame
    if(!frame || frame!==event.sender.mainFrame || frame.url.split('#')[0]!==trustedURL) throw Error('不接受外部页面请求')
    return fn(event,...args)
  })
}
const notes=notebook(root)
handle('contract-candles',(_e,q)=>candles(path.join(root,'contract-cache'),q,(url,opts)=>net.fetch(url,{...opts,credentials:'omit'})))
handle('training-history', (_e, symbol) => {
  if (!['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT'].includes(symbol)) throw Error('未知训练数据')
  return fs.readFileSync(path.join(__dirname, '..', app.isPackaged ? 'dist' : 'public', 'history', symbol + '.bin.gz'))
})


const storePath = () => path.join(root, 'store.json')
const storeKeys = new Set(['ai-config','learn-tree-v1','learn-presets-seeded-v1','btc-options-plans-v1','quant-runner-v1'])
function configKey(k){
  if(!storeKeys.has(k))throw Error('未登记的配置项')
  return k
}
function readStore() {
  const store=readJSON(storePath(),{})
  if(!store||typeof store!=='object'||Array.isArray(store))throw Error('设置存储异常，已停止写入。')
  return store
}
handle('store-get', (_e, raw) => {
  const key=configKey(raw)
  const store=readStore()
  if(!Object.hasOwn(store,key))return null
  const saved=store[key]
  if(key==='ai-config'&&saved?.sealed) return JSON.parse(safeStorage.decryptString(Buffer.from(saved.sealed,'base64')))
  return saved
})
handle('store-set', (_event, raw, value) => {
  const key=configKey(raw)
  const store=readStore()
  if(key==='ai-config'){
    if(!safeStorage.isEncryptionAvailable() || (process.platform==='linux' && safeStorage.getSelectedStorageBackend()==='basic_text'))throw Error('系统加密暂不可用，配置未写入。')
    store[key]={sealed:safeStorage.encryptString(JSON.stringify(value)).toString('base64')}
  }else store[key]=value
  atomicJSON(storePath(),store)
})

// ---- 量化模块：历史K线落盘缓存（大区间回测不重复拉网络），存 userData/quant/klines/ ----
const quantDir = () => path.join(app.getPath('userData'), 'quant', 'klines')
const sanitizeQuantKey = (key) => String(key).replace(/[^A-Za-z0-9_-]/g, '_')

handle('quant-cache-read', (_event, key) => {
  try {
    const p = path.join(quantDir(), `${sanitizeQuantKey(key)}.json`)
    return JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {
    return null
  }
})

handle('quant-cache-write', (_event, key, data) => {
  fs.mkdirSync(quantDir(), { recursive: true })
  const p = path.join(quantDir(), `${sanitizeQuantKey(key)}.json`)
  fs.writeFileSync(p, JSON.stringify(data))
})
const notesDir = () => path.join(app.getPath('userData'), 'notes')
const notesImagesDir = () => path.join(notesDir(), 'images')
const safeImageName = name => typeof name==='string' && /^img-[a-z0-9-]{1,100}\.(png|jpg)$/i.test(name)
handle('notes-list', () => notes.list())
handle('notes-save', (_e,note) => notes.save(note))
handle('notes-delete', (_e,id) => notes.remove(id))
handle('notes-history', (_e,id) => id===null ? notes.recycled() : notes.history(id))
handle('notes-restore', (_e,id,at) => notes.restore(id,at))

handle('notes-image-save', (_event, base64) => {
  const buf = Buffer.from(String(base64), 'base64')
  if (buf.length === 0) throw new Error('empty image')
  if (buf.length > 20 * 1024 * 1024) throw new Error('图片超过20MB')
  fs.mkdirSync(notesImagesDir(), { recursive: true })
  const name = `img-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.png`
  fs.writeFileSync(path.join(notesImagesDir(), name), buf)
  return name
})

handle('notes-image-read', (_event, name) => {
  if (!safeImageName(name)) throw new Error('bad image name')
  const buf = fs.readFileSync(path.join(notesImagesDir(), name))
  const mime = name.endsWith('.jpg') ? 'image/jpeg' : 'image/png'
  return `data:${mime};base64,${buf.toString('base64')}`
})

const ALLOWED_HOSTS = new Set([
  'query1.finance.yahoo.com',
  'query2.finance.yahoo.com',
  'push2his.eastmoney.com',
  'searchapi.eastmoney.com',
  'www.deribit.com',
  'api.bybit.com',
])

handle('fetch-json', async (_event, url) => {
  const u = new URL(String(url))
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !ALLOWED_HOSTS.has(u.hostname)) {
    throw new Error(`host not allowed: ${u.hostname}`)
  }
  // Deribit is public market data only; no auth, private methods or order routing.
  if (u.hostname === 'www.deribit.com' && (u.username || u.password || u.port || !['/api/v2/public/get_instruments', '/api/v2/public/get_order_book'].includes(u.pathname))) {
    throw new Error('Only public Deribit option market data is allowed')
  }
  if (u.hostname === 'api.bybit.com' && (u.username || u.password || u.port || !['/v5/market/instruments-info', '/v5/market/tickers'].includes(u.pathname) || u.searchParams.getAll('category').length !== 1 || u.searchParams.get('category') !== 'option')) {
    throw new Error('Only public Bybit option market data is allowed')
  }
  const res = await net.fetch(u.toString(), {
    signal: AbortSignal.timeout(14000), cache: 'no-store', redirect: 'error', credentials: 'omit',
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0' },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.json()
})

// AI接口POST代理只接受用户配置的聊天请求，不转发额外请求头和 Cookie。
handle('post-json', async (_event, url, headers, body) => {
  const u = new URL(String(url))
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search ||
      !u.pathname.endsWith('/chat/completions') || typeof body?.model!=='string' || !Array.isArray(body?.messages)) {
    throw Error('请填写支持聊天补全的 HTTPS 服务地址。')
  }
  const res = await net.fetch(u.toString(), {
    method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(120000),
    headers: { 'Content-Type': 'application/json', Authorization: String(headers?.Authorization || '') },
    body: JSON.stringify(body),
  })
  try { return await res.json() }
  catch { throw Error('模型返回异常，HTTP '+res.status) }
})

function createWindow() {
  const win = new BrowserWindow({
    icon: path.join(__dirname,'trainer.png'),
    width: 1520,
    show: !testRun,
    height: 920,
    backgroundColor: '#0b0e14',
    title: '交易助手社区版',
    minWidth: 880,
    minHeight: 620,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      backgroundThrottling: !testRun,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.setMenuBarVisibility(false)

  const docs = new Set([
    "https://www.bybit.com/en/help-center/article/Bybit-Option-Fees-Explained",
    "https://support.deribit.com/hc/en-us/articles/31424932728093-Linear-USDC-Options",
    "https://support.deribit.com/hc/en-us/articles/31424939096093-Inverse-Options",
    "https://support.deribit.com/hc/en-us/articles/25944746248989-Fees"
])
  win.webContents.setWindowOpenHandler(({url}) => {
    if(docs.has(url))void shell.openExternal(url).catch(()=>{})
    return {action:'deny'}
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(entry)
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
else app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() }
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
