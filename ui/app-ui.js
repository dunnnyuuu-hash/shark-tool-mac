'use strict';
/* ============================================================
   Shark Tool 0.78 · 界面层（macOS 桌面版：Windows 同款分栏布局）
   ============================================================ */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let logText = '';
const modalState = { open: false };

const UI = {
  desktop: (typeof window !== 'undefined' && window.__PLATFORM === 'mac'),
  _curUrl: '', _singleList: [], _singleChecked: new Set(), _slotList: [], _slotChecked: new Set(),
  _toastTimer: 0, _modalOpen: false,
  _navLabels: (typeof window !== 'undefined' && window.__PLATFORM === 'mac')
    ? ['首页', '单项', '计划', '记录', '设置']
    : ['首页', '单项', '计划', '记录', '我'],

  /* ---------- 顶栏 ---------- */
  setStatus(t) {
    const el = $('status');
    if (el) el.textContent = t; else if (this.desktop) br('status', t);
  },
  setAddress(t) {
    const el = $('addressText');
    if (el) el.textContent = t; else if (this.desktop) br('addr', t);
  },
  setLogText(t) { logText = t; const l = $('log'); if (l) l.value = logText; },
  prependLog(t) {
    logText = t + logText;
    if (logText.length > 300000) logText = logText.slice(0, 300000);
    const l = $('log'); if (l) l.value = logText;
  },
  currentUrl() { return this._curUrl || ''; },
  scrollTop() { try { $('leftPanel').scrollTop = 0; } catch (e) { } },

  /* ---------- 结果提示 ---------- */
  hideResult() { clearTimeout(this._toastTimer); $('toast').classList.add('hidden'); },
  showResult(headline, detail, color, ms) {
    $('toastDot').style.color = color;
    $('toastHead').textContent = headline;
    $('toastDetail').textContent = detail;
    $('toast').classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.hideResult(), ms);
  },

  /* ---------- 运行状态 ---------- */
  setRunState(group, paused) {
    const bar = $('runbar');
    if (bar) {
      bar.classList.toggle('hidden', !group);
      const pb = $('pauseBtn'), eb = $('endBtn');
      if (pb) pb.textContent = paused ? '继续' : '暂停后续';
      if (eb) eb.disabled = !group;
    }
    br('runState', group, paused);
  },
  setLeftEnabled(en) { $('leftPanel').style.pointerEvents = en ? '' : 'none'; $('leftPanel').style.opacity = en ? '' : '0.65'; },
  modalOpen() { return this._modalOpen; },

  /* ---------- 账号行 ---------- */
  setUsersList(users, idx) {
    const sel = $('users');
    sel.innerHTML = users.map((u, i) => '<option value="' + esc(u) + '">' + esc(typeof DisplayAccount === 'function' ? DisplayAccount(u) : u) + '</option>').join('');
    sel.selectedIndex = idx;
  },
  selectedUserIndex() { return $('users').selectedIndex; },
  selectedUser() { const i = this.selectedUserIndex(); return Users[i] || ''; },
  setUsersIndex(i) { const s = $('users'); if (i >= 0 && i < s.options.length) s.selectedIndex = i; },

  /* ---------- 账号引导区 ---------- */
  setGuidance(text3, text4, leftText) {
    $('guidance').textContent = text3;
    $('bindBtn').textContent = text4;
    $('homeBtn').textContent = leftText;
    const hg = $('homeGuidance'); if (hg) hg.textContent = text3;
    const hb = $('homeBindBtn'); if (hb) hb.textContent = text4;
    const hl = $('homeLeftBtn'); if (hl) hl.textContent = leftText;
  },
  layoutAccount() {
    const flag = S.expanded || S.waiting || S.uid === '' || (S.detected !== '' && S.detected !== S.uid);
    $('loginRow').classList.toggle('hidden', !S.expanded);
    $('bindRow').classList.toggle('hidden', !flag);
    $('guidance').classList.toggle('hidden', !flag);
    $('nameRow').classList.toggle('hidden', !(S.expanded && S.uid !== ''));
    const card = $('homeGuideCard'); if (card) card.classList.toggle('hidden', !flag);
    BindingGuide();
  },
  setReviewVisible(v) { $('reviewRow').classList.toggle('hidden', !v); this.paintNav(); },

  /* ---------- 底部导航 ---------- */
  paintNav() {
    const btns = $('tabsNav').children;
    const alert = false;
    for (let i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', i === S.tab);
      btns[i].setAttribute('aria-label', this._navLabels[i] + (i === S.tab ? '，已选中' : ''));
      if (i === 4) btns[i].classList.toggle('alert', alert);
    }
  },
  navHtml() {
    if (this.desktop) {
      return this._navLabels.map((t, i) => `<button data-tab="${i}" aria-label="${t}">${t}</button>`).join('');
    }
    return this._navLabels.map((t, i) =>
      `<button data-tab="${i}" aria-label="${t}">${navSvg(i)}<span>${t}</span><i class="ndot"></i></button>`).join('');
  },
  selectTab(i) {
    if (i < 0 || i > 4) return;
    S.tab = i;
    this.paintNav();
    this.scrollTop();
    const me = $('mePage'), body = $('tabBody');
    if (this.desktop) {
      if (body) body.classList.remove('hidden');
      if (i === 0) this.renderHome();
      else if (i === 1) { this.renderSingle(); RefreshSingle(); }
      else if (i === 2) { this.renderPlan(); RefreshSlots(); }
      else if (i === 3) this.renderRecord();
      else this.renderSettingsTab();
      return;
    }
    if (i === 4) {
      if (body) body.classList.add('hidden');
      if (me) me.classList.remove('hidden');
      this.renderMeSettings();
    } else {
      if (me) me.classList.add('hidden');
      if (body) body.classList.remove('hidden');
      if (i === 0) this.renderHome();
      else if (i === 1) { this.renderSingle(); RefreshSingle(); }
      else if (i === 2) { this.renderPlan(); RefreshSlots(); }
      else if (i === 3) this.renderRecord();
    }
  },

  /* ============================================================
     首页
     ============================================================ */
  renderHome() {
    const t = F.task;
    const sw = (key, glyph, name, sub) => `
      <div class="taskSwitch ${t[key] ? 'on' : ''}" data-act="task" data-k="${key}">
        <span class="ic">${glyphSvg(glyph, t[key] ? '#135FA4' : '#708090')}</span>
        <span class="nm">${name}</span><span class="sub">${sub}</span><span class="sw"></span>
      </div>`;
    const sc = (id, name, wide) => `
      <div class="sc ${wide ? 'wide' : ''}" data-act="shortcut" data-id="${id}">
        ${glyphSvg(id, '#135FA4')}<span>${name}</span>
      </div>`;
    $('tabBody').innerHTML = `
      ${(!this.desktop) ? `
      <div id="homeGuideCard" class="guideCard hidden">
        <div class="guideTitle">微博账号还没绑定？按下面提示一步一步来</div>
        <div id="homeGuidance" class="guidance"></div>
        <div class="pair" style="margin-top:8px">
          <button class="btn" data-act="guideHome" id="homeLeftBtn">返回微博首页</button>
          <button class="btn primary" data-act="guideBind" id="homeBindBtn">确认绑定</button>
        </div>
        <button class="btn block" data-act="openWeb" style="margin-top:8px">打开微博网页（登录 / 查看）</button>
      </div>` : ''}
      <div class="title big">每日超Like</div>
      ${sw('check', 0, '签到', '每天 1 次')}
      ${sw('comment', 2, '评论', '4 条')}
      ${sw('repost', 1, '转发', '2 条')}
      ${sw('post', 4, '发帖', '2 帖')}
      ${t.comment ? `<div class="chk ${F.onlyZero ? 'on' : ''}" data-act="onlyZero"><span class="box"></span>从「最新发帖」优先选零评论帖</div>` : ''}
      <button class="btn primary big2" data-act="oneClick">一键超Like</button>
      <div class="pair">
        <button class="btn" data-act="preview">预览任务</button>
        <button class="btn" data-act="goPlan">多账号与定时</button>
      </div>
      <div class="title big">单项任务</div>
      <div class="shortcuts">
        ${sc(1, '转发')}${sc(2, '评论')}${sc(3, '评论点赞')}${sc(4, '发帖')}${sc(0, '签到', true)}
      </div>`;
    try { BindingGuide(); } catch (e) { }
    const _card = $('homeGuideCard');
    if (_card) _card.classList.toggle('hidden', !(S.expanded || S.waiting || S.uid === '' || (S.detected !== '' && S.detected !== S.uid)));
  },

  /* ============================================================
     单项
     ============================================================ */
  renderSingle() {
    const body = $('tabBody');
    body.innerHTML = `
      <div class="segments" id="kindSeg">
        ${KIND_NAMES.map((k, i) => `<button data-kind="${i}" class="${i === F.kind ? 'on' : ''}">${k}</button>`).join('')}
      </div>
      <div id="singleCount" class="count"></div>
      <div id="singleUsers" class="checklist"></div>
      <div class="pair">
        <button class="btn" data-act="allSingle1">全选账号</button>
        <button class="btn" data-act="allSingle0">清空勾选</button>
      </div>
      <div id="intro" class="intro"></div>
      <div id="singleMore">
        <div class="segments" id="manySeg">
          <button data-many="0" class="${F.many === 0 ? 'on' : ''}">单条微博</button>
          <button data-many="1" class="${F.many === 1 ? 'on' : ''}">多条微博</button>
        </div>
        <textarea id="link" class="area" placeholder=""></textarea>
        <div class="pair" style="margin-top:6px">
          <button class="btn" data-act="pickUrl">选取右侧微博</button>
          <button class="btn" data-act="checkLinks">检查链接</button>
        </div>
      </div>
      <div id="autoHint" class="autohint"></div>
      <div id="roundsBox">
        <div class="title">执行频率</div>
        <div class="grid2">
          <div class="cell"><div class="lbl">每轮条数</div><input type="number" id="qty" class="num" min="0" max="40"></div>
          <div class="cell"><div class="lbl">执行轮数</div><input type="number" id="roundCount" class="num" min="1" max="40"></div>
          <div class="cell"><div class="lbl"><span id="intervalLabel">条间隔（秒）</span>
            <select id="postUnit"><option value="0">秒</option><option value="1">分钟</option></select></div>
            <input type="number" id="intervalBox" class="num" min="1" max="3600"></div>
          <div class="cell"><div class="lbl">轮间隔（分钟）</div><input type="number" id="breakBox" class="num" min="0" max="1440"></div>
        </div>
        <div id="estimate" class="estimate"></div>
      </div>
      <button id="runSingle" class="btn primary big2" data-act="runSingle">立即转发</button>
      <div id="advChk" class="chk adv" data-act="advanced"><span class="box"></span>更多设置</div>
      <div id="advBox">
        <div class="fieldrow" id="captionRow"><span class="fl">任务名称</span><input id="caption" class="fi"></div>
        <div class="fieldrow" id="scopeRow"><span class="fl">目标来源</span>
          <select id="scope" class="fi"><option value="0">微博原文</option><option value="1">余宇涵超话帖子</option></select></div>
        <div id="copyChk" class="chk dark" data-act="copy"><span class="box"></span>同时转发、评论并按顺序赞一级评论</div>
        <div id="advDeco">
          <div class="fieldrow"><span class="fl">表情</span>
            <select id="emoji" class="fi"><option value="0">不加表情</option><option value="1">随机</option><option value="2">开心</option><option value="3">示爱</option></select></div>
          <div class="fieldrow"><span class="fl">增加话题 1</span><input id="topic1" class="fi"></div>
          <div class="fieldrow"><span class="fl">增加话题 2</span><input id="topic2" class="fi"></div>
          <div class="fieldrow"><span class="fl">话题间隔文字</span><input id="sep" class="fi"></div>
          <div class="fieldrow"><span class="fl">指定 @ 1</span><input id="at1" class="fi"></div>
          <div class="fieldrow"><span class="fl">指定 @ 2</span><input id="at2" class="fi"></div>
        </div>
      </div>
      <button id="inspectBtn" class="btn" data-act="inspect">检查入口（不发送）</button>
      <div id="draftsRow" class="pair">
        <button class="btn" data-act="saveDraft">保存草稿</button>
        <button class="btn" data-act="loadDraft">读取草稿</button>
      </div>
      <button id="scheduleBtn" class="btn" data-act="scheduleSingle">预约执行  ·  在计划页选择时间</button>`;
    const link = $('link');
    link.value = F.link;
    link.addEventListener('input', () => { F.link = link.value; });
    link.addEventListener('focus', () => { link.style.background = '#DEF0FF'; });
    link.addEventListener('blur', () => { link.style.background = '#F4F8FD'; });
    $('kindSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-kind]');
      if (!b) return;
      const idx = parseInt(b.dataset.kind, 10);
      if (idx === F.kind) return;
      const oldLink = F.link;
      F.kind = idx;
      ResetSingle();
      if (idx >= 1 && idx <= 3 && String(oldLink).trim().indexOf('\n') < 0) { F.link = oldLink; }
      [].forEach.call($('kindSeg').children, (x, i) => x.classList.toggle('on', i === idx));
      UI.singleLayout();
      UI.scrollTop();
    });
    $('manySeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-many]');
      if (!b) return;
      F.many = parseInt(b.dataset.many, 10);
      [].forEach.call($('manySeg').children, (x, i) => x.classList.toggle('on', i === F.many));
      LoadRate();
      UI.singleLayout();
    });
    const onNum = (id, key, min, max) => {
      const el = $(id);
      const handler = () => {
        let v = parseInt(el.value, 10);
        if (isNaN(v)) v = min;
        v = Math.max(min, Math.min(max, v));
        F[key] = v;
        UI.singleLayout();
        SaveRate();
      };
      el.addEventListener('change', handler);
      el.addEventListener('input', () => {
        let v = parseInt(el.value, 10);
        if (isNaN(v)) return;
        F[key] = Math.max(min, Math.min(max, v));
        UI.singleLayout();
      });
      el.addEventListener('blur', handler);
    };
    onNum('qty', 'qty', 0, 40);
    onNum('roundCount', 'roundCount', 1, 40);
    onNum('intervalBox', 'intervalBox', 1, 3600);
    onNum('breakBox', 'breakBox', 0, 1440);
    $('postUnit').addEventListener('change', () => { F.postUnit = parseInt($('postUnit').value, 10); SaveRate(); UI.singleLayout(); });
    const bindInput = (id, key) => $(id).addEventListener('input', () => { F[key] = $(id).value; });
    bindInput('caption', 'caption'); bindInput('topic1', 'topic1'); bindInput('topic2', 'topic2');
    bindInput('sep', 'sep'); bindInput('at1', 'at1'); bindInput('at2', 'at2');
    $('scope').addEventListener('change', () => { F.scope = parseInt($('scope').value, 10); UI.singleLayout(); });
    $('emoji').addEventListener('change', () => { F.emoji = parseInt($('emoji').value, 10); });
    this.singleLayout();
  },

  singleLayout() {
    const body = $('tabBody');
    if (S.tab !== 1 || !$('kindSeg')) return;
    const kind = F.kind;
    const kt = kindText();
    const flag2 = kind > 0 && kind < 4;
    const flag3 = kind !== 3 || F.copy;
    const flag4 = F.many === 1;
    const adv = F.advanced;
    // 同步控件值
    $('link').value = F.link;
    $('caption').value = F.caption;
    $('scope').value = String(F.scope);
    $('emoji').value = String(F.emoji);
    $('topic1').value = F.topic1; $('topic2').value = F.topic2; $('sep').value = F.sep;
    $('at1').value = F.at1; $('at2').value = F.at2;
    $('qty').value = F.qty; $('roundCount').value = F.roundCount;
    $('intervalBox').value = F.intervalBox; $('breakBox').value = F.breakBox;
    $('postUnit').value = String(F.postUnit);
    $('breakBox').disabled = !(F.roundCount > 1);
    $('postUnit').style.display = kt === '发帖' ? '' : 'none';
    $('intervalLabel').textContent = kt !== '发帖' ? '条间隔（秒）' : '条间隔';
    $('singleMore').classList.toggle('hidden', !flag2);
    $('autoHint').classList.toggle('hidden', kind === 0);
    $('roundsBox').classList.toggle('hidden', !(flag2 || kt === '发帖'));
    $('advChk').classList.toggle('on', adv);
    $('advBox').classList.toggle('hidden', !adv);
    $('captionRow').classList.toggle('hidden', !adv);
    $('scopeRow').classList.toggle('hidden', !(flag2 && adv));
    $('copyChk').classList.toggle('hidden', !(flag2 && adv));
    $('copyChk').classList.toggle('on', F.copy);
    $('advDeco').classList.toggle('hidden', !(flag2 && adv && flag3));
    $('inspectBtn').classList.toggle('hidden', !adv);
    $('draftsRow').classList.toggle('hidden', !adv);
    $('scheduleBtn').classList.toggle('hidden', !adv);
    // 文案
    $('intro').textContent = flag2
      ? (F.scope !== 1
        ? (!flag4 ? '粘贴链接，或选取右侧已打开的微博' : '每行粘贴一个详情链接，重复链接只算一次')
        : '超话选帖 · 留空可从超话列表选择')
      : (kt === '签到' ? '用勾选的账号依次在余宇涵超话签到' : '发布到余宇涵超话，不同步微博');
    $('autoHint').textContent = kt === '发帖'
      ? '随机发帖文案。视频选项在「设置」里。'
      : (F.copy ? '随机文案，按顺序赞一级评论，直接执行三项。'
        : (kt === '点赞' ? '只赞一级评论，跳过已赞、楼中楼和正文。' : '每个勾选账号分别执行，文案随机抽取。'));
    $('runSingle').textContent = (!flag2 || !F.copy) ? (kt === '点赞' ? '按顺序赞一级评论' : '立即' + kt) : '立即执行三项';
    // 预计
    const num = F.qty * F.roundCount;
    const text2 = F.copy ? ('转发、评论和评论点赞各 ' + num + ' 次') : (kt === '点赞' ? ('依次点赞 ' + num + ' 条不同评论') : (kt + ' ' + num + ' 次'));
    $('estimate').textContent = kt === '发帖'
      ? ('每个账号发 ' + num + ' 条 · 共 ' + (num * UI.singleCheckedCount()) + ' 条')
      : (!flag4 ? ('同一条微博 · ' + text2)
        : (F.qty === 0 ? '每轮填 0，自动分配所有链接。'
          : ('需 ' + num + ' 条不同微博 · 每轮 ' + F.qty + ' 条 × ' + F.roundCount + ' 轮')));
  },

  setSingleCount(t) { const el = $('singleCount'); if (el) el.textContent = t; },
  setSingleUsers(list) {
    this._singleList = list;
    this._singleChecked = new Set(list.filter(x => x.checked).map(x => x.key));
    this.drawSingleUsers();
    UpdateCount();
  },
  drawSingleUsers() {
    const host = $('singleUsers'); if (!host) return;
    if (!this._singleList.length) { host.innerHTML = '<div class="empty"></div>'; return; }
    host.innerHTML = this._singleList.map(x =>
      `<div class="ci ${this._singleChecked.has(x.key) ? 'on' : ''}" data-key="${esc(x.key)}"><span class="box"></span>${esc(x.label)}</div>`).join('');
  },
  singleCheckedCount() { return this._singleChecked.size; },
  singleCheckedIndices() {
    const idx = [];
    this._singleList.forEach((x, i) => { if (this._singleChecked.has(x.key)) idx.push(i); });
    return idx;
  },
  setAllSingle(val) {
    this._singleChecked = new Set(val ? this._singleList.map(x => x.key) : []);
    this.drawSingleUsers();
  },
  refreshSingle() {
    if (S.tab === 1 && $('singleUsers')) RefreshSingle();
  },

  /* ============================================================
     计划
     ============================================================ */
  renderPlan() {
    const body = $('tabBody');
    body.innerHTML = `
      <div class="title">选择执行账号</div>
      <div id="slots" class="checklist"></div>
      <div class="pair">
        <button class="btn" data-act="slotsAll1">全选</button>
        <button class="btn" data-act="slotsAll0">清空</button>
      </div>
      <div id="selection" class="selection"></div>
      <div class="hint">按首页选择的任务逐号直接执行。切换账号时会重新抽取文案。</div>
      <button class="btn primary big2" data-act="multiOneClick">多账号一键超Like</button>
      <div class="title">执行时间</div>
      <div class="segments" id="modeSeg">
        <button data-mode="0" class="${F.mode === 0 ? 'on' : ''}">循环定时</button>
        <button data-mode="1" class="${F.mode === 1 ? 'on' : ''}">单次预约</button>
      </div>
      <div id="modeCycle">
        <div class="fieldrow"><span class="fl" style="flex-basis:76px">重复方式</span>
          <select id="cadence" class="fi"><option value="0">每天指定时间</option><option value="1">每隔几小时</option></select></div>
        <div class="fieldrow" id="clockRow"><span class="fl" style="flex-basis:76px">每天时间</span>
          <input type="time" id="clock" class="num" style="flex:1"></div>
        <div class="fieldrow" id="hoursRow"><span class="fl" style="flex-basis:76px">间隔小时</span>
          <input type="number" id="hours" class="num" style="flex:1" min="1" max="168"></div>
        <div class="hint">请保持程序运行。到点核实账号后直接执行，保存会替换旧计划。</div>
        <div class="pair">
          <button class="btn" data-act="cancelPlan">取消定时</button>
          <button class="btn primary" data-act="savePlan">保存定时</button>
        </div>
        <div id="planState" class="planState"></div>
      </div>
      <div id="modeOnce">
        <div class="hint">选好时间后可预约勾选账号的超Like。单项预约使用同一时间。退出即取消，每账号保留一个预约。</div>
        <div class="fieldrow"><span class="fl" style="flex-basis:76px">预约时间</span>
          <input type="datetime-local" id="once" class="num" style="flex:1"></div>
        <div id="scheduled" class="scheduled"></div>
        <div class="pair">
          <button class="btn" data-act="clearReservations">清空全部预约</button>
          <button class="btn primary" data-act="reserveMulti">预约超Like</button>
        </div>
      </div>`;
    $('cadence').value = String(F.cadence);
    $('clock').value = F.clock;
    $('hours').value = F.hours;
    if (!F.once) {
      const d = new Date(Date.now() + 30 * 60000);
      F.once = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    $('once').value = F.once;
    $('cadence').addEventListener('change', () => { F.cadence = parseInt($('cadence').value, 10); this.planTimeRender(); });
    $('clock').addEventListener('change', () => { F.clock = $('clock').value; });
    $('hours').addEventListener('change', () => { let v = parseInt($('hours').value, 10); if (isNaN(v)) v = 6; v = Math.max(1, Math.min(168, v)); F.hours = v; $('hours').value = v; });
    $('once').addEventListener('change', () => { F.once = $('once').value; });
    $('modeSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      F.mode = parseInt(b.dataset.mode, 10);
      [].forEach.call($('modeSeg').children, (x, i) => x.classList.toggle('on', i === F.mode));
      this.planTimeRender();
    });
    $('slots').addEventListener('click', e => {
      const c = e.target.closest('.ci'); if (!c) return;
      const k = c.dataset.key;
      if (this._slotChecked.has(k)) this._slotChecked.delete(k); else this._slotChecked.add(k);
      c.classList.toggle('on', this._slotChecked.has(k));
      SelectedLabel();
    });
    this.planTimeRender();
    this.refreshPlanState();
    this.refreshReservations(S.reserved.map(x => fmtDateTime(x.due) + '  UID ' + x.user + ' · ' + x.jobs.length + ' 项').join('\n'), 0);
  },
  planTimeRender() {
    if (!$('modeCycle')) return;
    const cyc = F.mode === 0;
    $('modeCycle').classList.toggle('hidden', !cyc);
    $('modeOnce').classList.toggle('hidden', cyc);
    $('clockRow').classList.toggle('hidden', !(cyc && F.cadence === 0));
    $('hoursRow').classList.toggle('hidden', !(cyc && F.cadence === 1));
  },
  refreshPlanState() { const el = $('planState'); if (el) el.textContent = planStateText(); },
  refreshReservations(text) {
    const el = $('scheduled'); if (!el) return;
    el.textContent = S.reserved.length === 0 ? '暂无单次预约' : text;
  },
  setSelection(t) { const el = $('selection'); if (el) el.textContent = t; },
  setSlots(list) {
    this._slotList = list;
    this._slotChecked = new Set(list.filter(x => x.checked).map(x => x.key));
    this.drawSlots();
  },
  drawSlots() {
    const host = $('slots'); if (!host) return;
    if (!this._slotList.length) { host.innerHTML = '<div class="empty"></div>'; return; }
    host.innerHTML = this._slotList.map(x =>
      `<div class="ci ${this._slotChecked.has(x.key) ? 'on' : ''}" data-key="${esc(x.key)}"><span class="box"></span>${esc(x.label)}</div>`).join('');
  },
  slotCheckedCount() { return this._slotChecked.size; },
  slotCheckedIndices() {
    const idx = [];
    this._slotList.forEach((x, i) => { if (this._slotChecked.has(x.key)) idx.push(i); });
    return idx;
  },
  setAllSlots(val) {
    this._slotChecked = new Set(val ? this._slotList.map(x => x.key) : []);
    this.drawSlots();
  },

  /* ============================================================
     记录（按每次执行分组：做了什么、成没成功）
     ============================================================ */
  renderRecord() {
    $('tabBody').innerHTML = '<div id="tlRoot" class="tl"></div>';
    const root = $('tlRoot');
    if (root && !root._bound) { root.addEventListener('click', tlClick); root._bound = true; }
    tlRefresh();
  },

  /* ============================================================
     「我」页：网页与账号设置 / 发帖视频
     ============================================================ */
  renderMeSettings() {
    const body = $('meSettings');
    if (!body) return;
    const vp = i => {
      const opts = ['不追加视频链接'].concat(videos.map((v, j) => '视频 ' + String(j + 1).padStart(2, '0') + '    /    ' + v.slice(v.lastIndexOf(':') + 1)));
      return `<div class="videoRow" id="vrow${i}">
        <select id="vpick${i}">${opts.map((o, k) => `<option value="${k}">${esc(o)}</option>`).join('')}</select>
        <button class="btn" data-act="randVideo" data-i="${i}" style="flex:0 0 auto">换一个</button>
      </div>
      <textarea id="vurl${i}" class="videoUrl" readonly></textarea>`;
    };
    body.innerHTML = `
      <div class="title">网页与账号</div>
      <button class="btn block" data-act="showZoom">查看显示缩放</button>
      <button class="btn block" data-act="home">打开微博首页</button>
      <div class="pair">
        <button class="btn" data-act="autoFit">适应网页宽度</button>
        <button class="btn" data-act="zoom100">网页 100%</button>
      </div>
      <div class="hint">账号标识和昵称仅保存在本机。登录失效后请重新登录同一个账号。添加新账号可创建独立会话。</div>
      <button class="btn block danger" data-act="deleteAccount">删除当前账号与会话</button>
      <div class="title">发帖视频</div>
      <div class="hint">文案随机生成。两条视频默认随机，可指定或关闭。单项发帖沿用第一条视频。</div>
      <div class="title">第 1 帖</div>
      ${vp(0)}
      <div class="title">第 2 帖</div>
      ${vp(1)}
      <button class="btn block" data-act="checkUpdate" style="margin-top:14px">检查更新 · 0.78</button>`;
    for (let i = 0; i < 2; i++) {
      $('vpick' + i).value = String(S.videoPick[i]);
      $('vpick' + i).addEventListener('change', () => { S.videoPick[i] = parseInt($('vpick' + i).value, 10); this.videoUpdate(i); });
    }
    this.videoUpdate(0);
    this.videoUpdate(1);
  },
  videoUpdate(i) {
    const row = $('vrow' + i), urlEl = $('vurl' + i); if (!row) return;
    const draft = String(i === 0 ? (F.draft0 || '') : (F.draft1 || ''));
    const flag = /https?:\/\/video\.weibo\.com\//i.test(draft);
    row.style.pointerEvents = flag ? 'none' : '';
    row.style.opacity = flag ? '0.55' : '';
    const sel = $('vpick' + i); if (sel) sel.disabled = flag;
    const btn = row.querySelector('button'); if (btn) btn.disabled = flag;
    urlEl.value = flag ? '正文已有微博视频链接，保留手填链接。' : (SelectedVideo(i) === '' ? '此帖不追加链接' : SelectedVideo(i));
  },

  renderSettingsTab() {
    const body = $('tabBody');
    if (!body) return;
    body.innerHTML = '<div id="meSettings"></div>';
    this.renderMeSettings();
  },

  /* ============================================================
     切换后刷新
     ============================================================ */
  resetSingle() { if (S.tab === 1 && $('kindSeg')) this.renderSingle(); },
  syncAllTab() {
    if (S.tab === 0) this.renderHome();
    else if (S.tab === 1) this.renderSingle();
    else if (S.tab === 2) this.renderPlan();
    else if (S.tab === 3) this.renderRecord();
    else this.renderSettingsTab();
  }
};

