'use strict';
/* ============================================================
   Shark Tool 0.47 · 核心逻辑（Android 版）
   从原 Windows 版 Desk 类的逻辑逐项移植，界面与文案保持一致
   ============================================================ */
const RES = window.__RES;
const HUB = 'https://weibo.com/page/100808373ba70cf6a4eb2dd84d721919f7639e';
const LOGIN_URL = 'https://passport.weibo.cn/signin/login?entry=mweibo&r=https%3A%2F%2Fweibo.com%2F';
const HOME = 'https://weibo.com/';

const taskJS = RES.task;
const loginScript = RES.signin;
const nickScript = RES.nickname;
const WHO_SCRIPT = "(()=>{try{const c=window.$CONFIG||window.$config;const u=c?String(c.uid||c.oid||''):'';return /^[1-9]\\d{4,23}$/.test(u)?u:'';}catch(e){return '';}})()";
function libArr(name) { return RES[name].trim().split(/[\r\n]+/).filter(s => s.length > 0); }
const social = libArr('social');
const posts = libArr('posts');
const shares = libArr('shares');
const videos = libArr('videos');

// 后台保活：原生每 ~150ms 调一次 window.__pump()，把到期的 sleep 直接放行。
// App 退到后台/锁屏时 WebView 定时器会被系统降频甚至冻结，这样任务仍按原节奏走。
const __sleepers = [];
const sleep = ms => new Promise(r => {
  const o = { at: Date.now() + ms, done: false, r: null };
  o.r = () => {
    if (o.done) return;
    o.done = true;
    const i = __sleepers.indexOf(o);
    if (i >= 0) __sleepers.splice(i, 1);
    r();
  };
  __sleepers.push(o);
  setTimeout(o.r, ms);
});
window.__pump = function () {
  if (!__sleepers.length) return 0;
  const now = Date.now();
  for (let i = __sleepers.length - 1; i >= 0; i--) {
    const o = __sleepers[i];
    if (!o.done && o.at <= now) o.r();
  }
  return __sleepers.length;
};
function rnd(n) { return Math.floor(Math.random() * n); }

