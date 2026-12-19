import {useEffect,useState} from 'react'
import {readImage, type TradeNote} from '../lib/notes'
import {displayTime} from '../lib/workspace'
import { WorkspaceIcon as Icon } from '../components/WorkspaceNav'
type Saved={note:TradeNote;at:number;action?:string}
function Preview({note}:{note:TradeNote}){
  const [images,show]=useState<string[]>([])
  useEffect(()=>{
    let alive=true
    void Promise.all(note.images.map(n=>readImage(n).catch(()=>null))).then(values=>{
      if(alive)show(values.filter((v):v is string=>!!v))
    })
    return ()=>{alive=false}
  },[note])
  return <div className="archive-copy">
    <h3>{note.title}</h3>
    <small>{note.source}　{displayTime(note.marketTs,true)}　{note.timeframe}　{note.symbol}</small>
    <p>{note.body}</p>
    {images.map((src,i)=><img key={i} src={src} alt={'笔记原图 '+(i+1)}/>)}
  </div>
}
export default function NoteArchive({id,onClose,onRestore}:{id:string|null;onClose:()=>void;onRestore:(id:string)=>Promise<void>}){
  const [items,load]=useState<Saved[]>([])
  const [index,select]=useState(0)
  const [error,warn]=useState('')
  const [pending,set]=useState(true)
  const [ask,confirm]=useState(false)
  const active=items[index]
  useEffect(()=>{
    const read=window.trainerNative?.noteHistory
    if(read)read(id).then(load).catch(e=>warn(String(e))).finally(()=>set(false))
    else {warn('请使用桌面版查看本地历史。');set(false)}
  },[id])
  async function restore(){
    set(true)
    try{
      const recover=window.trainerNative?.noteRestore
      if(!recover)throw Error('没有本地恢复服务。')
      const saved=await recover(active.note.id,id===null?null:active.at)
      await onRestore(saved)
    }catch(e){warn(String(e))}finally{set(false)}
  }
  return <div className="v2"><div className="v2-shade"><section className="panel dialog archive-dialog" role="dialog" aria-label={id===null?'回收站':'版本记录'}>
    <header><h2>{id===null?'回收站':'版本记录'} · {items.length}</h2><button aria-label="关闭历史" className="bare" onClick={onClose}><Icon name="close"/></button></header>
    {active?<><div className="archive-layout"><aside>{items.map((d,i)=><button key={d.note.id+'-'+i} aria-pressed={i===index} onClick={()=>{select(i);confirm(false)}}>
      <b>{id===null?d.note.title:d.action+'前'}</b><small>{displayTime(d.at,true)}</small></button>)}</aside><Preview note={active.note}/></div>
      <div className="row wrap"><button className="solid" disabled={pending} onClick={()=>ask?restore():confirm(true)}>{ask?'确认还原':id===null?'恢复笔记':'还原此版本'}</button>
        {ask&&<button onClick={()=>confirm(false)}>取消</button>}<small>{id===null?'恢复到研究笔记。':'还原前自动保存当前版本，草稿箱不受影响。'}</small></div></>:
      <p>{pending?'读取中…':id===null?'暂无已删除笔记。':'首次修改并保存后，这里会保留原来的正文和图片。'}</p>}
    {error&&<p role="alert">{error}</p>}
  </section></div></div>
}
