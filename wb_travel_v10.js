// WorkBuddy 派猫猫旅行（Loon cron，每 4 小时，多账号版）
// 接口核实自 L0NE-6/WorkBuddy-Daily workbuddy_daily.py：
//   GET  https://www.workbuddy.cn/v2/activity/growth/buddy/travel/status  data.state: idle/traveling/arrived, record_id, arrive_at, server_now, daily_limit_reached
//   POST https://www.workbuddy.cn/v2/activity/growth/buddy/travel/claim   body {record_id} -> reward_credit
//   GET  https://www.workbuddy.cn/v2/activity/growth/buddy/travel/config  data.locations[0].id
//   POST https://www.workbuddy.cn/v2/activity/growth/buddy/travel/depart  body {location_id}
// 多账号存 $persistentStore wb_accounts 数组，逐个串行；token 不外传、不打印。timeout 毫秒。
var BASE = "https://www.workbuddy.cn";
var UA = "WorkBuddy/5.12.3 WorkBuddy/5.12.3 CLI/2.181.0";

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
  var legacyAt = $persistentStore.read("wb_access_token");
  if (legacyAt) {
    var c = claims(legacyAt);
    var id = String(c.sub || c.userId || c.uid || "");
    if (id && !list.some(function (a) { return a.id === id; })) {
      list.push({ id: id, label: labelOf(c, id), at: legacyAt, rt: $persistentStore.read("wb_refresh_token") || "", updatedAt: 0 });
      saveAccounts(list);
    }
  }
  return list.filter(function (a) { return a && (a.at || a.cookie); });
}
function saveAccounts(list) { $persistentStore.write(JSON.stringify(list), "wb_accounts"); }
function headers(acct) {
  var h = {
    "Authorization": "Bearer " + acct.at,
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "Origin": BASE,
    "Referer": BASE + "/profile/growth-center",
    "User-Agent": UA,
    "X-User-Id": acct.id
  };
  if (!acct.at) delete h["Authorization"];
  if (acct.cookie) h["Cookie"] = acct.cookie;
  return h;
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
function refresh(acct, list, cb) {
  if (!acct.rt) return cb(false);
  var hdrs = {
    "X-Refresh-Token": acct.rt,
    "X-Auth-Refresh-Source": "plugin",
    "Content-Type": "application/json",
    "X-Domain": "www.workbuddy.cn",
    "User-Agent": UA,
    "Authorization": "Bearer " + acct.at,
    "X-User-Id": acct.id
  };
  req("post", "https://copilot.tencent.com/v2/plugin/auth/token/refresh", hdrs, "{}", function (err, status, json) {
    var inner = json && json.data;
    if (!err && json && json.code === 0 && inner && inner.accessToken) {
      acct.at = inner.accessToken;
      if (inner.refreshToken) acct.rt = inner.refreshToken;
      acct.updatedAt = Date.now();
      saveAccounts(list);
      return cb(true);
    }
    cb(false);
  });
}
function digReward(json) {
  if (!json) return null;
  if (json.reward_credit !== undefined) return json.reward_credit;
  var d = json.data || {};
  if (d.reward_credit !== undefined) return d.reward_credit;
  return null;
}

function fmtDur(sec){sec=Math.max(0,Math.floor(sec));var h=Math.floor(sec/3600),m=Math.floor(sec%3600/60);return h+"小时"+m+"分钟";}
var RESULTS=[];var RESULTMAP={};
function collect(acct,title,lines){
  var r=RESULTMAP[acct.id];
  if(!r){r={acct:acct,titles:[],lines:[]};RESULTMAP[acct.id]=r;RESULTS.push(r);}
  if(title)r.titles.push(title);
  (lines||[]).forEach(function(l){r.lines.push(l);});
  console.log("[WorkBuddy猫猫旅行] "+title+"\n账号："+acct.label+"（…"+String(acct.id).slice(-4)+"）\n"+(lines||[]).join("\n"));
}
function sendMerged(){
  if(!RESULTS.length)return;
  var body=RESULTS.map(function(r){
    return "【"+r.acct.label+" …"+String(r.acct.id).slice(-4)+"】"+r.titles.join(" → ")+(r.lines.length?"\n"+r.lines.join("\n"):"");
  }).join("\n\n");
  console.log("[WorkBuddy猫猫旅行] 合并通知\n"+body);
  $notification.post("WorkBuddy 猫猫旅行 · "+RESULTS.length+"个账号","",body);
}
function report(acct,title,lines){collect(acct,title,lines);}
function travelOne(acct, list, retried, done) {
  function notify(sub, body) { collect(acct, sub, [body]); }
  function depart() {
    req("get", BASE + "/v2/activity/growth/buddy/travel/config", headers(acct), null, function (err, status, json) {
      var locs = (json && json.data && json.data.locations) || [];
      if (err || !locs.length) { notify("派猫失败", err ? ("网络错误：" + err) : "无目的地"); return done(); }
      req("post", BASE + "/v2/activity/growth/buddy/travel/depart", headers(acct),
        JSON.stringify({ location_id: locs[0].id }), function (err2, status2, json2) {
          if (!err2 && json2 && json2.code === 0) {
            var d = json2.data || {};
            report(acct,"猫猫已出发",["回归：约 "+fmtDur((d.arrive_at||0)-(d.server_now||0))+"后","目的地："+(locs[0].name||locs[0].id)]);
          } else {
            notify("派猫失败", err2 ? ("网络错误：" + err2) : ("HTTP " + status2 + " " + ((json2 && json2.msg) || "")));
          }
          done();
        });
    });
  }
  req("get", BASE + "/v2/activity/growth/buddy/travel/status", headers(acct), null, function (err, status, json) {
    if (err) { notify("旅行状态查询失败", "网络错误：" + err); return done(); }
    if (status === 401 && !retried) {
      return refresh(acct, list, function (ok) {
        if (ok) return travelOne(acct, list, true, done);
        notify("Token 已过期", "请用该账号打开一次 WorkBuddy 重新抓取 token。");
        done();
      });
    }
    if (!json || json.code !== 0) {
      notify("旅行状态查询失败", "HTTP " + status + " " + ((json && json.msg) || ""));
      return done();
    }
    var d = json.data || {};
    var state = String(d.state || "").toLowerCase();
    if (state === "traveling") {
      report(acct,"猫猫旅行中",["回归：约 "+fmtDur((d.arrive_at||0)-(d.server_now||0))]);
      return done();
    }
    if (state === "arrived") {
      if (!d.record_id) { notify("猫猫已到达", "状态缺少 record_id，本轮不领取。"); return done(); }
      return req("post", BASE + "/v2/activity/growth/buddy/travel/claim", headers(acct),
        JSON.stringify({ record_id: d.record_id }), function (err2, status2, json2) {
          var reward = digReward(json2);
          console.log("[WorkBuddy猫猫旅行] "+acct.label+" 领取字段："+Object.keys((json2&&json2.data)||{}).join(","));
          if (!err2 && json2 && json2.code === 0) {
            report(acct,"领取旅行奖励",["本次获得："+(reward===null?"接口未返回":("+"+reward+" 积分"))]);
            if (!d.daily_limit_reached) return depart();
            return done();
          }
          notify("领取未确认", err2 ? ("网络错误：" + err2) : ("HTTP " + status2 + " " + ((json2 && json2.msg) || "")));
          done();
        });
    }
    if (state === "idle") {
      if (d.daily_limit_reached) { report(acct,"今日旅行次数已达上限",[]); return done(); }
      return depart();
    }
    notify("旅行状态无法识别", state || "空");
    done();
  });
}

var accounts = loadAccounts();
console.log("wb travel v10 accounts=" + accounts.length);
if (!accounts.length) {
  $notification.post("WorkBuddy 猫猫旅行", "还没有 Token", "先打开一次 WorkBuddy 抓取 token，多账号依次登录各打开一次。");
  $done({});
} else {
  var idx = 0;
  (function next() {
    if (idx >= accounts.length) { sendMerged(); return $done({}); }
    var acct = accounts[idx++];
    try {
      travelOne(acct, accounts, false, function () {
        if (typeof setTimeout === "function" && idx < accounts.length) setTimeout(next, 3000);
        else next();
      });
    } catch (e) {
      collect(acct,"旅行异常",[String(e).slice(0,100)]);
      next();
    }
  })();
}