/* ============================================================
   记录页：任务存档时间线（对齐 Windows 0.51）
   ============================================================ */
const TL = { rounds: [], key: '', page: 0, logs: '', filter: false, backY: 0 };

function timelineRows(currentOnly) {
  const data = [];
  for (const id of Users) {
    if (currentOnly && id !== S.dir) continue;
    const names = store.names(id).filter(n => n.startsWith('archive48/') && n.endsWith('.txt')).sort();
    const live = TRACK.on && id === TRACK.slot;
    const items = live ? names.concat(['']) : names;
    for (const n of items) {
      try {
        let lines;
        if (n === '') lines = snapshotLines(DisplayAccount(TRACK.slot) + '   ' + (S.lastDetail || ''));
        else lines = store.read(id, n).split('\n');
        if (lines.length < 2 || lines[0].length < 19) continue;
        const meta = lines.length > 2 && lines[2].startsWith('@plan ');
        const parts = meta ? lines[2].slice(6).split(';') : ['0'];
        const count = parseInt(parts[0], 10) || 0;
        let name = lines[1].split('   ')[0];
        if (store.exists(id, 'uid')) name += '  ·  ' + store.read(id, 'uid').trim();
        data.push([
          n === '' ? RUN.id : n.slice('archive48/'.length, -4),
          lines[0].slice(19).trim(),
          name,
          lines[0].slice(0, 19),
          parts.slice(1).map(p => p.split('|')),
          lines.slice(meta ? 3 : 2),
          lines[1],
          n === '' ? 'true' : 'false',
          String(currentOnly ? 1 : count)
        ]);
      } catch (e) { }
    }
  }
  return data;
}

