export type AiProvider = 'managed' | 'local' | 'online';
export interface AiConfig { provider: AiProvider; endpoint: string; model: string; api_key: string; enabled: boolean; share_paths: boolean }
export interface FileAdvice { id: string; kind: string; reason: string }
export interface AiProgress { busy: boolean; stage: string; completed: number; total: number; error: string }
export const defaultAiConfig = (): AiConfig => ({ provider: 'managed', endpoint: 'http://127.0.0.1:11439', model: 'openbmb/minicpm5-2b', api_key: '', enabled: false, share_paths: false });
export interface AiConversation { source: string; id: number; timestamp: number; model: string; provider: string; system: string; user: string; response: string; status: 'running' | 'completed' | 'error'; error: string; elapsed_ms: number }
export function fileFingerprint(file: { path: string; allocated_size: number }) { return `${file.path}\u0000${file.allocated_size}`; }
export function aiEndpointError(config: AiConfig): string {
  if (!config.model.trim()) return '请填写模型名称';
  if (config.provider === 'managed') return '';
  try {
    const u = new URL(config.endpoint);
    if (u.username || u.password || u.search || u.hash) return '地址不能包含密码、查询参数或片段';
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (config.provider === 'local' && !local) return '本地服务请使用 localhost 或回环 IP';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return '在线服务需要 HTTPS';
  } catch { return '请输入完整的服务地址'; }
  return '';
}
