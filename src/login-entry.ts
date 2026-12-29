/** 从插件内任意界面打开插件详情页的Axirow登录入口。 */
let opener: (() => void) | undefined;

export function setLoginEntryOpener(next: (() => void) | undefined): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = undefined;
  };
}

export function openLoginEntry(): boolean {
  if (typeof opener !== 'function') return false;
  try {
    opener();
    return true;
  } catch {
    return false;
  }
}
