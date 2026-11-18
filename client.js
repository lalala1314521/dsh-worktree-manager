window.__ModuleLoader__.load({
  id: '@local/dsh-worktree-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Slot ids owned by this plugin. */
    const PANEL_ID = 'worktree-manager';
    const MAIN_KEY = 'worktree-manager';
    const API_ROOT = 'worktree-manager/api/';

    // ------------------------------------------------------------- dictionary

    const DICT = {
      en: {
        panel: 'Worktrees',
        gitPending: 'Git status pending',
        title: 'Worktrees',
        subtitle: 'Managed Git checkouts: detached HEAD by default, one workspace per task.',
        refresh: 'Refresh',
        newWorkspace: 'New worktree',
        showArchived:'Show archived',hideArchived:'Hide archived',
        worktreeMode: 'Worktree',
        uiLocale: 'Interface language',
        auto: 'Follow the app',
        languageZh: 'Chinese',
        languageEn: 'English',
        rootHint: 'Root directory',
        changeInSettings: 'change it in Settings',
        rootWarning: 'The source Session cannot directly edit this pool:',
        rootFix: 'Allocation prepares a separate Session and verifies its sandbox before opening; the source boundary stays unchanged.',
        ready:'Checkout ready',sessionPending:'Checkout created; Session unverified',running:'Running',completed:'Completed',removedState:'Removed',
        unknownWorkspace:'Workspace state unknown',serviceUnavailable:'Worktree service temporarily unavailable',staleData:'Historical data — not refreshed',retryStopped:'Automatic retries exhausted; use Refresh to retry',unavailableData:'Workspace data could not be loaded',
        sessionNotOpened: 'The worktree was created; independent Session validation/opening did not complete:',
        openedInSession: 'Opened in a new Session with sandbox boundary',
        cancel: 'Cancel',
        create: 'Create',
        name: 'Name',
        repository: 'Repository',
        revision: 'Starting revision',
        mode: 'Creation mode',
        detached: 'Detached HEAD',
        branch: 'New branch',
        includeLocal: 'Include Local changes',
        includeUntracked: 'Include untracked files',
        includeSecrets: 'Allow credential-looking files',
        enterAfter: 'Move this Session into the new worktree',
        session: 'Session',
        noSession: 'No live Session',
        local: 'Local',
        worktree: 'Worktree',
        empty: 'No managed worktrees yet. Create one to start an isolated task.',
        loading: 'Loading…',
        failed: 'Request failed',
        open: 'Open',
        openNewSession: 'Open in a new session',
        openEditor: 'Open in editor',
        noEditor: 'No installed editor was detected',
        viewChanges: 'Changes',
        hideChanges: 'Hide',
        createBranch: 'Create branch here',
        handoffLocal: 'Hand off to Local',
        returnWorktree: 'Return to worktree',
        pin: 'Pin',
        unpin: 'Unpin',
        archive: 'Archive',
        unarchive: 'Restore',
        remove: 'Delete',
        snapshot: 'Snapshot',
        restore: 'Restore checkout',
        cleanup: 'Archive unused (0 bytes freed)',
        settings: 'Settings',
        changes: 'changes',
        staged: 'staged',
        unstaged: 'unstaged',
        untracked: 'untracked',
        conflicts: 'conflicts',
        ahead: 'commits ahead',
        pinned: 'Pinned',
        archived: 'Archived',
        missing: 'Missing',
        sharedBinding: 'Shared boundary (legacy)',
        active: 'Active session',
        files: 'Files',
        diff: 'Diff',
        history: 'History',
        noChanges: 'No uncommitted changes.',
        gitStatusUnknown: 'Uncommitted changes could not be checked.',
        diffSummary: 'The diff exceeds the preview limit. Showing a summary.',
        untrackedFile: 'Untracked file',
        base: 'Base',
        detachedHead: 'detached',
        boundSession: 'Bound Session',
        none: 'none',
        rootDir: 'Worktree root',
        creationMode: 'Default creation mode',
        defaultRevision: 'Default starting revision',
        maxRetained: 'Retained worktrees',
        maxConcurrent: 'Concurrent agent workspaces',
        autoCleanup: 'Automatic physical removal unavailable',
        removeUnavailable: 'Remove unavailable · 0 bytes freed',
        recoveryRequired: 'Recovery Required',
        navigationRequested: 'Session and sandbox verified; navigation requested',
        sessionNavigationRequested: 'Requested opening the saved Session',
        sandboxWorkspaceWrite: 'Workspace edit',
        sandboxReadOnly: 'Read only',
        sandboxUnconfined: 'No filesystem sandbox',
        sandboxUnknown: 'Current sandbox mode unknown',
        worktreeInclude: 'Honour .worktreeinclude',
        multiAgent: 'Multi-agent allocation',
        handoffConfirm: 'Confirm before handoff',
        destructive: 'Protect destructive operations',
        save: 'Save',
        saved: 'Saved',
        confirmRemove: 'Remove this worktree from its active location? A complete snapshot and retained checkout are kept for recovery; disk space is not reclaimed.',
        confirmHandoff: 'Move this worktree\'s work into Local and continue there?',
        branchPrompt: 'New branch name',
        ok: 'Done',
        copyPath: 'Copy path',
        copied: 'Copied',
        inherited: 'Inherited from Local',
        problem: 'Problem',
        configReadOnly: 'Configuration is read-only in this profile.',
      },
      zh: {
        panel: '工作树',
        gitPending: 'Git 状态待刷新',
        title: '工作树管理器',
        subtitle: '受管 Git 工作区：默认 detached HEAD，每个任务一个独立目录。',
        refresh: '刷新',
        newWorkspace: '新建工作树',
        showArchived:'显示归档',hideArchived:'隐藏归档',
        worktreeMode: '工作树模式',
        uiLocale: '界面语言',
        auto: '跟随应用',
        languageZh: '中文',
        languageEn: 'English',
        rootHint: '工作树根目录',
        changeInSettings: '在「设置」里修改',
        rootWarning: '源会话不能直接编辑此存储目录：',
        rootFix: '系统将建立独立会话并校验其沙箱后打开；源会话的权限边界保持不变。',
        ready:'检出就绪',sessionPending:'检出已创建；会话待验证',running:'运行中',completed:'已完成',removedState:'已实际移除',
        unknownWorkspace:'工作区状态未知',serviceUnavailable:'工作树服务暂不可用',staleData:'历史数据，尚未刷新',retryStopped:'自动重试已停止，请点击刷新重试',unavailableData:'无法加载工作区数据',
        sessionNotOpened: '工作树已创建；独立会话校验或打开尚未完成：',
        openedInSession: '已在新会话中打开，沙箱边界为',
        cancel: '取消',
        create: '创建',
        name: '名称',
        repository: '仓库',
        revision: '起始版本',
        mode: '创建模式',
        detached: 'Detached HEAD',
        branch: '新建分支',
        includeLocal: '继承 Local 修改',
        includeUntracked: '包含未跟踪文件',
        includeSecrets: '允许复制疑似密钥文件',
        enterAfter: '创建后把当前会话切换过去',
        session: '会话',
        noSession: '没有活跃会话',
        local: 'Local',
        worktree: '工作树',
        empty: '还没有受管工作树。新建一个开始隔离任务。',
        loading: '加载中…',
        failed: '请求失败',
        open: '打开',
        openNewSession: '在新会话中打开',
        openEditor: '在编辑器中打开',
        noEditor: '未检测到已安装的编辑器',
        viewChanges: '查看变更',
        hideChanges: '收起',
        createBranch: '在此创建分支',
        handoffLocal: '交接到 Local',
        returnWorktree: '返回工作树',
        pin: '固定',
        unpin: '取消固定',
        archive: '归档',
        unarchive: '恢复',
        remove: '删除',
        snapshot: '快照',
        restore: '恢复目录',
        cleanup: '归档未使用（释放 0 字节）',
        settings: '设置',
        changes: '处变更',
        staged: '已暂存',
        unstaged: '未暂存',
        untracked: '未跟踪',
        conflicts: '冲突',
        ahead: '个新提交',
        pinned: '已固定',
        archived: '已归档',
        missing: '目录丢失',
        sharedBinding: '共享边界（兼容模式）',
        active: '会话活跃',
        files: '文件',
        diff: '差异',
        history: '历史',
        noChanges: '没有未提交修改。',
        gitStatusUnknown: '暂时无法确认未提交修改。',
        diffSummary: '差异超出预览上限，当前显示摘要。',
        untrackedFile: '未跟踪文件',
        base: '基线',
        detachedHead: '游离',
        boundSession: '绑定会话',
        none: '无',
        rootDir: '工作树根目录',
        creationMode: '默认创建模式',
        defaultRevision: '默认起始版本',
        maxRetained: '保留工作树数量',
        maxConcurrent: '并行 Agent 工作区',
        autoCleanup: '自动物理删除尚不可用',
        removeUnavailable: '实际移除未开放 · 释放 0 字节',
        recoveryRequired: '需要恢复处理',
        navigationRequested: '会话及沙箱已校验，已请求打开',
        sessionNavigationRequested: '已请求打开原会话',
        sandboxWorkspaceWrite: '工作区内修改',
        sandboxReadOnly: '仅可查看',
        sandboxUnconfined: '无文件沙箱',
        sandboxUnknown: '当前沙箱模式未知',
        worktreeInclude: '启用 .worktreeinclude',
        multiAgent: '多 Agent 分配',
        handoffConfirm: 'Handoff 前确认',
        destructive: '危险操作保护',
        save: '保存',
        saved: '已保存',
        confirmRemove: '从活动位置移除此工作树？将保存完整快照并保留检出供恢复，不会立即回收磁盘空间。',
        confirmHandoff: '把这个工作树的成果交接到 Local 并继续在 Local 工作？',
        branchPrompt: '新分支名',
        ok: '已完成',
        copyPath: '复制路径',
        copied: '已复制',
        inherited: '继承自 Local',
        problem: '问题',
        configReadOnly: '当前 profile 下配置为只读。',
      },
    };

    // ------------------------------------------------------------------ locale

    /** Module-level locale state: the app language, plus the plugin's own override. */
    const localeState = { runtime: 'en', override: 'auto', listeners: new Set(), raw: '' };

    /** Normalize whatever the locale service reports into `'zh'` or `'en'`. */
    function normalizeLocale(snapshot) {
      if (snapshot === null || typeof snapshot !== 'object') return 'en';
      // The live service reports `{ active, locales }`; older shapes may use a
      // bare id. Check every spelling before falling back to English.
      const candidates = [snapshot.active, snapshot.id, snapshot.locale, snapshot.language, snapshot.current, snapshot.tag, snapshot.code];
      const found = candidates.find((value) => typeof value === 'string' && value.length > 0);
      return typeof found === 'string' && found.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    /** Describe the snapshot compactly so the Host can record what this page reports. */
    function localeRawOf(snapshot) {
      if (snapshot === null || typeof snapshot !== 'object') return 'none';
      const keys = Object.keys(snapshot).join(',');
      let body = '';
      try {
        body = JSON.stringify(snapshot).slice(0, 160);
      } catch {
        body = 'unserializable';
      }
      return `${keys}=${body}`;
    }

    /** Recompute the effective locale and notify mounted components. */
    function refreshLocale() {
      const next = localeState.override === 'zh' || localeState.override === 'en' ? localeState.override : localeState.runtime;
      if (next === localeState.current) return;
      localeState.current = next;
      for (const listener of localeState.listeners) {
        try {
          listener();
        } catch {
          /* one broken subscriber must not stop the others */
        }
      }
    }

    /** The locale every component renders right now. */
    function currentLocale() {
      return localeState.current ?? 'en';
    }

    /** Apply the persisted plugin preference, when the panel or chip learns it. */
    function applyConfigLocale(value) {
      const next = value === 'zh' || value === 'en' ? value : 'auto';
      if (next === localeState.override) return;
      localeState.override = next;
      refreshLocale();
    }

    /** Subscribe one component to locale changes. */
    function useLocaleValue() {
      const [, bump] = React.useReducer((value) => value + 1, 0);
      React.useEffect(() => {
        localeState.listeners.add(bump);
        return () => localeState.listeners.delete(bump);
      }, []);
      return currentLocale();
    }

    // ------------------------------------------------------------------ http

    /** One same-origin API call against the plugin's own Host routes. */
    async function api(pathname, options) {
      const url = new URL(`${API_ROOT}${pathname}`, document.baseURI);
      const init = { credentials: 'same-origin', ...options };
      if (init.body !== undefined && typeof init.body !== 'string') {
        init.body = JSON.stringify(init.body);
        init.headers = { ...(init.headers ?? {}), 'content-type': 'application/json' };
      }
      const response = await fetch(url, init);
      const text = await response.text();
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        if(response.ok)throw new Error(`HTTP ${response.status}: invalid JSON response`);
        payload={error:text.slice(0,200)||response.statusText||'Request failed'};
      }
      if (!response.ok) {
        const error=new Error(`HTTP ${response.status}: ${payload?.error ?? response.statusText ?? 'Request failed'}`);
        error.status=response.status;
        error.serviceState=response.status===503 ? (payload?.serviceState==='Initializing'?'Initializing':'Unavailable') : response.status===404?'Unavailable':'Failed';
        throw error;
      }
      return payload;
    }

    /** Load the panel state. */
    async function loadState(archived, source, signal) {
      const query = new URLSearchParams();
      query.set('summary', '1');
      if (archived) query.set('archived', '1');
      if (typeof source === 'string') query.set('source', source);
      query.set('locale', currentLocale());
      query.set('localeRaw', localeState.raw || 'none');
      const data=await api(`state?${query.toString()}`, { method: 'GET',signal });
      if(data?.ok!==true||!Array.isArray(data.worktrees)||!Array.isArray(data.sessions))throw new Error('Invalid Worktree Manager state response');
      return data;
    }

    // State polling is read-only, sequential and bounded after failure.
    function startStatePolling({load,onSuccess,onFailure,intervalMs=15000}) {
      const retryDelays=[2000,5000,15000,30000];
      let live=true,timer=null,request=null,failures=0;
      const tick=async()=>{
        request=new AbortController();
        const timeout=setTimeout(()=>request?.abort(),60000);
        let delay=intervalMs;
        try {
          const data = await load(request.signal);
          if (!live) return;
          failures = 0;
          if (typeof intervalMs === 'function') delay = intervalMs(data);
          onSuccess(data);
        }
        catch(error){if(!live)return;failures++;delay=retryDelays[failures-1];onFailure(error,delay===undefined);}
        finally{clearTimeout(timeout);request=null;if(live&&delay!==undefined)timer=setTimeout(tick,delay);}
      };
      tick();
      return ()=>{live=false;clearTimeout(timer);request?.abort();};
    }
    // End state polling.

    /** Post one panel action. */
    function act(action, payload) {
      return api('action', { method: 'POST', body: { action, ...payload } });
    }

    // ------------------------------------------------------------ formatters

    function shortSha(sha) {
      return typeof sha === 'string' ? sha.slice(0, 7) : '';
    }

    function relativeTime(iso) {
      if (typeof iso !== 'string') return '';
      const then = Date.parse(iso);
      if (Number.isNaN(then)) return '';
      const seconds = Math.round((Date.now() - then) / 1000);
      if (seconds < 60) return `${Math.max(seconds, 0)}s`;
      if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
      if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
      return `${Math.round(seconds / 86400)}d`;
    }

    /** Compact the middle of long paths so both ends stay readable. */
    function middleTruncate(value, limit) {
      const text = String(value ?? '');
      if (text.length <= limit) return text;
      const half = Math.floor((limit - 1) / 2);
      return `${text.slice(0, half)}…${text.slice(text.length - half)}`;
    }

    // ------------------------------------------------------------- primitives

    function Button(props) {
      const { kind = 'ghost', busy = false, disabled = false, onClick, children, title } = props;
      return h('button', {
        type: 'button',
        className: `wm-btn wm-btn-${kind}`,
        disabled: disabled || busy,
        title,
        onClick: busy ? undefined : onClick,
      }, busy ? h('span', { className: 'wm-spinner' }) : null, children);
    }

    function Chip(props) {
      const { tone = 'neutral', children, title } = props;
      return h('span', { className: `wm-chip wm-chip-${tone}`, title }, children);
    }

    function Field(props) {
      const { label, hint, children } = props;
      return h('label', { className: 'wm-field' },
        h('span', { className: 'wm-field-label' }, label),
        children,
        hint === undefined ? null : h('span', { className: 'wm-field-hint' }, hint));
    }

    function Toggle(props) {
      const { checked, onChange, label } = props;
      return h('label', { className: 'wm-toggle' },
        h('input', { type: 'checkbox', checked, onChange: (event) => onChange(event.target.checked) }),
        h('span', null, label));
    }

    // ------------------------------------------------------------------ css

    const CSS = `
      .wm-root { display:flex; flex-direction:column; gap:16px; padding:24px 28px 48px; height:100%; overflow:auto;
        color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); font-size:13px; }
      .wm-root > * { flex-shrink:0; }
      .wm-head { display:flex; align-items:flex-start; gap:12px; }
      .wm-head h1 { font-size:18px; font-weight:600; margin:0 0 4px; letter-spacing:.2px; }
      .wm-head p { margin:0; color:var(--dsw-alias-label-secondary); font-size:12.5px; }
      .wm-head-spacer { flex:1; }
      .wm-toolbar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .wm-btn { display:inline-flex; align-items:center; gap:6px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1);
        background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:12.5px;
        padding:5px 10px; cursor:pointer; transition:background .15s ease, border-color .15s ease, opacity .15s ease; white-space:nowrap; }
      .wm-btn:hover:not(:disabled) { background:var(--dsw-alias-bg-layer-2); border-color:var(--dsw-alias-border-l2); }
      .wm-btn:disabled { opacity:.5; cursor:not-allowed; }
      .wm-btn-primary { background:var(--dsw-alias-brand-primary); border-color:transparent; color:#fff; }
      .wm-btn-primary:hover:not(:disabled) { filter:brightness(1.06); background:var(--dsw-alias-brand-primary); }
      .wm-btn-danger { color:var(--dsw-alias-state-error-primary); }
      .wm-spinner { width:10px; height:10px; border-radius:50%; border:1.5px solid currentColor; border-top-color:transparent;
        animation:wm-spin .7s linear infinite; display:inline-block; }
      @keyframes wm-spin { to { transform:rotate(360deg); } }
      .wm-card { border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); border-radius:12px; overflow:hidden; }
      .wm-card-head { display:flex; align-items:center; gap:10px; padding:10px 14px; border-bottom:1px solid var(--dsw-alias-border-l1);
        background:var(--dsw-alias-bg-layer-2); }
      .wm-card-head strong { font-weight:600; font-size:12.5px; }
      .wm-card-head code { color:var(--dsw-alias-label-secondary); font-size:11.5px; }
      .wm-row { display:flex; align-items:flex-start; gap:14px; padding:12px 14px; border-top:1px solid var(--dsw-alias-border-l1); }
      .wm-row:first-child { border-top:none; }
      .wm-row-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:6px; }
      .wm-row-title { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .wm-row-title b { font-weight:600; font-size:13px; }
      .wm-row-actions { display:flex; align-items:center; gap:6px; flex-wrap:wrap; justify-content:flex-end; max-width:52%; }
      .wm-meta { display:flex; align-items:center; gap:8px; flex-wrap:wrap; color:var(--dsw-alias-label-secondary); font-size:11.5px; }
      .wm-meta code { font-size:11px; }
      .wm-chip { display:inline-flex; align-items:center; gap:4px; border-radius:999px; padding:1px 8px; font-size:11px;
        border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); background:transparent; white-space:nowrap; }
      .wm-chip-accent { color:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
      .wm-chip-ok { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
      .wm-chip-warn { color:var(--dsw-alias-state-warn-primary); border-color:var(--dsw-alias-state-warn-primary); }
      .wm-chip-error { color:var(--dsw-alias-state-error-primary); border-color:var(--dsw-alias-state-error-primary); }
      .wm-chip-idle { color:var(--dsw-alias-state-idle-primary); border-color:var(--dsw-alias-state-idle-primary); }
      .wm-dot { width:7px; height:7px; border-radius:50%; background:var(--dsw-alias-state-idle-primary); display:inline-block; }
      .wm-dot-ok { background:var(--dsw-alias-state-success-primary); }
      .wm-dot-warn { background:var(--dsw-alias-state-warn-primary); }
      .wm-dot-error { background:var(--dsw-alias-state-error-primary); }
      .wm-detail { border-top:1px dashed var(--dsw-alias-border-l1); padding:12px 14px; display:flex; flex-direction:column; gap:10px;
        background:var(--dsw-alias-bg-base); }
      .wm-file { display:flex; gap:8px; align-items:center; font-size:12px; padding:2px 0; }
      .wm-file code { font-size:11.5px; }
      .wm-flag { display:inline-block; min-width:16px; text-align:center; border-radius:4px; font-size:10.5px; padding:0 3px;
        border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); }
      .wm-pre { margin:0; padding:10px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1);
        background:var(--dsw-alias-bg-layer-2); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11.5px;
        line-height:1.45; max-height:320px; overflow:auto; white-space:pre; }
      .wm-form { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:12px; padding:14px; }
      .wm-field { display:flex; flex-direction:column; gap:4px; }
      .wm-field-label { font-size:11.5px; color:var(--dsw-alias-label-secondary); }
      .wm-field input, .wm-field select { font:inherit; font-size:12.5px; padding:6px 8px; border-radius:8px;
        border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); }
      .wm-field-hint { font-size:11px; color:var(--dsw-alias-label-secondary); }
      .wm-toggle { display:flex; align-items:center; gap:8px; font-size:12.5px; cursor:pointer; }
      .wm-notice { border-radius:10px; padding:8px 12px; font-size:12px; display:flex; gap:8px; align-items:center; }
      .wm-notice-error { background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
        border:1px solid var(--dsw-alias-state-error-primary); color:var(--dsw-alias-state-error-primary); }
      .wm-notice-ok { background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
        border:1px solid var(--dsw-alias-state-success-primary); color:var(--dsw-alias-state-success-primary); }
      .wm-notice-warn { background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
        border:1px solid var(--dsw-alias-state-warn-primary); color:var(--dsw-alias-state-warn-primary); }
      .wm-empty { padding:28px 14px; text-align:center; color:var(--dsw-alias-label-secondary); font-size:12.5px; }
      .wm-icon { display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; border-radius:8px;
        cursor:pointer; color:var(--dsw-alias-label-secondary); }
      .wm-icon:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
    `;

    // ------------------------------------------------------------------ icon

    function WorktreeGlyph(props) {
      const size = props?.size ?? 18;
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M7 18V8.5A2.5 2.5 0 0 1 9.5 6H13', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('path', { d: 'M13 15v-3', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('rect', { x: 4, y: 17, width: 6, height: 6, rx: 1.6, fill: 'currentColor' }),
        h('rect', { x: 10, y: 12, width: 6, height: 6, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('rect', { x: 14, y: 3, width: 6, height: 6, rx: 1.6, fill: 'currentColor' }));
    }

    // --------------------------------------------------------------- panel

    function PanelIcon(props) {
      const onClick = () => {
        try {
          props?.onSelect?.();
        } catch {
          /* the owner may not expose a callback */
        }
      };
      return h('span', { className: 'wm-icon', title: 'Worktrees', onClick }, h(WorktreeGlyph, { size: 18 }));
    }

    // -------------------------------------------------------------- root page

    function useManagerState(ctx, includeArchived = false) {
      const [state, setState] = React.useState({ loading: true, data: null, error: null,serviceState:'Initializing',stale:false,exhausted:false });
      const [reloadToken, setReloadToken] = React.useState(0);
      React.useEffect(() => {
        let earlyRefreshes = 0;
        setState(previous=>({...previous,loading:true,error:null,exhausted:false,serviceState:'Initializing',stale:previous.data!==null}));
        return startStatePolling({
          intervalMs: data => data.worktrees.some(view => view.gitPending) && earlyRefreshes++ < 3 ? 2000 : 15000,
          load:signal=>loadState(includeArchived,'panel',signal),
          onSuccess:data=>{
            applyConfigLocale(data?.config?.uiLocale);
            setState({loading:false,data,error:null,serviceState:'Ready',stale:false,exhausted:false,updatedAt:Date.now()});
          },
          onFailure:(error,exhausted)=>setState(previous=>({...previous,loading:false,error:String(error?.message??error),serviceState:error.serviceState??'Failed',stale:previous.data!==null,exhausted})),
        });
      }, [reloadToken,includeArchived]);
      return [state, () => setReloadToken((value) => value + 1)];
    }

    function sameSessionDirectory(a, b) {
      if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
      a = a.replace(/\\/g, '/').replace(/\/+$/, '');
      b = b.replace(/\\/g, '/').replace(/\/+$/, '');
      return /^[a-z]:\//i.test(a) && /^[a-z]:\//i.test(b) ? a.toLowerCase() === b.toLowerCase() : a === b;
    }

    /** Shared native Workspace/Session flow for panel and new-session entry. */
    async function openManagedSession(ctx, act, worktree, targetKind = 'worktree') {
      const target = targetKind === 'local' ? worktree.repositoryRoot : worktree?.path;
      if (typeof target !== 'string' || target.length === 0) return null;
      const workspaces = ctx.workspaces ?? ctx.get?.('workspaces');
      const uiWorkspace = ctx.uiWorkspace ?? ctx.get?.('uiWorkspace');
      const sessions = ctx.sessions ?? ctx.get?.('sessions');
      if (typeof uiWorkspace?.openSession !== 'function') return null;
      let saved = worktree.boundSessionId;
      if (targetKind === 'worktree' && typeof saved === 'string' && saved) {
        const catalog = sessions?.list?.getSnapshot?.();
        const savedSession = catalog?.byId?.[saved];
        if (!savedSession) throw new Error(catalog?.phase === 'ready'
          ? 'The saved Worktree Session was not found.'
          : 'The saved Worktree Session is not in the current Session catalog. Wait for the catalog to load and retry.');
        const legacy = worktree.bindingMode === 'legacy-shared';
        const legacyDirectory = worktree.sessionHeaderCwd ?? worktree.repositoryRoot;
        if (!sameSessionDirectory(savedSession.cwd, target) && !(legacy && sameSessionDirectory(savedSession.cwd, legacyDirectory))) {
          throw new Error('The saved Session directory does not match this Worktree.');
        }
        if (workspaces?.list?.getSnapshot?.().archivedSessionIds?.includes(saved)) throw new Error('Unarchive the saved Session in DeepSeek Harness before opening it.');
        uiWorkspace.openSession(saved);
        return { ok: true, sessionId: saved, sessionEstablished: true, sandboxVerified: false, navigationRequested: true,
          warning: legacy ? 'Opened the existing shared-boundary compatibility Session.' : null };
      }
      if (workspaces === undefined) return null;
      const created = await workspaces.create({ path: target });
      const workspaceId = created?.workspaceId;
      if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('Workspace API did not return workspaceId');
      if (typeof sessions?.using !== 'function') throw new Error('Session activation API is unavailable');
      if (targetKind === 'local') {
        const catalog = sessions.list?.getSnapshot?.();
        const workspace = workspaces.list?.getSnapshot?.().items?.find(item=>item.workspaceId===workspaceId);
        saved = [worktree.createdBySessionId,...(workspace?.sessionIds??[])].find(id=>typeof id==='string'&&sameSessionDirectory(catalog?.byId?.[id]?.cwd,target));
      }
      const sessionId = typeof saved === 'string' && saved ? saved : await uiWorkspace.connectWorkspace(workspaceId);
      if (typeof sessionId !== 'string') throw new Error('Workspace connection did not return a Session id');
      return sessions.using(sessionId, { source: 'workspaceOperation' }, async () => {
        const bound = await act(targetKind==='local'?'validateEnvironment':'bind', { id: worktree.id, sessionId, workspaceId,target:targetKind });
        if (bound?.ok !== true) {
          const detail=bound?.message ?? bound?.error ?? 'Session binding failed';
          const hint=/SetNamedSecurityInfoW.*Win32 5/.test(detail)
            ? ' Windows ACL initialization was denied. The checkout is retained. Check the reported path and its effective WRITE_DAC/WRITE_OWNER permissions. Settings can select a different storage root for future worktrees; existing worktrees will not move.' : '';
          const failure=new Error(`Session ${sessionId} activated; ${bound?.bindingEstablished?'audit delivery':'sandbox validation'} failed: ${detail}${hint}`);
          failure.sessionId=sessionId;failure.sessionEstablished=true;failure.bindingEstablished=bound?.bindingEstablished===true;
          throw failure;
        }
        uiWorkspace.openSession(sessionId);
        const legacy=bound.worktree?.bindingMode==='legacy-shared';
        return {...bound,sessionId,sessionEstablished:true,sandboxVerified:!legacy,navigationRequested:true,warning:legacy?'Opened the existing shared-boundary compatibility Session; strict isolation has not been established.':null};
      });
    }
    // End shared native navigation.

    function StatusChip(t, view) {
      const lifecycle = view.lifecycle;
      if(lifecycle==='recovery-required')return h(Chip,{tone:'error'},t.recoveryRequired);
      if(view.archived===true)return h(Chip,{tone:'neutral'},t.archived);
      if(lifecycle==='removed')return h(Chip,{tone:'neutral'},t.removedState);
      if(lifecycle==='running')return h(Chip,{tone:'ok'},t.running);
      if(lifecycle==='completed')return h(Chip,{tone:'ok'},t.completed);
      if (view.missing === true || lifecycle === 'missing') return h(Chip, { tone: 'error' }, t.missing);
      if (lifecycle === 'error') return h(Chip, { tone: 'error' }, t.problem);
      if (lifecycle === 'archived') return h(Chip, { tone: 'idle' }, t.archived);
      if (view.gitPending) return h(Chip, { tone: 'neutral' }, t.gitPending);
      if (lifecycle==='ready' && view.conflicts===0 && !view.boundSessionId) return h(Chip,{tone:'warn'},t.sessionPending);
      if (view.pinned === true) return h(Chip, { tone: 'accent' }, t.pinned);
      if (lifecycle==='ready' && view.conflicts===0) return h(Chip,{tone:'ok'},t.ready);
      if (view.conflicts > 0) return h(Chip, { tone: 'error' }, `${view.conflicts} ${t.conflicts}`);
      if (view.changed > 0) return h(Chip, { tone: 'warn' }, `${view.changed} ${t.changes}`);
      return h(Chip, { tone: 'ok' }, 'clean');
    }

    function WorktreeRow(props) {
      const { t, view, sessionId, onAction, busyKey } = props;
      const recoveryPhase = view.recoveryState ?? view.recovery?.phase;
      const needsRecovery = view.missing || ['Preparing', 'Restoring', 'Verifying', 'Publishing', 'RecoveryRequired'].includes(recoveryPhase);
      const [expanded, setExpanded] = React.useState(false);
      const [detail, setDetail] = React.useState(null);
      const [detailError, setDetailError] = React.useState(null);
      const [selectedFile, setSelectedFile] = React.useState(null);
      const [patch, setPatch] = React.useState(null);

      const key = (name) => `${view.id}:${name}`;
      const busy = (name) => busyKey === key(name);

      React.useEffect(() => {
        if (!expanded) return undefined;
        let live = true;
        setDetailError(null);
        api(`diff?id=${encodeURIComponent(view.id)}`, { method: 'GET' })
          .then((payload) => {
            if (live) setPatch({ file: null, text: payload.patch ?? '', summaryOnly: payload.summaryOnly === true });
          })
          .catch((error) => {
            if (live) setDetailError(String(error?.message ?? error));
          });
        api(`history?id=${encodeURIComponent(view.id)}`, { method: 'GET' })
          .then((payload) => {
            if (live) setDetail({ commits: payload.commits ?? [] });
          })
          .catch((error) => {
            if (live) setDetailError(String(error?.message ?? error));
          });
        return () => {
          live = false;
        };
      }, [expanded, view.id, view.head, view.changed]);

      const openFile = async (file) => {
        setSelectedFile(file);
        try {
          const payload = await api(`diff?id=${encodeURIComponent(view.id)}&file=${encodeURIComponent(file)}`, { method: 'GET' });
          setPatch({ file, text: payload.patch ?? '', summaryOnly: payload.summaryOnly === true });
        } catch (error) {
          setDetailError(String(error?.message ?? error));
        }
      };

      const meta = [];
      if (view.bindingMode === 'legacy-shared') meta.push(h(Chip, { key: 'binding-mode', tone: 'warn' }, t.sharedBinding));
      meta.push(h('code', { key: 'head' }, view.headShort === null ? '—' : view.headShort));
      meta.push(h(Chip, { key: 'mode', tone: view.detached ? 'neutral' : 'accent' }, view.detached ? t.detachedHead : view.branch));
      meta.push(h('span', { key: 'base' }, `${t.base} ${shortSha(view.baseCommit)}`));
      if (view.aheadCommits > 0) meta.push(h(Chip, { key: 'ahead', tone: 'warn' }, `${view.aheadCommits} ${t.ahead}`));
      if (view.changed > 0) {
        meta.push(h('span', { key: 'counts' }, `${view.staged}/${view.unstaged}/${view.untracked}`));
      }
      meta.push(h('span', { key: 'path', title: view.path }, middleTruncate(view.path, 56)));
      meta.push(h('span', { key: 'age' }, relativeTime(view.lastActivityAt)));
      if (typeof view.boundSessionId === 'string' && view.boundSessionId.length > 0) {
        meta.push(h(Chip, { key: 'session', tone: view.sessionActive ? 'ok' : 'neutral', title: view.boundSessionId }, `#${view.boundSessionId.slice(-6)}`));
      }

      return h('div', null,
        h('div', { className: 'wm-row' },
          h('span', { className: `wm-dot ${view.sessionActive ? 'wm-dot-ok' : view.changed > 0 ? 'wm-dot-warn' : view.missing ? 'wm-dot-error' : ''}`, style: { marginTop: 6 } }),
          h('div', { className: 'wm-row-main' },
            h('div', { className: 'wm-row-title' },
              h('b', null, view.name || view.id),
              StatusChip(t, view)),
            h('div', { className: 'wm-meta' }, meta),
            view.error === null || view.error === undefined ? null : h('div', { className: 'wm-notice wm-notice-error' }, view.error)),
          h('div', { className: 'wm-row-actions' },
            needsRecovery
              ? h(Button, { kind: 'primary', busy: busy('restore'), onClick: () => onAction('restore', view) }, t.restore)
              : h(Button, { kind: 'primary', busy: busy('openNewSession'), onClick: () => onAction('openNewSession', view) }, t.open),
            h(Button, { busy: busy('status'), onClick: () => setExpanded((value) => !value) }, expanded ? t.hideChanges : t.viewChanges),
            needsRecovery ? null : h(Button, { busy: busy('openEditor'), onClick: () => onAction('openEditor', view) }, t.openEditor),
            needsRecovery ? null : h(Button, { busy: busy('openNewSession'), onClick: () => onAction('openNewSession', view) }, t.openNewSession),
            view.detached && !needsRecovery
              ? h(Button, { busy: busy('branch'), onClick: () => onAction('branch', view) }, t.createBranch)
              : null,
            view.location === 'local' && view.boundSessionId === sessionId && !needsRecovery
              ? h(Button, { busy: busy('handoffToWorktree'), onClick: () => onAction('handoffToWorktree', view) }, t.returnWorktree)
              : null,
            !needsRecovery
              ? h(Button, { disabled: sessionId === null, busy: busy('handoffToLocal'), onClick: () => onAction('handoffToLocal', view) }, t.handoffLocal)
              : null,
            h(Button, { busy: busy('pin'), onClick: () => onAction(view.pinned ? 'unpin' : 'pin', view) }, view.pinned ? t.unpin : t.pin),
            h(Button, { disabled: needsRecovery, busy: busy('snapshot'), onClick: () => onAction('snapshot', view) }, t.snapshot),
            h(Button, { busy: busy('archive'), onClick: () => onAction(view.archived ? 'unarchive' : 'archive', view) }, view.archived ? t.unarchive : t.archive),
            h(Button, { kind: 'danger', disabled:true,title:t.removeUnavailable }, t.removeUnavailable))),
        expanded
          ? h('div', { className: 'wm-detail' },
            detailError === null ? null : h('div', { className: 'wm-notice wm-notice-error' }, detailError),
            view.files !== undefined && view.files.length > 0
              ? h('div', null,
                h('div', { className: 'wm-field-label' }, `${t.files} (${view.files.length})`),
                ...view.files.map((file) => h('div', { className: 'wm-file', key: file.path, onClick: () => openFile(file.path), style: { cursor: 'pointer' } },
                  h('span', { className: 'wm-flag' }, `${file.index}${file.worktree}`),
                  h('code', null, file.path),
                  file.from === null ? null : h('span', { className: 'wm-field-hint' }, `← ${file.from}`))))
              : h('div', { className: 'wm-field-hint' }, view.error ? t.gitStatusUnknown : view.gitPending || !view.registered ? t.gitPending : t.noChanges),
            patch === null
              ? null
              : h('div', null,
                h('div', { className: 'wm-field-label' }, `${t.diff}${patch.file === null ? '' : ` · ${patch.file}`}`),
                patch.summaryOnly ? h('div', { className: 'wm-field-hint' }, t.diffSummary) : null,
                h('pre', { className: 'wm-pre' }, patch.text.trim().length === 0 ? '—' : patch.text)),
            detail !== null && detail.commits.length > 0
              ? h('div', null,
                h('div', { className: 'wm-field-label' }, t.history),
                ...detail.commits.slice(0, 8).map((commit) => h('div', { className: 'wm-file', key: commit.sha },
                  h('code', null, commit.short),
                  h('span', null, commit.subject))))
              : null)
          : null);
    }

    function ManagerPage(props) {
      const ctx = props.ctx;
      const locale = useLocaleValue();
      const t = DICT[locale];
      const [includeArchived,setIncludeArchived] = React.useState(false);
      const [state, reload] = useManagerState(ctx,includeArchived);
      const [sessionId, setSessionId] = React.useState(null);
      const [creating, setCreating] = React.useState(false);
      const creationRequest = React.useRef(null);
      const [form, setForm] = React.useState({ name: '', revision: 'HEAD', mode: 'detached', includeLocalChanges: false, includeUntracked: false, includeSecrets: false });
      const [busyKey, setBusyKey] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const [branchDraft, setBranchDraft] = React.useState(null);
      const [showSettings, setShowSettings] = React.useState(false);
      const [draft, setDraft] = React.useState(null);

      const data = state.data;
      const sessions = data?.sessions ?? [];
      const worktrees = data?.worktrees ?? [];

      React.useEffect(() => {
        const catalog=ctx.sessions?.list;
        const sync=()=>{const active=Object.values(catalog?.getSnapshot?.().byId??{}).find(item=>(item.retainedBy?.mainView??0)>0);if(active)setSessionId(active.id);};
        sync();return catalog?.subscribe?.(sync);
      }, [ctx]);

      React.useEffect(() => {
        if (data !== null && data !== undefined && draft === null) setDraft({ ...data.config });
      }, [data, draft]);

      const groupByRepository = () => {
        const groups = new Map();
        for (const view of worktrees) {
          const key = view.repositoryRoot;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(view);
        }
        return [...groups.entries()];
      };

      const run = async (key, operation) => {
        if(state.serviceState!=='Ready'||state.stale){setNotice({tone:'error',text:t.serviceUnavailable});return;}
        setBusyKey(key);
        setNotice(null);
        try {
          const result = await operation();
          if (result?.ok === false) {
            setNotice({ tone: 'warn', text: result.message ?? result.protections?.join(', ') ?? result.error ?? t.failed });
          } else if(result?.warning){
            setNotice({tone:'warn',text:result.warning});
          } else if(result?.state==='NavigationRequired'){
            setNotice({tone:'warn',text:'Session navigation is required; the current sandbox and Header have not moved.'});
          } else {
            setNotice({ tone: 'ok', text: result?.message ?? t.ok });
          }
          return result;
        } catch (error) {
          setNotice({ tone: 'error', text: String(error?.message ?? error) });
          return undefined;
        } finally {
          setBusyKey(null);
          reload();
        }
      };

      const onAction = async (action, view) => {
        if(state.serviceState!=='Ready'||state.stale){setNotice({tone:'error',text:t.serviceUnavailable});return;}
        const key = `${view.id}:${action}`;
        if (action === 'branch') {
          setBranchDraft({id:view.id,name:`wt/${view.name||view.id}`,sessionId});
          return;
        }
        if (action === 'remove') {
          if (!window.confirm(t.confirmRemove)) return;
          const result = await run(key, () => act('remove', { id: view.id, sessionId }));
          if (result?.ok === false && result?.state === 'Protected') {
            setNotice({ tone: 'warn', text: `${t.problem}: ${(result.protections ?? []).join(', ')}` });
          }
          return;
        }
        if (action === 'handoffToLocal') {
          if (data?.config?.handoffConfirm !== false && !window.confirm(t.confirmHandoff)) return;
          const result = await run(key, async () => {
            const owner=view.boundSessionId??sessionId;
            if(!owner)throw new Error(t.noSession);
            const transfer=await ctx.sessions.using(owner,{source:'workspaceOperation'},()=>act('handoffToLocal', { id: view.id, sessionId:owner, enter: true }));
            if(transfer?.ok!==true)return transfer;
            try{const opened=await openManagedSession(ctx,act,view,'local');if(!opened)throw new Error(t.sessionNotOpened);return {...transfer,message:t.navigationRequested};}
            catch(error){return {...transfer,ok:false,state:'PartialSuccess',transferCompleted:true,message:`Handoff completed; Session navigation failed: ${error.message}`};}
          });
          if (result?.state === 'Conflict') setNotice({ tone: 'warn', text: `${t.problem}: ${result.message}` });
          return;
        }
        if (action === 'openEditor') {
          return run(key, async () => {
            const appsPayload = await fetch(new URL('open-in-app/apps', document.baseURI), { credentials: 'same-origin' })
              .then((response) => (response.ok ? response.json() : { apps: [] }))
              .catch(() => ({ apps: [] }));
            const available = Array.isArray(appsPayload?.apps) ? appsPayload.apps : [];
            const preference = ['vscode', 'cursor', 'windsurf', 'idea', 'webstorm', 'pycharm', 'sublime_text', 'explorer', 'finder'];
            const app = preference.find((id) => available.includes(id));
            if (app === undefined) return { ok: false, error: t.noEditor };
            const response = await fetch(new URL('open-in-app/open', document.baseURI), {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ app, path: view.path }),
            });
            return response.ok ? { ok: true } : { ok: false, error: `HTTP ${response.status}` };
          });
        }
        if (action === 'openNewSession') {
          return run(key, async () => {
            const bound = await openInNewSession(view);
            if (bound === null) throw new Error(t.sessionNotOpened);
            return {...bound,message:bound.warning??(bound.sandboxVerified?t.navigationRequested:t.sessionNavigationRequested)};
          });
        }
        if(action==='handoffToWorktree'||action==='enter'||action==='enterLocal')return run(key,async()=>{
          const bound=await openManagedSession(ctx,act,view,action==='enterLocal'?'local':'worktree');
          if(!bound)throw new Error(t.sessionNotOpened);
          return {...bound,message:bound.warning??(bound.sandboxVerified?t.navigationRequested:t.sessionNavigationRequested)};
        });
        if (action === 'pin') return run(key, () => act('pin', { id: view.id, pinned: true }));
        if (action === 'unpin') return run(key, () => act('pin', { id: view.id, pinned: false }));
        if (action === 'archive') return run(key, () => act('archive', { id: view.id, archived: true }));
        if (action === 'unarchive') return run(key, () => act('archive', { id: view.id, archived: false }));
        return run(key, () => act(action, { id: view.id, sessionId }));
      };

      const repositoryHint = sessions.find((session) => session.id === sessionId)?.cwd
        ?? worktrees[0]?.repositoryRoot
        ?? data?.repositories?.[0]?.repositoryRoot
        ?? '—';

      /**
       * Open one checkout in its own Session.
       *
       * A Session's sandbox boundary is fixed at its creation directory, so the
       * only correct way to give an agent write access to a centralized checkout
       * is to create the Workspace and start the Session with that path as cwd.
       */
      const openInNewSession = worktree => openManagedSession(ctx,act,worktree);

      const createWorktree = async () => {
        if(!sessionId){setNotice({tone:'warn',text:t.noSession});return;}
        if (creationRequest.current === null) creationRequest.current = crypto.randomUUID();
        const repositoryRoot = sessions.find(session=>session.id===sessionId)?.cwd ?? worktrees[0]?.repositoryRoot ?? data?.repositories?.[0]?.repositoryRoot;
        const result = await run('create', () => api('create', {
          method: 'POST',
          body: {
            sessionId,
            repositoryRoot,
            name: form.name.trim().length > 0 ? form.name.trim() : undefined,
            revision: form.revision.trim().length > 0 ? form.revision.trim() : undefined,
            mode: form.mode,
            includeLocalChanges: form.includeLocalChanges,
            includeUntracked: form.includeUntracked,
            includeSecrets: form.includeSecrets,
            enter: false,
            new: true,
            requestId: creationRequest.current,
          },
        }));
        setCreating(false);
        if (result?.ok !== true) return;
        try {
          const bound = await openInNewSession(result.worktree);
          setNotice(bound === null
            ? { tone: 'warn', text: `${t.sessionNotOpened} ${result.worktree?.path ?? ''}` }
            : { tone: bound.warning?'warn':'ok', text: bound.warning??(bound.sandboxVerified
              ? `${t.navigationRequested} ${bound.boundary ?? ''}` : t.sessionNavigationRequested) });
          if (bound !== null) creationRequest.current = null;
        } catch (error) {
          setNotice({ tone: 'warn', text: `${t.sessionNotOpened} ${String(error?.message ?? error)}` });
        }
      };

      const saveConfig = async () => {
        if (draft === null) return;
        await run('config', async () => {
          const result = await api('config', { method: 'POST', body: draft });
          if (result?.ok === true) setNotice({ tone: 'ok', text: t.saved });
          return result;
        });
      };

      const header = h('div', { className: 'wm-head' },
        h('div', null,
          h('h1', null, t.title),
          h('p', null, t.subtitle)),
        h('span', { className: 'wm-head-spacer' }),
        h('div', { className: 'wm-toolbar' },
          h('select', {
            value: sessionId ?? '',
            onChange: (event) => setSessionId(event.target.value.length > 0 ? event.target.value : null),
            className: 'wm-btn',
            title: t.session,
          },
          sessions.length === 0 ? h('option', { value: '' }, t.noSession) : null,
          ...sessions.map((session) => h('option', { key: session.id, value: session.id }, `${session.id.slice(0, 12)} · ${session.cwd ?? ''}`))),
          h(Button, { onClick: reload, busy: state.loading }, t.refresh),
          h(Button, { onClick: () => setIncludeArchived(value=>!value) }, includeArchived?t.hideArchived:t.showArchived),
          h(Button, { onClick: () => setShowSettings((value) => !value) }, t.settings),
          h(Button, { kind: 'primary', disabled:state.serviceState!=='Ready'||state.stale,onClick: () => setCreating((value) => !value) }, t.newWorkspace)));

      const noticeView = notice === null ? null : h('div', { className: `wm-notice wm-notice-${notice.tone}` }, notice.text);

      const rootView = data?.rootCheck !== null && data?.rootCheck !== undefined && data.rootCheck.writable === false
        ? h('div', { className: 'wm-notice wm-notice-warn' },
          `${t.rootWarning} ${data.rootCheck.root} (${data.rootCheck.reason}). ${t.rootFix}`)
        : null;

      const createForm = creating
        ? h('div', { className: 'wm-card' },
          h('div', { className: 'wm-card-head' }, h('strong', null, t.newWorkspace)),
          h('div', { className: 'wm-form' },
            h(Field, { label: t.name }, h('input', { value: form.name, placeholder: 'feature-x', onChange: (event) => setForm({ ...form, name: event.target.value }) })),
            h(Field, { label: t.revision }, h('input', { value: form.revision, onChange: (event) => setForm({ ...form, revision: event.target.value }) })),
            h(Field, { label: t.mode },
              h('select', { value: form.mode, onChange: (event) => setForm({ ...form, mode: event.target.value }) },
                h('option', { value: 'detached' }, t.detached),
                h('option', { value: 'branch' }, t.branch))),
            h(Field, { label: t.repository },
              h('input', { value: repositoryHint, readOnly: true }))),
          h('div', { className: 'wm-form' },
            h(Toggle, { checked: form.includeLocalChanges, label: t.includeLocal, onChange: (value) => setForm({ ...form, includeLocalChanges: value }) }),
            h(Toggle, { checked: form.includeUntracked, label: t.includeUntracked, onChange: (value) => setForm({ ...form, includeUntracked: value }) }),
            h(Toggle, { checked: form.includeSecrets, label: t.includeSecrets, onChange: (value) => setForm({ ...form, includeSecrets: value }) })),
          h('div', { className: 'wm-field-hint', style: { padding: '0 14px 8px' } },
            `${t.rootHint}: ${data?.config?.rootDir ?? '—'} · ${t.changeInSettings}`),
          h('div', { className: 'wm-toolbar', style: { padding: '0 14px 14px' } },
            h(Button, { kind: 'primary', busy: busyKey === 'create', onClick: createWorktree }, t.create),
            h(Button, { onClick: () => setCreating(false) }, t.cancel)))
        : null;

      const branchForm = branchDraft === null ? null : h('div',{className:'wm-card'},
        h('div',{className:'wm-card-head'},h('strong',null,t.branchPrompt)),
        h('div',{className:'wm-form'},h(Field,{label:t.branchPrompt},h('input',{
          value:branchDraft.name,disabled:busyKey!==null,
          onChange:event=>setBranchDraft({...branchDraft,name:event.target.value})
        }))),
        h('div',{className:'wm-toolbar',style:{padding:'0 14px 14px'}},
          h(Button,{kind:'primary',disabled:busyKey!==null||!branchDraft.name.trim(),busy:busyKey===`${branchDraft.id}:branch`,onClick:async()=>{
            const request=branchDraft;
            const result=await run(`${request.id}:branch`,()=>act('branch',{id:request.id,name:request.name.trim(),sessionId:request.sessionId}));
            if(result?.ok===true)setBranchDraft(null);
          }},t.branch),
          h(Button,{disabled:busyKey!==null,onClick:()=>setBranchDraft(null)},t.cancel)));

      const settings = showSettings && draft !== null
        ? h('div', { className: 'wm-card' },
          h('div', { className: 'wm-card-head' },
            h('strong', null, t.settings),
            data.configWritable === false ? h('span', { className: 'wm-field-hint' }, t.configReadOnly) : null),
          h('div', { className: 'wm-form' },
            h(Field, { label: t.rootDir, hint: '{repo} · {workspace} · {home}' },
              h('input', { value: draft.rootDir, onChange: (event) => setDraft({ ...draft, rootDir: event.target.value }) })),
            h(Field, { label: t.creationMode },
              h('select', { value: draft.creationMode, onChange: (event) => setDraft({ ...draft, creationMode: event.target.value }) },
                h('option', { value: 'detached' }, t.detached),
                h('option', { value: 'branch' }, t.branch))),
            h(Field, { label: t.defaultRevision },
              h('input', { value: draft.defaultRevision, onChange: (event) => setDraft({ ...draft, defaultRevision: event.target.value }) })),
            h(Field, { label: t.uiLocale },
              h('select', {
                value: draft.uiLocale ?? 'auto',
                onChange: (event) => setDraft({ ...draft, uiLocale: event.target.value }),
              },
              h('option', { value: 'auto' }, t.auto),
              h('option', { value: 'zh' }, t.languageZh),
              h('option', { value: 'en' }, t.languageEn))),
            h(Field, { label: t.maxRetained },
              h('input', { type: 'number', min: 1, value: draft.maxRetained, onChange: (event) => setDraft({ ...draft, maxRetained: Number(event.target.value) }) })),
            h(Field, { label: t.maxConcurrent },
              h('input', { type: 'number', min: 1, value: draft.maxConcurrent, onChange: (event) => setDraft({ ...draft, maxConcurrent: Number(event.target.value) }) }))),
          h('div', { className: 'wm-form' },
            h('span',{className:'wm-field-hint'},t.autoCleanup),
            h(Toggle, { checked: draft.worktreeInclude === true, label: t.worktreeInclude, onChange: (value) => setDraft({ ...draft, worktreeInclude: value }) }),
            h(Toggle, { checked: draft.includeLocalChanges === true, label: t.includeLocal, onChange: (value) => setDraft({ ...draft, includeLocalChanges: value }) }),
            h(Toggle, { checked: draft.multiAgent === true, label: t.multiAgent, onChange: (value) => setDraft({ ...draft, multiAgent: value }) }),
            h(Toggle, { checked: draft.handoffConfirm === true, label: t.handoffConfirm, onChange: (value) => setDraft({ ...draft, handoffConfirm: value }) }),
            h(Toggle, { checked: draft.destructiveProtection === true, label: t.destructive, onChange: (value) => setDraft({ ...draft, destructiveProtection: value }) })),
          h('div', { className: 'wm-toolbar', style: { padding: '0 14px 14px' } },
            h(Button, { kind: 'primary', busy: busyKey === 'config', disabled: data.configWritable === false, onClick: saveConfig }, t.save),
            h(Button, { onClick: () => act('cleanup', {}).then(reload) }, t.cleanup)))
        : null;

      const groups = groupByRepository();
      const body = data === null
        ? h('div', { className: 'wm-empty' }, state.error===null?t.loading:t.unavailableData)
        : groups.length === 0
          ? h('div', { className: 'wm-card' }, h('div', { className: 'wm-empty' }, state.stale?t.staleData:t.empty))
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
            ...groups.map(([repositoryRoot, views]) => h('div', { className: 'wm-card', key: repositoryRoot },
              h('div', { className: 'wm-card-head' },
                h('strong', null, repositoryRoot.split(/[\\/]/).filter(Boolean).at(-1)),
                h('code', null, repositoryRoot),
                h('span', { className: 'wm-head-spacer' }),
                h('span', { className: 'wm-field-hint' }, `${views.length} ${t.worktree}`)),
              ...views.map((view) => h(WorktreeRow, { key: view.id, t, view, sessionId, onAction, busyKey })))));

      return h('div', { className: 'wm-root' },
        h('style', null, CSS),
        header,
        noticeView,
        rootView,
        state.error === null ? null : h('div', { className: 'wm-notice wm-notice-error' }, `${state.serviceState==='Unavailable'||state.serviceState==='Initializing'?t.serviceUnavailable:t.failed}: ${state.error}${state.exhausted?' · '+t.retryStopped:''}`),
        state.stale ? h('div',{className:'wm-notice wm-notice-warn'},`${t.staleData}${state.updatedAt?' · '+new Date(state.updatedAt).toLocaleTimeString():''}`) : null,
        createForm,
        branchForm,
        settings,
        body);
    }

    // ------------------------------------------------------------- session chip

    /** Let the native view render its first page, then fill older history incrementally. */
    function startWorktreeHistoryPaging(session) {
      if (typeof session?.loadOlder !== 'function' || typeof session.subscribe !== 'function' || typeof session.getSnapshot !== 'function') return undefined;
      let stopped = false;
      let pending = false;
      let timer = null;
      const canLoad = () => {
        const state = session.getSnapshot();
        return state.openState === 'open' && state.hasMore && !state.loadingOlder
          && state.historyLoadStatus !== 'error' && !state.running;
      };
      const schedule = () => {
        if (stopped || pending || timer !== null || !canLoad()) return;
        timer = setTimeout(async () => {
          timer = null;
          if (stopped || !canLoad()) return;
          pending = true;
          const revision = session.eventSource?.getSnapshot().revision;
          try {
            await session.loadOlder();
            if (revision !== undefined && session.eventSource?.getSnapshot().revision === revision) stopped = true;
          } catch (error) {
            stopped = true;
            console.warn('[worktree-manager] Could not preload Session history:', error);
          } finally {
            pending = false;
            schedule();
          }
        }, 120);
      };
      const unsubscribe = session.subscribe(schedule);
      schedule();
      return () => {
        stopped = true;
        clearTimeout(timer);
        unsubscribe();
      };
    }

    function SessionChip(props) {
      const { ctx, sessionId } = props;
      const locale = useLocaleValue();
      const t = DICT[locale];
      const [view, setView] = React.useState(null);
      const [status,setStatus]=React.useState({state:'Initializing',error:null,stale:false});
      const [retry,setRetry]=React.useState(0);
      const scope=React.useRef(sessionId);
      React.useEffect(() => {
        if(scope.current!==sessionId){setView(null);scope.current=sessionId;}
        setStatus(previous=>({...previous,state:'Initializing',error:null,exhausted:false,stale:scope.current===sessionId&&view!==null}));
        let historySession;
        let stopHistory;
        const stop = startStatePolling({intervalMs:30000,
          load:signal=>loadState(true,'chip',signal),
          onSuccess:payload=>{
            applyConfigLocale(payload?.config?.uiLocale);
            const catalog=ctx.sessions??ctx.get?.('sessions');
            const cwd=catalog?.list?.getSnapshot?.().byId?.[sessionId]?.cwd;
            const bound=payload.worktrees.find(item=>item.boundSessionId===sessionId)??payload.worktrees.find(item=>sameSessionDirectory(item.path,cwd));
            const onWorktree = !!bound && sameSessionDirectory(cwd, bound.path);
            const sandboxMode = payload.sessions?.find(item => item.id === sessionId)?.sandboxMode;
            setView(bound ?? null);
            setStatus({state:'Ready',error:null,stale:false,localVerified:!!cwd&&!bound,onWorktree,
              atLocal:!!bound&&sameSessionDirectory(cwd,bound.repositoryRoot),sandboxMode});
            const active = onWorktree && !bound.archived ? catalog?.binding?.(sessionId)?.session : undefined;
            if (active !== historySession) {
              stopHistory?.();
              historySession = active;
              stopHistory = startWorktreeHistoryPaging(active);
            }
          },
          onFailure:(error,exhausted)=>setStatus(previous=>({...previous,state:error.serviceState??'Failed',error:String(error.message??error),stale:true,exhausted})),
        });
        return () => { stop(); stopHistory?.(); };
      }, [sessionId,retry]);
      const open = () => {
        setRetry(value=>value+1);
        try {
          ctx.get('layout')?.selectPanel(PANEL_ID);
        } catch {
          /* the layout service may be unavailable in an embedding */
        }
      };
      const knownLabel = view === null
        ? status.state==='Ready'&&status.localVerified?t.local:t.unknownWorkspace
        : view.archived
          ? `${t.worktree} (${t.archived}): ${view.name || view.id}`
        : status.atLocal
          ? `${t.local} · ${view.name || view.id}`
        : status.onWorktree || view.location === 'worktree'||(view.location==='unbound'&&view.bindingMode==='strict')
          ? `${t.worktree}: ${view.name || view.id}`
          : `${t.unknownWorkspace} · ${view.name || view.id}`;
      const sandboxLabel = status.sandboxMode === 'workspace-write' ? t.sandboxWorkspaceWrite
        : status.sandboxMode === 'read-only' ? t.sandboxReadOnly
          : status.sandboxMode === 'danger-full-access' ? t.sandboxUnconfined : t.sandboxUnknown;
      const modeSuffix = status.onWorktree && !status.stale && status.sandboxMode !== 'workspace-write'
        ? ` · ${sandboxLabel}` : '';
      const label=status.error ? `${view?knownLabel+' · '+t.staleData:t.serviceUnavailable}` : view===null&&status.state==='Initializing'?t.loading:status.stale?`${knownLabel} · ${t.staleData}`:knownLabel+modeSuffix;
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('button', {
          type: 'button',
          className: 'wm-btn',
          title: status.error??(view && status.onWorktree && !status.stale ? `${view.path}\n${sandboxLabel}` : view?.path??t.unknownWorkspace),
          onClick: open,
          style: { gap: 6 },
        },
        h(WorktreeGlyph, { size: 14 }),
        h('span', null, label),
        view === null ? null : h('span', { className: `wm-dot ${status.stale||view.changed > 0 ? 'wm-dot-warn' : 'wm-dot-ok'}` })));
    }

    // ------------------------------------------------------- new-session entry

    /**
     * Compact New-Session control: start the Session's first task in a fresh
     * detached worktree instead of the Local checkout.
     */
    function NewSessionWorktree(props) {
      const { ctx, sessionId } = props;
      const locale = useLocaleValue();
      const t = DICT[locale];
      const [status, setStatus] = React.useState('idle');
      const [detail, setDetail] = React.useState(null);

      const start = async () => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) {
          setStatus('error');
          setDetail(t.noSession);
          return;
        }
        setStatus('busy');
        setDetail(null);
        try {
          const payload = await api('create', { method: 'POST', body: { sessionId, enter: false } });
          if (payload?.ok === false) {
            setStatus('error');
            setDetail(payload.error ?? t.failed);
            return;
          }
          const bound=await openManagedSession(ctx,act,payload.worktree);
          if(!bound)throw new Error(t.sessionNotOpened);
          setStatus('done');
          setDetail(payload?.worktree?.name ?? null);
          setTimeout(() => setStatus('idle'), 3000);
        } catch (error) {
          setStatus('error');
          setDetail(String(error?.message ?? error));
        }
      };

      const label = status === 'busy'
        ? t.loading
        : status === 'done'
          ? `${t.worktree}: ${detail ?? ''}`
          : status === 'error'
            ? `${t.failed}`
            : t.worktreeMode;

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('button', {
          type: 'button',
          className: 'wm-btn',
          title: detail ?? t.newWorkspace,
          disabled: status === 'busy',
          onClick: start,
          style: { gap: 6 },
        },
        h(WorktreeGlyph, { size: 14 }),
        h('span', null, label)),
        status==='error'&&detail ? h('span',{className:'wm-notice wm-notice-error',role:'alert',style:{maxWidth:560,whiteSpace:'normal'}},detail) : null);
    }

    // ------------------------------------------------------------ registration

    /** Cordis plugin body for the browser half. */
    function apply(ctx) {
      // Follow the application's language, and expose the raw snapshot to the
      // Host so an operator can see exactly what this page reported.
      try {
        const snapshot = ctx.locale?.getSnapshot?.();
        localeState.runtime = normalizeLocale(snapshot);
        localeState.raw = localeRawOf(snapshot);
        refreshLocale();
        ctx.effect(() => {
          const dispose = ctx.locale.subscribe(() => {
            try {
              const next = ctx.locale.getSnapshot();
              localeState.runtime = normalizeLocale(next);
              localeState.raw = localeRawOf(next);
              refreshLocale();
            } catch {
              /* keep the last known language */
            }
          });
          return typeof dispose === 'function' ? dispose : () => {};
        }, 'worktree-manager: locale');
      } catch {
        /* the locale service is optional in an embedding */
      }

      /** Current dictionary, re-read on every call so a language switch is live. */
      const tr = () => DICT[currentLocale()];

      /** Register one slot contribution owned by this plugin's lifetime. */
      const contribution = (slotKey, component, label) => {
        const options = component.__slot;
        ctx.effect(
          () => ctx.slots.inject(slotKey, () => ctx.slots.register(options, component)),
          label,
        );
      };

      // The panel icon opens the manager through the layout service, so it works
      // whether or not the slot owner forwards a selection callback.
      const iconComponent = (props) => h(PanelIcon, {
        ...props,
        onSelect: () => {
          try {
            ctx.get('layout')?.selectPanel(PANEL_ID);
          } catch {
            /* no layout service in this embedding */
          }
        },
      });
      iconComponent.__slot = { name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => tr().panel };
      contribution('sidebar.panellist', iconComponent, 'worktree-manager: sidebar panel');

      const pageComponent = () => h(ManagerPage, { ctx });
      pageComponent.__slot = { name: 'main', key: MAIN_KEY };
      contribution('main', pageComponent, 'worktree-manager: main page');

      const chipComponent = (props) => h(SessionChip, {
        ctx,
        sessionId: props?.sessionId ?? props?.session?.id,
      });
      chipComponent.__slot = {
        name: 'conversation.session.header.utilities',
        id: 'worktree-manager-session',
        order: 5,
        label: () => tr().panel,
        inject: (sessionId) => ({ sessionId }),
      };
      contribution('conversation.session.header.utilities', chipComponent, 'worktree-manager: session chip');

      // New-Session row: the execution-mode entry point.
      const heroComponent = (props) => h(NewSessionWorktree, {
        ctx,
        sessionId: props?.sessionId,
      });
      heroComponent.__slot = {
        name: 'conversation.hero.options',
        id: 'worktree-manager-new-session',
        order: 40,
        label: () => tr().worktreeMode,
        inject: (sessionId) => ({ sessionId }),
      };
      contribution('conversation.hero.options', heroComponent, 'worktree-manager: new-session mode');
    }

    return {
      inject: ['slots', 'locale', 'workspaces', 'sessions', 'uiWorkspace', 'layout'],
      apply,
    };
  },
});
