// WorkBuddy token 捕获（Loon http-request，多账号版 v4：Bearer + 网页 Cookie 会话）
// 按账号 ID 分开存入手机本地 $persistentStore 的 wb_accounts 数组，不外传、不打印 token 值。
// 兼容迁移旧单账号 wb_access_token / wb_refresh_token。
(function () {
  function claims(tok) {
    try {
      var p = tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (p.length % 4) p += "=";
      return JSON.parse(atob(p));
    } catch (e) { return {}; }
  }
  function labelOf(c, id) {
    var name = c.nickname || c.name || c.preferred_username || "";
    if (name) return String(name).slice(0, 20);
    if (c.email) return String(c.email).split("@")[0].slice(0, 4) + "***";
    if (id) return "账号…" + String(id).slice(-4);
    return "账号未知";
  }
  function loadAccounts() {
    var list = [];
    try { list = JSON.parse($persistentStore.read("wb_accounts") || "[]") || []; } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    // 迁移旧单账号
    var legacyAt = $persistentStore.read("wb_access_token");
    if (legacyAt) {
      var c = claims(legacyAt);
      var id = String(c.sub || c.userId || c.uid || "");
      if (id && !list.some(function (a) { return a.id === id; })) {
        list.push({ id: id, label: labelOf(c, id), at: legacyAt, rt: $persistentStore.read("wb_refresh_token") || "", updatedAt: 0 });
      }
    }
    return list;
  }
  try {
    var headers = ($request && $request.headers) || {};
    var auth = headers["Authorization"] || headers["authorization"] || "";
    var rt = headers["X-Refresh-Token"] || headers["x-refresh-token"] || "";
    var xuid = headers["X-User-Id"] || headers["x-user-id"] || "";
    var cookie = headers["Cookie"] || headers["cookie"] || "";
    if ((!auth || auth.indexOf("Bearer ") !== 0) && cookie && cookie.indexOf("session=") >= 0 && xuid) {
      var list2 = loadAccounts();
      var found2 = null;
      for (var j = 0; j < list2.length; j++) if (list2[j].id === String(xuid)) found2 = list2[j];
      var isNew2 = !found2;
      if (!found2) { found2 = { id: String(xuid), label: labelOf({}, xuid), at: "", rt: "", cookie: cookie, updatedAt: Date.now() }; list2.push(found2); }
      if (found2.cookie !== cookie) { found2.cookie = cookie; found2.updatedAt = Date.now(); $persistentStore.write(JSON.stringify(list2), "wb_accounts"); }
      var now2 = Date.now();
      var last2 = parseInt($persistentStore.read("wb_capture_notify_" + xuid) || "0", 10);
      if (isNew2 || now2 - last2 > 6 * 3600 * 1000) {
        $persistentStore.write(String(now2), "wb_capture_notify_" + xuid);
        $notification.post("WorkBuddy · " + found2.label, isNew2 ? "新账号已捕获（网页会话）" : "网页会话已更新", "已存 " + list2.length + " 个账号，每天 08:05 签到、每 4 小时派猫，只存手机本地。");
      }
    } else if (auth && auth.indexOf("Bearer ") === 0 && auth.length > 30) {
      var at = auth.slice(7).trim();
      var c = claims(at);
      var id = String(c.sub || c.userId || c.uid || xuid || "");
      if (id) {
        var list = loadAccounts();
        var label = labelOf(c, id);
        var found = null;
        for (var i = 0; i < list.length; i++) if (list[i].id === id) found = list[i];
        var isNew = !found;
        var changed = false;
        if (!found) {
          found = { id: id, label: label, at: at, rt: rt || "", updatedAt: Date.now() };
          list.push(found);
          changed = true;
        } else {
          if (found.at !== at) { found.at = at; changed = true; }
          if (rt && found.rt !== rt) { found.rt = rt; changed = true; }
          if (found.label !== label) found.label = label;
          if (cookie && found.cookie !== cookie) { found.cookie = cookie; changed = true; }
          if (changed) found.updatedAt = Date.now();
        }
        if (changed) {
          $persistentStore.write(JSON.stringify(list), "wb_accounts");
          // 保留旧单账号键指向最近捕获账号，兼容旧脚本
          $persistentStore.write(at, "wb_access_token");
          if (rt) $persistentStore.write(rt, "wb_refresh_token");
          var now = Date.now();
          var last = parseInt($persistentStore.read("wb_capture_notify_" + id) || "0", 10);
          if (isNew || now - last > 6 * 3600 * 1000) {
            $persistentStore.write(String(now), "wb_capture_notify_" + id);
            $notification.post("WorkBuddy · " + label,
              isNew ? "新账号 Token 已捕获" : "Token 已更新",
              "已存 " + list.length + " 个账号，每天 08:05 签到、每 4 小时派猫，token 只存手机本地。");
          }
        }
      }
    }
  } catch (e) {}
  $done({});
})();
