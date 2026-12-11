/**
 * TokenEconomizer activity panel — a read-only DSH Client plugin.
 *
 * It registers one icon in the global left panel list and one page under the `main`
 * slot.  All data comes from the host route `/api/dsh-tokeneconomizer/activity`; this
 * file never reads files directly and never mutates the plugin.
 */
window.__ModuleLoader__.load({
  id: 'dsh-tokeneconomizer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-tokeneconomizer'
    const PANEL_ID = 'tokeneconomizer'
    const PANEL_ORDER = 40
    const API = 'api/dsh-tokeneconomizer/activity'

    const DICTS = {
      zh: {
        'entry.label': '活动',
        'page.title': 'TokenEconomizer 活动',
        'page.subtitle': '看看它注入、裁剪、拦截和折叠了什么。',
        'page.readonly': '只读',
        'page.refresh': '刷新',
        'page.updated': '最近更新',
        'page.loading': '正在加载活动数据…',
        'page.retry': '重试',
        'page.error': '活动数据读取失败',
        'page.backendOff': '插件未挂载或活动接口未启动',
        'page.allRepos': '全部仓库',
        'page.repo': '仓库',
        'status.running': '运行中',
        'event.sessionStart': '会话开始',
        'event.sessionEnd': '会话结束',
        'event.inject': '注入上下文',
        'event.prune': '工具裁剪',
        'event.tool': '工具调用失败',
        'event.guard': '循环守卫触发',
        'event.fold': '会话折叠',
        'event.notice': '通知',
        'event.error': '错误',
        'event.default': '活动',
        'page.noData': '还没有活动记录',
        'page.noDataBody': '完成一个会话后，注入、裁剪、守卫和折叠记录会出现在这里。',
        'tab.overview': '概览',
        'tab.facts': '事实与守卫',
        'tab.tools': '工具裁剪',
        'tab.sessions': '会话',
        'tab.diagnostics': '诊断',
        'kpi.sessions': '会话',
        'kpi.folded': '已折叠',
        'kpi.facts': '事实',
        'kpi.pruned': '裁剪工具',
        'kpi.nudges': '守卫触发',
        'kpi.chars': '注入字符',
        'kpi.effective': '记录 token',
        'kpi.failures': '工具失败',
        'overview.activity': '最近活动',
        'overview.health': '运行状态',
        'overview.meaning': '这些数字都来自插件自己写下的状态文件，不是估算的“省了多少 token”。',
        'overview.empty': '本仓库还没有触发过注入、裁剪或守卫。',
        'overview.emptyBody': '保持会话正常运行；折叠完成后才会有可学习的事实。',
        'health.python': 'Python',
        'health.sidecall': '模型调用通道',
        'health.config': '当前配置',
        'health.spool': '会话 spool',
        'health.lastError': '最近错误',
        'health.notice': '最近通知',
        'health.online': '在线',
        'health.offline': '未启用',
        'health.advertised': '已发布',
        'health.notAdvertised': '未发布',
        'health.alive': '进程存活',
        'health.dead': '进程不可用',
        'health.files': '个文件',
        'facts.empty': '还没有事实被注入',
        'facts.emptyBody': '微技能在会话折叠后学习；事实还需要通过 firing gate。第一次使用可能连续几个会话都是 0。',
        'facts.reason': '为什么可能是空的',
        'facts.disabled': '当前 microskills 配置为“关闭”。',
        'facts.noFold': '还没有已折叠的会话。',
        'facts.gate': '已有学习记录，但还没有事实达到注入门槛。',
        'facts.noSidecall': '模型调用通道未发布，distiller/proposer 可能不可用。',
        'facts.injectedUnknown': '记录到 {n} 个注入事实，但机制状态里没有对应事实文本。',
        'facts.injectedAt': '最近注入',
        'facts.confidence': '置信度',
        'facts.forgotten': '已遗忘',
        'facts.source': '来源',
        'facts.chars': '字符',
        'guard.summary': '守卫概况',
        'guard.events': '守卫触发记录',
        'guard.turns': '回合判定',
        'guard.empty': '还没有守卫触发记录',
        'guard.emptyBody': '守卫只在同一个回合出现重复失败循环时触发；普通失败和跨回合失败不会计入。',
        'guard.noTurns': '还没有回合判定记录。',
        'guard.action.nudge': '已重定向',
        'guard.action.abort': '仍卡住通知',
        'guard.action.held': '排队中的判定',
        'guard.reason': '原因',
        'guard.toolCalls': '工具调用',
        'guard.envelope': '回合包络',
        'guard.edits': '编辑',
        'guard.session': '会话',
        'guard.turnKey': '回合',
        'guard.nudges': '重定向',
        'guard.aborts': '仍卡住',
        'guard.verifications': '验证',
        'guard.resolved': '已解决',
        'guard.shadow': 'shadow 只记录',
        'guard.count': '条',
        'guard.how': '触发条件',
        'guard.howBody': '默认：单回合至少 20 次工具调用、至少 6 次错误，并且有重复失败或编辑打转。第一次只重定向；重定向后仍卡住只发通知，不强制停止。',
        'tools.empty': '还没有工具被裁剪',
        'tools.emptyBody': '工具裁剪默认是 auto：仓库需要积累足够的使用证据，并且有连续未使用的工具，才会写出 deny list。',
        'tools.root': '仓库路径',
        'tools.list': '被移除的工具',
        'tools.updated': '策略更新时间',
        'tools.note': 'deny list 在下一次会话开始时应用；当前页面只读取已写出的策略。',
        'tools.count': '个工具',
        'sessions.empty': '还没有会话记录',
        'sessions.emptyBody': '会话结束后，插件才会把指标写入状态目录。',
        'sessions.id': '会话',
        'sessions.repo': '仓库',
        'sessions.started': '开始',
        'sessions.turns': '轮次',
        'sessions.tools': '工具',
        'sessions.failures': '失败',
        'sessions.folded': '折叠',
        'sessions.chars': '注入',
        'sessions.status': '状态',
        'sessions.live': '进行中',
        'sessions.open': '未折叠',
        'sessions.foldedState': '已折叠',
        'sessions.detail': '会话详情',
        'sessions.cwd': '工作目录',
        'sessions.usage': 'token 记录',
        'sessions.noUsage': '没有 token 记录',
        'sessions.nudges': '守卫重定向',
        'sessions.injected': '注入事实',
        'sessions.timeline': '本会话活动',
        'sessions.noTimeline': '没有本会话的时间线记录。',
        'diag.title': '运行状态',
        'diag.python': 'Python 解释器',
        'diag.client': '面板 bundle',
        'diag.clientSeen': '页面已加载',
        'diag.clientNotSeen': '页面尚未回报',
        'diag.sidecall': 'side-call 端点',
        'diag.spool': 'spool 存储',
        'diag.config': '生效配置',
        'diag.log': 'plugin.log',
        'diag.notices': 'notices.log',
        'diag.emptyLog': '（空）',
        'diag.lastError': '最近错误',
        'diag.noError': '没有记录到错误',
        'common.none': '—',
        'common.unknown': '未知',
        'common.facts': '条事实',
        'common.tools': '个工具',
        'common.sessions': '个会话',
        'common.minutes': '分钟前',
        'common.hours': '小时前',
        'common.days': '天前',
        'common.justNow': '刚刚',
      },
      en: {
        'entry.label': 'Activity',
        'page.title': 'TokenEconomizer activity',
        'page.subtitle': 'See what it injected, pruned, interrupted, and folded.',
        'page.readonly': 'read-only',
        'page.refresh': 'Refresh',
        'page.updated': 'Updated',
        'page.loading': 'Loading activity…',
        'page.retry': 'Retry',
        'page.error': 'Could not load activity',
        'page.backendOff': 'The plugin or its activity route is not active',
        'page.allRepos': 'All repositories',
        'page.repo': 'Repository',
        'status.running': 'running',
        'event.sessionStart': 'Session started',
        'event.sessionEnd': 'Session ended',
        'event.inject': 'Context injected',
        'event.prune': 'Tools pruned',
        'event.tool': 'Tool call failed',
        'event.guard': 'Loop guard fired',
        'event.fold': 'Session folded',
        'event.notice': 'Notice',
        'event.error': 'Error',
        'event.default': 'Activity',
        'page.noData': 'No activity recorded yet',
        'page.noDataBody': 'Finish a session and its injections, pruning, guard, and fold records will appear here.',
        'tab.overview': 'Overview',
        'tab.facts': 'Facts & guard',
        'tab.tools': 'Tool pruning',
        'tab.sessions': 'Sessions',
        'tab.diagnostics': 'Diagnostics',
        'kpi.sessions': 'Sessions',
        'kpi.folded': 'Folded',
        'kpi.facts': 'Facts',
        'kpi.pruned': 'Tools pruned',
        'kpi.nudges': 'Guard fires',
        'kpi.chars': 'Injected chars',
        'kpi.effective': 'Recorded tokens',
        'kpi.failures': 'Tool failures',
        'overview.activity': 'Recent activity',
        'overview.health': 'Runtime',
        'overview.meaning': 'These numbers come from state the plugin wrote itself; they are not an estimated token saving.',
        'overview.empty': 'No injection, pruning, or guard activity in this repository yet.',
        'overview.emptyBody': 'Keep working normally; facts appear after a session is folded.',
        'health.python': 'Python',
        'health.sidecall': 'Model side-call',
        'health.config': 'Effective config',
        'health.spool': 'Session spool',
        'health.lastError': 'Last error',
        'health.notice': 'Last notice',
        'health.online': 'online',
        'health.offline': 'off',
        'health.advertised': 'advertised',
        'health.notAdvertised': 'not advertised',
        'health.alive': 'process alive',
        'health.dead': 'process unavailable',
        'health.files': 'file(s)',
        'facts.empty': 'No fact injected yet',
        'facts.emptyBody': 'Micro-skills learn when a session folds; a fact must also clear its firing gate. The first few sessions can legitimately show 0.',
        'facts.reason': 'Why this can be empty',
        'facts.disabled': 'The microskills config is off.',
        'facts.noFold': 'No session has been folded yet.',
        'facts.gate': 'Learning state exists, but no fact has cleared the injection gate.',
        'facts.noSidecall': 'The side-call endpoint is not advertised; the distiller/proposer may be unavailable.',
        'facts.injectedUnknown': '{n} injected fact(s) were recorded, but the mechanism state has no matching fact text.',
        'facts.injectedAt': 'Last injected',
        'facts.confidence': 'Confidence',
        'facts.forgotten': 'forgotten',
        'facts.source': 'Source',
        'facts.chars': 'chars',
        'guard.summary': 'Guard overview',
        'guard.events': 'Guard triggers',
        'guard.turns': 'Turn decisions',
        'guard.empty': 'No guard triggers yet',
        'guard.emptyBody': 'The guard fires only for a repeated failure loop inside one turn; ordinary or cross-turn failures do not count.',
        'guard.noTurns': 'No turn decisions recorded yet.',
        'guard.action.nudge': 'Redirected',
        'guard.action.abort': 'Still-stuck notice',
        'guard.action.held': 'Queued decision',
        'guard.reason': 'Reason',
        'guard.toolCalls': 'Tool calls',
        'guard.envelope': 'Turn envelope',
        'guard.edits': 'Edits',
        'guard.session': 'Session',
        'guard.turnKey': 'Turn',
        'guard.nudges': 'Redirects',
        'guard.aborts': 'Still stuck',
        'guard.verifications': 'Verifications',
        'guard.resolved': 'Resolved',
        'guard.shadow': 'shadow, recorded only',
        'guard.count': 'rows',
        'guard.how': 'Trigger conditions',
        'guard.howBody': 'Default: at least 20 tool calls and 6 errors in one turn, with repeated failures or edit churn. The first hit only redirects; a later still-stuck hit sends a notice, never a forced stop.',
        'tools.empty': 'No tools pruned yet',
        'tools.emptyBody': 'Tool pruning defaults to auto: a repository needs enough usage evidence and consistently unused tools before a deny list is written.',
        'tools.root': 'Repository path',
        'tools.list': 'Removed tools',
        'tools.updated': 'Policy updated',
        'tools.note': 'The deny list applies at the next session start; this page only reads policies already written.',
        'tools.count': 'tool(s)',
        'sessions.empty': 'No sessions recorded yet',
        'sessions.emptyBody': 'Session metrics are written to the state directory after a session ends.',
        'sessions.id': 'Session',
        'sessions.repo': 'Repository',
        'sessions.started': 'Started',
        'sessions.turns': 'Turns',
        'sessions.tools': 'Tools',
        'sessions.failures': 'Failures',
        'sessions.folded': 'Folded',
        'sessions.chars': 'Injected',
        'sessions.status': 'Status',
        'sessions.live': 'live',
        'sessions.open': 'open',
        'sessions.foldedState': 'folded',
        'sessions.detail': 'Session detail',
        'sessions.cwd': 'Working directory',
        'sessions.usage': 'Token record',
        'sessions.noUsage': 'No token record',
        'sessions.nudges': 'Guard redirects',
        'sessions.injected': 'Injected facts',
        'sessions.timeline': 'Activity in this session',
        'sessions.noTimeline': 'No timeline rows for this session.',
        'diag.title': 'Runtime',
        'diag.python': 'Python interpreter',
        'diag.client': 'Panel bundle',
        'diag.clientSeen': 'Seen in page',
        'diag.clientNotSeen': 'Not reported by page',
        'diag.sidecall': 'Side-call endpoint',
        'diag.spool': 'Spool storage',
        'diag.config': 'Effective config',
        'diag.log': 'plugin.log',
        'diag.notices': 'notices.log',
        'diag.emptyLog': '(empty)',
        'diag.lastError': 'Last error',
        'diag.noError': 'No error recorded',
        'common.none': '—',
        'common.unknown': 'unknown',
        'common.facts': 'fact(s)',
        'common.tools': 'tool(s)',
        'common.sessions': 'session(s)',
        'common.minutes': 'm ago',
        'common.hours': 'h ago',
        'common.days': 'd ago',
        'common.justNow': 'just now',
      },
    }

    let tt = key => DICTS.zh[key] ?? key

    // ------------------------------------------------------------------ styles
    const S = {
      root: {
        height: '100%',
        minHeight: 0,
        overflow: 'auto',
        boxSizing: 'border-box',
        padding: '22px 26px 44px',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        lineHeight: 1.55,
        fontFamily: 'inherit',
      },
      header: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 14,
        marginBottom: 18,
      },
      titleRow: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
      title: { margin: 0, fontSize: 20, lineHeight: 1.25, fontWeight: 650 },
      readonly: {
        display: 'inline-flex',
        alignItems: 'center',
        border: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-secondary)',
        borderRadius: 999,
        padding: '1px 8px',
        fontSize: 10,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
      },
      subtitle: { margin: '3px 0 0', color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5 },
      controls: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      status: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 12,
      },
      dot: { width: 7, height: 7, borderRadius: '50%', background: 'var(--dsw-alias-state-idle-primary)' },
      dotOn: { background: 'var(--dsw-alias-state-success-primary)' },
      dotWarn: { background: 'var(--dsw-alias-state-warn-primary)' },
      dotError: { background: 'var(--dsw-alias-state-error-primary)' },
      button: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 7,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: 12,
        padding: '4px 10px',
        cursor: 'pointer',
      },
      select: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 7,
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: 12,
        padding: '4px 8px',
        maxWidth: 240,
      },
      updated: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, whiteSpace: 'nowrap' },
      tabs: {
        display: 'flex',
        gap: 2,
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        marginBottom: 18,
        overflowX: 'auto',
      },
      tab: {
        border: 0,
        borderBottom: '2px solid transparent',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: 12.5,
        padding: '7px 11px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        outline: 'none',
      },
      tabActive: { color: 'var(--dsw-alias-label-primary)', borderBottomColor: 'var(--dsw-alias-brand-primary)' },
      kpis: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
        gap: 10,
        marginBottom: 18,
      },
      kpi: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 9,
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px',
        minWidth: 0,
      },
      kpiLabel: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, whiteSpace: 'nowrap' },
      kpiValue: { fontSize: 22, lineHeight: 1.25, fontWeight: 600, marginTop: 1 },
      kpiSub: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      columns: { display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' },
      columnMain: { flex: '1 1 540px', minWidth: 0 },
      columnSide: { flex: '0 1 300px', minWidth: 230 },
      card: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 9,
        background: 'var(--dsw-alias-bg-layer-1)',
        marginBottom: 14,
        minWidth: 0,
        overflow: 'hidden',
      },
      cardHead: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 10,
        padding: '10px 13px 8px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
      },
      cardTitle: { margin: 0, fontSize: 13, fontWeight: 600 },
      cardHint: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11 },
      cardBody: { padding: '9px 13px 12px' },
      rows: { display: 'flex', flexDirection: 'column' },
      row: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: 9,
        padding: '7px 0',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        minWidth: 0,
      },
      rowLast: { borderBottom: 0 },
      rowTime: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11, whiteSpace: 'nowrap', minWidth: 58, paddingTop: 1 },
      rowBody: { minWidth: 0, flex: 1 },
      rowTitle: { fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      rowDetail: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, marginTop: 1, overflowWrap: 'anywhere' },
      badge: {
        display: 'inline-flex',
        alignItems: 'center',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-secondary)',
        padding: '0 6px',
        fontSize: 10.5,
        lineHeight: '18px',
        whiteSpace: 'nowrap',
      },
      badgeWarn: { color: 'var(--dsw-alias-state-warn-primary)', borderColor: 'var(--dsw-alias-state-warn-primary)' },
      badgeError: { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' },
      chips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
      chip: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 6,
        padding: '1px 7px',
        fontSize: 11.5,
        background: 'var(--dsw-alias-bg-base)',
        overflowWrap: 'anywhere',
      },
      tableWrap: { overflowX: 'auto' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 680 },
      th: {
        textAlign: 'left',
        color: 'var(--dsw-alias-label-secondary)',
        fontWeight: 500,
        fontSize: 11,
        padding: '6px 8px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        whiteSpace: 'nowrap',
      },
      td: { padding: '7px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1)', verticalAlign: 'top' },
      trButton: { cursor: 'pointer' },
      sessionDetail: { padding: '4px 8px 12px', background: 'var(--dsw-alias-bg-base)' },
      detailGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '5px 16px', marginBottom: 8 },
      detailRow: { display: 'flex', gap: 7, fontSize: 11.5, minWidth: 0 },
      detailKey: { color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      detailValue: { overflowWrap: 'anywhere' },
      pre: {
        margin: 0,
        padding: '8px 10px',
        background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 6,
        fontSize: 11,
        lineHeight: 1.45,
        maxHeight: 220,
        overflow: 'auto',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
      },
      note: { color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, margin: '8px 0 0' },
      empty: { padding: '22px 10px', textAlign: 'center', color: 'var(--dsw-alias-label-secondary)' },
      emptyTitle: { color: 'var(--dsw-alias-label-primary)', fontSize: 13, marginBottom: 3 },
      error: {
        border: '1px solid var(--dsw-alias-state-error-primary)',
        borderRadius: 8,
        padding: '9px 12px',
        marginBottom: 14,
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: 12,
        overflowWrap: 'anywhere',
      },
      loading: { padding: '40px 10px', textAlign: 'center', color: 'var(--dsw-alias-label-secondary)' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '0.96em' },
    }

    // ------------------------------------------------------------------ helpers
    function localeTag() {
      try {
        return document?.documentElement?.lang || navigator?.language || 'zh-CN'
      } catch {
        return 'zh-CN'
      }
    }

    function fmtTime(value) {
      if (!value) return tt('common.none')
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return tt('common.none')
      try {
        return date.toLocaleString(localeTag(), {
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        })
      } catch {
        return date.toISOString()
      }
    }

    function fmtNumber(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '0'
      if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
      if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}k`
      return String(Math.round(n))
    }

    function fmtBytes(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n <= 0) return '0 B'
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${(n / 1024 / 1024).toFixed(1)} MB`
    }

    function ago(value) {
      if (!value) return tt('common.none')
      const delta = Date.now() - new Date(value).getTime()
      if (!Number.isFinite(delta) || delta < 0) return fmtTime(value)
      const minutes = Math.floor(delta / 60_000)
      if (minutes < 1) return tt('common.justNow')
      if (minutes < 60) return `${minutes} ${tt('common.minutes')}`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return `${hours} ${tt('common.hours')}`
      return `${Math.floor(hours / 24)} ${tt('common.days')}`
    }

    function badgeTone(item) {
      if (item?.severity === 'error') return S.badgeError
      if (item?.severity === 'warn') return S.badgeWarn
      return null
    }

    function eventLabel(item) {
      const labels = {
        'session.start': tt('tab.sessions'),
        'session.end': tt('tab.sessions'),
        inject: tt('tab.facts'),
        prune: tt('tab.tools'),
        tool: tt('kpi.failures'),
        guard: tt('kpi.nudges'),
        fold: tt('kpi.folded'),
        notice: tt('health.notice'),
        error: tt('page.error'),
        usage: tt('kpi.effective'),
      }
      return labels[item?.kind] || item?.title || tt('common.unknown')
    }

    function eventTitle(item) {
      const labels = {
        'session.start': tt('event.sessionStart'),
        'session.end': tt('event.sessionEnd'),
        inject: tt('event.inject'),
        prune: tt('event.prune'),
        tool: tt('event.tool'),
        guard: tt('event.guard'),
        fold: tt('event.fold'),
        notice: tt('event.notice'),
        error: tt('event.error'),
      }
      return labels[item?.kind] || item?.title || tt('event.default')
    }

    function Status({ payload, error }) {
      let tone = S.dot
      let label = tt('status.running')
      if (error && !payload) {
        tone = S.dotError
        label = tt('page.backendOff')
      } else if (payload && !payload.plugin?.mounted) {
        tone = S.dotWarn
        label = tt('page.backendOff')
      } else if (!payload) {
        tone = S.dotWarn
        label = tt('page.loading')
      }
      return h('span', { style: S.status },
        h('span', { style: { ...S.dot, ...tone } }),
        h('span', null, label))
    }

    function Kpi({ label, value, sub }) {
      return h('div', { style: S.kpi },
        h('div', { style: S.kpiLabel }, label),
        h('div', { style: S.kpiValue }, fmtNumber(value)),
        sub ? h('div', { style: S.kpiSub, title: sub }, sub) : null)
    }

    function Card({ title, hint, children, style }) {
      return h('section', { style: { ...S.card, ...style } },
        h('div', { style: S.cardHead },
          h('h3', { style: S.cardTitle }, title),
          hint ? h('span', { style: S.cardHint }, hint) : null),
        h('div', { style: S.cardBody }, children))
    }

    function Empty({ title, body }) {
      return h('div', { style: S.empty },
        h('div', { style: S.emptyTitle }, title),
        body ? h('div', null, body) : null)
    }

    function Timeline({ items }) {
      if (!items?.length) {
        return h(Empty, { title: tt('overview.empty'), body: tt('overview.emptyBody') })
      }
      return h('div', { style: S.rows },
        items.map((item, index) => h('div', {
          key: item.id || `${item.kind}-${item.at}-${index}`,
          style: { ...S.row, ...(index === items.length - 1 ? S.rowLast : null) },
        },
        h('span', { style: S.rowTime, title: item.at }, fmtTime(item.at)),
        h('div', { style: S.rowBody },
          h('div', { style: S.rowTitle },
            h('span', { style: { marginRight: 6 } }, eventTitle(item)),
            h('span', { style: { ...S.badge, ...(badgeTone(item) || null), marginRight: 6 } }, eventLabel(item)),
            item.repo ? h('span', { style: S.badge }, item.repo) : null),
          item.detail ? h('div', { style: S.rowDetail }, item.detail) : null,
          item.session ? h('div', { style: S.rowDetail },
            h('span', { style: S.mono, title: item.session }, item.session.slice(0, 28))) : null)))
      )
    }

    function HealthCard({ data }) {
      const health = data?.health || {}
      const plugin = data?.plugin || {}
      const python = plugin.python || {}
      const sidecall = health.sidecall || {}
      const config = plugin.config || {}
      return h(Card, { title: tt('overview.health') },
        h('div', { style: S.rows },
          h('div', { style: S.row },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('health.python')),
              h('div', { style: S.rowDetail }, python.available ? python.path : tt('health.offline')))),
          h('div', { style: S.row },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('health.sidecall')),
              h('div', { style: S.rowDetail },
                sidecall.advertised
                  ? `${sidecall.port || '—'} · ${sidecall.alive ? tt('health.alive') : tt('health.dead')}`
                  : tt('health.notAdvertised')))),
          h('div', { style: S.row },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('health.config')),
              h('div', { style: { ...S.chips, marginTop: 3 } },
                ['microskills', 'toolprune', 'loopguard'].map(key => h('span', {
                  key, style: S.chip,
                }, `${key}=${config[key] ?? tt('common.unknown')}`))))),
          h('div', { style: S.row },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('health.spool')),
              h('div', { style: S.rowDetail },
                `${health.spool?.files ?? 0} ${tt('health.files')} · ${fmtBytes(health.spool?.bytes)}`))),
          h('div', { style: { ...S.row, ...S.rowLast } },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('health.lastError')),
              h('div', { style: S.rowDetail, color: health.lastError ? 'var(--dsw-alias-state-error-primary)' : undefined },
                health.lastError || tt('diag.noError'))))
        ))
    }

    function Overview({ data, onOpenSession }) {
      const summary = data?.summary || {}
      const health = data?.health || {}
      return h('div', null,
        h('div', { style: S.kpis },
          h(Kpi, { label: tt('kpi.sessions'), value: summary.sessions,
            sub: `${summary.folded || 0} ${tt('kpi.folded')}` }),
          h(Kpi, { label: tt('kpi.facts'), value: summary.facts,
            sub: `${fmtNumber(summary.injectedChars)} ${tt('kpi.chars')}` }),
          h(Kpi, { label: tt('kpi.pruned'), value: summary.prunedTools,
            sub: `${data?.pruning?.length || 0} deny list` }),
          h(Kpi, { label: tt('kpi.nudges'), value: summary.nudges,
            sub: `${summary.failures || 0} ${tt('kpi.failures')}` }),
          h(Kpi, { label: tt('kpi.effective'), value: summary.usage?.effective || 0,
            sub: `${fmtNumber(summary.usage?.input || 0)} input` })),
        h('div', { style: S.columns },
          h('div', { style: S.columnMain },
            h(Card, { title: tt('overview.activity'), hint: data?.generatedAt ? ago(data.generatedAt) : null },
              h(Timeline, { items: data?.timeline || [] })),
            h('p', { style: S.note }, tt('overview.meaning'))),
          h('div', { style: S.columnSide },
            h(HealthCard, { data }),
            health.noticesTail?.length
              ? h(Card, { title: tt('health.notice') },
                  h('div', { style: S.rows },
                    health.noticesTail.slice(-5).reverse().map((line, index) => h('div', {
                      key: `notice-${index}`,
                      style: { ...S.row, ...(index === 4 ? S.rowLast : null) },
                    }, h('div', { style: S.rowBody }, h('div', { style: S.rowDetail }, line))))))
              : null))
      )
    }

    function Facts({ data }) {
      const groups = data?.microskills || []
      const config = data?.plugin?.config || {}
      const summary = data?.summary || {}
      const health = data?.health || {}
      let factCards
      if (!groups.length) {
        const reasons = []
        if (String(config.microskills).toLowerCase() === 'off') reasons.push(tt('facts.disabled'))
        if (!summary.folded) reasons.push(tt('facts.noFold'))
        if (!health.sidecall?.advertised) reasons.push(tt('facts.noSidecall'))
        if (summary.injectedFacts) {
          reasons.push(tt('facts.injectedUnknown').replace('{n}', summary.injectedFacts))
        } else {
          reasons.push(tt('facts.gate'))
        }
        factCards = [
          h(Card, { key: 'facts-empty', title: tt('tab.facts') },
            h(Empty, { title: tt('facts.empty'), body: tt('facts.emptyBody') })),
          h(Card, { key: 'facts-reasons', title: tt('facts.reason') },
            h('ul', { style: { margin: 0, paddingLeft: 18 } },
              reasons.map((reason, index) => h('li', { key: index, style: { margin: '3px 0' } }, reason)))),
        ]
      } else {
        factCards = groups.map(group => h(Card, {
          key: group.repoKey || group.repo,
          title: group.repo || group.repoKey,
          hint: `${group.facts.length} ${tt('common.facts')} · ${group.injectedChars || 0} ${tt('facts.chars')}`,
        },
        h('div', { style: S.rows },
          group.facts.map((fact, index) => h('div', {
            key: fact.id || index,
            style: { ...S.row, ...(index === group.facts.length - 1 ? S.rowLast : null) },
          },
          h('div', { style: S.rowBody },
            h('div', { style: { ...S.rowTitle, whiteSpace: 'normal' } }, fact.text),
            h('div', { style: S.rowDetail },
              h('span', { style: S.mono }, fact.id),
              fact.confidence !== null && fact.confidence !== undefined
                ? ` · ${tt('facts.confidence')} ${fact.confidence}`
                : '',
              fact.forgotten ? ` · ${tt('facts.forgotten')}` : ''),
            group.injectedAt
              ? h('div', { style: S.rowDetail },
                  `${tt('facts.injectedAt')}: ${fmtTime(group.injectedAt)}`)
              : null))))))
      }
      return h('div', null, factCards, h(GuardDetails, { data }))
    }

    function guardActionLabel(action) {
      if (action === 'abort') return tt('guard.action.abort')
      if (action === 'held') return tt('guard.action.held')
      return tt('guard.action.nudge')
    }

    function GuardDetails({ data }) {
      const events = (data?.guards || []).slice(0, 40)
      const turns = (data?.guardTurns || []).slice(0, 30)
      const summary = data?.summary || {}

      const eventRows = events.map((event, index) => h('div', {
        key: event.id || index,
        style: { ...S.row, ...(index === events.length - 1 ? S.rowLast : null) },
      },
      h('div', { style: S.rowBody },
        h('div', { style: S.rowTitle }, `${guardActionLabel(event.action)} · ${fmtTime(event.at)}`),
        h('div', { style: { ...S.rowDetail, whiteSpace: 'normal' } },
          `${tt('guard.reason')}: ${event.reason || tt('common.none')}`),
        h('div', { style: S.rowDetail },
          `${tt('guard.toolCalls')} ${event.toolCalls} · ${tt('guard.envelope')} `
          + `${event.envelope ?? tt('common.none')} · ${tt('guard.edits')} ${event.edits}`),
        h('div', { style: S.rowDetail },
          `${event.repo || tt('common.unknown')} · ${event.session || tt('common.none')}`))))

      const turnRows = turns.map((turn, index) => h('div', {
        key: turn.id || index,
        style: { ...S.row, ...(index === turns.length - 1 ? S.rowLast : null) },
      },
      h('div', { style: S.rowBody },
        h('div', { style: S.rowTitle },
          `${tt('guard.turnKey')} ${turn.turnKey || '—'} · ${turn.toolCalls} ${tt('guard.toolCalls')}`
          + ` · ${turn.edits} ${tt('guard.edits')}`),
        h('div', { style: S.rowDetail },
          `${tt('guard.nudges')} ${turn.nudges} · ${tt('guard.aborts')} ${turn.aborted ? 1 : 0}`
          + ` · ${tt('guard.verifications')} ${turn.verifications}`),
        h('div', { style: S.rowDetail },
          `${fmtTime(turn.at)} · ${tt('guard.resolved')}: ${turn.resolvedProxy ? '✓' : '—'}`
          + `${turn.shadow ? ` · ${tt('guard.shadow')}` : ''}`))))

      return h('div', null,
        h(Card, {
          key: 'guard-summary',
          title: tt('guard.summary'),
          hint: `${tt('guard.nudges')} ${summary.nudges || 0} · ${tt('guard.aborts')} ${summary.aborts || 0}`,
        },
        h('div', { style: S.rows },
          h('div', { style: { ...S.row, ...S.rowLast } },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle },
                `${tt('guard.nudges')} ${summary.nudges || 0} · ${tt('guard.aborts')} ${summary.aborts || 0}`),
              h('div', { style: S.rowDetail },
                `${summary.guardTurns || turns.length} ${tt('guard.turns')} · ${tt('guard.count')}`)))))
        ,
        h(Card, {
          key: 'guard-events',
          title: tt('guard.events'),
          hint: `${data?.guards?.length || 0} ${tt('guard.count')}`,
        },
        events.length
          ? h('div', { style: S.rows }, eventRows)
          : h(Empty, { title: tt('guard.empty'), body: tt('guard.emptyBody') })),
        h(Card, {
          key: 'guard-turns',
          title: tt('guard.turns'),
          hint: `${data?.guardTurns?.length || 0} ${tt('guard.count')}`,
        },
        turns.length
          ? h('div', { style: S.rows }, turnRows)
          : h(Empty, { title: tt('guard.noTurns'), body: tt('guard.emptyBody') })),
        h(Card, { key: 'guard-how', title: tt('guard.how') },
          h('p', { style: S.note }, tt('guard.howBody'))))
    }

    function Tools({ data }) {
      const entries = data?.pruning || []
      if (!entries.length) {
        return h(Card, { title: tt('tab.tools') },
          h(Empty, { title: tt('tools.empty'), body: tt('tools.emptyBody') }))
      }
      return h('div', null, entries.map(entry => {
        const rows = h('div', { style: S.rows },
          h('div', { style: S.row },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('tools.root')),
              h('div', { style: { ...S.rowDetail, ...S.mono } },
                entry.root || tt('common.none')))),
          h('div', { style: S.row },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('tools.list')),
              h('div', { style: { ...S.chips, marginTop: 4 } },
                entry.tools.map(tool => h('span', { key: tool, style: S.chip }, tool))))),
          h('div', { style: { ...S.row, ...S.rowLast } },
            h('div', { style: S.rowBody },
              h('div', { style: S.rowTitle }, tt('tools.updated')),
              h('div', { style: S.rowDetail }, fmtTime(entry.updatedAt)))))
        return h(Card, {
          key: entry.id || entry.file,
          title: entry.repo || entry.repoKey || tt('common.unknown'),
          hint: `${entry.tools.length} ${tt('tools.count')}`,
        }, rows, h('p', { style: S.note }, tt('tools.note')))
      }))
    }

    function UsageLine({ usage }) {
      if (!usage) return null
      return `${fmtNumber(usage.input)} input · ${fmtNumber(usage.cacheRead)} cache read · ${fmtNumber(usage.output)} output · ${fmtNumber(usage.effective)} effective`
    }

    function Sessions({ data, expanded, setExpanded }) {
      const rows = data?.sessions || []
      if (!rows.length) {
        return h(Card, { title: tt('tab.sessions') },
          h(Empty, { title: tt('sessions.empty'), body: tt('sessions.emptyBody') }))
      }
      const timeline = data?.timeline || []
      const headers = [
        tt('sessions.id'), tt('sessions.repo'), tt('sessions.started'), tt('sessions.turns'),
        tt('sessions.tools'), tt('sessions.failures'), tt('sessions.folded'), tt('sessions.chars'),
        tt('sessions.status'),
      ]
      return h(Card, { title: tt('tab.sessions'), hint: `${rows.length} ${tt('common.sessions')}` },
        h('div', { style: S.tableWrap },
          h('table', { style: S.table },
            h('thead', null,
              h('tr', null, headers.map((label, index) => h('th', { key: index, style: S.th }, label)))),
            h('tbody', null, rows.map(row => {
              const open = expanded === row.id
              const detailRows = timeline.filter(item => item.session === row.id).slice(0, 8)
              const summaryRow = h('tr', {
                key: row.id,
                style: S.trButton,
                onClick: () => setExpanded(open ? null : row.id),
                title: row.id,
              },
              h('td', { style: S.td }, h('span', { style: S.mono }, row.shortId || row.id)),
              h('td', { style: S.td }, row.repo || row.repoKey || tt('common.none')),
              h('td', { style: S.td }, fmtTime(row.startedAt)),
              h('td', { style: S.td }, row.turns ?? 0),
              h('td', { style: S.td }, row.toolCalls ?? 0),
              h('td', { style: S.td }, row.failures ?? 0),
              h('td', { style: S.td }, row.folded ? tt('sessions.foldedState') : tt('sessions.open')),
              h('td', { style: S.td },
                row.injectedChars ? `${row.injectedFacts || 0} / ${row.injectedChars}` : '—'),
              h('td', { style: S.td }, row.live ? tt('sessions.live') : row.status || '—'))

              if (!open) return summaryRow

              const detail = h('div', null,
                h('div', { style: S.detailGrid },
                  h('div', { style: S.detailRow },
                    h('span', { style: S.detailKey }, tt('sessions.cwd')),
                    h('span', { style: { ...S.detailValue, ...S.mono } },
                      row.cwd || tt('common.none'))),
                  h('div', { style: S.detailRow },
                    h('span', { style: S.detailKey }, tt('sessions.usage')),
                    h('span', { style: S.detailValue },
                      UsageLine({ usage: row.usage }) || tt('sessions.noUsage'))),
                  h('div', { style: S.detailRow },
                    h('span', { style: S.detailKey }, tt('sessions.injected')),
                    h('span', { style: S.detailValue },
                      `${row.injectedFacts || 0} / ${row.injectedChars || 0}`)),
                  h('div', { style: S.detailRow },
                    h('span', { style: S.detailKey }, tt('sessions.nudges')),
                    h('span', { style: S.detailValue }, row.nudges ?? 0))),
                h('div', { style: { ...S.cardTitle, marginBottom: 4 } }, tt('sessions.timeline')),
                detailRows.length
                  ? h('div', { style: S.rows }, detailRows.map((item, index) => h('div', {
                      key: item.id || index,
                      style: { ...S.row, ...(index === detailRows.length - 1 ? S.rowLast : null) },
                    },
                    h('span', { style: S.rowTime }, fmtTime(item.at)),
                    h('div', { style: S.rowBody },
                      h('div', { style: S.rowTitle }, eventTitle(item)),
                      item.detail ? h('div', { style: S.rowDetail }, item.detail) : null))))
                  : h('div', { style: S.rowDetail }, tt('sessions.noTimeline')))

              return h(React.Fragment, { key: row.id },
                summaryRow,
                h('tr', { key: `${row.id}-detail` },
                  h('td', { colSpan: headers.length, style: S.sessionDetail }, detail)))
            })))))
    }

    function Diagnostics({ data }) {
      const health = data?.health || {}
      const plugin = data?.plugin || {}
      const python = plugin.python || {}
      const sidecall = health.sidecall || {}
      const logTail = health.logTail || []
      const notices = health.noticesTail || []
      return h('div', null,
        h(Card, { title: tt('diag.title') },
          h('div', { style: S.detailGrid },
            h('div', { style: S.detailRow },
              h('span', { style: S.detailKey }, tt('diag.python')),
              h('span', { style: S.detailValue }, python.available ? python.path : tt('health.offline'))),
            h('div', { style: S.detailRow },
              h('span', { style: S.detailKey }, tt('diag.client')),
              h('span', { style: S.detailValue }, plugin.client
                ? `${tt('diag.clientSeen')}: ${plugin.clientSeenAt ? fmtTime(plugin.clientSeenAt) : tt('diag.clientNotSeen')}`
                : tt('diag.clientNotSeen'))),
            h('div', { style: S.detailRow },
              h('span', { style: S.detailKey }, tt('diag.sidecall')),
              h('span', { style: S.detailValue }, sidecall.advertised
                ? `${sidecall.port || '—'} : ${sidecall.pid || '—'} (${sidecall.alive ? tt('health.alive') : tt('health.dead')})`
                : tt('health.notAdvertised'))),
            h('div', { style: S.detailRow },
              h('span', { style: S.detailKey }, tt('diag.spool')),
              h('span', { style: S.detailValue }, `${health.spool?.files ?? 0} ${tt('health.files')} · ${fmtBytes(health.spool?.bytes)}`)),
            h('div', { style: S.detailRow },
              h('span', { style: S.detailKey }, tt('diag.lastError')),
              h('span', { style: { ...S.detailValue, color: health.lastError ? 'var(--dsw-alias-state-error-primary)' : undefined } },
                health.lastError || tt('diag.noError'))),
            h('div', { style: S.detailRow },
              h('span', { style: S.detailKey }, tt('diag.config')),
              h('span', { style: S.detailValue },
                ['microskills', 'toolprune', 'loopguard', 'mode']
                  .map(key => `${key}=${plugin.config?.[key] ?? tt('common.unknown')}`).join(' · '))))),
        h(Card, { title: tt('diag.log'), hint: `${logTail.length} line(s)` },
          h('pre', { style: S.pre }, logTail.length ? logTail.join('\n') : tt('diag.emptyLog'))),
        h(Card, { title: tt('diag.notices'), hint: `${notices.length} line(s)` },
          h('pre', { style: S.pre }, notices.length ? notices.join('\n') : tt('diag.emptyLog')))
      )
    }

    // ------------------------------------------------------------------ page
    function ActivityPage() {
      const [data, setData] = useState(null)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [tab, setTab] = useState('overview')
      const [repo, setRepo] = useState('')
      const [expanded, setExpanded] = useState(null)
      const abortRef = useRef(null)
      // Keep the full repository list while the API response is filtered down to
      // the selected checkout. Without this, selecting one repo removes every
      // other option from the dropdown and the user cannot switch again.
      const repoCacheRef = useRef([])

      const load = useCallback(async () => {
        abortRef.current?.abort()
        const controller = new AbortController()
        abortRef.current = controller
        try {
          const query = new URLSearchParams({ limit: '200' })
          if (repo) query.set('repo', repo)
          const response = await fetch(`${API}?${query.toString()}`, {
            signal: controller.signal,
            headers: { accept: 'application/json' },
            cache: 'no-store',
          })
          if (!response.ok) {
            let message = `HTTP ${response.status}`
            try {
              const body = await response.json()
              if (body?.error) message = body.error
            } catch {
              // keep the status
            }
            throw new Error(message)
          }
          const body = await response.json()
          if (!body || body.ok !== true) throw new Error(body?.error || 'invalid activity response')
          const choices = body.availableRepos || body.repos || []
          if (!repo) {
            repoCacheRef.current = choices
          } else {
            const byKey = new Map(repoCacheRef.current.map(item => [item.key, item]))
            for (const item of choices) {
              if (item?.key) byKey.set(item.key, item)
            }
            repoCacheRef.current = [...byKey.values()]
          }
          setData(body)
          setError(null)
        } catch (cause) {
          if (cause?.name === 'AbortError') return
          setError(cause?.message || String(cause))
        } finally {
          if (!controller.signal.aborted) setLoading(false)
        }
      }, [repo])

      useEffect(() => {
        setLoading(true)
        void load()
        const timer = setInterval(() => {
          if (!document.hidden) void load()
        }, 3000)
        const onVisible = () => {
          if (!document.hidden) void load()
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
          abortRef.current?.abort()
        }
      }, [load])

      const repos = data?.availableRepos
        || (repoCacheRef.current.length ? repoCacheRef.current : data?.repos)
        || []
      const repoOptions = useMemo(() => {
        const seen = new Set()
        const out = []
        for (const item of repos) {
          const key = item.key || item.repoKey
          if (!key || seen.has(key)) continue
          seen.add(key)
          out.push({ key, label: item.label || key })
        }
        return out
      }, [repos])

      const tabs = [
        ['overview', tt('tab.overview')],
        ['facts', tt('tab.facts')],
        ['tools', tt('tab.tools')],
        ['sessions', tt('tab.sessions')],
        ['diagnostics', tt('tab.diagnostics')],
      ]

      const header = h('header', { style: S.header },
        h('div', null,
          h('div', { style: S.titleRow },
            h('h2', { style: S.title }, tt('page.title')),
            h('span', { style: S.readonly }, tt('page.readonly'))),
          h('p', { style: S.subtitle }, tt('page.subtitle'))),
        h('div', { style: S.controls },
          h(Status, { payload: data, error }),
          h('label', { style: { ...S.status, gap: 4 } },
            h('span', null, tt('page.repo')),
            h('select', {
              style: S.select,
              value: repo,
              onChange: event => {
                setRepo(event.target.value)
                setExpanded(null)
              },
            },
            h('option', { value: '' }, tt('page.allRepos')),
            repoOptions.map(item => h('option', { key: item.key, value: item.key }, item.label)))),
          h('span', { style: S.updated },
            `${tt('page.updated')}: ${data?.generatedAt ? ago(data.generatedAt) : tt('common.none')}`),
          h('button', {
            type: 'button',
            style: S.button,
            onClick: () => { setLoading(true); void load() },
            disabled: loading,
          }, tt('page.refresh'))))

      const errorBox = error
        ? h('div', { style: S.error },
            `${tt('page.error')}: ${error}`,
            h('button', {
              type: 'button',
              style: { ...S.button, marginLeft: 8 },
              onClick: () => { setLoading(true); void load() },
            }, tt('page.retry')))
        : null

      const content = !data && loading
        ? h('div', { style: S.loading }, tt('page.loading'))
        : !data
          ? h(Empty, { title: tt('page.noData'), body: tt('page.backendOff') })
          : h('div', null,
              h('div', { style: S.tabs },
                tabs.map(([key, label]) => h('button', {
                  key,
                  type: 'button',
                  style: tab === key
                    ? { ...S.tab, ...S.tabActive }
                    : { ...S.tab, borderBottomColor: 'transparent' },
                  onClick: event => {
                    // A focused button can keep the host's focus border after the
                    // active tab moves; drop focus before switching.
                    event.currentTarget.blur()
                    setTab(key)
                  },
                }, label))),
              tab === 'overview' ? h(Overview, { data, onOpenSession: setExpanded }) : null,
              tab === 'facts' ? h(Facts, { data }) : null,
              tab === 'tools' ? h(Tools, { data }) : null,
              tab === 'sessions' ? h(Sessions, { data, expanded, setExpanded }) : null,
              tab === 'diagnostics' ? h(Diagnostics, { data }) : null)

      return h('div', { style: S.root }, header, errorBox, content)
    }

    let probeSent = false

    // ------------------------------------------------------------------ icon
    function ActivityIcon({ size = 20 }) {
      const s = typeof size === 'number' ? size : 20
      useEffect(() => {
        if (probeSent) return
        probeSent = true
        try {
          void fetch(`${API}?client=1`, { cache: 'no-store' }).catch(() => {})
        } catch {
          // the panel still works without the local presence probe
        }
      }, [])
      return h('svg', {
        width: s,
        height: s,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('path', { d: 'M3 12h3l2-6 4 13 2.4-8H21' }),
      h('circle', { cx: 18.8, cy: 11, r: 1.3, fill: 'currentColor', stroke: 'none' }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        try {
          ctx.effect(
            () => ctx.locale.register(NS, DICTS),
            'dsh-tokeneconomizer.locale',
          )
          const bound = ctx.locale.bind(NS)
          if (typeof bound === 'function') tt = bound
        } catch (error) {
          console.warn('[dsh-tokeneconomizer] locale registration failed', error)
        }

        ctx.effect(
          () => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: PANEL_ORDER,
            label: () => tt('entry.label'),
          }, ActivityIcon)),
          'dsh-tokeneconomizer.panel-icon',
        )

        ctx.effect(
          () => ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
          }, ActivityPage)),
          'dsh-tokeneconomizer.panel-page',
        )

        // A local presence mark lets the host diagnostics distinguish "bundle published"
        // from "bundle executed in the page"; it carries no user data.
        try {
          void fetch(`${API}?client=1`, { cache: 'no-store' }).catch(() => {})
        } catch {
          // the panel still works without the probe
        }
      },
    }
  },
})
