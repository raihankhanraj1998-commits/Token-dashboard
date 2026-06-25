const DASHBOARD_ID = "Raihan";
const DASHBOARD_PASS = "Raihan1995#";
const DATABASE_URL = "https://token-server-raihan-default-rtdb.asia-southeast1.firebasedatabase.app";
const REFRESH_MS = 3000;  // 1s -> 3s: ~3x less Firebase download, still live enough
const TOKEN_TTL_SECONDS = 120;
const CLAIM_HISTORY_TTL_SECONDS = 10;

const $ = id => document.getElementById(id);
let timer = null;
let cleanupRunning = false;

function nowSec(){ return Math.floor(Date.now() / 1000); }

function bdTime(seconds){
  if(!seconds) return "-";
  return new Date(seconds*1000).toLocaleString("en-GB", {
    timeZone:"Asia/Dhaka", year:"2-digit", month:"2-digit", day:"2-digit",
    hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:true
  });
}
function bdNow(){
  return new Date().toLocaleString("en-GB", {
    timeZone:"Asia/Dhaka", hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:true
  });
}
function shortToken(t){
  // V8 exact display: show full token same-to-same, no cut/shorten.
  return String(t || "N/A");
}
function enc(row){ return row?.encrypted_token || row?.encryptedToken || row?.c || row?.token || ""; }
function raw(row){ return row?.token || row?.raw_token || ""; }
function count(obj){ return obj ? Object.keys(obj).length : 0; }
function encCount(obj){ return obj ? Object.values(obj).filter(r => enc(r)).length : 0; }

function expiresAt(row){
  if(row?.expires_at) return row.expires_at;
  if(row?.created_at) return row.created_at + TOKEN_TTL_SECONDS;
  return nowSec() + TOKEN_TTL_SECONDS;
}
function remainingSec(row){
  return Math.max(0, expiresAt(row) - nowSec());
}
function countdownHtml(row){
  const left = remainingSec(row);
  let cls = "countdown";
  if(left <= 10) cls += " danger";
  else if(left <= 25) cls += " warn";
  return `<span class="${cls}">${left}s</span>`;
}

async function fbGet(path){
  const res = await fetch(`${DATABASE_URL}/${path}.json?ts=${Date.now()}`, {cache:"no-store"});
  if(!res.ok) throw new Error(`${path} read failed ${res.status}`);
  return await res.json();
}
// shallow=true downloads ONLY the keys ({key:true,...}), not the token values.
// Used to count the pool cheaply so the dashboard barely uses any download.
async function fbCount(path){
  const res = await fetch(`${DATABASE_URL}/${path}.json?shallow=true&ts=${Date.now()}`, {cache:"no-store"});
  if(!res.ok) return 0;
  const obj = await res.json();
  return obj && typeof obj === "object" ? Object.keys(obj).length : 0;
}
async function fbDelete(path){
  const res = await fetch(`${DATABASE_URL}/${path}.json`, {method:"DELETE"});
  if(!res.ok) throw new Error(`${path} delete failed ${res.status}`);
}
async function fbPatch(path, data){
  const res = await fetch(`${DATABASE_URL}/${path}.json`, {
    method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)
  });
  if(!res.ok) throw new Error(`${path} update failed ${res.status}`);
}
async function copyText(text, btn){
  await navigator.clipboard.writeText(text || "");
  const toast = $("copyToast");
  if(toast){
    toast.classList.add("show");
    clearTimeout(window.__copyToastTimer);
    window.__copyToastTimer = setTimeout(()=>toast.classList.remove("show"), 1300);
  }
  $("msg").textContent = "✓ Copied full token";
  clearTimeout(window.__copyMsgTimer);
  window.__copyMsgTimer = setTimeout(()=>$("msg").textContent="",1300);
  if(btn){
    const oldText = btn.textContent;
    btn.textContent = "✓ Copied";
    btn.classList.add("copied");
    const row = btn.closest(".token-row");
    if(row){
      row.classList.remove("copy-flash");
      void row.offsetWidth;
      row.classList.add("copy-flash");
    }
    setTimeout(()=>{ btn.textContent = oldText; btn.classList.remove("copied"); }, 1200);
  }
}
function calcClaimCounts(claimed){
  const out = { total:0, signin:0, slot:0 };
  if(!claimed) return out;
  for(const [type, group] of Object.entries(claimed)){
    if(!group) continue;
    for(const row of Object.values(group)){
      out.total++;
      if(type === "signin") out.signin++;
      if(type === "slot") out.slot++;
    }
  }
  return out;
}

