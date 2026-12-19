// Build only from the runtime and known app assets, never an existing profile or installed app.
const fs = require('node:fs')
const path = require('node:path')
const {createPackage, listPackage} = require('@electron/asar')
const meta = require('../package.json')
const {name,version,main,author,description} = meta
const catalog = require('../src/history.json')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')

async function run(){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('请在 Windows x64 上打包。')
  process.chdir(path.join(__dirname,'..'))
  const runtime=path.dirname(require('electron'))
  fs.mkdirSync('release',{recursive:true})
  const base=fs.mkdtempSync(path.resolve('release','build-'))
  const stage=path.join(base,'app')
  const folder=path.join(base,'ChartTrainer-Community-'+version+'-win-x64')
  const copy=(from,to)=>{
    if(!fs.lstatSync(from).isFile()) throw Error('不是常规文件 '+from)
    fs.mkdirSync(path.dirname(to),{recursive:true})
    fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL)
  }
  const add=f=>copy(f,path.join(stage,f))
  for(const file of ['dist/index.html','electron/main.cjs','electron/preload.cjs','electron/library.cjs','electron/trainer.png'])add(file)
  for(const file of fs.readdirSync('dist/assets')){
    if(!/^[\w.-]+\.(?:js|css|woff2?)$/.test(file))throw Error('额外构建资源 '+file)
    add('dist/assets/'+file)
  }
  for(const {symbol,sha256} of catalog){
    assert.match(symbol,/^[A-Z]{3,6}USDT$/)
    const file='dist/history/'+symbol+'.bin.gz'
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),sha256)
    add(file)
  }
  fs.writeFileSync(path.join(stage,'package.json'), JSON.stringify({name,version,main,author,description}))
  for(const item of fs.readdirSync(runtime,{withFileTypes:true})){
    if(item.name==='resources')continue
    if(item.name==='locales'){
      for(const locale of fs.readdirSync(path.join(runtime,'locales'))){
        if(locale.endsWith('.pak'))copy(path.join(runtime,'locales',locale),path.join(folder,'locales',locale))
      }
    } else if(item.isFile()){
      const filename=item.name==='electron.exe'?'交易助手社区版.exe':item.name
      copy(path.join(runtime,item.name),path.join(folder,filename))
    }
  }
  fs.mkdirSync(path.join(folder,'resources'),{recursive:true})
  const asar=path.join(folder,'resources','app.asar')
  await createPackage(stage,asar)
  assert.equal(listPackage(asar).filter(f=>f.endsWith('.bin.gz')).length,6)
  for(const file of fs.readdirSync('licenses'))copy('licenses/'+file,path.join(folder,'licenses',file))
  for(const file of ['THIRD_PARTY_NOTICES.md','使用说明.txt'])copy(file,path.join(folder,file))
  console.log('Windows x64 → '+folder)
}
run().catch(error=>{console.error(error);process.exitCode=1})