/* ---------------- 桥（原生 Android） ---------------- */
let _rid = 0;
const _pend = new Map();
function br(method, ...args) {
  return new Promise(res => {
    const id = ++_rid;
    _pend.set(id, res);
    try { Android.call(method, JSON.stringify(args), id); }
    catch (e) { _pend.delete(id); res(null); }
  });
}
window.__native = function (id, payload) {
  const r = _pend.get(id);
  if (!r) return;
  _pend.delete(id);
  let v;
  try { v = JSON.parse(payload); } catch (e) { v = payload; }
  r(v);
};
let execLast = '';
async function exec(code) {
  const v = await br('js', code);
  if (v === undefined || v === null) { execLast = 'null'; return execLast; }
  execLast = JSON.stringify(v);
  return execLast;
}
async function getUrl() { const u = await br('url'); return cleanUrl(u || ''); }
async function go(u) { await br('nav', u); }
function Q(s) {
  const enc = encodeURIComponent(String(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/'/g, '%27');
  return "decodeURIComponent('" + enc + "')";
}
function cleanUrl(v) { return (v || '').split(/[?#]/)[0].replace(/\/+$/, ''); }
function profileId(v) {
  const m = /^https:\/\/(?:m\.weibo\.cn|weibo\.com|www\.weibo\.com)\/(?:u|profile)\/([1-9][0-9]{4,23})$/.exec(cleanUrl(v));
  return m ? m[1] : '';
}
/* 微博帖子短码（base62，如 RwIzRCdcw）↔ 纯数字 mid（如 5377978559107212）
   手机 App 复制出来的是短码，网页版打开后地址就是数字 mid，两者是同一条微博 */
const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
function b62Dec(s) {
  let n = 0;
  for (const ch of String(s)) { const k = B62.indexOf(ch); if (k < 0) return -1; n = n * 62 + k; }
  return n;
}
function bidToMid(code) {
  const s = String(code || '');
  if (/^\d+$/.test(s)) return s;
  if (!/^[0-9a-zA-Z]{4,16}$/.test(s)) return '';
  const parts = [];
  for (let end = s.length; end > 0; end -= 4) parts.unshift(s.slice(Math.max(0, end - 4), end));
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const n = b62Dec(parts[i]);
    if (n < 0) return '';
    let t = String(n);
    if (i > 0) while (t.length < 7) t = '0' + t;
    out += t;
  }
  return /^\d{10,20}$/.test(out) ? out : '';
}
function postMidOf(url) {
  const m = /^https:\/\/(?:(?:www\.)?weibo\.com\/\d+|m\.weibo\.cn\/(?:detail|status))\/([0-9a-zA-Z]+)$/.exec(cleanUrl(url));
  return m ? bidToMid(m[1]) : '';
}
function SamePage(a, b) {
  const x = cleanUrl(a), y = cleanUrl(b);
  if (x === y) return true;
  const p = postMidOf(x), q = postMidOf(y);
  return !!p && p === q;
}

/* ---------------- 本机文件（localStorage 下的独立账号目录） ---------------- */
const store = {
  k(slot, name) { return 'f:' + slot + '/' + name; },
  exists(slot, name) { return localStorage.getItem(this.k(slot, name)) !== null; },
  read(slot, name) { const v = localStorage.getItem(this.k(slot, name)); return v === null ? '' : v; },
  write(slot, name, v) { localStorage.setItem(this.k(slot, name), String(v)); },
  append(slot, name, v) { this.write(slot, name, this.read(slot, name) + String(v)); },
  del(slot, name) { localStorage.removeItem(this.k(slot, name)); },
  names(slot) {
    const p = 'f:' + slot + '/', out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(p)) out.push(k.slice(p.length));
    }
    return out;
  },
  slots() {
    const set = [];
    const seen = new Set();
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      let m = /^f:(slot-[^/]+)\//.exec(k || '');
      if (!m) m = /^d:(slot-[^/]+)$/.exec(k || '');
      if (m && !seen.has(m[1])) { seen.add(m[1]); set.push(m[1]); }
    }
    return set;
  },
  mkdir(slot) { localStorage.setItem('d:' + slot, '1'); },
  removeSlot(slot) {
    this.names(slot).forEach(n => this.del(slot, n));
    localStorage.removeItem('d:' + slot);
  }
};
const rootFile = {
  exists: n => localStorage.getItem('r:' + n) !== null,
  read: n => { const v = localStorage.getItem('r:' + n); return v === null ? '' : v; },
  write: (n, v) => localStorage.setItem('r:' + n, String(v)),
  del: n => localStorage.removeItem('r:' + n)
};

/* ---------------- 全局状态 ---------------- */
const S = {
  dir: '', uid: '', detected: '', loginOwner: '', candidateId: '', candidateName: '',
  waiting: false, probing: false, busy: false, group: false, paused: false, stop: false,
  moving: false, queueing: false, abort: false, reviewing: false, pendingReason: '',
  expanded: false, autoFit: false, loadingRate: false, readingDraft: false,
  runningSingle: false, loadingNames: false, againNames: false,
  tab: 0, used: new Set(), ids: [], reserved: [], latestStatus: '',
  commentText: '', firstShare: '', secondShare: '',
  videoPick: [0, 0], singleKeys: []
};

/* 表单字段（对应 WinForms 控件） */
const F = {
  kind: 1, caption: '', link: '', scope: 0, many: 0, emoji: 0,
  topic1: '', topic2: '', sep: '', at1: '', at2: '',
  qty: 0, roundCount: 1, intervalBox: 30, breakBox: 30, postUnit: 1,
  copy: false, advanced: false,
  cadence: 0, hours: 6, clock: '09:00', once: '', mode: 0,
  task: { check: true, comment: false, repost: true, post: true },
  onlyZero: true
};
const KIND_NAMES = ['签到', '转发', '评论', '点赞', '发帖'];
const kindText = () => KIND_NAMES[F.kind] || '转发';
const VALID_KINDS = ['签到', '评论', '发帖', '转发', '点赞'];

/* ---------------- 基础工具 ---------------- */
function pad2(n) { return String(n).padStart(2, '0'); }
function Day() { const d = new Date(); return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }
function nowStr() { const d = new Date(); return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function mmdd() { const d = new Date(); return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }

function Count(s) {
  return (s.replace(/https?:\/\/\S+|www\.\S+|#[^#\r\n]+#/gi, ' ').match(/[A-Za-z]+(?:['’\-][A-Za-z]+)*/g) || []).length;
}
function FormatPost(raw, video) {
  let text = raw.trim().replace(/\r\n/g, '\n');
  const m = /https?:\/\/video\.weibo\.com\/\S+/i.exec(text);
  if (m) { video = m[0]; text = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim(); }
  text = text.replace(/\s*@余宇涵\s*$/, '').trim();
  const m2 = /^(?:💙\s*)?(#[^#\r\n]+#)\s*(?:💙\s*)?(#[^#\r\n]+#)\s*([\s\S]+)$/.exec(text);
  if (m2) text = '💙' + m2[1] + '💙' + m2[2] + '\n\n' + m2[3].trim();
  return text + '\n\n@余宇涵' + (video ? ' ' + video : '');
}
function Prepared(n) { return FormatPost(posts[n], '').replace(/\n/g, '\r\n'); }
function LibraryPost(text) {
  let value = text.trim().replace(/\r\n/g, '\n');
  for (const v of videos) {
    if (value.endsWith(' ' + v)) { value = value.slice(0, value.length - v.length - 1); break; }
  }
  return posts.some(x => FormatPost(x, '') === value);
}

/* ---------------- 账号与昵称 ---------------- */
function PathOf(n) { return n; }
function ReadName(folder) {
  try {
    const f = 'nickname.txt';
    if (!store.exists(folder, f)) return '';
    const a = store.read(folder, f).split(/\r?\n/);
    if (a.length === 3 && a[0] === store.read(folder, 'uid')) return a[2];
  } catch (e) { }
  return '';
}
function DisplayAccount(id) {
  const name = ReadName(id);
  const num = Users.indexOf(id) + 1;
  if (name === '') {
    if (store.exists(id, 'uid')) return '昵称待识别 · ' + num;
    return '待绑定 ' + num;
  }
  return name;
}
let Users = [];
function ListUsers(chosen) {
  Users = store.slots().filter(s => !store.exists(s, 'removed'));
  if (Users.length === 0) { NewUser(); return; }
  const idx = Math.max(0, Users.indexOf(chosen));
  UI.setUsersList(Users, idx);
  const sel = Users[idx];
  if (sel && sel !== S.dir && !S.moving) Switch();
}
function NewUser() {
  let slot;
  do {
    let g = '';
    for (let i = 0; i < 8; i++) g += '0123456789abcdef'[rnd(16)];
    slot = 'slot-' + g;
  } while (store.slots().includes(slot));
  store.mkdir(slot);
  ListUsers(slot);
}
function SaveName(folder, account, text, manual) {
  if (folder && store.exists(folder, 'uid') && !store.exists(folder, 'removed') && store.read(folder, 'uid') === account) {
    const f = 'nickname.txt';
    if (!manual && store.exists(folder, f)) {
      const a = store.read(folder, f).split(/\r?\n/);
      if (a.length === 3 && a[0] === account && ((a[1] === 'manual' && !/^账号\s*\d+$/.test(a[2])) || a[2] === text)) return;
    }
    if (text === '' && manual) {
      store.del(folder, f);
    } else {
      if (text === '' || text.length > 64 || /[\r\n]|^(?:UID\s*)?\d+$/i.test(text)) return;
      store.write(folder, f, [account, manual ? 'manual' : 'auto', text].join('\n'));
    }
    RedrawNames();
  }
}
function LoadNames() {
  if (S.loadingNames) { S.againNames = true; return; }
  S.loadingNames = true;
  (async () => {
    try {
      const page = cleanUrl(await getUrl());
      const pid = profileId(page);
      if (!pid) return;
      for (const id of Users.slice()) {
        if (store.exists(id, 'removed') || !store.exists(id, 'uid')) continue;
        const account = store.read(id, 'uid');
        if (account !== pid || !/^[1-9]\d{4,23}$/.test(account)) continue;
        try {
          let last = '';
          for (let i = 0; i < 16; i++) {
            if (i > 0) await sleep(600);
            if (cleanUrl(await getUrl()) !== page) break;
            const raw = await exec(nickScript + '(' + Q(account) + ',true)');
            if (raw && raw.length >= 3 && raw[0] === '"') {
              const name = decodeURIComponent(raw.replace(/^"|"$/g, ''));
              if (name && name === last) { SaveName(id, account, name, false); break; }
              last = name;
            }
          }
        } catch (e) { }
      }
    } finally {
      S.loadingNames = false;
      if (S.againNames) { S.againNames = false; LoadNames(); }
    }
  })();
}

/* ---------------- 任务记录 ---------------- */
function MarkerName(x, day) {
  if (x.runId && (x.kind === '转发' || x.kind === '评论' || x.kind === '发帖')) return day + '-' + x.kind + '-R' + x.runId + '.receipt';
  if (x.kind === '点赞') return day + '-点赞-V' + x.commentKey + '.receipt';
  return day + '-' + x.kind + '-' + (x.kind === '发帖' ? ('S' + x.slot) : new URL(x.url).pathname.split('/').filter(Boolean).pop()) + '.receipt';
}
function MarkerExists(x, day) { return store.exists(S.dir, MarkerName(x, day)); }
function Today(k) {
  const pre = Day() + '-' + k + '-';
  return store.names(S.dir).filter(f => {
    if (!f.startsWith(pre) || !f.endsWith('.receipt')) return false;
    if (k === '转发' || k === '评论') return !/-(?:转发|评论)-R(?:[0-9a-f]{32}|Multi[A-Za-z0-9]+)\.receipt$/.test(f);
    return true;
  }).length;
}

/* ---------------- 文案随机 ---------------- */
function RandomComment() {
  let t;
  do { t = social[rnd(social.length)]; }
  while (t === S.commentText || t === S.firstShare || t === S.secondShare);
  S.commentText = t;
}
function ShuffleReposts() {
  const arr = shares.filter(t => t !== S.commentText);
  const n = rnd(arr.length);
  S.firstShare = arr[n];
  S.secondShare = arr[(n + 1 + rnd(arr.length - 1)) % arr.length];
}
function RandomTexts() {
  ShuffleReposts();
  RandomComment();
  const a = rnd(posts.length);
  const b = (a + 1 + rnd(posts.length - 1)) % posts.length;
  F.draft0 = Prepared(a);
  F.draft1 = Prepared(b);
}
function RandomVideo(i) {
  let num;
  do { num = 1 + rnd(videos.length); } while (num === S.videoPick[i] || num === S.videoPick[1 - i]);
  S.videoPick[i] = num;
}
function ChooseVideos() { RandomVideo(0); RandomVideo(1); }
function SelectedVideo(i) { const idx = S.videoPick[i]; return idx > 0 ? videos[idx - 1] : ''; }
function PostBody(i) {
  const text = String(i === 0 ? (F.draft0 || '') : (F.draft1 || '')).trim().replace(/\r\n/g, '\n');
  return FormatPost(text, SelectedVideo(i));
}

/* ---------------- 频率设置 ---------------- */
function RatePath() { return 'frequency-' + F.kind + '-' + F.many + '.txt'; }
function SaveRate() {
  if (S.loadingRate || S.readingDraft || F.kind < 1) return;
  try {
    rootFile.write(RatePath(), [F.qty, F.roundCount, F.intervalBox, F.breakBox, F.postUnit].join('\n'));
  } catch (e) {
    Note('执行频率保存失败，请检查本机目录权限');
  }
}
function LoadRate() {
  S.loadingRate = true;
  try {
    const qtyMin = F.many !== 0 ? 0 : 1;
    const flag = F.kind === 3 && F.many === 0;
    const mins = [qtyMin, 1, 1, 0];
    const maxs = [40, 40, 3600, 1440];
    let arr = [0, 1, 0, 30, 1];
    arr[0] = flag ? 15 : qtyMin;
    arr[2] = flag ? 3 : (F.kind !== 4 ? 30 : 1);
    try {
      const rp = RatePath();
      if (rootFile.exists(rp)) {
        const saved = rootFile.read(rp).split(/\r?\n/).map(x => parseInt(x, 10));
        if (saved.length === 5 && saved[4] >= 0 && saved[4] <= 1 &&
          [0, 1, 2, 3].every(i => saved[i] >= mins[i] && saved[i] <= maxs[i])) arr = saved;
      }
    } catch (e) { Note('无法读取执行频率，已使用初始值'); }
    F.qty = arr[0]; F.roundCount = arr[1]; F.intervalBox = arr[2]; F.breakBox = arr[3]; F.postUnit = arr[4];
  } finally { S.loadingRate = false; }
}
function ResetSingle() {
  F.caption = '余宇涵 ' + mmdd() + ' ' + kindText();
  F.link = '';
  F.scope = 0; F.emoji = 0; F.many = 0;
  F.topic1 = ''; F.topic2 = ''; F.sep = ''; F.at1 = ''; F.at2 = '';
  LoadRate();
  F.copy = false; F.advanced = false;
  if (typeof UI !== 'undefined' && UI.singleLayout) UI.singleLayout();
}

/* ---------------- 链接 / 轮次 / 装饰 / 草稿 ---------------- */
const LINK_RE = /^https:\/\/(?:(?:www\.)?weibo\.com\/\d+|m\.weibo\.cn\/(?:status|detail))\/[a-zA-Z0-9]+$/;
function Links() {
  const list = [];
  for (const raw of String(F.link).split(/[\r\n]+/)) {
    if (raw.trim() === '') continue;
    let t = cleanUrl(raw.trim());
    if (/^(?:www\.)?weibo\.com\//.test(t) || /^m\.weibo\.cn\//.test(t)) t = 'https://' + t;
    t = t.replace(/^http:\/\//, 'https://');
    if (!LINK_RE.test(t)) throw new Error('请每行填写一个微博详情链接');
    t = t.replace('https://www.weibo.com/', 'https://weibo.com/');
    // 手机复制的短码链接统一换成网页版同一条微博的数字 mid 地址，粘贴后直接执行即可
    const mm = /^https:\/\/weibo\.com\/(\d+)\/([0-9a-zA-Z]+)$/.exec(t);
    const md = /^https:\/\/m\.weibo\.cn\/(detail|status)\/([0-9a-zA-Z]+)$/.exec(t);
    if (mm) {
      const mid = bidToMid(mm[2]);
      if (!mid) throw new Error('无法识别这条微博链接：' + raw.trim());
      t = 'https://weibo.com/' + mm[1] + '/' + mid;
    } else if (md) {
      const mid = bidToMid(md[2]);
      if (!mid) throw new Error('无法识别这条微博链接：' + raw.trim());
      t = 'https://m.weibo.cn/' + md[1] + '/' + mid;
    }
    if (!list.some(x => x === t || SamePage(x, t))) list.push(t);
  }
  if (list.length === 0) throw new Error('请先粘贴微博详情链接');
  if (F.many === 0 && list.length !== 1) throw new Error('单条模式只接受一个地址，请保留要操作的那条微博');
  return list;
}
function Rounds(available) {
  if (available === 0) throw new Error('当前没有可用微博，请检查链接或超话列表');
  if (F.many === 0) return Array.from({ length: F.roundCount }, () => F.qty);
  const rounds = F.roundCount, qty = F.qty;
  if (available < rounds || qty * rounds > available) {
    throw new Error('已有 ' + available + ' 条不同微博，本次至少需要 ' + Math.max(1, qty) * rounds + ' 条，请调整数量或轮数');
  }
  const arr = [];
  for (let i = 0; i < rounds; i++) arr.push(qty <= 0 ? Math.floor(available / rounds) + (i >= available % rounds ? 0 : 1) : qty);
  if (arr[0] > 40) throw new Error('每轮最多 40 条，请增加轮数');
  return arr;
}
function Decorate(t) {
  if (!F.advanced) return t;
  if (F.emoji > 0) t += (F.emoji !== 2 && (F.emoji !== 1 || rnd(2) !== 0)) ? ' ❤️' : ' 😊';
  const topics = [F.topic1, F.topic2].map(b => b.trim().replace(/^#+|#+$/g, '')).filter(v => v !== '').map(v => '#' + v + '#');
  t = t + ' ' + topics.join(F.sep);
  for (const box of [F.at1, F.at2]) {
    const v = String(box).trim().replace(/^@+|@+$/g, '');
    if (v !== '') t = t + ' @' + v;
  }
  return t.trim();
}
function PostTasks() {
  const list = [], deck = [];
  const text = SelectedVideo(0);
  for (let round = 1; round <= F.roundCount; round++) {
    for (let k = 0; k < F.qty; k++) {
      if (deck.length === 0) for (let i = 0; i < posts.length; i++) deck.push(i);
      const idx = rnd(deck.length);
      const body = FormatPost(posts[deck[idx]], text);
      deck.splice(idx, 1);
      if (!LibraryPost(body) || !body.includes('#畅所余言#') || !/#余宇涵[^#\r\n]+#/.test(body)) {
        throw new Error('请保留两个话题并填写 15–20 个英文词');
      }
      const it = new Item('发帖', HUB, body, '仅发超话，不同步微博\n');
      it.round = round;
      let g = '';
      for (let i = 0; i < 32; i++) g += '0123456789abcdef'[rnd(16)];
      it.runId = g;
      list.push(it);
    }
  }
  return list;
}
const DRAFT_FIELDS = ['kind', 'caption', 'scope', 'many', 'link', 'copy', 'advanced', 'emoji', 'topic1', 'topic2', 'sep', 'at1', 'at2', 'qty', 'intervalBox', 'roundCount', 'breakBox'];
function draftValue(k) {
  if (k === 'kind') return kindText();
  if (k === 'scope') return ['微博原文', '余宇涵超话帖子'][F.scope] || '微博原文';
  if (k === 'many') return ['单条微博', '多条微博'][F.many] || '单条微博';
  if (k === 'emoji') return ['不加表情', '随机', '开心', '示爱'][F.emoji] || '不加表情';
  if (k === 'copy' || k === 'advanced') return String(!!F[k]);
  if (k === 'intervalBox' && kindText() === '发帖' && F.postUnit === 1) return 'min' + F.intervalBox;
  return String(F[k] === undefined ? '' : F[k]);
}
function DraftFile(save) {
  S.readingDraft = !save;
  try {
    if (save) {
      const out = DRAFT_FIELDS.map(k => btoa(unescape(encodeURIComponent(draftValue(k)))));
      store.write(S.dir, 'draft23', out.join('\n'));
    } else {
      let raw = store.exists(S.dir, 'draft23') ? store.read(S.dir, 'draft23') : store.read(S.dir, 'draft19');
      if (!store.exists(S.dir, 'draft23') && !store.exists(S.dir, 'draft19')) throw new Error('no draft');
      let list = raw.split(/\r?\n/);
      if (list.length === 18) {
        list.splice(6, 1);
        list[13] = btoa('0');
        list[15] = btoa('1');
      }
      for (let i = 0; i < DRAFT_FIELDS.length; i++) {
        const k = DRAFT_FIELDS[i];
        let text = decodeURIComponent(escape(atob(list[i])));
        if (k === 'intervalBox' && kindText() === '发帖') {
          F.postUnit = text.startsWith('min') ? 1 : 0;
          if (F.postUnit === 1) text = text.slice(3);
        }
        if (k === 'qty' && text === '0' && F.many === 0) text = '1';
        if (k === 'copy' || k === 'advanced') F[k] = /^true$/i.test(text);
        else if (k === 'kind') { const ix = KIND_NAMES.indexOf(text); F.kind = ix >= 0 ? ix : 0; }
        else if (k === 'scope') F.scope = text === '余宇涵超话帖子' ? 1 : 0;
        else if (k === 'many') F.many = text === '多条微博' ? 1 : 0;
        else if (k === 'emoji') F.emoji = Math.max(0, ['不加表情', '随机', '开心', '示爱'].indexOf(text));
        else if (['qty', 'intervalBox', 'roundCount', 'breakBox'].includes(k)) F[k] = parseInt(text, 10) || 0;
        else F[k] = text;
      }
      if (!F.advanced) { F.scope = 0; F.copy = false; }
      UI.singleLayout && UI.singleLayout();
    }
    Note(save ? '已保存到当前账号' : '已恢复当前账号草稿');
  } catch (e) {
    Note('没有可用草稿或无法访问文件');
  } finally { S.readingDraft = false; }
}

/* ---------------- 内容类 Item ---------------- */
class Item {
  constructor(k, u, b = '', i = '') {
    this.quote = ''; this.kind = k; this.url = u; this.body = b; this.info = i;
    this.slot = 0; this.round = 0; this.commentKey = ''; this.runId = '';
  }
  summary() {
    return (this.round <= 0 ? '' : '第 ' + this.round + ' 轮 · ') + (this.kind !== '点赞' ? this.kind : '评论点赞') +
      '  ' + this.url + '\n' + this.info + ' ' + this.body;
  }
}

/* ---------------- 核心驱动（对应异步流程） ---------------- */
async function Gate() {
  while (S.paused && !S.stop) await sleep(150);
  if (S.stop) { const e = new Error('已停止'); e.cancel = true; throw e; }
}
async function Delay(seconds) {
  for (let i = seconds; i > 0; i--) {
    await Gate();
    if (i % 10 === 0 || i === seconds) Note('等待 ' + i + ' 秒后继续');
    await sleep(1000);
  }
}
async function Verified() {
  if (!(await LoadPage(HUB))) return false;
  for (let i = 0; i < 8; i++) {
    await exec(loginScript);
    if (execLast === '"' + S.uid + '"') return true;
    await sleep(350);
  }
  return false;
}

async function LoadPage(url) {
  if (!SamePage(await getUrl(), url)) await go(url);
  for (let i = 0; i < 65; i++) {
    await Gate();
    await sleep(250);
    const flag = SamePage(await getUrl(), url);
    if (flag && (await exec("document.readyState!=='loading'")) === 'true') return true;
  }
  return false;
}
// 任务脚本(45KB)每页只安装一次，之后按名字调用；避免每次轮询都重新解析编译（手机发烫变卡的主因之一）
const YU_LIB = "window.__yuSleep=window.__yuSleep||function(ms,r){var q=window.__yuQ||(window.__yuQ=[]);var o={at:Date.now()+ms,r:r,done:false};q.push(o);setTimeout(function(){if(!o.done){o.done=true;r();}},ms);};" +
  "window.__yuPump=window.__yuPump||function(){var q=window.__yuQ||[],now=Date.now();for(var i=q.length-1;i>=0;i--){var o=q[i];if(!o.done&&o.at<=now){o.done=true;q.splice(i,1);o.r();}}};" +
  "try{var _yh=function(){return false},_yv=function(){return 'visible'};Object.defineProperty(Document.prototype,'hidden',{get:_yh,configurable:true});Object.defineProperty(Document.prototype,'visibilityState',{get:_yv,configurable:true});Object.defineProperty(Document.prototype,'webkitHidden',{get:_yh,configurable:true});Object.defineProperty(Document.prototype,'webkitVisibilityState',{get:_yv,configurable:true});}catch(e){}";
async function EnsureTask() {
  try {
    const t = await exec('typeof window.__yutask + "|" + typeof window.__yuPump');
    if (t === '"function|function"') return true;
    await exec(YU_LIB + 'window.__yutask=' + taskJS);
  } catch (e) { }
  return true;
}
async function Probe(item, mode) {
  const target = new URL(item.url).pathname;
  const cmd = '(window.__yutask||function(){return Promise.resolve("网页脚本未就绪")})(' + Q(mode) + ',' + Q(item.kind) + ',' + Q(target) + ',' +
    Q(item.kind === '点赞' ? item.commentKey : item.body) + ',' + Q(S.uid) + ',' + Q(item.quote) + ',' +
    ((item.kind === '发帖' && LibraryPost(item.body)) ? 'true' : 'false') + ')';
  let g = '';
  for (let i = 0; i < 32; i++) g += '0123456789abcdef'[rnd(16)];
  const i = 'yu' + g;
  if (!SamePage(await getUrl(), item.url) || S.stop) return '页面变化或停止';
  await EnsureTask();
  await exec('window.yuStopped=false;window.' + i + '=null;' + cmd +
    '.then(r=>window.' + i + '=encodeURIComponent(r)).catch(e=>window.' + i +
    "=encodeURIComponent('网页脚本中断 · '+(['TypeError','RangeError','ReferenceError','SyntaxError'].includes(e&&e.name)?e.name:'未知异常')))");
  const limit = item.kind === '点赞' ? 35 : 125;
  for (let j = 0; j < limit; j++) {
    await sleep(220);
    const nowUrl = await getUrl();
    if (!SamePage(nowUrl, item.url) || S.stop) {
      const at = S.stop ? '' : ('（当前 ' + nowUrl.replace(/^https:\/\//, '').slice(0, 80) + '）');
      return '网页跳转或停止，请核对' + at;
    }
    const r = await exec('window.' + i);
    if (r !== 'null') {
      let s = r;
      try { if (s.startsWith('"')) s = JSON.parse(s); } catch (e) { }
      const text2 = decodeURIComponent(String(s).replace(/^"|"$/g, ''));
      const k = text2.indexOf('\u001e');
      if (k >= 0 && item.kind === '转发') { item.quote = text2.slice(k + 1); return text2.slice(0, k); }
      return text2;
    }
  }
  return '页面响应超时';
}
async function Ready(item, mode) {
  if (!(await LoadPage(item.url))) {
    let at = '';
    try { at = cleanUrl(await getUrl()).replace(/^https?:\/\//, '').slice(0, 80); } catch (e) { }
    return '未到达目标页，请检查登录或网页限制' + (at ? '（当前 ' + at + '）' : '');
  }
  let r = '';
  let i = 0;
  let extra = 0;
  while (i < 18 || extra > 0) {
    await Gate();
    r = await Probe(item, mode);
    if (item.kind === '点赞' && (r === '页面响应超时' || r.startsWith('网页脚本中断'))) return r;
    if (mode === 'zero' && i >= 4) break;
    if (item.kind === '点赞' && mode === 'detect' && i >= 3 && !r.startsWith('已定位') && !r.includes('已点赞')) {
      if (r.includes('不在当前列表')) return '原一级评论已离开列表，请重新读取，未点击';
      break;
    } else {
      if (r.includes('请先处理超话页弹窗') ||
        (r.startsWith('评论行 ') && r.includes(' · 已赞 ') && !r.includes(' · 已赞 0 · ')) ||
        r.startsWith('LIST ') || r.startsWith('已定位') || r.includes('已点赞') ||
        r.includes('已签到') || r.includes('账号不符') || r.includes('验证') || r.includes('频繁') || r.includes('账号异常')) break;
      const slow = (r.includes('入口 0') && r.includes('编辑框 0'));
      await sleep(slow ? 650 : 440);
      i++;
      if (i >= 18) {
        if (extra > 0) extra--;
        else if (slow && item.kind !== '点赞') extra = 24;
      }
    }
  }
  return r;
}

async function CheckLike(x) {
  if (S.stop || !SamePage(await getUrl(), x.url)) return '页面已变化，请核对';
  Note('原页复查评论赞 · ' + x.info);
  let hits = 0;
  for (let i = 0; i < 18; i++) {
    await sleep(500);
    if (S.stop || !SamePage(await getUrl(), x.url)) return '页面变化，请核对评论赞';
    const state = await Probe(x, 'detect');
    if (state === '页面响应超时' || state.startsWith('网页脚本中断')) return state + '，请核对评论赞';
    if (state === '网页显示已点赞') { if (++hits === 3) return '网页提示点赞完成，待本人核对'; }
    else {
      hits = 0;
      if (state.includes('验证') || state.includes('账号不符') || state.includes('频繁') || state.includes('账号异常')) return state;
      if (state.includes('不在当前列表') && i >= 3) break;
    }
  }
  return '原页未确认已赞，请查看原评论';
}
function WaitSeconds(before, next, interval, rest) { return before.round !== next.round ? rest * 60 : interval; }

async function Execute(jobs, day, interval = 0, rest = 0) {
  setPlan(jobs);
  const quotes = {}, pinned = {};
  let current = '任务', done = 0, skips = 0;
  try {
    let i = 0;
    while (i < jobs.length) {
      let x = jobs[i];
      startStep(x.round);
      current = x.kind;
      await Gate();
      Note((i + 1) + '/' + jobs.length + ' · ' + x.kind + ' · 检查入口');
      if (i > 0) { await Delay(WaitSeconds(jobs[i - 1], x, interval, rest)); await Gate(); }
      if (x.round > 0) Note('第 ' + x.round + ' 轮 · ' + x.kind + ' · ' + (i + 1) + '/' + jobs.length);
      if (i > 0 && x.kind === '发帖' && jobs[i - 1].kind === '发帖') { await go(HUB); await sleep(1000); }
      if (day !== Day()) { Result(current, '已停止', '日期已变化，停止'); Note('日期已变化，停止'); return; }
      if (x.kind === '点赞') {
        if (!(x.url in pinned)) {
          const count = jobs.filter(j => j.kind === '点赞' && j.url === x.url).length;
          pinned[x.url] = await OrderedComments(x.url, count, day);
          Note('已按初始顺序锁定 ' + pinned[x.url].length + ' 条可赞评论');
        }
        const choices = pinned[x.url];
        if (choices.length) {
          const next = choices.shift();
          next.round = x.round;
          x = next;
          Note('正在定位一级评论 ' + (i + 1) + '/' + jobs.length + ' · ' + x.info);
        } else {
          skips++;
          Note('未找到更多未赞评论');
          Result(current, '已跳过', '没有更多可确认的未赞评论');
          i++; continue;
        }
      }
      if (MarkerExists(x, day)) {
        const mk = store.read(S.dir, MarkerName(x, day));
        const skipWhy = mk === '未确认' ? '今日已完成（上次结果未确认，请到微博自查）' : '当前项目已有记录，跳过';
        skips++; Result(current, '已跳过', skipWhy); Note(skipWhy);
        i++; continue;
      }
      const ready = await Ready(x, 'detect');
      if (x.kind === '点赞' && ready === '网页显示已点赞') {
        skips++; Result(current, '已跳过', ready); Note(ready);
        store.write(S.dir, MarkerName(x, day), ready);
        i++; continue;
      }
      if (ready === '网页显示已签到' && x.kind === '签到') {
        skips++; Result(current, '已跳过', ready); Note(ready);
        store.write(S.dir, MarkerName(x, day), ready);
        i++; continue;
      }
      if (!ready.startsWith('已定位')) {
        Result(current, '未提交', ready); Note(ready + ' · 已停止'); return;
      }
      await Gate();
      if (day !== Day() || !SamePage(await getUrl(), x.url)) {
        Result(current, '已停止', '日期或页面变化，停止'); Note('日期或页面变化，停止'); return;
      }
      const flag = x.kind === '评论' && x.info.startsWith('零评论');
      if (flag && (await Ready(x, 'zero')) !== '已定位零评论') {
        skips++; Result(current, '已跳过', '无法再次确认零评论，已跳过'); Note('无法再次确认零评论，已跳过');
        i++; continue;
      }
      await Gate();
      if (S.queueing && x.url !== HUB) S.used.add(x.url);
      S.pendingReason = '';
      if (x.kind === '转发' && (x.url in quotes)) x.quote = quotes[x.url];
      let result = await Probe(x, (x.kind !== '评论' || !x.info.startsWith('零评论')) ? (x.kind !== '点赞' ? 'batch' : 'orderedBatch') : 'zeroBatch');
      if (x.kind === '点赞' && result === '网页显示已点赞') {
        store.del(S.dir, 'pending'); skips++; Note('已赞，跳过'); i++; continue;
      }
      if (x.kind === '点赞' && (result.startsWith('已点击评论赞') || result === '网页提示点赞完成，待本人核对')) {
        result = await CheckLike(x);
      }
      Note(x.kind + ' · ' + result);
      if (result.startsWith('未提交 · ')) {
        Result(current, '未提交', result.slice('未提交 · '.length));
        store.del(S.dir, 'pending');
        return;
      }
      if (result !== ('网页提示' + x.kind + '完成，待本人核对') && !(x.kind === '签到' && result === '网页显示已签到')) {
        if (x.kind === '评论' || x.kind === '发帖') { try { store.write(S.dir, MarkerName(x, day), '未确认'); } catch (e) { } }
        Result(current, '失败', result + ' · 结果未确认，请到微博自查');
        Note(x.kind + ' · 结果未确认 · ' + result);
        return;
      }
      store.write(S.dir, MarkerName(x, day), result);
      if (x.kind === '转发' && x.quote !== '') quotes[x.url] = x.quote;
      Note(x.url + ' · ' + (x.kind !== '点赞' ? x.body : x.info).replace(/\n/g, ' '));
      store.del(S.dir, 'pending');
      done++;
      Result(current, '成功', '微博页面已确认  ·  ' + (i + 1) + ' / ' + jobs.length + (x.round > 0 ? ('  ·  第 ' + x.round + ' 轮') : '') + (i + 1 !== jobs.length ? '' : '  ·  本组结束'));
      i++;
    }
    Note('本组结束 · 网页确认 ' + done + ' 项，跳过 ' + skips + ' 项');
  } catch (ex) {
    const canceled = !!(ex && ex.cancel);
    Result(current, canceled ? '已停止' : '失败', canceled ? '已停止后续任务' : ('出错' + (ex && ex.message ? ('：' + ex.message) : '') + '，请查看运行记录'));
    throw ex;
  }
}

/* ---------------- 首页批量（超Like） ---------------- */
function TodayFor(k) { return Today(k); }

async function Feed(topic, need, fromSingle) {
  let cards = [];
  const mode = (fromSingle || need <= 0) ? 'feed' : 'latestFeed';
  if (mode === 'latestFeed') Note('正在超话「最新」选择评论目标');
  let result = await Ready(topic, mode);
  let stalled = 0;
  const maxLoops = mode === 'latestFeed' ? 30 : 9;
  for (let i = 0; i < maxLoops; i++) {
    if (!result.startsWith('LIST ')) {
      if (mode === 'latestFeed') S.latestStatus = result;
      Note(result);
      break;
    }
    const previous = cards.length;
    const arr = result.slice(5).split('|~|');
    for (const text of arr) {
      const m = /^(\/\d+\/[A-Za-z0-9]+) ([ZU]) (.*)$/.exec(text);
      if (m) {
        const url = 'https://weibo.com' + m[1];
        if (!S.queueing || !S.used.has(url)) {
          const num = cards.findIndex(x => x.url === url);
          const item = new Item('候选', url, '', (m[2] === 'Z' ? '零评论 · ' : '帖子 · ') + m[3] + '\n');
          if (num >= 0) cards[num] = item; else cards.push(item);
        }
      }
    }
    if (!fromSingle) {
      if (need === 0) break;
      const ok = cards.filter(x => !MarkerExists(new Item('评论', x.url, '', ''), Day()));
      const found = ok.filter(x => x.info.startsWith('零评论')).length;
      Note('最新发帖 · 已查 ' + cards.length + ' 帖，零评论候选 ' + found + ' / ' + need + '，全部候选 ' + ok.length);
      // 零评论优先：零评论够了就停；不够时最多多翻 5 页找零评论，之后用有评论的帖子补齐
      if (found >= need || (ok.length >= need && (!F.onlyZero || i >= 5)) || i === 29) break;
      await Gate();
      if ((await getUrl()) !== HUB) break;
      const moved = await Probe(topic, 'nextLatest');
      if (moved !== '已下翻' && moved !== '等待更多帖子') { Note(moved); break; }
      stalled = (moved !== '等待更多帖子' || cards.length !== previous) ? 0 : stalled + 1;
      if (stalled >= 3) break;
      await sleep(850);
      await Gate();
      result = await Probe(topic, mode);
      let retry = 0;
      while (retry < 3 && result.startsWith('正在加载帖子')) {
        await sleep(500);
        await Gate();
        result = await Probe(topic, mode);
        retry++;
      }
    } else {
      if (cards.length >= need) break;
      await Gate();
      if ((await getUrl()) !== HUB) break;
      await exec('window.scrollBy(0,Math.max(500,innerHeight*.9))');
      await sleep(850);
      result = await Probe(topic, 'feed');
    }
  }
  return cards;
}

async function Collect(list, topic, day, comment, first, second) {
  const need = comment !== '' ? Math.max(0, 4 - Today('评论')) : 0;
  const cards = (!F.task.repost || Today('转发') >= 2) ? [] : await Feed(topic, 0, false);
  S.latestStatus = '';
  const latest = need <= 0 ? [] : await Feed(topic, need, false);
  const texts = new Set([first, second, comment]);
  let c = 0, r = 0;
  const fresh = latest.filter(a => !MarkerExists(new Item('评论', a.url, '', ''), day));
  if (need > 0 && latest.length > 0) {
    S.latestStatus = '读取 ' + latest.length + ' 帖，今日已处理 ' + (latest.length - fresh.length) +
      ' 帖，剩余零评论候选 ' + fresh.filter(a => a.info.startsWith('零评论')).length + ' 帖，普通帖候选 ' +
      fresh.filter(a => !a.info.startsWith('零评论')).length + ' 帖。';
  }
  // 零评论优先，不够时用「最新」里其余的（有评论的）帖子补上
  const selected = F.onlyZero
    ? fresh.filter(a => a.info.startsWith('零评论')).concat(fresh.filter(a => !a.info.startsWith('零评论')))
    : fresh;
  for (const item of selected) {
    if (c >= need) break;
    const item2 = new Item('评论', item.url, comment, (!F.onlyZero || !item.info.startsWith('零评论')) ? ('普通评论 · ' + item.info) : item.info);
    if (!MarkerExists(item2, day)) {
      if (c > 0) {
        let tries = 0;
        do { item2.body = social[rnd(social.length)]; tries++; } while (!texts.has(item2.body) && tries < 50);
        texts.add(item2.body);
      }
      list.push(item2);
      c++;
    }
  }
  if (c < need) Note('仅找到 ' + c + ' 条符合条件的帖子，缺少 ' + (need - c) + ' 条');
  const beforeShares = list.length;
  if (F.task.repost && Today('转发') < 2) {
    for (const item3 of cards) {
      const item4 = new Item('转发', item3.url, r !== 0 ? second : first, item3.info);
      if (!MarkerExists(item4, day)) {
        list.push(item4);
        if (++r >= 2 - Today('转发')) break;
      }
    }
  }
  if (r > 0) {
    const range = list.slice(beforeShares, beforeShares + r);
    list.splice(beforeShares, r);
    const signCount = list.filter(x => x.kind === '签到').length;
    list.splice(signCount, 0, ...range);
  } else if (F.task.repost && Today('转发') < 2) {
    Note('没有找到可转发的新帖子，请检查超话列表');
  }
}

function NamesFromMask(m) {
  const names = ['签到', '评论 4', '转发 2 条', '发帖 2'];
  const out = [];
  for (let i = 0; i < 4; i++) if (m[i] === '1') out.push(names[i]);
  return out.join('、') + ((m[1] !== '1' || m[4] !== '1') ? '' : '（零评论优先）');
}
function Mask() {
  return [F.task.check, F.task.comment, F.task.repost, F.task.post, F.onlyZero].map(x => x ? '1' : '0').join('');
}
function ApplyMask(v) {
  const keys = ['check', 'comment', 'repost', 'post', 'onlyZero'];
  for (let i = 0; i < 5; i++) F.task[keys[i]] = v[i] === '1';
}

function newCtx(name) {
  return { id: 'b' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), name };
}
function addRecord(task, state, why, forceCtx) {
  if (!S.dir) return;
  if (!S.recordOn && !forceCtx) return;
  try {
    const ctx = forceCtx || S.ctx || { id: 'x', name: '任务' };
    const key = 'rec:' + S.dir;
    let list = [];
    try { list = JSON.parse(localStorage.getItem(key) || '[]') || []; } catch (e) { list = []; }
    list.unshift({ t: Date.now(), batch: ctx.id, name: ctx.name, uid: S.uid, task: String(task || ''), state: String(state || ''), why: String(why || '') });
    if (list.length > 400) list.length = 400;
    localStorage.setItem(key, JSON.stringify(list));
  } catch (e) { }
}

async function Batch(run, timed = false, reserve = false) {
  if (S.busy || !(await getUrl())) return;
  if (S.detected !== '' && S.detected !== S.uid && S.uid !== '') { Note('登录身份不符，请切换账号'); return; }
  if (S.uid === '') { UI.scrollTop(); RefreshState(); Note('请先按左上方的提示完成绑定'); return; }
  RandomTexts();
  const day = Day();
  const comment = !F.task.comment ? '' : S.commentText.trim();
  if (F.task.comment && comment === '') { Note('随机评论文案加载失败'); return; }
  const first = S.firstShare.trim(), second = S.secondShare.trim();
  if (F.task.repost && (first === '' || second === '' || first.length > 140 || second.length > 140)) { Note('随机转发文案不符合长度要求'); return; }
  if (comment.length > 140) { Note('本组评论最多 140 字'); return; }
  Lock(true);
  S.group = true; S.paused = false; S.stop = false;
  UI.setRunState(true, false);
  if (run && !reserve) {
    S.recordOn = true;
    S.ctx = newCtx(S.queueing ? (timed ? '定时计划' : '多账号一键超Like') : '一键超Like');
  } else { S.recordOn = false; S.ctx = null; }
  try {
    const topic = new Item('签到', HUB, '', '');
    const list = [];
    if (F.task.check) list.push(topic);
    if ((F.task.repost && Today('转发') < 2) || (comment !== '' && Today('评论') < 4)) {
      Note('仅从已加载的帖子选择评论或转发目标');
      await Collect(list, topic, day, comment, first, second);
    }
    if (F.task.post) {
      const num = store.names(S.dir).filter(f => f.startsWith(day + '-发帖-') && f.endsWith('.receipt')).length;
      if ((F.draft0 || '').trim() === (F.draft1 || '').trim()) { Note('随机文案重复，请重新预览'); return; }
      for (let i = num; i < 2; i++) {
        const text = PostBody(i);
        const num2 = Count(text);
        if (!text.includes('#畅所余言#') || !/#余宇涵[^#\r\n]+#/.test(text)) { Note('请保留畅所余言和余宇涵话题'); return; }
        if (!LibraryPost(text) && (num2 < 15 || num2 > 20)) { Note('第 ' + (i + 1) + ' 帖英文须为 15–20 词'); return; }
        const it = new Item('发帖', HUB, text, '第 ' + (i + 1) + ' 帖 · ' + num2 + ' 词\n');
        it.slot = i + 1;
        list.push(it);
      }
    }
    let reposts = Today('转发');
    if (F.task.repost && reposts >= 2) Note('今日超Like转发已完成 2 条');
    let commented = Today('评论');
    if (comment !== '' && commented < 4) {
      if (!list.some(x => x.kind === '评论')) {
        const text2 = S.latestStatus + '\n未从超话「最新」找到可评论的新帖（零评论和普通帖都没有剩余候选），请检查最新列表后重试。';
        Note(text2);
        Result('评论', '已跳过', text2);
        if (!S.queueing) await alertBox(text2 + '\n本组将跳过评论。', '超Like · 评论');
      }
    }
    let preview = 'UID ' + S.uid + ' · 请核对当前登录身份和以下公开操作。\n' + (comment === '' ? '未勾选评论，本组跳过评论。\n' : '');
    if (commented >= 4 && F.task.comment) {
      Note('今天已记录四条评论，不重复发送');
      preview += '今天已记录四条评论，本组跳过。\n';
    }
    const jobs = [];
    for (const item2 of list) {
      if (MarkerExists(item2, day)) {
        if (item2.kind === '签到') {
          Note('签到 · 本机今天有记录，已跳过。');
          preview += '本机已有今天的签到记录，本组不再签到。\n';
        }
        continue;
      }
      if (item2.kind === '转发') { reposts++; if (reposts >= 2) continue; }
      if (item2.kind === '评论') { commented++; if (commented >= 4) continue; }
      jobs.push(item2);
      if (item2.kind === '发帖') preview += '\n仅发到余宇涵超话，保留网页预填的超话标签，不同步到微博。';
      preview = preview + '\n' + item2.summary() + '\n';
    }
    if (list.length === 0) {
      if (run) Result('任务', '已跳过', '没有符合条件的新任务');
      Note('本次没有符合条件的新任务，请检查记录和筛选');
    } else if (jobs.length === 0) {
      if (run) Result('任务', '已跳过', '今天这组已有记录');
      Note('今天这组已有记录。可在超话查看。');
    } else {
      if (comment !== '') {
        const ccount = jobs.filter(x => x.kind === '评论').length;
        if (ccount < 4) preview = preview + '\n本次评论 ' + ccount + ' 条，仅列出符合条件且今天未操作的目标。\n';
      }
      Note('待执行 ' + jobs.length + ' 项');
      if (reserve) {
        if (!Reserve(jobs, preview, 0, 0)) S.abort = true;
        else for (const it3 of jobs) if (it3.url !== HUB) S.used.add(it3.url);
      } else if (!run) {
        for (const item of jobs) {
          const report = await Ready(item, 'detect');
          Note(item.kind + ' · ' + report);
          preview = preview + '\n' + item.kind + ' · ' + report;
          if (report.includes('验证') || report.includes('账号不符')) break;
        }
        await ConfirmBatch(preview, true, '确认执行以上项目');
      } else {
        await Gate();
        if (timed && !(await Verified())) {
          Note('无法核实定时账号，已跳过');
          Result('计划', '已跳过', '请检查登录身份');
        } else {
          await Execute(jobs, day, 0, 0);
        }
      }
    }
  } catch (ex) {
    if (ex && ex.cancel) Note('已停止');
    else {
      if (run) Result('任务', '失败', '请检查网页和记录');
      Note('读取任务失败，请检查网页和记录');
    }
  } finally {
    Finish();
  }
}

function Finish() {
  S.group = false; S.stop = false; S.paused = false;
  S.recordOn = false; S.ctx = null;
  UI.setRunState(false, false);
  Lock(false);
  if (NeedsReview()) { if (!S.queueing) Review(); }
}

/* ---------------- 多账号运行追踪 / 存档 / 报告（对齐 Windows 0.48） ---------------- */
let TRACK = { on: false, slot: '', entries: [], problem: '' };
let RUN = { title: '', id: '', reports: [] };
let PLANS = [];
let ROUND_NOW = 0;
let SELECTED_COUNT = 1;
function hhmmss() { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function fullTime() { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function beginRun(title) {
  const d = new Date();
  SELECTED_COUNT = 1;
  RUN = {
    title: title,
    id: '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0') + '-' + Math.random().toString(16).slice(2, 8),
    reports: []
  };
}
function beginAccount(id) { ROUND_NOW = 0; PLANS = []; TRACK = { on: true, slot: id, entries: [], problem: '' }; S.lastDetail = ''; }
function setPlan(jobs) {
  const map = new Map();
  for (const j of jobs) { const r = String(Math.max(1, j.round || 1)); map.set(r, (map.get(r) || 0) + 1); }
  PLANS = [...map.entries()].map(([r, c]) => [r, String(c), '', '']);
}
function startStep(n) {
  ROUND_NOW = Math.max(n || 1, 1);
  const row = PLANS.find(p => p[0] === String(ROUND_NOW));
  if (row && row[2] === '') row[2] = fullTime();
}
function snapshotLines(line) {
  return [fullTime() + '   ' + RUN.title, line, '@plan ' + SELECTED_COUNT + ';' + PLANS.map(p => p.join('|')).join(';')].concat(TRACK.entries);
}
function archiveEvent(task, state, why) {
  if (!TRACK.on) return;
  const sWhy = String(why == null ? '' : why);
  let row = task + ' · ' + state + '   ' + sWhy.replace(/[\r\n]/g, ' ');
  if (ROUND_NOW > 0) {
    const p = PLANS.find(a => a[0] === String(ROUND_NOW));
    if (p) p[3] = fullTime();
    if (!/第\s*\d+\s*轮/.test(row)) row += '  ·  第 ' + ROUND_NOW + ' 轮';
  }
  TRACK.entries.push(hhmmss() + '   ' + row);
  if (S.tab === 3) { try { UI.renderRecord(); } catch (e) { } }
  if ((state !== '成功' && state !== '已跳过') || /验证|频繁|限流|请检查绑定/.test(sWhy)) TRACK.problem = row;
}
function endAccount() {
  if (!TRACK.on) return;
  TRACK.on = false;
  const slot = TRACK.slot;
  if (TRACK.problem === '' && /验证|频繁|限流|登录身份不符/.test(S.lastDetail || '')) TRACK.problem = S.lastDetail;
  if (TRACK.entries.length === 0 && TRACK.problem === '') TRACK.problem = '未确认 · ' + ((S.lastDetail || '') === '' ? '请检查账号状态' : S.lastDetail);
  const okN = TRACK.entries.filter(x => x.indexOf('· 成功 ') >= 0).length;
  const skipN = TRACK.entries.filter(x => x.indexOf('· 已跳过 ') >= 0).length;
  let line = DisplayAccount(slot) + '   ' + (TRACK.problem !== '' ? TRACK.problem : ('成功 ' + okN + '  跳过 ' + skipN));
  try {
    store.write(slot, 'archive48/' + RUN.id + '.txt', snapshotLines(line).join('\n'));
  } catch (e) { line += '  [存档写入失败]'; }
  RUN.reports.push(line);
  if (S.tab === 3) { try { UI.renderRecord(); } catch (e) { } }
}
function endRun() {
  if (!RUN.title) return;
  const title = RUN.title + ' · ' + (S.abort ? '已停止' : '本次报告') + ' · ' + RUN.reports.length + ' 个账号';
  const many = RUN.reports.length > 1;
  UI.setStatus('  ' + title + '  /  详情见记录');
  RUN = { title: '', id: '', reports: [] };
  if (many) {
    try { TL.filter = false; } catch (e) { }
    UI.selectTab(3);
  } else if (S.tab === 3) { try { UI.renderRecord(); } catch (e) { } }
}
function ArchiveEvent(task, state, why) { archiveEvent(task, state, why); }
function EndAccount() { endAccount(); }
function EndRun() { endRun(); }
async function TrackHome() {
  if (S.queueing || S.busy || TRACK.on || UI.selectedUserIndex() < 0) return;
  beginRun('一键超Like');
  beginAccount(Users[UI.selectedUserIndex()]);
  S.abort = false; S.stop = false; S.paused = false;
  try { await Batch(true, false, false); } finally { EndAccount(); EndRun(); try { autoReview(); } catch (e) { } }
}
function showArchive(all) {
  const rows = [];
  for (const id of Users) {
    if (!all && id !== S.dir) continue;
    const names = store.names(id).filter(n => n.startsWith('archive48/') && n.endsWith('.txt'));
    names.sort();
    for (const n of names) rows.push({ n: n, id: id, text: store.read(id, n) });
  }
  rows.sort((a, b) => (a.n < b.n ? 1 : (a.n > b.n ? -1 : 0)));
  const title = all ? '全部账号存档' : '当前账号存档';
  if (!rows.length) { alertBox('暂无新版存档。旧版记录请查看当前账号的历史日志。', title); return; }
  const text = rows.map(r => r.text).join('\n────────────────────────\n');
  alertBox(text, title);
}

/* ---------------- 单项列表 ---------------- */
function FirstComments(url, result, requested, day) {
  const list = [], seen = new Set();
  if (!result.startsWith('LIST ')) return list;
  for (const text of result.slice(5).split('|~|').filter(Boolean)) {
    if (/^[a-f0-9]{64} .+/.test(text)) {
      const key = text.slice(0, 64);
      const item = new Item('点赞', url, '', '评论点赞 · ' + text.slice(65));
      item.commentKey = key;
      if (!seen.has(key) && !MarkerExists(item, day)) { seen.add(key); list.push(item); }
    }
  }
  return list.slice(0, requested);
}
async function OrderedComments(url, requested, day) {
  Note('正在读取一级评论，从上到下选择 ' + requested + ' 条未赞评论');
  const source = new Item('点赞', url, '', '');
  let result = await Ready(source, 'comments');
  if (!result.startsWith('LIST ') && (!result.startsWith('评论行 ') || result.includes(' · 已赞 0 · '))) throw new Error(result);
  let choices = FirstComments(url, result, requested, day);
  let page = 0;
  while (choices.length < requested && page < 5) {
    await Gate();
    if (!SamePage(await getUrl(), url)) throw new Error('微博页面已变化');
    await exec('window.scrollBy(0,Math.max(500,innerHeight*.9))');
    await sleep(900);
    result = await Probe(source, 'comments');
    if (!result.startsWith('LIST ') && (!result.startsWith('评论行 ') || result.includes(' · 已赞 0 · '))) throw new Error(result);
    const map = new Map();
    for (const x of choices.concat(FirstComments(url, result, requested, day))) if (!map.has(x.commentKey)) map.set(x.commentKey, x);
    choices = [...map.values()].slice(0, requested);
    page++;
  }
  if (choices.length < requested) Note(url + ' · 可赞 ' + choices.length + ' 条，已赞或不足部分跳过');
  return choices;
}

/* ---------------- 单项执行 ---------------- */
async function Single(send, reserve = false) {
  if (S.busy || !(await getUrl()) || S.uid === '') { Note('请先登录并绑定账号'); return; }
  if (F.caption.trim() === '') F.caption = kindText() + ' · ' + mmdd();
  Lock(true);
  S.group = true; S.paused = false; S.stop = false;
  UI.setRunState(true, false);
  if (send && !reserve) {
    S.recordOn = true;
    if (!S.ctx) S.ctx = newCtx('单项执行 · ' + kindText());
  } else { S.recordOn = false; S.ctx = null; }
  try {
    const i = kindText();
    const day = Day();
    let shortfall = '';
    const jobs = [];
    if (i === '签到') {
      jobs.push(new Item(i, HUB, '', ''));
    } else if (i === '发帖') {
      jobs.push(...PostTasks());
    } else {
      const requested = F.many !== 0 ? Math.max(1, F.qty) * F.roundCount : 1;
      let urls = [];
      if (F.scope === 1) {
        const cards = await Feed(new Item('签到', HUB, '', ''), requested, true);
        urls = cards.map(x => x.url);
        if (String(F.link).trim() !== '') {
          const list = Links();
          if (list.some(u => !urls.some(v => SamePage(u, v)))) { Note('超话列表未找到该地址，请改选微博原文'); return; }
          urls = list;
        }
      } else {
        urls = Links();
      }
      const rounds = Rounds(urls.length);
      const count = rounds.reduce((a, b) => a + b, 0);
      let ri = 0;
      let boundary = rounds[0];
      const sharePool = [];
      const commentPool = [];
      const kinds = F.copy ? ['点赞', '评论', '转发'] : [i];
      const one = F.many === 0;
      let comments = null;
      if (!send && one && kinds.includes('点赞')) {
        comments = await OrderedComments(urls[0], count, day);
        if (comments.length < count) shortfall = '\n仅找到 ' + comments.length + ' 条不同的可赞评论，将只点赞这些评论。';
      }
      for (let j = 0; j < count; j++) {
        if (j === boundary) { ri++; boundary += rounds[ri]; }
        for (const op of kinds) {
          const url = urls[one ? 0 : j];
          let job = null;
          if (op === '点赞' && send) {
            job = new Item(op, url, '', '依次选择未赞评论');
          } else if (op === '点赞') {
            if (!one) comments = await OrderedComments(url, 1, day);
            if (comments && comments.length !== 0) job = comments.shift();
            else continue;
          } else {
            job = new Item(op, url, '', '');
            if (one) {
              let g = '';
              for (let k = 0; k < 32; k++) g += '0123456789abcdef'[rnd(16)];
              job.runId = g;
            } else if (op === '转发') {
              if (!MarkerExists(job, day)) job.runId = 'Multi' + new URL(url).pathname.split('/').filter(Boolean).pop();
            }
          }
          if (!job) continue;
          job.round = ri + 1;
          if (job.kind !== '点赞' && MarkerExists(job, day)) continue;
          if (op !== '点赞') {
            const pool = op === '转发' ? sharePool : commentPool;
            if (pool.length === 0) pool.push(...(op === '转发' ? shares : social));
            const num = rnd(pool.length);
            job.body = Decorate(pool[num]);
            pool.splice(num, 1);
            if (job.body.length > 140) { Note('含话题及表情的文案不得超过 140 字'); return; }
          }
          jobs.push(job);
        }
      }
    }
    const remain = jobs.filter(x => !(x.kind !== '点赞' && MarkerExists(x, day)));
    jobs.length = 0; jobs.push(...remain);
    if (jobs.length === 0) {
      if (send) Result(i, '已跳过', '没有新的可执行项目，请查看记录');
      Note('没有新的可执行项目，请查看记录');
    } else {
      const groups = {};
      for (const x of jobs) {
        const key = x.kind;
        groups[key] = (groups[key] || 0) + 1;
      }
      const summaryLine = Object.keys(groups).map(k => (k !== '点赞' ? k : '评论点赞') + ' ' + groups[k] + ' 次').join('、');
      let preview = F.caption + ' · UID ' + S.uid + shortfall + '\n' + summaryLine +
        (jobs.length <= 1 ? '' : '\n条间隔 ' + IntervalSeconds() + ' 秒 · 轮间隔 ' + F.breakBox + ' 分钟') +
        '\n' + jobs.map(x => x.summary()).join('\n\n');
      if (reserve) {
        Reserve(jobs, preview, IntervalSeconds(), F.breakBox);
      } else if (!send) {
        const seen = new Set();
        for (const y of jobs) {
          const key = y.url + '|' + y.kind;
          if (seen.has(key)) continue;
          seen.add(key);
          const x2 = y;
          const r = await Ready(x2, 'detect');
          preview = preview + '\n' + x2.kind + ' · ' + r;
          if (!r.startsWith('已定位')) break;
        }
        await ConfirmBatch(preview, true, '确认执行以上项目');
      } else {
        Note(F.caption);
        await Execute(jobs, day, IntervalSeconds(), F.breakBox);
      }
    }
  } catch (ex) {
    if (ex && ex.cancel) Note('已停止');
    else {
      if (send) Result(kindText(), '失败', ex && ex.message ? ex.message : String(ex));
      Note('任务停止 · ' + (ex && ex.message ? ex.message : String(ex)));
    }
  } finally {
    Finish();
  }
}
function IntervalSeconds() { return F.intervalBox * ((kindText() !== '发帖' || F.postUnit !== 1) ? 1 : 60); }

/* ---------------- 计划与预约 ---------------- */
function planStateText() {
  if (!rootFile.exists('schedule26.txt')) {
    return rootFile.exists('schedule19.txt') ? '旧版计划已暂停，请重新保存定时' : '尚无定时计划';
  }
  try {
    const a = rootFile.read('schedule26.txt').split(/\r?\n/);
    const due = new Date(parseInt(a[0], 10));
    const d = due;
    return (a[1] !== '0' ? ('每 ' + a[1] + ' 小时') : '每天') + '  ·  下次 ' +
      pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + '\n' +
      NamesFromMask(a[2]) + '\nUID ' + a.slice(3).map(x => x.split('@')[1]).join('、');
  } catch (e) { return '请重新保存定时计划'; }
}
function nextDue(now, start, h) {
  if (h === 0) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), start.getHours(), start.getMinutes(), 0, 0);
    if (dt <= now) dt.setDate(dt.getDate() + 1);
    return dt;
  }
  if (start <= now) {
    const elapsed = (now - start) / 3600000;
    return new Date(start.getTime() + (Math.floor(elapsed / h) + 1) * h * 3600000);
  }
  return start;
}
function SavePlan() {
  const arr = SelectedSlots();
  const text = Mask();
  if (arr.length === 0 || NamesFromMask(text) === '') { Note('先选账号，并在首页勾选任务'); return; }
  const num = F.cadence !== 0 ? F.hours : 0;
  const now = new Date();
  let start;
  if (num !== 0) start = now;
  else { const [hh, mm] = String(F.clock || '09:00').split(':').map(Number); start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 0, mm || 0, 0, 0); }
  const due = nextDue(now, start, num);
  rootFile.write('schedule26.txt', [String(due.getTime()), String(num), text, ...arr].join('\n'));
  UI.refreshPlanState();
  Note('定时计划已保存');
}
function CancelPlan() { rootFile.del('schedule26.txt'); UI.refreshPlanState(); }

function Reserve(jobs, preview, seconds = 0, rest = 0) {
  let due = parseOnce();
  if (!due) return false;
  due = new Date(Math.floor(due.getTime() / 60000) * 60000);
  if (due <= new Date()) { Note('请在计划页选择将来的预约时间'); return false; }
  S.reserved = S.reserved.filter(x => x.user !== S.uid);
  S.reserved.push({ due, id: UI.selectedUser(), user: S.uid, jobs, seconds, rest });
  UpdateReservations();
  const when = due.getFullYear() + '/' + pad2(due.getMonth() + 1) + '/' + pad2(due.getDate()) + ' ' + pad2(due.getHours()) + ':' + pad2(due.getMinutes()) + ':00';
  ArchiveEvent('预约创建', '成功', when);
  Note('预约已保存至本次运行 · ' + when);
  return true;
}
function parseOnce() {
  if (!F.once) return null;
  const d = new Date(F.once);
  return isNaN(d.getTime()) ? null : d;
}
function fmtDateTime(d) { return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
function UpdateReservations() {
  UI.refreshReservations(S.reserved.map(x => fmtDateTime(x.due) + '  UID ' + x.user + ' · ' + x.jobs.length + ' 项').join('\n'),
    Math.max(34, 28 * S.reserved.length));
}
async function Fire(r) {
  S.reserved = S.reserved.filter(x => x !== r);
  UpdateReservations();
  if ((new Date() - r.due) / 60000 > 10) { Note('已错过预约时间，未执行'); return; }
  const index = Users.indexOf(r.id);
  if (index < 0) return;
  S.queueing = true; UI.setLeftEnabled(false);
  S.used.clear();
  beginRun('单次预约'); beginAccount(r.id);
  S.abort = false;
  try {
    if (index !== UI.selectedUserIndex()) {
      S.moving = true; UI.setUsersIndex(index); S.moving = false;
      await Switch();
    }
    if (S.uid !== r.user || !(await getUrl())) {
      Note('预约未执行，请核对账号与记录');
    } else {
      Lock(true);
      S.group = true; S.stop = false; S.paused = false;
      UI.setRunState(true, false);
      S.recordOn = true; S.ctx = newCtx('单次预约');
      const day = Day();
      const jobs = r.jobs.filter(x => !MarkerExists(x, day));
      if (jobs.length === 0) Note('预约项目今天已有记录，已跳过');
      else if (!(await Verified())) Note('预约账号身份无法核实，已跳过');
      else await Execute(jobs, day, r.seconds, r.rest);
    }
  } catch (e) {
    Note('预约已中止，请查看本机记录');
  } finally {
    S.moving = false; S.queueing = false;
    Finish(); EndAccount(); EndRun();
  }
}
async function TickPlan() {
  if (S.queueing || S.busy || S.waiting || S.probing || UI.modalOpen()) return;
  if (S.uid === '') return;
  const dueNow = S.reserved.find(x => x.due <= new Date());
  if (dueNow) { await Fire(dueNow); return; }
  if (rootFile.exists('schedule26.txt')) {
    try {
      const a = rootFile.read('schedule26.txt').split(/\r?\n/);
      const due = new Date(parseInt(a[0], 10));
      const now = new Date();
      if (!(now < due)) {
        a[0] = String(nextDue(now, due, parseInt(a[1], 10)).getTime());
        rootFile.write('schedule26.txt', a.join('\n'));
        UI.refreshPlanState();
        if ((now - due) / 60000 > 10) Note('已错过计划时间，本次跳过');
        else await Queue(a.slice(3), a[2], true, false);
      }
    } catch (e) { Note('计划读取失败，请重新保存'); }
  }
}
/* 多账号：切换后核实网页当前登录账号确实是这个账号，再开始跑；不是就明确报出来，不留下待核对 */
async function ConfirmAccount(uid) {
  const fail = other => '网页登录的是另一个账号（UID ' + other + '），不是本账号（UID ' + uid + '）：请到「我」页选中该账号，打开「微博网页」重新登录并绑定后再执行';
  const dead = '登录已失效（网页停在登录页）：请到「我」页选中该账号，打开「微博网页」重新登录并绑定后再执行';
  const isLogin = c => /^https:\/\/(?:passport\.weibo\.(?:com|cn)|login\.sina\.com\.cn)(\/|$)/.test(c) || /\/login(?:\.php)?$/.test(c);
  const read = async code => {
    await exec(code);
    let v = execLast;
    try { if (v.startsWith('"')) v = JSON.parse(v); } catch (e) { }
    return String(v == null ? '' : v);
  };
  for (let round = 0; round < 2; round++) {
    // 先在旧页面打标记 → 打开超话页 → 等标记消失（新页面已替换旧页面）再读账号，避免读到切换前旧页面的账号
    try { await exec('window.__yuOld="' + Date.now() + '"'); } catch (e) { }
    try { await go(HUB); } catch (e) { }
    let fresh = false;
    for (let i = 0; i < 40; i++) {
      await Gate();
      await sleep(300);
      const cur = cleanUrl(await getUrl());
      if (isLogin(cur)) return dead;
      if ((await read('typeof window.__yuOld')) !== 'undefined') continue;
      if ((await read("document.readyState !== 'loading'")) !== 'true') continue;
      fresh = true;
      break;
    }
    if (!fresh) continue;
    for (let i = 0; i < 20; i++) {
      await Gate();
      if (isLogin(cleanUrl(await getUrl()))) return dead;
      let v = await read(WHO_SCRIPT);
      if (!/^[1-9]\d{4,23}$/.test(v)) v = await read(loginScript);
      if (v === uid) return '';
      if (/^[1-9]\d{4,23}$/.test(v)) return fail(v);
      await sleep(400);
    }
  }
  return '无法确认网页当前登录账号（网页没有出现本账号的登录信息）：请打开「微博网页」核对是否已登录本账号，或重新登录后再试';
}
async function Queue(keys, m, timed, reserve = false) {
  if (S.queueing || S.busy) return;
  if (!keys.length || NamesFromMask(m) === '') { Note('先选账号，并在首页勾选任务'); return; }
  S.queueing = true; S.abort = false; S.stop = false; S.paused = false; S.group = true; S.used.clear(); UI.setLeftEnabled(false);
  try { UI.setRunState(true, false); } catch (e) { }
  const original = Mask();
  beginRun(reserve ? '预约创建' : (timed ? '定时计划' : '一键超Like'));
  SELECTED_COUNT = keys.length;
  try {
    for (const key of keys) {
      if (S.abort) break;
      const a = key.split('@');
      beginAccount(a[0]);
      try {
        const index = Users.indexOf(a[0]);
        if (index < 0 || a.length !== 2) continue;
        let switched = false;
        if (index !== UI.selectedUserIndex()) {
          S.moving = true; UI.setUsersIndex(index); S.moving = false;
          await Switch();
          switched = true;
          S.group = true; try { UI.setRunState(true, false); } catch (e) { }
        }
        if (NeedsReview()) { ArchiveEvent('账号', '待核对', '上次操作尚未核对，请到「我」页处理'); continue; }
        if (S.uid !== a[1]) { ArchiveEvent('账号', '失败', '绑定不一致：本机 UID ' + S.uid + ' ≠ 名单 UID ' + a[1]); continue; }
        if (switched) {
          const who = await ConfirmAccount(a[1]);
          if (who !== '') { ArchiveEvent('账号', '失败', who); Note(who); continue; }
        }
        ApplyMask(m);
        Note('计划执行 · UID ' + S.uid);
        await Batch(true, timed, reserve);
      } catch (err) { ArchiveEvent('账号', '失败', (err && err.name) ? err.name : 'Error'); }
      finally { S.moving = false; EndAccount(); }
    }
  } catch (e) { Note('队列中断，请查看账号记录'); }
  finally {
    S.moving = false;
    ApplyMask(original);
    F.task.comment = !store.exists(S.dir, 'comment.off');
    S.queueing = false; S.group = false; UI.setLeftEnabled(true);
    try { UI.setRunState(false, false); } catch (e) { }
    UI.selectTab(2);
    RefreshSlots();
  }
  EndRun();
  try { autoReview(); } catch (e) { }
}
async function RunSelected(reserve = false) {
  if (S.queueing || S.busy) return;
  const keys = SelectedSingle();
  if (keys.length === 0) {
    Note('请先勾选执行账号'); Result(kindText(), '未提交', '请先勾选执行账号'); return;
  }
  S.queueing = true; S.runningSingle = true; S.abort = false; S.stop = false; S.paused = false; S.group = true; UI.setLeftEnabled(false);
  try { UI.setRunState(true, false); } catch (e) { }
  {
    const _cap = String(F.caption || '').trim().replace(/[\r\n]+/g, ' ');
    beginRun(reserve ? '预约创建' : (_cap || kindText()));
  }
  SELECTED_COUNT = keys.length;
  try {
    for (const key of keys) {
      if (S.abort) break;
      const pair = key.split('@');
      beginAccount(pair[0]);
      try {
        const index = Users.indexOf(pair[0]);
        if (index < 0 || pair.length !== 2) continue;
        let switched = false;
        if (index !== UI.selectedUserIndex()) {
          S.moving = true; UI.setUsersIndex(index); S.moving = false;
          await Switch();
          switched = true;
          S.group = true; try { UI.setRunState(true, false); } catch (e) { }
        }
        if (NeedsReview()) { ArchiveEvent('账号', '待核对', '上次操作尚未核对，请到「我」页处理'); continue; }
        if (switched) {
          const who = await ConfirmAccount(pair[1]);
          if (who !== '') { ArchiveEvent('账号', '失败', who); Note(who); continue; }
        }
        if (S.uid !== pair[1] || (S.detected !== '' && S.detected !== S.uid) || !(await getUrl())) {
          Note('账号已跳过，请核对绑定、登录和待核对记录');
          Result(kindText(), '已跳过', '请检查绑定、登录和待核对记录');
          continue;
        }
        S.used.clear();
        Note('单项 · UID ' + S.uid + ' · ' + kindText());
        S.ctx = newCtx('单项执行 · ' + kindText()); S.recordOn = true;
        await Single(true, reserve);
      } catch (err) { ArchiveEvent('账号', '失败', (err && err.name) ? err.name : 'Error'); }
      finally { S.moving = false; EndAccount(); }
    }
  } catch (e) {
    Note('单项队列停止 · ' + (e && e.message ? e.message : e));
  } finally {
    S.moving = false; S.runningSingle = false; S.queueing = false; S.group = false;
    try { UI.setRunState(false, false); } catch (e) { }
    S.used.clear(); UI.setLeftEnabled(true);
    UI.refreshSingle();
  }
  EndRun();
  try { autoReview(); } catch (e) { }
}

/* ---------------- 账号切换 / 绑定 / 审核 ---------------- */
function TargetOwner() { return S.detected !== '' ? S.detected : S.loginOwner; }
function Lock(x) { S.busy = x; UI.setLeftEnabled(!x && !S.queueing); if (!x) RefreshState(); }
function RefreshState() {
  if (!S.dir) return;
  UI.layoutAccount();
  UI.setReviewVisible(false);
}
function NeedsReview() { return false; }
async function autoReview() {
  // 已取消「需要人工核对」：不再自动弹核对窗口
}
function StartLogin() {
  S.loginOwner = ''; S.candidateId = ''; S.candidateName = '';
  S.waiting = true; S.detected = '';
  S.autoBindStep = ''; S.autoBindTries = 0;
  RefreshState();
  go(LOGIN_URL);
  autoShowWeb(true);
}
function ReturnHome() {
  S.waiting = false;
  RefreshState();
  go(HOME);
  Note(S.uid !== '' ? '已回到微博首页，请核对当前账号' : '请打开本人头像并绑定，或等待识别本人主页链接。');
}
async function autoShowWeb(on) {
  try { if (typeof UI !== 'undefined' && UI.desktop) return; } catch (e) { }
  try { await br('show', !!on); } catch (e) { }
}
const UID_GUESS_SCRIPT = "(()=>{try{const cs=[];const u=window.$CONFIG&&(window.$CONFIG.uid||window.$CONFIG.oid);if(u)cs.push(String(u));document.querySelectorAll('a[href*=\"/u/\"],a[href*=\"/profile/\"]').forEach(a=>{const h=a.getAttribute('href')||'';const m=h.match(/\\/(?:u|profile)\\/([1-9]\\d{4,23})/);if(m)cs.push(m[1]);});const c={};let best='';for(const x of cs){c[x]=(c[x]||0)+1;if(!best||c[x]>c[best])best=x;}return best||'';}catch(e){return '';}})()";
async function tryAutoBindStep() {
  if (S.uid !== '' || S.waiting || S.busy) return;
  if (S.detected === '') return;
  const cur = cleanUrl(await getUrl());
  const prof = profileId(cur);
  if (prof === '') {
    const mark = S.detected + '@' + cur;
    if (S.autoBindStep !== mark) {
      S.autoBindStep = mark;
      await go('https://weibo.com/u/' + S.detected);
      Note('已识别登录账号，正在打开本人主页…');
    }
    return;
  }
  if (prof !== S.detected) return;
  if (S.busy) return;
  if (S.candidateId === S.detected && S.candidateName !== '') {
    S.autoBindTries = 0;
    await Bind(true);
  } else {
    S.autoBindTries = (S.autoBindTries || 0) + 1;
    if (S.autoBindTries > 80) {
      S.autoBindTries = 0;
      await Bind(true);
    }
  }
}
async function InspectLogin() {
  if (S.busy || S.probing || !S.dir) return;
  if (!S.waiting && S.uid !== '') return;
  S.probing = true;
  try {
    if (!(await getUrl())) return;
    const current = cleanUrl(await getUrl());
    const passport = /^https:\/\/passport\.weibo\.(com|cn)(\/|$)/.test(current);
    if (!passport && !/^https:\/\/(?:(?:www\.)?weibo\.com|m\.weibo\.cn)(\/|$)/.test(current)) return;
    const rawSignal = await exec(passport
      ? "(()=>{if(!/^https:\\/\\/passport\\.weibo\\.(com|cn)$/.test(location.origin)||!document.body)return '';return /登录成功|已成功登录/.test(document.body.innerText)&&!document.querySelector('input[type=password],iframe[src*=captcha]')?'home':''})()"
      : loginScript);
    if (S.busy || cleanUrl(await getUrl()) !== current) return;
    let signal = rawSignal;
    try { if (signal.startsWith('"')) signal = JSON.parse(signal); } catch (e) { signal = String(signal).replace(/^"|"$/g, ''); }
    S.detected = /^[1-9]\d{4,23}$/.test(signal) ? signal : '';
    if (S.detected === '' && (signal === 'home' || /^https:\/\/(?:www\.)?weibo\.com\/?$/.test(current))) {
      try {
        let rawU = await exec(UID_GUESS_SCRIPT);
        try { if (rawU && rawU[0] === '"') rawU = JSON.parse(rawU); } catch (e2) { }
        if (typeof rawU === 'string' && /^[1-9]\d{4,23}$/.test(rawU)) S.detected = rawU;
      } catch (e2) { }
    }
    if (S.detected !== '') S.loginOwner = S.detected;
    const profile = profileId(current);
    if (profile !== '' && !passport) {
      S.waiting = false;
      if (S.candidateId !== profile || S.candidateName === '') {
        const raw = await exec(nickScript + '(' + Q(profile) + ',true)');
        if (S.busy || cleanUrl(await getUrl()) !== current) return;
        S.candidateId = profile;
        S.candidateName = (raw.length <= 2 || raw[0] !== '"') ? '' : decodeURIComponent(raw.replace(/^"|"$/g, ''));
      }
    } else if (S.waiting && (signal === 'home' || S.detected !== '' || current === 'https://m.weibo.cn' || current === 'https://weibo.com' || current === 'https://www.weibo.com')) {
      S.waiting = false;
      if (S.uid !== '') LoadNames();
      if (current !== HOME.replace(/\/+$/, '')) await go(HOME);
      Note(S.uid === '' ? '已进入首页，请确认本人账号并绑定。' : '已回到首页，请核对登录账号。');
    }
    RefreshState();
    if (S.uid === '' && !S.waiting && !S.busy && S.detected !== '') {
      S.probing = false;
      try { await tryAutoBindStep(); } finally { S.probing = true; }
    }
  } catch (e) { }
  finally { S.probing = false; }
}
function NextBindingStep() {
  (async () => {
    if (S.busy || !(await getUrl())) return;
    const text = profileId(await getUrl());
    const text2 = TargetOwner();
    if (S.uid !== '' && text2 !== '' && S.uid !== text2) { StartLogin(); return; }
    if (text !== '' && (text2 === '' || text2 === text) && (S.uid === '' || S.uid === text)) { await Bind(); return; }
    if (S.waiting) { ReturnHome(); return; }
    const text3 = S.uid !== '' ? S.uid : text2;
    if (text3 !== '') {
      await go('https://weibo.com/u/' + text3);
      Note('正在打开本人主页，加载后请核对昵称');
      return;
    }
    await alertBox('请在右侧微博页面点击右上角自己的头像，选择「我的主页」。\n\n打开后，左侧会出现「确认绑定」。请不要点击动态中的其他用户头像。', '第 2 步 · 打开本人主页');
  })();
}
function BindingGuide() {
  const page = cleanUrl(UI.currentUrl());
  const text = profileId(page);
  const text2 = TargetOwner();
  const flag = S.uid !== '' && text2 !== '' && S.uid !== text2;
  const flag2 = text !== '' && ((S.uid !== '' && text !== S.uid) || (text2 !== '' && text !== text2));
  let text3, text4;
  if (flag) {
    text3 = '登录账号与绑定不符\n请重新登录原账号，或添加新账号。'; text4 = '重新登录';
  } else if (text !== '' && !flag2) {
    text3 = (S.uid !== '' ? '已绑定    更新昵称' : '3 / 3    核对本人主页') + '\n' +
      ((S.candidateId !== text || S.candidateName === '') ? '' : (S.candidateName + '  ·  ')) + 'UID ' + text;
    text4 = S.uid !== '' ? '更新微博昵称' : '确认绑定';
  } else if (S.waiting) {
    text3 = '1 / 3    登录微博\n在右侧登录微博，登录后会自动打开你的主页并完成绑定。'; text4 = '已登录，继续';
  } else if (S.uid !== '') {
    text3 = '已绑定    ' + DisplayAccount(S.dir) + '\n可打开本人主页更新昵称，或添加新账号。'; text4 = '打开本人主页';
  } else if (text2 !== '') {
    text3 = '2 / 3    打开本人主页\n' + (!flag2 ? '已识别本人主页，点击下方蓝色按钮。' : '当前主页与登录账号不符。'); text4 = '打开本人主页';
  } else {
    text3 = '2 / 3    打开本人主页\n点击右侧微博右上角的头像，进入我的主页。'; text4 = '如何打开主页？';
  }
  UI.setGuidance(text3, text4, S.waiting ? '重新打开登录页' : '返回微博首页');
}
async function Bind(auto = false) {
  if (S.busy || !(await getUrl())) return;
  const folder = S.dir;
  Lock(true);
  try {
    const page = cleanUrl(await getUrl());
    let x = profileId(page);
    if (x === '') x = S.detected;
    if (x === '') { Note('请点微博首页右上角本人头像，进入自己的主页后再绑定。'); return; }
    if ((S.uid !== '' && S.uid !== x) || (S.detected !== '' && S.detected !== x)) { Note('账号不符，请新增独立会话'); return; }
    if (TargetOwner() !== '' && TargetOwner() !== x) { Note('请打开登录账号本人的主页'); return; }
    if (cleanUrl(await getUrl()) !== page || (S.detected !== '' && S.detected !== x)) { Note('页面已变化，请重新确认账号'); return; }
    Note('正在读取本人主页昵称…');
    let found = '', last = '';
    for (let i = 0; i < 16; i++) {
      if (i > 0) await sleep(350);
      if (cleanUrl(await getUrl()) !== page || S.dir !== folder || (S.detected !== '' && S.detected !== x)) { Note('页面或账号已变化，请重新绑定'); return; }
      const raw = await exec(nickScript + '(' + Q(x) + ',true)');
      const name = (raw.length <= 2 || raw[0] !== '"') ? '' : decodeURIComponent(raw.replace(/^"|"$/g, ''));
      if (name !== '' && name === last) { found = name; break; }
      last = name;
    }
    if (cleanUrl(await getUrl()) !== page || S.dir !== folder || (S.detected !== '' && S.detected !== x)) { Note('页面或账号已变化，请重新绑定'); return; }
    const ok = auto ? true : await confirmBox('请确认这是你当前登录的微博账号。\n\n微博昵称    ' + (found !== '' ? found : '暂未识别') +
      '\n微博 UID    ' + x + '\n\n确认后将绑定信息保存在本机。如果不是本人，请取消。', '请核对');
    if (!ok) return;
    if (S.dir !== folder || cleanUrl(await getUrl()) !== page || (TargetOwner() !== '' && TargetOwner() !== x)) { Note('页面变化，请重新确认'); return; }
    store.write(folder, 'uid', x);
    S.uid = x; S.waiting = false; S.expanded = false;
    if (found !== '') SaveName(folder, x, found, false);
    RedrawNames();
    RefreshState();
    const label = ReadName(folder);
    if (found === '') LoadNames();
    Note('本机绑定成功 · ' + (label !== '' ? label : '正在补读昵称'));
    Result('账号绑定', '成功', label !== '' ? '已绑定「' + label + '」，可选择任务' : '已绑定，正在补读昵称');
    UI.refreshSingle();
    S.autoBindStep = ''; S.autoBindTries = 0;
    if (cleanUrl(await getUrl()) === page) await go(HOME);
    if (auto) {
      await autoShowWeb(false);
      UI.selectTab(0);
      Note('已自动完成绑定，回到首页');
    }
  } catch (ex) {
    await alertBox('绑定未完成，请重新打开本人主页。错误类型：' + (ex && ex.name ? ex.name : 'Error'), '账号绑定');
  } finally { Lock(false); }
}
function Resolve(ok) {
  const p = 'pending';
  if (!store.exists(S.dir, p)) return;
  const text2 = store.read(S.dir, p);
  const m = / (\d{8}-(?:签到|评论|发帖|转发|点赞)-[a-zA-Z0-9]+\.receipt)$/.exec(text2);
  if (ok && m) store.write(S.dir, m[1], '本人确认');
  addRecord(text2.split(' ')[0], ok ? '本人确认' : '本人确认未完成', text2, { id: 'm' + Date.now().toString(36), name: '人工核对' });
  Note(text2 + (ok ? ' · 本人确认' : ' · 本人确认未完成'));
  store.del(S.dir, p);
  RefreshState();
  if (!TRACK.on && UI.selectedUserIndex() >= 0) {
    beginRun('人工核对'); beginAccount(Users[UI.selectedUserIndex()]);
    ArchiveEvent('人工核对', ok ? '成功' : '未完成', text2.split(' ')[0]);
    EndAccount();
    if (S.tab === 3) { try { UI.renderRecord(); } catch (e) { } }
  }
}

/* ---------------- 账号 */
async function Switch() {
  const idx = UI.selectedUserIndex();
  if (idx < 0 || S.busy) return;
  Lock(true);
  try {
    const slot = Users[idx];
    S.dir = slot;
    await br('profileSwitch', slot);
    S.uid = store.exists(slot, 'uid') ? store.read(slot, 'uid') : '';
    S.loginOwner = ''; S.candidateId = ''; S.candidateName = '';
    S.pendingReason = '';
    S.waiting = S.uid === '';
    S.detected = '';
    S.stop = false;
    RandomTexts();
    S.expanded = false;
    if (!S.runningSingle) UI.selectTab(0);
    ChooseVideos();
    F.task.comment = !store.exists(slot, 'comment.off');
    if (!S.runningSingle) { S.singleKeys = []; ResetSingle(); UI.singleLayout(); }
    UI.setLogText(store.exists(slot, 'history.txt') ? store.read(slot, 'history.txt') : '');
    UI.setStatus('  ' + (S.uid === '' ? '请在右侧微博登录，登录后将返回首页' : '请核对账号，确认后点一键超Like'));
    UI.setAddress('正在加载独立会话…', true);
    UI.refreshSingle();
    await switchNavigate();
    S.autoBindStep = ''; S.autoBindTries = 0;
    if (S.uid === '') await autoShowWeb(true);
  } catch (ex) {
    await alertBox('内置浏览器初始化失败，请检查网络。', 'Shark Tool');
  } finally {
    Lock(false);
    if (!S.queueing) { try { autoReview(); } catch (e) { } }
  }
}
async function switchNavigate() {
  // 与 Windows 版一致：每次切换账号都直接导航到首页或登录页
  await go(S.uid === '' ? LOGIN_URL : HOME);
}

/* ---------------- 记录 / 结果 ---------------- */
function Note(t) {
  S.lastDetail = t;
  UI.setStatus('  ' + t);
  const text = nowStr() + '  ' + t + '\n';
  UI.prependLog(text);
  try {
    if (S.dir) {
      const next = store.read(S.dir, 'history.txt') + text;
      store.write(S.dir, 'history.txt', next.length > 120000 ? next.slice(next.length - 120000) : next);
    }
  } catch (e) { }
}
function RedrawNames() {
  const flag = S.moving;
  S.moving = true;
  try {
    const sel = UI.selectedUserIndex();
    UI.setUsersList(Users, Math.max(0, sel));
    if (S.tab === 1) {
      const flag2 = S.singleKeys.length > 0 && UI.singleCheckedCount() === 0;
      RefreshSingle();
      if (flag2) SelectSingle(false);
    }
    if (S.tab === 2) {
      const flag3 = S.ids.length > 0 && UI.slotCheckedCount() === 0;
      RefreshSlots();
      if (flag3) SelectSlots(false);
    }
  } finally { S.moving = flag; }
}

/* ---------------- 计划页账号勾选 ---------------- */
function SelectedSlots() {
  const checked = UI.slotCheckedIndices();
  return checked.map(i => S.ids[i]).filter(Boolean);
}
function RefreshSlots() {
  const arr = SelectedSlots();
  S.ids = [];
  const list = [];
  const seen = new Set();
  for (const slot of Users) {
    if (!store.exists(slot, 'uid')) continue;
    const uid = store.read(slot, 'uid');
    if (!/^[1-9]\d{4,23}$/.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    const key = slot + '@' + uid;
    S.ids.push(key);
    list.push({
      label: DisplayAccount(slot) + (uid === S.uid ? '  · 当前' : ''),
      key,
      checked: arr.includes(key) || (arr.length === 0 && uid === S.uid)
    });
  }
  UI.setSlots(list);
  SelectedLabel();
  UI.refreshPlanState();
}
function SelectedLabel() {
  const n = S.ids.length;
  UI.setSelection(n !== 0 ? '已选 ' + UI.slotCheckedCount() + ' / ' + n + ' 个账号\n' + NamesFromMask(Mask()) : '请先在「管理账号」添加并绑定账号');
}
function SelectSlots(val) { UI.setAllSlots(val); SelectedLabel(); }

/* ---------------- 单项页账号勾选 ---------------- */
function SelectedSingle() {
  const checked = UI.singleCheckedIndices();
  return checked.map(i => S.singleKeys[i]).filter(Boolean);
}
function RefreshSingle() {
  const arr = SelectedSingle();
  const list = [];
  const seen = new Set();
  S.singleKeys = [];
  const ordered = Users.slice().sort((a, b) => (b === UI.selectedUser()) - (a === UI.selectedUser()));
  for (const slot of ordered) {
    if (!store.exists(slot, 'uid')) continue;
    const uid = store.read(slot, 'uid');
    if (!/^[1-9]\d{4,23}$/.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    const key = slot + '@' + uid;
    S.singleKeys.push(key);
    list.push({ label: DisplayAccount(slot) + (uid === S.uid ? '   · 当前' : ''), key, checked: arr.length ? arr.includes(key) : uid === S.uid });
  }
  UI.setSingleUsers(list);
  UpdateCount();
}
function UpdateCount() {
  UI.setSingleCount(S.singleKeys.length !== 0 ? '执行账号  ·  已选 ' + UI.singleCheckedCount() + ' / ' + S.singleKeys.length + ' 个' : '请先添加并绑定账号');
}
function SelectSingle(all) { UI.setAllSingle(all); UpdateCount(); }
function OpenSingle(index) {
  const oldLink = F.link;
  F.kind = index;
  UI.selectTab(1);
  ResetSingle();
  if (index >= 1 && index <= 3 && String(oldLink).trim().indexOf('\n') < 0) F.link = oldLink;
  UI.singleLayout();
  UI.scrollTop();
}
