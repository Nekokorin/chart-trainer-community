/** AI 配置：多服务商档案（可同时预设DeepSeek/GLM/千问等，随意切换激活） */
export interface AiProfile {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  model: string
}

export interface AiConfig {
  profiles: AiProfile[]
  activeId: string | null
  lens: string // 默认分析视角key
  customLensPrompt: string // 自定义视角的提示词模板
  barsCount: number // 单次分析发送的K线数
}

/** 服务商预设（选择后自动填地址和推荐模型，Key自己填） */
export const PROVIDER_PRESETS = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' },
  { name: 'GLM智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus' },
  { name: '阿里千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { name: 'Kimi月之暗面', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { name: '自定义', baseUrl: '', model: '' },
] as const

let runtime: AiConfig | undefined

const DEFAULTS: AiConfig = {
  profiles: [],
  activeId: null,
  lens: 'wyckoff',
  customLensPrompt: '',
  barsCount: 300,
}

export function loadAiConfig(): AiConfig {
  return runtime ?? { ...DEFAULTS, profiles:[] }
}

const STORE_KEY = 'ai-config'
export async function hydrateAiConfig(): Promise<void> {
  try {
    const stored=await window.trainerNative?.storeGet?.(STORE_KEY) as AiConfig|undefined
    if(stored&&Array.isArray(stored.profiles))runtime={...DEFAULTS,...stored}
  } catch { /* Do not overwrite a profile that could not be decrypted. */ }
}
export function saveAiConfig(cfg: AiConfig) {
  runtime=cfg
  window.trainerNative?.storeSet?.(STORE_KEY,cfg).catch(()=>window.dispatchEvent(new Event('ct-config-write-failed')))
}

export function activeProfile(cfg: AiConfig): AiProfile | null {
  return cfg.profiles.find((p) => p.id === cfg.activeId) ?? cfg.profiles[0] ?? null
}

let counter = 0

export function newProfileId(): string {
  counter += 1
  return `p${Date.now().toString(36)}${counter}`
}
