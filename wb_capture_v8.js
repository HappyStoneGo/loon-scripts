// WorkBuddy token 捕获（Loon http-request，多账号版 v5：Bearer + 网页 Cookie 会话）
// v5 修复：v4 网页会话分支新建账号时 cookie 已赋值、写入条件恒假，导致从不落盘、
// 每次请求都判新账号反复弹通知。v5 新账号/变更必写并回读校验；
// 通知只在真正新账号时发一次（同账号 24h 内绝不重复），之后静默更新。
// 按账号 ID 分开存入手机本地 $persistentStore 的 wb_accounts 数组，不外传、不打印 token/cookie 值。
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
    // 按 id 去重（保留较新一条）
    var seen = {}, dedup = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || !a.id) continue;
      a.id = String(a.id);
      if (seen[a.id] !== undefined) {
        if ((a.updatedAt || 0) > (dedup[seen[a.id]].updatedAt || 0)) dedup[seen[a.id]] = a;
      } else { seen[a.id] = dedup.length; dedup.push(a); }
    }
    list = dedup;
    // 迁移旧单账号
    var legacyAt = $persistentStore.read("wb_access_token");
    if (legacyAt) {
      var c = claims(legacyAt);
      var id = String(c.sub || c.userId || c.uid || "");
      if (id && !list.some(function (x) { return x.id === id; })) {
        list.push({ id: id, label: labelOf(c, id), at: legacyAt, rt: $persistentStore.read("wb_refresh_token") || "", updatedAt: 0 });
      }
    }
    return list;
  }
  function saveAccounts(list) {
    var ok = $persistentStore.write(JSON.stringify(list), "wb_accounts");
    // 回读校验：写入后必须能读回同样条数，否则重试一次
    var back = [];
    try { back = JSON.parse($persistentStore.read("wb_accounts") || "[]") || []; } catch (e) { back = []; }
    if (!Array.isArray(back) || back.length !== list.length) {
      ok = $persistentStore.write(JSON.stringify(list), "wb_accounts");
      try { back = JSON.parse($persistentStore.read("wb_accounts") || "[]") || []; } catch (e) { back = []; }
    }
    console.log("wb capture saved accounts=" + list.length + " readback=" + (Array.isArray(back) ? back.length : -1) + " writeOk=" + !!ok);
    return Array.isArray(back) && back.length === list.length;
  }
  function notifyNew(id, label, subtitle, count) {
    // 同账号 24 小时内只通知一次，isNew 也不能绕过
    var now = Date.now();
    var last = parseInt($persistentStore.read("wb_capture_notify_" + id) || "0", 10);
    if (now - last < 24 * 3600 * 1000) return;
    $persistentStore.write(String(now), "wb_capture_notify_" + id);
    $notification.post("WorkBuddy · " + label, subtitle,
      "已存 " + count + " 个账号，每天 08:05 签到、每 4 小时派猫，只存手机本地。");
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
      var changed2 = false;
      if (!found2) {
        found2 = { id: String(xuid), label: labelOf({}, xuid), at: "", rt: "", cookie: cookie, updatedAt: Date.now() };
        list2.push(found2);
        changed2 = true; // v5: 新账号必须落盘（v4 此处漏写导致刷屏）
      } else if (found2.cookie !== cookie) {
        found2.cookie = cookie;
        found2.updatedAt = Date.now();
        changed2 = true;
      }
      if (changed2) saveAccounts(list2);
      if (isNew2) notifyNew(String(xuid), found2.label, "新账号已捕获（网页会话）", list2.length);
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
          found = { id: id, label: label, at: at, rt: rt || "", cookie: cookie || "", updatedAt: Date.now() };
          list.push(found);
          changed = true;
        } else {
          if (found.at !== at) { found.at = at; changed = true; }
          if (rt && found.rt !== rt) { found.rt = rt; changed = true; }
          if (found.label !== label) { found.label = label; changed = true; }
          if (cookie && found.cookie !== cookie) { found.cookie = cookie; changed = true; }
          if (changed) found.updatedAt = Date.now();
        }
        if (changed) {
          saveAccounts(list);
          // 保留旧单账号键指向最近捕获账号，兼容旧脚本
          $persistentStore.write(at, "wb_access_token");
          if (rt) $persistentStore.write(rt, "wb_refresh_token");
        }
        if (isNew) notifyNew(id, label, "新账号 Token 已捕获", list.length);
      }
    }
  } catch (e) { console.log("wb capture error: " + e); }
  $done({});
})();