// PERSISTENT status-bar get counters.
// Every claim gets a unique id under claimed_tokens/<type>/<id>. We see each
// claim at least once (the snapshot is fetched BEFORE the 10s history delete),
// tally it by id in localStorage, and never decrement. So the status bar
// totals survive the 10s history auto-delete and never reset to 0 — even if
// the server-side script_*_get increment never arrives. Only the history LIST
// (claimed_tokens) is what disappears after 10s, not these counters.
const GETS_KEY = "td_persistent_gets";
function loadGets(){
  try { return JSON.parse(localStorage.getItem(GETS_KEY)) || {}; } catch { return {}; }
}
function trackPersistentGets(claimed){
  const store = loadGets();
  store.seen   = store.seen   || {};
  store.signin = store.signin || 0;
  store.slot   = store.slot   || 0;
  store.total  = store.total  || 0;
  const n = nowSec();
  if(claimed){
    for(const [type, group] of Object.entries(claimed)){
      if(!group) continue;
      for(const [id, row] of Object.entries(group)){
        const uid = type + ":" + id;
        if(!(uid in store.seen)){
          const at = row?.claimed_at || n;
          store.seen[uid] = at;
          store.total++;
          if(type === "signin") store.signin++;
          if(type === "slot")   store.slot++;
          if(at > (store.lastGetAt || 0)) store.lastGetAt = at;
        }
      }
    }
  }
  // Prune ids older than 5 min so localStorage stays small (claims live only 10s).
  for(const [uid, ts] of Object.entries(store.seen)){
    if(ts && (ts + 300) < n) delete store.seen[uid];
  }
  localStorage.setItem(GETS_KEY, JSON.stringify(store));
  return store;
}

// Live monitors derived from the persistent store + current claimed snapshot:
//  • Get/min       — how many gets happened in the last 60s (script speed)
//  • Active Browsers — distinct claimed_by in the live 10s history (who's claiming)
//  • Last Get      — seconds since the most recent get (detect a stalled script)
function computeMonitors(store, claimed){
  const n = nowSec();
  let rate = 0;
  for(const ts of Object.values(store.seen || {})){
    if(ts && ts >= n - 60) rate++;
  }
  const lastAgo = store.lastGetAt ? Math.max(0, n - store.lastGetAt) : null;
  const browsers = new Set();
  if(claimed){
    for(const group of Object.values(claimed)){
      if(!group) continue;
      for(const row of Object.values(group)){ if(row?.claimed_by) browsers.add(row.claimed_by); }
    }
  }
  return { rate, lastAgo, browsers: browsers.size };
}

async function autoDeleteExpired(pools){
  if(cleanupRunning) return;
  cleanupRunning = true;

  try{
    const jobs = [];
    const n = nowSec();

    for(const [type, data] of Object.entries(pools || {})){
      if(!data) continue;
      for(const [id, row] of Object.entries(data)){
        if(expiresAt(row) <= n){
          jobs.push(fbDelete(`token_pool/${type}/${id}`));
        }
      }
    }

    if(jobs.length){
      await Promise.allSettled(jobs);
      await fbPatch("dashboard", {
        updated_at: n,
        last_auto_deleted_at: n,
        last_auto_deleted_count: jobs.length
      });
    }
  } finally {
    cleanupRunning = false;
  }
}

function filterAlive(data){
  if(!data) return null;
  const out = {};
  for(const [id,row] of Object.entries(data)){
    if(remainingSec(row) > 0) out[id] = row;
  }
  return Object.keys(out).length ? out : null;
}


