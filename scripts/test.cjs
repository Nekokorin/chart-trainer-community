const {buildSync}=require('esbuild')
const {readFileSync}=require('node:fs')
const {gunzipSync}=require('node:zlib')
const assert=require('node:assert/strict')

function bundle(name) {
  const js=buildSync({entryPoints:[name],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text
  const m={exports:{}}
  new Function('require','module','exports',js)(require,m,m.exports)
  return m.exports
}
async function run(){
  for(const suite of ['options','bybitOptions','reviewChart','training']){
    const mod=bundle('tests/'+suite+'.test.ts')
    if(mod.run)await mod.run()
  }
  const {findExamples,studySeries}=bundle('src/structures/topics.ts')
  const {visibleEvents,visibleMarks,aggregate}=bundle('src/structures/model.ts')
  let total=0
  for(const {symbol,count} of require('../src/history.json')){
    const bytes=gunzipSync(readFileSync('public/history/'+symbol+'.bin.gz'))
    const data=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8)
    const feed=studySeries(symbol,data)
    assert.equal(feed.bars.length,count/16)
    const cases=findExamples(feed)
    assert.ok(cases.length)
    assert.equal(new Set(cases.map(v=>v.id)).size,cases.length)
    for(const e of cases){
      assert.ok(e.anchor<e.focus&&e.focus<e.signal)
      assert.ok(e.marks.every(m=>m.bar<=m.known&&m.known<=e.signal))
      assert.ok(visibleEvents(e,e.signal).every(v=>v.bar===null))
      assert.deepEqual(visibleMarks(e,{lo:0,hi:e.signal-1}),[])
      const earlier=findExamples({...feed,bars:feed.bars.slice(0,e.signal+1)}).at(-1)
      assert.equal(earlier.signal,e.signal)
      assert.deepEqual(earlier.marks,e.marks)
      for(const period of ['day','week','month']){
        const final=aggregate(feed,{lo:e.anchor,hi:e.signal},period).at(-1)
        assert.equal(final.hi,e.signal)
        assert.equal(final.c,feed.bars[e.signal].c)
      }
    }
    total+=cases.length
  }
  console.log('✓ '+total+' 个案例的回放、截止时间、聚合与事件可见性')
}
run().catch(e=>{console.error(e);process.exitCode=1})