function tlAggregate(data) {
  const groups = new Map();
  for (const [id, title, name, end, plan, lines, summary, live, accounts] of data) {
    let entries = lines.map(l => l.match(/^(\d\d:\d\d:\d\d)\s+(.+?) · (\S+)\s*(.*)$/)).filter(Boolean);
    let legacy = !plan.length, missing = legacy && entries.some(x => !/第\s*\d+\s*轮/.test(x[4]));
    let cur = 1;
    if (!entries.length && (!plan.length || live !== 'true')) entries = [['', '', '任务', '待核对', summary]];
    const buckets = new Map();
    for (let [, time, task, state, why] of entries) {
      let m = why.match(/第\s*(\d+)\s*轮/);
      if (m && !missing) cur = Number(m[1]);
      if (!buckets.has(cur)) buckets.set(cur, []);
      buckets.get(cur).push({ task, state, why, time });
    }
    for (let [r, rows] of buckets) {
      let k = id + '-' + r, meta = plan.find(p => p[0] == r);
      let g = groups.get(k) || { k, id, r, title, total: plan.length, start: '', end: '', list: [], planned: 0, unknown: false, live: false, accounts: 0 };
      let start = (meta && meta[2]) || id.replace(/^(....)(..)(..)-(..)(..)(..).*/, '$1-$2-$3 $4:$5:$6');
      if (!g.start || start < g.start) g.start = start;
      let finish = (meta && meta[3]) || end;
      if (finish > g.end) g.end = finish;
      g.live = g.live || live === 'true';
      g.accounts = Math.max(g.accounts, Number(accounts) || 0);
      let c = [0, 0], notes = new Set();
      for (let { state, why, task } of rows) {
        let n = state == '成功' ? 0 : 1;
        c[n]++;
        if (n) notes.add(task + ' · 失败 ' + why.replace(/第\s*\d+\s*轮$/, '').replace(/已跳过|跳过|待核对/g, '未确认完成'));
      }
      let planned = Number(meta && meta[1]) || 0;
      if (!planned) g.unknown = true;
      g.planned += planned;
      g.list.push({ name, c, notes: [...notes], planned });
      groups.set(k, g);
    }
  }
  for (let g of groups.values()) {
    let others = [...groups.values()].filter(x => x.id === g.id);
    for (let a of others.flatMap(x => x.list)) {
      if (!g.list.some(x => x.name === a.name)) { g.list.push({ name: a.name, c: [0, 0], notes: ['本轮没有执行记录'] }); g.unknown = true; }
    }
    if (g.accounts > g.list.length) g.unknown = true;
  }
  return [...groups.values()].sort((a, b) => b.id.localeCompare(a.id) || b.r - a.r)
    .map(g => ({ ...g, c: [0, 1].map(i => g.list.reduce((s, a) => s + a.c[i], 0)) }));
}

