export interface UninstallIssue {
  name: string;
  path: string;
  message: string;
  cancelled?: boolean;
}

/** Raw native errors stay out of the interface; each category explains a next step. */
export function uninstallFeedback(reason: string): { message: string; cancelled?: boolean } {
  if (/AUTH_CANCELLED|user cancel|用户取消|已取消授权|\(-128\)/i.test(reason)) {
    return { message: '已取消管理员授权，应用已保留。准备好后可以重新尝试。', cancelled: true };
  }
  if (/system application|受.*保护|受保护|不能卸载/i.test(reason)) {
    return { message: '此应用受系统保护，已保留，无法在这里卸载。' };
  }
  if (/AUTH_FAILED/i.test(reason)) {
    return { message: '管理员授权未完成，或 macOS 仍限制访问。请重新尝试，也可以在 Finder 中检查应用。' };
  }
  if (/permission denied|operation not permitted|os error (1|13)\b|无权限|权限|不允许/i.test(reason)) {
    return { message: 'macOS 限制了此项目的访问。请在 Finder 中检查是否已锁定，或是否需要管理员处理。' };
  }
  if (/not found|no such file|不存在/i.test(reason)) {
    return { message: '此项目可能已被移动或删除，请在 Finder 中确认位置。' };
  }
  if (/替换|身份|改变|符号链接|match|范围|挂载|检查目录/i.test(reason)) {
    return { message: '文件状态已变化或无法安全检查。请重新打开应用管理后再尝试。' };
  }
  if (/busy|in use|使用中|占用/i.test(reason)) {
    return { message: '此项目正在使用中。请先退出相关应用，再重新尝试。' };
  }
  return { message: '此项目暂时未能移除。请退出相关应用后重试，或在 Finder 中检查。' };
}