async function autoDeleteClaimHistory(claimed){
  if(!claimed) return 0;
  const n = nowSec();
  const jobs = [];

  for(const [type, group] of Object.entries(claimed)){
    if(!group) continue;
    for(const [id, row] of Object.entries(group)){
      const claimedAt = row?.claimed_at || row?.created_at || 0;
      if(claimedAt && (claimedAt + CLAIM_HISTORY_TTL_SECONDS) <= n){
        jobs.push(fbDelete(`claimed_tokens/${type}/${id}`));
      }
    }
  }

  if(jobs.length){
    await Promise.allSettled(jobs);
    await fbPatch("dashboard", {
      updated_at: n,
      last_history_auto_deleted_at: n,
      last_history_auto_deleted_count: jobs.length
    });
  }
  return jobs.length;
}

function renderList(type, data, mountId, mode){
  const mount = $(mountId);
  let items = data ? Object.entries(data) : [];
  if(mode === "encrypted") items = items.filter(([id,row]) => enc(row));
  // V8: latest token first by created_at/generated_at so dashboard shows newest API upload first.
  items.sort((a,b)=>((b[1]?.created_at||b[1]?.generated_at||0)-(a[1]?.created_at||a[1]?.generated_at||0)));

  if(!items.length){
    mount.innerHTML = `<div class="muted">No token</div>`;
    return;
  }

  mount.innerHTML = items.map(([id,row], i) => {
    const value = mode === "encrypted" ? enc(row) : raw(row);
    const pc = row?.source_pc || "unknown";
    return `<div class="token-row" title="${String(value || "").replace(/"/g,"&quot;")}">
      <div class="token-main">${shortToken(value)}</div>
      <div class="token-sub">
        <span>#${i+1}</span>
        <span>PC: ${pc}</span>
        <span>${bdTime(row?.created_at)}</span>
        <span>left: ${countdownHtml(row)}</span>
      </div>
      <div class="actions">
        <button class="green" onclick="copyToken('${type}','${id}','${mode}', this)">Copy</button>
        <button class="orange" onclick="deleteToken('${type}','${id}')">Delete</button>
      </div>
    </div>`;
  }).join("");
}

function renderHistory(data){
  let rows = [];
  if(data){
    for(const [type, group] of Object.entries(data)){
      if(!group) continue;
      for(const [id,row] of Object.entries(group)) rows.push({type,id,...row});
    }
  }
  rows.sort((a,b)=>(b.claimed_at||0)-(a.claimed_at||0));
  rows = rows.slice(0,120);

  if(!rows.length){
    $("historyBox").innerHTML = `<div class="muted">No script get history</div>`;
    return;
  }

  // Token column removed: the token is no longer stored in history (saves download).
  $("historyBox").innerHTML = `<table><thead><tr>
    <th>#</th><th>Type</th><th>Mode</th><th>By</th><th>BD Time</th>
  </tr></thead><tbody>` + rows.map((r,i)=>`
    <tr>
      <td>${i+1}</td>
      <td>${r.type}</td>
      <td>${r.mode || "normal"}</td>
      <td>${r.claimed_by || "-"}</td>
      <td>${bdTime(r.claimed_at)}</td>
    </tr>`).join("") + `</tbody></table>`;
}