function tlStats(c) {
  return '<div class="stats">' + ['成功', '失败'].map((x, i) =>
    '<div><small>' + x + '</small><em class="' + (c[i] ? (i === 0 ? 'yes' : 'bad') : '') + '">' + c[i] + '</em></div>').join('') + '</div>';
}

function tlRender() {
  const root = $('tlRoot'); if (!root) return;
  const rounds = TL.rounds;
  const g = rounds.find(a => a.k === TL.key);
  if (g) {
    root.innerHTML = '<button id="tlback">‹ 返回执行记录</button><h3>' + esc(g.title) + '</h3><small>' + esc(g.start) + ' 开始</small>' +
      g.list.map(a => '<section><b>' + esc(a.name) + '</b>' + tlStats(a.c) +
        (a.notes.length ? '<details><summary>查看原因</summary>' + a.notes.map(x => '<p>' + esc(x) + '</p>').join('') + '</details>' : '') + '</section>').join('');
    $('tlback').onclick = () => { TL.key = ''; tlRender(); try { $('leftPanel').scrollTop = TL.backY; } catch (e) { } };
    return;
  }
  const sum = rounds.reduce((n, g) => n + (['预约创建', '人工核对'].includes(g.title) ? 0 : g.c[0]), 0);
  root.innerHTML = '<header><div>累计成功执行 <strong>' + sum + '</strong> 次</div><button id="tlscope">' + (TL.filter ? '当前账号' : '全部账号') + ' ⇅</button></header>' +
    (!rounds.length ? '<section id="empty">暂无任务记录<br><small>执行任务后，可在这里查看每轮结果。</small></section>' : '') +
    rounds.slice(TL.page * 10, TL.page * 10 + 10).map((a, i) => {
      const done = a.c.reduce((x, y) => x + y, 0), count = Math.max(a.list.length, a.accounts), plan = a.unknown ? '未知' : a.planned;
      const status = a.live ? '执行中' : a.c[1] ? '有异常' : a.planned > done ? '未完成' : '已结束';
      return '<article class="' + (status == '有异常' ? 'warn' : '') + '"><div class="row"><b>' + esc(a.title) + '</b><small>' + (a.total ? a.r + '/' + a.total : '汇总') + '</small></div>' +
        '<time>' + esc(a.start.slice(5)) + ' 开始' + (a.live ? '' : ' 至 ' + esc(a.end.slice(0, 10) == a.start.slice(0, 10) ? a.end.slice(11) : a.end.slice(5))) + '</time>' +
        '<section><div class="row"><span>账号 ' + count + ' 个</span><span>已处理 ' + done + ' / ' + plan + '</span></div>' +
        (a.planned ? '<progress max="' + a.planned + '" value="' + done + '"></progress>' : '') + tlStats(a.c) +
        '<footer><button data-tid="' + i + '">查看账号执行详情　›</button></footer></section></article>';
    }).join('') +
    '<nav class="row">' + (TL.page ? '<button id="tlprev">上一页</button>' : '') + ((TL.page + 1) * 10 < rounds.length ? '<button id="tlnext">更早的记录 ›</button>' : '') + '</nav>' +
    '<details><summary>当前账号详细日志（文字版）</summary><pre>' + esc(TL.logs) + '</pre></details>';
}

