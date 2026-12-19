import { useState } from 'react'
import {
  AiConfig,
  AiProfile,
  newProfileId,
  PROVIDER_PRESETS,
  saveAiConfig,
} from '../lib/aiConfig'
import { testConnection } from '../lib/aiClient'

interface Props {
  config: AiConfig
  onChange: (cfg: AiConfig) => void
  onClose: () => void
}

export default function AiSettings({ config, onChange, onClose }: Props) {
  const [editing, setEditing] = useState<AiProfile | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [testMsg, setTestMsg] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)

  const apply = (cfg: AiConfig) => {
    saveAiConfig(cfg)
    onChange(cfg)
  }

  const startNew = (presetIdx: number) => {
    const p = PROVIDER_PRESETS[presetIdx]
    setEditing({ id: newProfileId(), name: p.name, baseUrl: p.baseUrl, apiKey: '', model: p.model })
    setTestMsg(null)
  }

  const saveProfile = () => {
    if (!editing) return
    if (!editing.baseUrl.trim() || !editing.model.trim()) {
      setTestMsg('API地址和模型名必填')
      return
    }
    const exists = config.profiles.some((p) => p.id === editing.id)
    const profiles = exists
      ? config.profiles.map((p) => (p.id === editing.id ? editing : p))
      : [...config.profiles, editing]
    apply({ ...config, profiles, activeId: config.activeId ?? editing.id })
    setEditing(null)
    setTestMsg(null)
  }

  const removeProfile = (id: string) => {
    const profiles = config.profiles.filter((p) => p.id !== id)
    apply({
      ...config,
      profiles,
      activeId: config.activeId === id ? (profiles[0]?.id ?? null) : config.activeId,
    })
  }

  const doTest = async () => {
    if (!editing) return
    setTesting(true)
    setTestMsg('测试中…')
    try {
      setTestMsg(await testConnection(editing))
    } catch (e) {
      setTestMsg(`✗ ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="ai-settings-mask" onClick={onClose}>
      <div className="ai-settings" onClick={(e) => e.stopPropagation()}>
        <div className="ais-head">
          <span>AI 设置</span>
          <button className="op-x" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="ais-section">
          使用 AI 会向选定服务发送当前功能所需的内容，可能产生费用。请只填写可信服务，切换地址时需重新填写密钥。
        </div>
        {config.profiles.length === 0 && <div className="ais-empty">还没有档案，从下面的预设新建一个</div>}
        {config.profiles.map((p) => (
          <div key={p.id} className={p.id === config.activeId ? 'ais-profile active' : 'ais-profile'}>
            <label className="ais-radio">
              <input
                type="radio"
                checked={p.id === config.activeId}
                onChange={() => apply({ ...config, activeId: p.id })}
              />
              <b>{p.name}</b>
              <span className="ais-model">{p.model}</span>
              {p.id === config.activeId && <span className="ais-primary">主模型</span>}
              {!p.apiKey && <span className="ais-nokey">未填Key</span>}
            </label>
            <button onClick={() => { setEditing({ ...p }); setTestMsg(null) }}>编辑</button>
            <button className="ais-del" onClick={() => removeProfile(p.id)}>
              删
            </button>
          </div>
        ))}

        <div className="ais-new">
          新建档案：
          {PROVIDER_PRESETS.map((p, i) => (
            <button key={p.name} onClick={() => startNew(i)}>
              {p.name}
            </button>
          ))}
        </div>

        {editing && (
          <div className="ais-editor">
            <label>
              名称
              <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </label>
            <label>
              API地址
              <input
                value={editing.baseUrl}
                placeholder="https://api.deepseek.com/v1"
                onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value, apiKey: '' })}
              />
            </label>
            <label>
              API Key
              <input
                type={showKey ? 'text' : 'password'}
                value={editing.apiKey}
                placeholder="由服务商提供" autoComplete="off"
                onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
              />
              <button className="ais-eye" onClick={() => setShowKey((v) => !v)}>
                {showKey ? '隐藏' : '显示'}
              </button>
            </label>
            <label>
              模型名
              <input value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value })} />
            </label>
            <div className="ais-editor-actions">
              <button onClick={doTest} disabled={testing}>
                测试连接
              </button>
              <button className="ais-save" onClick={saveProfile}>
                保存档案
              </button>
              <button onClick={() => setEditing(null)}>取消</button>
            </div>
            {testMsg && <div className="ais-testmsg">{testMsg}</div>}
          </div>
        )}

      </div>
    </div>
  )
}