async function load(){
  try{
    $("bdNow").textContent = bdNow();
    // DOWNLOAD-LIGHT: pools are read SHALLOW (key-count only, a few bytes) instead
    // of pulling every token's full value every 3s. dashboard + claimed_tokens stay
    // full (both are small). Expired-token cleanup is handled by LocalCaptcha, so
    // the dashboard no longer needs the full pool values to delete them.
    const [dash, signinN, slotN, claimed] = await Promise.all([
      fbGet("dashboard"),
      fbCount("token_pool/signin"),
      fbCount("token_pool/slot"),
      fbGet("claimed_tokens")
    ]);

    await autoDeleteClaimHistory(claimed);

    $("signinCount").textContent = signinN;
    $("slotCount").textContent = slotN;

    // Status-bar get totals must NEVER reset when the 10s history auto-deletes.
    // We take the HIGHEST of three persistent sources so the count only ever
    // goes up: (1) the server-side dashboard counter (shared across machines),
    // (2) this dashboard's own localStorage tally (bulletproof locally), and
    // (3) the live claimed_tokens count (covers the very first second).
    const cc    = calcClaimCounts(claimed);
    const local = trackPersistentGets(claimed);
    const sg = Number(dash?.script_signin_get);
    const sl = Number(dash?.script_slot_get);
    const tg = Number(dash?.script_total_get);
    $("claimedSignin").textContent = Math.max(Number.isFinite(sg) ? sg : 0, local.signin, cc.signin);
    $("claimedSlot").textContent   = Math.max(Number.isFinite(sl) ? sl : 0, local.slot,   cc.slot);
    $("claimedTotal").textContent  = Math.max(Number.isFinite(tg) ? tg : 0, local.total,  cc.total);

    // Live monitors
    const mon = computeMonitors(local, claimed);
    $("getRate").textContent        = mon.rate;
    $("activeBrowsers").textContent = mon.browsers;
    const lg = $("lastGet");
    if(mon.lastAgo === null){ lg.textContent = "-"; lg.style.color = ""; }
    else {
      lg.textContent = mon.lastAgo + "s";
      // green if a get happened recently, red if the script looks stalled (>30s)
      lg.style.color = mon.lastAgo > 30 ? "#fb7185" : "#22c55e";
    }

    renderHistory(claimed);
  }catch(e){
    $("msg").textContent = e.message;
  }
}

window.copyToken = async (type,id,mode,btn) => {
  const row = await fbGet(`token_pool/${type}/${id}`);
  if(!row || remainingSec(row) <= 0){
    await fbDelete(`token_pool/${type}/${id}`);
    $("msg").textContent = "Expired token deleted.";
    await load();
    return;
  }
  await copyText(mode === "encrypted" ? enc(row) : raw(row), btn);
};
window.deleteToken = async (type,id) => {
  if(!confirm(`Delete this ${type} token?`)) return;
  await fbDelete(`token_pool/${type}/${id}`);
  await fbPatch("dashboard", {updated_at:nowSec()});
  await load();
};
window.deleteAll = async (type) => {
  if(!confirm(`Delete ALL ${type} tokens?`)) return;
  await fbDelete(`token_pool/${type}`);
  await fbPatch("dashboard", {[`${type}_count`]:0, updated_at:nowSec()});
  await load();
};

function showApp(){
  $("loginBox").classList.add("hidden");
  $("app").classList.remove("hidden");
  localStorage.setItem("td_login","1");
  load();
  timer = setInterval(load, REFRESH_MS);
}
function showLogin(){
  $("loginBox").classList.remove("hidden");
  $("app").classList.add("hidden");
  localStorage.removeItem("td_login");
  if(timer) clearInterval(timer);
  timer = null;
}
$("loginBtn").onclick = () => {
  if($("userId").value.trim() === DASHBOARD_ID && $("password").value === DASHBOARD_PASS){
    $("authError").textContent = "";
    showApp();
  } else {
    $("authError").textContent = "Wrong ID or password";
  }
};
$("logoutBtn").onclick = showLogin;
$("refreshBtn").onclick = load;
$("clearHistory").onclick = async () => {
  if(confirm("Clear history AND reset Get counters (Total/Signin/Slot) to 0?")){
    await fbDelete("claimed_tokens");
    // Reset BOTH counter sources so the status bar goes back to 0:
    //  1) the server-side persistent counters, 2) this dashboard's localStorage tally.
    try { await fbPatch("dashboard", { script_signin_get:0, script_slot_get:0, script_total_get:0, updated_at:nowSec() }); } catch(e){}
    try { localStorage.removeItem(GETS_KEY); } catch(e){}
    await load();
  }
};
$("password").addEventListener("keydown", e => { if(e.key === "Enter") $("loginBtn").click(); });
$("userId").addEventListener("keydown", e => { if(e.key === "Enter") $("loginBtn").click(); });

if(localStorage.getItem("td_login")==="1") showApp(); else showLogin();
