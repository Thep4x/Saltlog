export function createBackStack({
  shouldBind = () => false,
  getAppApi = () => globalThis.window?.__TAURI__?.app
} = {}) {
  const stack = [];
  let listener = null;
  let chain = Promise.resolve();

  function sync() {
    chain = chain.then(async () => {
      const want = stack.length > 0 && shouldBind();
      if (want && !listener) {
        const api = getAppApi();
        if (typeof api?.onBackButtonPress !== "function") return;
        try {
          const handle = await api.onBackButtonPress(() => {
            pop();
          });
          if (stack.length > 0 && shouldBind()) {
            listener = handle;
          } else {
            await handle?.unregister?.();
          }
        } catch {
          /* 非 Android 或缺少监听权限时保持系统默认返回 */
        }
      } else if (!want && listener) {
        const old = listener;
        listener = null;
        try {
          await old?.unregister?.();
        } catch {
          /* 忽略注销异常 */
        }
      }
    });
    return chain;
  }

  function push(id, close) {
    const idx = stack.findIndex(item => item.id === id);
    if (idx !== -1) stack.splice(idx, 1);
    stack.push({ id, close });
    return sync();
  }

  function remove(id) {
    const idx = stack.findIndex(item => item.id === id);
    if (idx === -1) return chain;
    stack.splice(idx, 1);
    return sync();
  }

  function pop() {
    const top = stack.pop();
    if (!top) return false;
    try {
      top.close();
    } finally {
      sync();
    }
    return true;
  }

  return {
    push,
    remove,
    pop,
    get size() { return stack.length; },
    whenIdle: () => chain
  };
}
