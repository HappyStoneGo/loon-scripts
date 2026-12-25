// WorkBuddy 每日签到（Loon cron，多账号版）
// 接口核实自 L0NE-6/WorkBuddy-Daily：
//   POST https://www.workbuddy.cn/v2/billing/meter/checkin-activity-status  body {}
//   POST https://www.workbuddy.cn/v2/billing/meter/daily-checkin            body {}
//   POST https://copilot.tencent.com/v2/plugin/auth/token/refresh          body {}
//        头 X-Refresh-Token / X-Auth-Refresh-Source: plugin / X-Domain: www.workbuddy.cn
// 多账号存 $persistentStore wb_accounts 数组，逐个串行签到；token 不外传、不打印。timeout 毫秒。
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
function post(url, hdrs, cb) {
  $httpClient.post({ url: url, headers: hdrs, body: "{}", timeout: 20000 }, function (err, resp, data) {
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
  post("https://copilot.tencent.com/v2/plugin/auth/token/refresh", hdrs, function (err, status, json) {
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

function pick(obj, keys){for(var i=0;i<keys.length;i++){if(obj&&obj[keys[i]]!==undefined&&obj[keys[i]]!==null)return obj[keys[i]];}return null;}
function fmt(v){return v===null||v===undefined?"接口未返回":String(v);}
function creditInfo(d){
  // total_credits 是本期签到活动累计积分，不是余额；真实剩余走 get-user-resource-summary 的 TotalCredits
  return {
    activityTotal: pick(d,["total_credits"]),
    today: pick(d,["daily_credit","today_credit","todayCredit","checkin_credit","reward_credit","credit"]),
    streak: pick(d,["streak_days","streakDays","continuous_days","sign_days"])
  };
}
function fetchBalance(acct, cb){
  var h=headers(acct);
  h["User-Agent"]="WorkBuddy/5.12.3"; h["X-Product"]="WorkBuddy"; h["X-IDE-Name"]="WorkBuddy"; h["X-IDE-Type"]="WorkBuddy";
  post(BASE+"/billing/meter/get-user-resource-summary",h,function(err,status,json){
    var d=(json&&json.data)||{};
    console.log("[WorkBuddy签到] 余额接口 status="+status+" code="+(json&&json.code)+" TotalCredits="+d.TotalCredits);
    var n=parseFloat(d.TotalCredits); var v=isNaN(n)?null:Math.round(n*100)/100;
    cb(v);
  });
}
var RESULTS=[];
function collect(acct,title,lines){RESULTS.push({acct:acct,title:title,lines:lines});console.log("[WorkBuddy签到] "+title+"\n"+lines.join("\n"));}
function sendMerged(){
  if(!RESULTS.length)return;
  var body=RESULTS.map(function(r){
    return "【"+r.acct.label+" …"+String(r.acct.id).slice(-4)+"】"+r.title+"\n"+r.lines.join("\n");
  }).join("\n\n");
  console.log("[WorkBuddy签到] 合并通知\n"+body);
  $notification.post("WorkBuddy 签到 · "+RESULTS.length+"个账号","",body);
}
function report(acct, title, info, done){
  fetchBalance(acct,function(balance){
    var lines=["剩余 "+fmt(balance)+" · 新增 +"+fmt(info.today),"累计 "+fmt(info.activityTotal)+(info.streak!==null?" · 连签 "+info.streak+" 天":"")];
    collect(acct,title,lines);
    if(done)done();
  });
}
function checkinOne(acct, list, retried, done) {
  function notify(sub, body) { collect(acct, sub, [body]); }
  post(BASE + "/v2/billing/meter/checkin-activity-status", headers(acct), function (err, status, json) {
    if (err) { notify("签到失败", "网络错误：" + err); return done(); }
    if (status === 401 && !retried) {
      return refresh(acct, list, function (ok) {
        if (ok) return checkinOne(acct, list, true, done);
        notify("Token 已过期", "请用该账号打开一次 WorkBuddy 重新抓取 token。");
        done();
      });
    }
    var data = (json && json.data) || {};
    console.log("[WorkBuddy签到] "+acct.label+" 状态字段："+Object.keys(data).join(","));
    if (data.active === false) { return report(acct,"签到活动未开启",creditInfo(data),done); }
    if (data.today_checked_in === true || data.today_checked_in === 1) {
      return report(acct,"今天已签到，跳过重复签到",creditInfo(data),done);
    }
    if (status < 200 || status >= 300) {
      notify("签到状态查询失败", "HTTP " + status + " " + ((json && json.msg) || ""));
      return done();
    }
    post(BASE + "/v2/billing/meter/daily-checkin", headers(acct), function (err2, status2, json2) {
      if (err2) { notify("签到失败", "网络错误：" + err2); return done(); }
      var d2 = (json2 && json2.data) || {};
      console.log("[WorkBuddy签到] "+acct.label+" 签到字段："+Object.keys(d2).join(","));
      if (json2 && json2.code === 0) {
        var info=creditInfo(d2);
        var st=creditInfo(data);
        if(info.activityTotal===null)info.activityTotal=st.activityTotal;
        if(info.streak===null)info.streak=st.streak;
        return report(acct,"签到成功",info,done);
      } else if (json2 && json2.code === 10001) {
        return report(acct,"今天已签到，跳过重复签到",creditInfo(d2),done);
      } else {
        notify("签到未成功", "HTTP " + status2 + " " + ((json2 && json2.msg) || ""));
      }
      done();
    });
  });
}

var accounts = loadAccounts();
console.log("wb checkin v10 accounts=" + accounts.length);
if (!accounts.length) {
  $notification.post("WorkBuddy 签到", "还没有 Token", "先打开一次 WorkBuddy 抓取 token，多账号依次登录各打开一次。");
  $done({});
} else {
  var idx = 0;
  (function next() {
    if (idx >= accounts.length) { sendMerged(); return $done({}); }
    var acct = accounts[idx++];
    try {
      checkinOne(acct, accounts, false, function () {
        if (typeof setTimeout === "function" && idx < accounts.length) setTimeout(next, 3000);
        else next();
      });
    } catch (e) {
      collect(acct,"签到异常",[String(e).slice(0,100)]);
      next();
    }
  })();
}