function tlRefresh() {
  if (!$('tlRoot')) return;
  TL.logs = logText;
  const data = timelineRows(TL.filter);
  TL.rounds = tlAggregate(data);
  TL.page = Math.min(TL.page, Math.max(0, Math.ceil(TL.rounds.length / 10) - 1));
  tlRender();
}

function tlClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset && b.dataset.tid != null) {
    TL.backY = ($('leftPanel') || {}).scrollTop || 0;
    const g = TL.rounds[TL.page * 10 + Number(b.dataset.tid)];
    if (g) { TL.key = g.k; tlRender(); UI.scrollTop(); }
    return;
  }
  if (b.id === 'tlnext' || b.id === 'tlprev') { TL.page += b.id === 'tlnext' ? 1 : -1; tlRender(); UI.scrollTop(); return; }
  if (b.id === 'tlscope') { TL.filter = !TL.filter; TL.page = 0; tlRefresh(); return; }
}

/* ---------------- 底部导航图标 ---------------- */
function navSvg(index) {
  const st = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  let inner = '';
  switch (index) {
    case 0: inner = `<path d="M3 11 L12 3 L21 11" ${st}/><path d="M5.5 9.5 V21 H18.5 V9.5" ${st}/><path d="M10 21 V14 H14 V21" ${st}/>`; break;
    case 1: inner = `<rect x="4" y="3" width="16" height="18" rx="3" ${st}/><path d="M8 9 H16 M8 13 H16 M8 17 H13" ${st}/>`; break;
    case 2: inner = `<circle cx="12" cy="12" r="9" ${st}/><path d="M12 7 V12 L15.5 14" ${st}/>`; break;
    case 3: inner = `<path d="M6 2 H14 L19 7 V22 H6 Z" ${st}/><path d="M14 2 V7 H19" ${st}/><path d="M9 12 H16 M9 16 H16" ${st}/>`; break;
    default: inner = `<circle cx="12" cy="8" r="4" ${st}/><path d="M4 21 C4 16.5 7.5 14.5 12 14.5 C16.5 14.5 20 16.5 20 21" ${st}/>`;
  }
  return `<svg viewBox="0 0 24 24" width="24" height="24">${inner}</svg>`;
}

