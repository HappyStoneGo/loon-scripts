// WorkBuddy 派猫猫旅行（Loon cron，每 4 小时）
// 接口核实自 L0NE-6/WorkBuddy-Daily workbuddy_daily.py：
//   GET  https://www.workbuddy.cn/v2/activity/growth/buddy/travel/status  data.state: idle/traveling/arrived, record_id, arrive_at, server_now, daily_limit_reached
//   POST https://www.workbuddy.cn/v2/activity/growth/buddy/travel/claim   body {record_id} -> reward_credit
//   GET  https://www.workbuddy.cn/v2/activity/growth/buddy/travel/config  data.locations[0].id
//   POST https://www.workbuddy.cn/v2/activity/growth/buddy/travel/depart  body {location_id}
// token 只存手机本地 $persistentStore，不外传、不打印。timeout 单位毫秒。
var BASE = "https://www.workbuddy.cn";
var UA = "WorkBuddy/5.12.3 WorkBuddy/5.12.3 CLI/2.181.0";

var ACCT = "";
function notify(sub, body) { $notification.post("WorkBuddy 猫猫旅行" + (ACCT ? " · " + ACCT : ""), sub, body); }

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
function req(method, url, hdrs, body, cb) {
  var opt = { url: url, headers: hdrs, timeout: 20000 };
  if (body !== null && body !== undefined) opt.body = body;
  $httpClient[method](opt, function (err, resp, data) {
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
  req("post", "https://copilot.tencent.com/v2/plugin/auth/token/refresh", hdrs, "{}", function (err, status, json) {
    var inner = json && json.data;
    if (!err && json && json.code === 0 && inner && inner.accessToken) {
      $persistentStore.write(inner.accessToken, "wb_access_token");
      if (inner.refreshToken) $persistentStore.write(inner.refreshToken, "wb_refresh_token");
      return cb(inner.accessToken);
    }
    cb(null);
  });
}
function digReward(json) {
  if (!json) return null;
  if (json.reward_credit !== undefined) return json.reward_credit;
  var d = json.data || {};
  if (d.reward_credit !== undefined) return d.reward_credit;
  return null;
}
function depart(at) {
  req("get", BASE + "/v2/activity/growth/buddy/travel/config", headers(at), null, function (err, status, json) {
    var locs = (json && json.data && json.data.locations) || [];
    if (err || !locs.length) { notify("派猫失败", err ? ("网络错误：" + err) : "无目的地"); return $done({}); }
    req("post", BASE + "/v2/activity/growth/buddy/travel/depart", headers(at),
      JSON.stringify({ location_id: locs[0].id }), function (err2, status2, json2) {
        if (!err2 && json2 && json2.code === 0) {
          var d = json2.data || {};
          var hrs = Math.max(0, Math.floor(((d.arrive_at || 0) - (d.server_now || 0)) / 3600));
          notify("猫猫已出发", "约 " + hrs + " 小时后到达，下次自动领取积分。");
        } else {
          notify("派猫失败", err2 ? ("网络错误：" + err2) : ("HTTP " + status2 + " " + ((json2 && json2.msg) || "")));
        }
        $done({});
      });
  });
}
function run(at, retried) {
  req("get", BASE + "/v2/activity/growth/buddy/travel/status", headers(at), null, function (err, status, json) {
    if (err) { notify("旅行状态查询失败", "网络错误：" + err); return $done({}); }
    if (status === 401 && !retried) {
      return refresh(at, $persistentStore.read("wb_refresh_token"), function (newAt) {
        if (newAt) return run(newAt, true);
        notify("Token 已过期", "请打开一次 WorkBuddy 重新抓取 token。");
        $done({});
      });
    }
    if (!json || json.code !== 0) {
      notify("旅行状态查询失败", "HTTP " + status + " " + ((json && json.msg) || ""));
      return $done({});
    }
    var d = json.data || {};
    var state = String(d.state || "").toLowerCase();
    if (state === "traveling") {
      var mins = Math.max(0, Math.floor(((d.arrive_at || 0) - (d.server_now || 0)) / 60));
      console.log("traveling, remain mins=" + mins);
      return $done({});
    }
    if (state === "arrived") {
      if (!d.record_id) { notify("猫猫已到达", "状态缺少 record_id，本轮不领取。"); return $done({}); }
      return req("post", BASE + "/v2/activity/growth/buddy/travel/claim", headers(at),
        JSON.stringify({ record_id: d.record_id }), function (err2, status2, json2) {
          var reward = digReward(json2);
          if (!err2 && json2 && json2.code === 0 && reward !== null) {
            notify("领取旅行积分", "+" + reward + " 积分");
            if (!d.daily_limit_reached) return depart(at);
            return $done({});
          }
          notify("领取未确认", err2 ? ("网络错误：" + err2) : ("HTTP " + status2 + " " + ((json2 && json2.msg) || "")));
          $done({});
        });
    }
    if (state === "idle") {
      if (d.daily_limit_reached) { console.log("daily limit reached"); return $done({}); }
      return depart(at);
    }
    notify("旅行状态无法识别", state || "空");
    $done({});
  });
}

var at = $persistentStore.read("wb_access_token");
if (at) ACCT = acctLabel(at);
if (!at) {
  notify("还没有 Token", "先打开一次 WorkBuddy 抓取 token。");
  $done({});
} else {
  run(at, false);
}
