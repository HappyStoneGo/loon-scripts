// WorkBuddy 每日签到（Loon cron）
// 接口核实自 L0NE-6/WorkBuddy-Daily：
//   POST https://www.workbuddy.cn/v2/billing/meter/checkin-activity-status  body {}
//   POST https://www.workbuddy.cn/v2/billing/meter/daily-checkin            body {}
//   POST https://copilot.tencent.com/v2/plugin/auth/token/refresh          body {}
//        头 X-Refresh-Token / X-Auth-Refresh-Source: plugin / X-Domain: www.workbuddy.cn
// token 只存手机本地 $persistentStore，不外传、不打印。
var BASE = "https://www.workbuddy.cn";
var UA = "WorkBuddy/5.12.3 WorkBuddy/5.12.3 CLI/2.181.0";

var ACCT = "";
function notify(sub, body) { $notification.post("WorkBuddy 签到" + (ACCT ? " · " + ACCT : ""), sub, body); }

function acctLabel(tok) {
  try {
    var p = tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    while (p.length % 4) p += "=";
    var c = JSON.parse(atob(p));
    var name = c.nickname || c.name || c.preferred_username || "";
    if (name) return String(name).slice(0, 20);
    if (c.email) return String(c.email).split("@")[0].slice(0, 4) + "***";
    var id = String(c.sub || c.userId || c.uid || "");
    if (id) return "账号…" + id.slice(-4);
  } catch (e) {}
  return "账号未知";
}
function uidOf(tok) {
  try {
    var p = tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    while (p.length % 4) p += "=";
    return JSON.parse(atob(p)).sub || "";
  } catch (e) { return ""; }
}
function headers(at) {
  return {
    "Authorization": "Bearer " + at,
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "Origin": BASE,
    "Referer": BASE + "/profile/growth-center",
    "User-Agent": UA,
    "X-User-Id": uidOf(at)
  };
}
function post(url, hdrs, cb) {
  $httpClient.post({ url: url, headers: hdrs, body: "{}", timeout: 20000 }, function (err, resp, data) {
    if (err) return cb(err, 0, null);
    var json = null;
    try { json = JSON.parse(data); } catch (e) {}
    cb(null, resp ? resp.status : 0, json);
  });
}
function refresh(at, rt, cb) {
  if (!rt) return cb(null);
  var hdrs = {
    "X-Refresh-Token": rt,
    "X-Auth-Refresh-Source": "plugin",
    "Content-Type": "application/json",
    "X-Domain": "www.workbuddy.cn",
    "User-Agent": UA
  };
  if (at) { hdrs["Authorization"] = "Bearer " + at; hdrs["X-User-Id"] = uidOf(at); }
  post("https://copilot.tencent.com/v2/plugin/auth/token/refresh", hdrs, function (err, status, json) {
    var inner = json && json.data;
    if (!err && json && json.code === 0 && inner && inner.accessToken) {
      $persistentStore.write(inner.accessToken, "wb_access_token");
      if (inner.refreshToken) $persistentStore.write(inner.refreshToken, "wb_refresh_token");
      return cb(inner.accessToken);
    }
    cb(null);
  });
}
function checkin(at, retried) {
  post(BASE + "/v2/billing/meter/checkin-activity-status", headers(at), function (err, status, json) {
    if (err) { notify("签到失败", "网络错误：" + err); return $done({}); }
    if (status === 401 && !retried) {
      return refresh(at, $persistentStore.read("wb_refresh_token"), function (newAt) {
        if (newAt) return checkin(newAt, true);
        notify("Token 已过期", "请打开一次 WorkBuddy（App/小程序/网页）重新抓取 token。");
        $done({});
      });
    }
    var data = (json && json.data) || {};
    if (data.active === false) { notify("签到活动未开启", ""); return $done({}); }
    if (data.today_checked_in === true || data.today_checked_in === 1) {
      notify("今天已签到", ""); return $done({});
    }
    if (status < 200 || status >= 300) {
      notify("签到状态查询失败", "HTTP " + status + " " + ((json && json.msg) || ""));
      return $done({});
    }
    post(BASE + "/v2/billing/meter/daily-checkin", headers(at), function (err2, status2, json2) {
      if (err2) { notify("签到失败", "网络错误：" + err2); return $done({}); }
      var d2 = (json2 && json2.data) || {};
      if (json2 && json2.code === 0 && (d2.credit !== undefined && d2.credit !== null)) {
        notify("签到成功", "+" + d2.credit + " 积分");
      } else if (json2 && json2.code === 10001) {
        notify("今天已签到", "");
      } else {
        notify("签到未成功", "HTTP " + status2 + " " + ((json2 && json2.msg) || ""));
      }
      $done({});
    });
  });
}

var at = $persistentStore.read("wb_access_token");
if (at) ACCT = acctLabel(at);
if (!at) {
  notify("还没有 Token", "先打开一次 WorkBuddy（App/小程序/网页 workbuddy.cn）抓取 token，再等次日 08:05 自动签到。");
  $done({});
} else {
  checkin(at, false);
}