/* ---------------- 图标（对应原 DrawTaskIcon） ---------------- */
function glyphSvg(index, color) {
  const c = color || '#135FA4';
  const st = `fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  let inner = '';
  switch (index) {
    case 0: inner = `<rect x="3" y="5" width="18" height="16" ${st}/><line x1="3" y1="10" x2="21" y2="10" ${st}/><line x1="8" y1="3" x2="8" y2="7" ${st}/><line x1="16" y1="3" x2="16" y2="7" ${st}/><polyline points="8,15 11,18 16,13" ${st}/>`; break;
    case 1: inner = `<polyline points="3,18 7,10 14,8 14,3 22,11 14,19 14,14" ${st}/><path d="M14 14 C9 14 6 16 3 18" ${st}/>`; break;
    case 2: inner = `<polyline points="3,4 21,4 21,17 12,17 7,21 7,17 3,17 3,4" ${st}/><line x1="8" y1="10" x2="8" y2="11" ${st}/><line x1="12" y1="10" x2="12" y2="11" ${st}/><line x1="16" y1="10" x2="16" y2="11" ${st}/>`; break;
    case 3: inner = `<path d="M12 21 C-9 7 6 -2 12 8 C18 -2 33 7 12 21 Z" ${st}/>`; break;
    case 4: inner = `<polyline points="17,3 21,7 9,19 4,20 5,15 17,3" ${st}/><line x1="14" y1="6" x2="18" y2="10" ${st}/><line x1="14" y1="20" x2="21" y2="20" ${st}/>`; break;
    default: inner = `<rect x="6" y="2" width="12" height="20" ${st}/><line x1="11" y1="18" x2="13" y2="18" ${st}/>`;
  }
  return `<svg viewBox="0 0 24 24" width="22" height="22">${inner}</svg>`;
}

/* ---------------- 结果提示（对应 Desk.Result） ---------------- */
function Result(task, state, why) {
  try { addRecord(task, state, why); } catch (e) { }
  if (S.tab === 3) { try { UI.renderRecord(); } catch (e) { } }
  try { archiveEvent(task, state, why); } catch (e) { }
  if (state === '待核对' && NeedsReview()) {
    S.pendingReason = why;
    UI.hideResult();
    return;
  }
  const ok = state === '成功';
  const bad = state === '失败' || state === '未提交';
  const color = ok ? 'rgb(14,108,189)' : (bad ? 'rgb(182,44,76)' : 'rgb(91,67,163)');
  const headline = (S.uid !== '' ? ('[UID ' + S.uid + ']  ') : '') + task + state;
  const detail = String(why).replace(/[\r\n]/g, ' ');
  UI.showResult(headline, detail, color, ok ? 4500 : 8500);
}

/* ---------------- 弹窗 ---------------- */
function closeModal() {
  $('modalHost').innerHTML = '';
  UI._modalOpen = false;
  modalState.open = false;
}
function openModal(inner) {
  UI._modalOpen = true;
  modalState.open = true;
  $('modalHost').innerHTML = `<div class="modalMask"><div class="modal">${inner}</div></div>`;
}
function alertBox(text, title) {
  return new Promise(resolve => {
    openModal(`<div class="mTitle">${esc(title || 'Shark Tool')}</div>
      <div class="mBody">${esc(text)}</div>
      <div class="mBtns"><button class="btn primary full" id="mOk">确定</button></div>`);
    $('mOk').onclick = () => { closeModal(); resolve(); };
  });
}
function confirmBox(text, title) {
  return new Promise(resolve => {
    openModal(`<div class="mTitle">${esc(title || '请核对')}</div>
      <div class="mBody">${esc(text)}</div>
      <div class="mBtns">
        <button class="btn primary" id="mYes">确定</button>
        <button class="btn" id="mNo">取消</button>
      </div>`);
    $('mYes').onclick = () => { closeModal(); resolve(true); };
    $('mNo').onclick = () => { closeModal(); resolve(false); };
  });
}
function ConfirmBatch(t, readOnly, okText) {
  return new Promise(resolve => {
    const title = !readOnly ? '确认本次任务  ·  仅执行下列项目' : '只读预览  ·  未提交';
    openModal(`<div class="mTitle">${esc(title)}</div>
      <div class="mBody"><textarea id="mbText" readonly></textarea></div>
      <div class="mBtns">
        ${readOnly ? '' : `<button class="btn primary full" id="mbOk">${esc(okText || '确认执行以上项目')}</button>`}
        <button class="btn full" id="mbCancel">${readOnly ? '返回修改' : '取消，返回修改'}</button>
      </div>`);
    $('mbText').value = String(t).replace(/\r\n/g, '\n');
    if (!readOnly) $('mbOk').onclick = () => { closeModal(); resolve(true); };
    $('mbCancel').onclick = () => { closeModal(); resolve(false); };
  });
}
function ResolveBtn(id, color) { }

async function Review() {
  if (S.reviewing || TRACK.on || !NeedsReview()) return;
  S.reviewing = true;
  try {
    UI.hideResult();
    const folder = S.dir;
    const text = store.read(folder, 'pending');
    const arr = text.split(' ');
    if (arr.length < 2) {
      await alertBox('待核对记录不完整，请先查看微博记录。', '需要人工核对');
      return;
    }
    const type = arr[0];
    const url = type !== '转发' ? arr[1] : ('https://weibo.com/u/' + S.uid);
    const text3 = type === '签到' ? '查看超话是否已签到'
      : type === '评论' ? '打开原帖查看自己的评论'
      : type === '点赞' ? '查看所选评论是否已点赞'
      : type === '发帖' ? '查看超话里自己发布的帖子'
      : '到个人主页查看自己的转发';
    const text4 = ReadName(folder);
    const text5 = (text4 !== '' ? (text4 + '   ·   ') : '') + 'UID ' + S.uid;
    const bodyText = text3 + '。\n' + (S.pendingReason !== '' ? (S.pendingReason + '\n') : '') + arr[1] +
      (type === '点赞' ? ('\n' + arr.slice(2, Math.max(2, arr.length - 1)).join(' ')) : '');
    const canOpen = allowedUrl(url) && !!(await getUrl());
    const answer = await new Promise(resolve => {
      openModal(`
        <div class="mHead">需要人工核对   ·   ${esc(type)}</div>
        <div class="mBody" style="white-space:normal">
          <div style="margin-bottom:8px">${esc(text5)}</div>
          <textarea id="rvText" readonly style="height:100px"></textarea>
        </div>
        <div class="mNote">请查看微博实际结果后再选择。选择未完成不会立即重发。\n关闭或稍后核对会保留记录，可从左侧重新打开。</div>
        <div class="mBtns">
          <button class="btn outline full" id="rvOpen" ${canOpen ? '' : 'disabled'}>打开微博核对（保留记录）</button>
          <button class="btn yes" id="rvYes">已查到，记为完成</button>
          <button class="btn" id="rvNo">确认未完成</button>
          <button class="btn" id="rvLater">稍后核对</button>
        </div>`);
      $('rvText').value = bodyText;
      $('rvOpen').onclick = async () => {
        if (folder === S.dir) { await go(url); closeModal(); resolve('cancel'); }
      };
      $('rvYes').onclick = () => { closeModal(); resolve('yes'); };
      $('rvNo').onclick = () => { closeModal(); resolve('no'); };
      $('rvLater').onclick = () => { closeModal(); resolve('cancel'); };
    });
    if (NeedsReview() && (answer === 'yes' || answer === 'no') && folder === S.dir && text === store.read(S.dir, 'pending')) {
      Resolve(answer === 'yes');
    }
  } finally {
    S.reviewing = false;
  }
}
function allowedUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)(weibo\.cn|weibo\.com|sina\.com\.cn)$/.test(x.hostname);
  } catch (e) { return false; }
}
async function EditName() {
  if (S.uid === '') { Note('请先绑定当前账号'); return; }
  const folder = S.dir, account = S.uid;
  await new Promise(resolve => {
    openModal(`<div class="mTitle">设置微博昵称</div>
      <div class="mBody" style="white-space:normal">
        <div style="margin-bottom:10px">仅修改本机显示，不修改微博资料</div>
        <input class="mInput" id="enInput" maxlength="64">
      </div>
      <div class="mBtns">
        <button class="btn" id="enAuto">恢复自动读取</button>
        <button class="btn primary" id="enSave">保存昵称</button>
      </div>`);
    $('enInput').value = ReadName(folder);
    $('enAuto').onclick = () => { SaveName(folder, account, '', true); closeModal(); LoadNames(); resolve(); };
    $('enSave').onclick = () => {
      const t = $('enInput').value.trim();
      if (t === '' || /^(?:UID\s*)?\d+$/i.test(t)) return;
      SaveName(folder, account, t, true);
      closeModal(); resolve();
    };
  });
}
async function DeleteAccount() {
  if (!(await getUrl())) return;
  if (!(await confirmBox('清除此账号浏览数据、绑定与记录？', '请核对'))) return;
  const folder = S.dir;
  const uid = S.uid;
  Lock(true);
  try {
    await br('profileClear', folder);
    S.reserved = S.reserved.filter(x => x.user !== uid);
    UpdateReservations();
    const names = store.names(folder);
    for (const n of names) store.del(folder, n);
    store.mkdir(folder);
    store.write(folder, 'removed', '');
    Lock(false);
    ListUsers('');
  } catch (e) {
    Lock(false);
    Note('请重启后重试清理');
  }
}

/* ---------------- FitPage（缩放） ---------------- */
function FitPage() {
  const w = Math.min(window.innerWidth, document.documentElement.clientWidth || 9999);
  let factor = 1.0;
  if (S.autoFit) {
    const css = 1180 * (window.devicePixelRatio || 1);
    factor = Math.max(0.8, Math.min(1.0, (w * (window.devicePixelRatio || 1)) / css));
  }
  br('setZoom', factor);
}

/* ---------------- 原生命令回调 ---------------- */
window.__addressTap = function () { br('show', true); };
window.__pauseToggle = function () {
  if (!S.group) return;
  S.paused = !S.paused;
  UI.setRunState(true, S.paused);
  Note(S.paused ? '暂停后续步骤，当前操作可能已提交' : '继续');
};
window.__endGroup = function () {
  if (!S.group) return;
  S.abort = true; S.stop = true;
  exec('window.yuStopped=true').catch(() => { });
};
window.__onWebUrl = function (url) {
  UI._curUrl = url || '';
  if (!S.dir) return;
  S.detected = ''; S.candidateId = ''; S.candidateName = '';
  BindingGuide();
  try {
    const host = new URL(UI._curUrl).host;
    UI.setAddress('   ' + host + '    ·    ' + (S.uid !== '' ? ('本机绑定 UID ' + S.uid) : '未绑定'));
  } catch (e) { }
};
window.__onWebShown = function (show) { if (show) FitPage(); };

/* ---------------- 表单/事件委托 ---------------- */
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act]');
  // 单项页账号勾选（非 data-act 元素）
  if (!el) {
    const ci = ev.target.closest('#singleUsers .ci');
    if (ci) {
      const k = ci.dataset.key;
      if (UI._singleChecked.has(k)) UI._singleChecked.delete(k); else UI._singleChecked.add(k);
      ci.classList.toggle('on', UI._singleChecked.has(k));
      UpdateCount();
      UI.singleLayout();
    }
    return;
  }
  if (el.closest('#modalHost')) return;
  const act = el.dataset.act;
  if (S.busy && el.closest('#leftPanel')) return;
  switch (act) {
    case 'hub': go(HUB); break;
    case 'task': {
      const k = el.dataset.k;
      F.task[k] = !F.task[k];
      if (k === 'comment') CommentPreference();
      UI.renderHome();
      break;
    }
    case 'onlyZero': F.onlyZero = !F.onlyZero; UI.renderHome(); break;
    case 'oneClick': TrackHome(); break;
    case 'preview': Batch(false, false, false); break;
    case 'goPlan': UI.selectTab(2); break;
    case 'guideBind': NextBindingStep(); break;
    case 'guideHome':
      if (S.waiting) StartLogin(); else ReturnHome();
      break;
    case 'openWeb': br('show', true); break;
    case 'shortcut': OpenSingle(parseInt(el.dataset.id, 10)); break;
    case 'allSingle1': SelectSingle(true); UI.singleLayout(); break;
    case 'allSingle0': SelectSingle(false); UI.singleLayout(); break;
    case 'pickUrl': {
      const u = cleanUrl(await getUrl());
      if (!/^https:\/\/(?:(?:www\.)?weibo\.com\/\d+|m\.weibo\.cn\/(?:status|detail))\/[a-zA-Z0-9]+$/.test(u)) { Note('请先在右侧打开一条微博详情'); break; }
      F.link = u; if ($('link')) $('link').value = u;
      break;
    }
    case 'checkLinks':
      try { const count = Links().length; Note('已识别 ' + count + ' 条不同微博'); }
      catch (e) { Note(e.message); }
      break;
    case 'runSingle': RunSelected(false); break;
    case 'advanced':
      F.advanced = !F.advanced;
      if (!F.advanced) { F.copy = false; F.scope = 0; }
      UI.singleLayout();
      break;
    case 'copy': F.copy = !F.copy; UI.singleLayout(); break;
    case 'inspect': Single(false, false); break;
    case 'saveDraft': DraftFile(true); break;
    case 'loadDraft': DraftFile(false); break;
    case 'scheduleSingle': RunSelected(true); break;
    case 'slotsAll1': SelectSlots(true); break;
    case 'slotsAll0': SelectSlots(false); break;
    case 'multiOneClick': Queue(SelectedSlots(), Mask(), false, false); break;
    case 'savePlan': SavePlan(); break;
    case 'cancelPlan': CancelPlan(); break;
    case 'clearReservations':
      if (await confirmBox('取消本次运行中的所有单次预约？', '请核对')) { S.reserved = []; UpdateReservations(); }
      break;
    case 'reserveMulti': Queue(SelectedSlots(), Mask(), false, true); break;
    case 'checkUpdate': break;
    case 'archiveCur': showArchive(false); break;
    case 'archiveAll': showArchive(true); break;
    case 'showZoom': {
      const info = await br('info') || {};
      const dpi = info.densityDpi || 96;
      const pct = Math.round(dpi / 96 * 100) + '%';
      const zoom = Math.round((info.zoom || 1) * 100) + '%';
      await alertBox('窗口 DPI  ' + dpi + '  ·  ' + pct + '\n网页缩放  ' + zoom, 'Shark Tool 0.78');
      break;
    }
    case 'home': ReturnHome(); break;
    case 'autoFit': S.autoFit = true; FitPage(); break;
    case 'zoom100': S.autoFit = false; FitPage(); break;
    case 'deleteAccount': DeleteAccount(); break;
    case 'randVideo': {
      const i = parseInt(el.dataset.i, 10);
      RandomVideo(i);
      if ($('vpick' + i)) $('vpick' + i).value = String(S.videoPick[i]);
      UI.videoUpdate(i);
      break;
    }
  }
});

function CommentPreference() {
  if (S.busy || S.queueing || !S.dir) return;
  try {
    if (F.task.comment) store.del(S.dir, 'comment.off');
    else store.write(S.dir, 'comment.off', 'off');
  } catch (e) { Note('评论勾选状态仅本次生效，无法保存到本机'); }
}

/* ---------------- 初始化 ---------------- */
function initUi() {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on('brandImg', 'error', () => { $('brandImg').style.display = 'none'; });
  on('banner', 'click', () => go(HUB));
  on('switchBtn', 'click', () => { const s = $('users'); if (s) s.focus(); });
  on('manageBtn', 'click', () => { S.expanded = !S.expanded; LayoutAccount(); });
  on('users', 'change', () => { if (!S.moving) Switch(); });
  on('newUserBtn', 'click', () => NewUser());
  on('startLoginBtn', 'click', () => StartLogin());
  on('homeBtn', 'click', () => { if (S.waiting) StartLogin(); else ReturnHome(); });
  on('bindBtn', 'click', () => NextBindingStep());
  on('editNameBtn', 'click', () => EditName());
  on('reviewBtn', 'click', () => Review());
  on('openWebBtn', 'click', () => br('show', true));
  on('pauseBtn', 'click', window.__pauseToggle);
  on('endBtn', 'click', window.__endGroup);
  on('toastDismiss', 'click', () => UI.hideResult());
  // 导航（桌面版在面板顶部，手机版在底部）
  $('tabsNav').innerHTML = UI.navHtml();
  $('tabsNav').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    const i = parseInt(b.dataset.tab, 10);
    if (S.busy) return;
    if (i === S.tab) { UI.selectTab(i); return; }
    UI.selectTab(i);
  });
  UI.paintNav();
  UI.selectTab(0);
  UI.setAddress('正在加载独立会话…');
  UI.setStatus('  正在初始化…');
  LayoutAccount();
}

function LayoutAccount() { UI.layoutAccount(); }

window.addEventListener('load', () => {
  initUi();
  // 对应 Form.Shown：列出账号、启动登录检测、读取昵称、检查更新（NoUpdate 版为空操作）
  setTimeout(() => {
    try { ListUsers(''); } catch (e) { }
  }, 30);
  setInterval(() => { if (!S.busy) InspectLogin(); }, 1200);
  setInterval(() => { TickPlan(); }, 10000);
});
