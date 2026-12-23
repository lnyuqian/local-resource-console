import { app } from 'electron';

/**
 * 编辑菜单 →「开机启动」。
 * 只通过 Electron 的登录启动项 API 操作当前用户的 HKCU\...\Run（不写 HKLM、不需要管理员）。
 * 启动项名称带应用名：开发版是「本机资源管理器Dev」，安装版是「本机资源管理器」，两者互不覆盖。
 * 安装版注册的是 process.execPath（安装目录下的 exe）；开发版另带应用目录参数。
 */

export interface AutoLaunchStatus {
  ok: boolean;
  supported: boolean;
  /** 是否已登记且会在登录后实际启动当前这个程序 */
  enabled: boolean;
  /** 是否已登记（即使被任务管理器禁用、或指向旧路径，也保留用于切换/修复） */
  registered: boolean;
  executable: string;
  args: string[];
  name: string;
  message?: string;
}

function launchTarget(): { executable: string; args: string[] } {
  // 打包版 exe 自带应用路径；开发版是 electron.exe + 项目目录参数。
  return { executable: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] };
}

function loginItemName(): string {
  // 仅开发态允许用环境变量指定唯一名称，供自动化测试隔离真实启动项；打包版始终用应用名。
  const override = app.isPackaged ? '' : (process.env.LRC_AUTO_LAUNCH_NAME || '').trim();
  return override || app.getName();
}

function normalizePath(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/^"(.*)"$/, '$1').toLowerCase() : '';
}

function sameArgs(a: unknown, b: string[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  return a.every((item, index) => typeof item === 'string' && normalizePath(item) === normalizePath(b[index]));
}

export function getAutoLaunchStatus(): AutoLaunchStatus {
  const { executable, args } = launchTarget();
  const name = loginItemName();
  const base = { executable, args, name };
  if (process.platform !== 'win32') {
    return { ok: true, supported: false, enabled: false, registered: false, ...base, message: '当前系统暂不支持在此设置开机启动' };
  }
  try {
    const raw = app.getLoginItemSettings({ path: executable, args });
    const items = Array.isArray(raw.launchItems) ? raw.launchItems : [];
    const own = items.find((item) => item && item.name === name) || null;
    const registered = !!own;
    const enabled = !!own && own.enabled !== false && normalizePath(own.path) === normalizePath(executable) && sameArgs(own.args, args);
    return { ok: true, supported: true, enabled, registered, ...base };
  } catch (err) {
    return {
      ok: false, supported: true, enabled: false, registered: false, ...base,
      message: `读取开机启动设置失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function setAutoLaunch(enabled: boolean): AutoLaunchStatus {
  const { executable, args } = launchTarget();
  const name = loginItemName();
  const base = { executable, args, name };
  if (process.platform !== 'win32') {
    return { ok: false, supported: false, enabled: false, registered: false, ...base, message: '当前系统暂不支持在此设置开机启动' };
  }
  try {
    if (enabled) {
      app.setLoginItemSettings({ openAtLogin: true, enabled: true, path: executable, args, name });
    } else {
      app.setLoginItemSettings({ openAtLogin: false, path: executable, args, name });
    }
  } catch (err) {
    return {
      ...getAutoLaunchStatus(), ok: false,
      message: `设置开机启动失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const after = getAutoLaunchStatus();
  if (!after.ok) return after;
  if (enabled && !after.enabled) {
    return { ...after, ok: false, message: '系统未确认开机启动项生效，请检查安全软件或任务管理器中的启动项' };
  }
  if (!enabled && after.registered) {
    return { ...after, ok: false, message: '未能移除开机启动项，请稍后重试' };
  }
  return after;
}
