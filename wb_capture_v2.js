// WorkBuddy token 捕获（Loon http-request）
// 只把 token 存入手机本地 $persistentStore，不外传、不打印 token 值。
(function () {
  try {
    var headers = ($request && $request.headers) || {};
    var auth = headers["Authorization"] || headers["authorization"] || "";
    var rt = headers["X-Refresh-Token"] || headers["x-refresh-token"] || "";
    var changed = false;
    if (auth && auth.indexOf("Bearer ") === 0 && auth.length > 30) {
      var at = auth.slice(7).trim();
      if ($persistentStore.read("wb_access_token") !== at) {
        $persistentStore.write(at, "wb_access_token");
        changed = true;
      }
    }
    if (rt && rt.length > 20) {
      if ($persistentStore.read("wb_refresh_token") !== rt) {
        $persistentStore.write(rt, "wb_refresh_token");
        changed = true;
      }
    }
    if (changed) {
      var last = parseInt($persistentStore.read("wb_capture_notify_at") || "0", 10);
      var now = Date.now();
      if (now - last > 6 * 3600 * 1000) {
        $persistentStore.write(String(now), "wb_capture_notify_at");
        $notification.post("WorkBuddy 签到", "Token 已捕获", "每天 08:05 自动签到，token 只存手机本地。");
      }
    }
  } catch (e) {}
  $done({});
})();
