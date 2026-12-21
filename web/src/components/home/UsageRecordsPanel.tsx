import { useCallback, useEffect, useMemo, useState } from 'react';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiLink from 'open-design-ui/icons/link';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import type { AccountUsageRecords, UsageConsumptionRecord, UsageConsumptionSummary } from '@shared/types';
import { api } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';
import { Button } from 'open-design-ui/button';

const TYPES = ['chat', 'image', 'video', 'audio', 'recharge', 'gift', 'admin_adjust', 'refund', 'oss'] as const;
type TypeFilter = '' | (typeof TYPES)[number];
const PAGE_SIZE = 20;
const BEIJING = 'Asia/Shanghai';

const localCopy = {
  zh: {
    balancePaid: '自费余额',
    balanceBonus: '赠送余额',
    balanceOss: 'OSS 余额',
    title: '消费记录',
    hint: '与站点「消费记录」页数据一致：余额、统计卡片、按类型/日期筛选、扣点趋势与每一条明细。',
    cards: {
      totalPoints: '服务消费点数',
      count: '消费笔数',
      chat: '对话 / 次',
      image: '图片 / 次',
      video: '视频 / 次',
      audio: '音频 / 次',
      oss: 'OSS 存储 / 次',
      onlineRecharge: '在线充值点数',
      cardRecharge: '卡密充值',
      online: '在线充值',
      gift: '套餐赠送',
      adminAdjust: '管理员调整',
    },
    filters: { type: '类型', from: '开始日期', to: '结束日期', all: '全部' },
    periodTotal: '时间范围总扣点（点数 + OSS）',
    trend: '扣点趋势',
    trendEmpty: '所选范围内没有消费记录',
    loading: '正在加载消费记录…',
    empty: '暂无消费记录',
    signIn: '请先登录站点账号后查看消费记录。',
    failed: '加载消费记录失败：{error}',
    retry: '重试',
    refresh: '刷新',
    copyTask: '复制任务 ID',
    copyLink: '复制存储链接',
    copied: '已复制',
    total: '共 {count} 条记录',
    page: '第 {page} / {pages} 页',
    prev: '上一页',
    next: '下一页',
    table: {
      time: '时间',
      task: '任务 ID / 模型',
      type: '类型',
      deltaBalance: '自费变动',
      deltaBonus: '赠送变动',
      oss: 'OSS 存储',
      link: '存储链接',
      summary: '当前筛选汇总',
    },
    types: {
      chat: '对话',
      image: '图片',
      video: '视频',
      audio: '音频',
      recharge: '在线充值',
      gift: '套餐赠送',
      admin_adjust: '管理员调整',
      refund: '退款',
      oss: 'OSS 存储',
      adminRecharge: '管理员充值',
      adminDeduct: '管理员扣减',
      rebate: '增购积分',
    },
  },
  en: {
    balancePaid: 'Paid balance',
    balanceBonus: 'Gift balance',
    balanceOss: 'OSS balance',
    title: 'Consumption records',
    hint: 'Same data as the site consumption page: balances, summary cards, type/date filters, deduction trend, and every record.',
    cards: {
      totalPoints: 'Service spend (pts)',
      count: 'Records',
      chat: 'Chat',
      image: 'Image',
      video: 'Video',
      audio: 'Audio',
      oss: 'OSS storage',
      onlineRecharge: 'Online recharge',
      cardRecharge: 'Card recharge',
      online: 'Online top-up',
      gift: 'Plan gift',
      adminAdjust: 'Admin adjust',
    },
    filters: { type: 'Type', from: 'From', to: 'To', all: 'All' },
    periodTotal: 'Total deductions in range (points + OSS)',
    trend: 'Deduction trend',
    trendEmpty: 'No consumption in this range',
    loading: 'Loading consumption records…',
    empty: 'No consumption records yet',
    signIn: 'Sign in to your site account to view consumption records.',
    failed: 'Failed to load consumption records: {error}',
    retry: 'Retry',
    refresh: 'Refresh',
    copyTask: 'Copy task ID',
    copyLink: 'Copy storage link',
    copied: 'Copied',
    total: '{count} records',
    page: 'Page {page} / {pages}',
    prev: 'Previous',
    next: 'Next',
    table: {
      time: 'Time',
      task: 'Task ID / model',
      type: 'Type',
      deltaBalance: 'Paid change',
      deltaBonus: 'Gift change',
      oss: 'OSS storage',
      link: 'Storage link',
      summary: 'Filtered summary',
    },
    types: {
      chat: 'Chat',
      image: 'Image',
      video: 'Video',
      audio: 'Audio',
      recharge: 'Recharge',
      gift: 'Plan gift',
      admin_adjust: 'Admin adjust',
      refund: 'Refund',
      oss: 'OSS storage',
      adminRecharge: 'Admin recharge',
      adminDeduct: 'Admin deduction',
      rebate: 'Rebate',
    },
  },
} as const;

function beijingDay(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BEIJING, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function lastDays(days: number): { from: string; to: string } {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  return { from: beijingDay(from), to: beijingDay(to) };
}

function beijingDate(value: string | number | null | undefined): Date | null {
  if (value == null || value === '') return null;
  const text = String(value);
  const date = text.endsWith('Z') || /\+\d{2}:\d{2}$/.test(text)
    ? new Date(text)
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(text) ? new Date(`${text}+08:00`) : new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function compactTime(value: string | null | undefined, locale: string): string {
  const date = beijingDate(value);
  if (!date) return '-';
  return date.toLocaleString(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
    timeZone: BEIJING, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

const num = (value: number | undefined | null) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const change = (value: number | undefined | null) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return value === 0 ? '-' : `${value > 0 ? '+' : ''}${value.toFixed(4)}`;
};
const balance = (value: number | undefined | null) =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(4) : '-';
const deltaColor = (value: number | undefined | null) =>
  num(value) > 0 ? 'var(--otv-success)' : num(value) < 0 ? 'var(--otv-danger)' : 'var(--otv-text-3)';

function TrendChart({ series, empty }: { series: AccountUsageRecords['series']; empty: string }) {
  const height = 184;
  const padTop = 12;
  const padRight = 12;
  const padBottom = 26;
  const padLeft = 46;
  const width = 760;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const chart = useMemo(() => {
    if (!series.length) return null;
    const max = Math.max(...series.map((d) => num(d.totalDeduction)), 1);
    const top = max * 1.08;
    const n = series.length;
    const bottom = padTop + innerH;
    const points = series.map((day, index) => ({
      x: padLeft + (n <= 1 ? innerW / 2 : (index / (n - 1)) * innerW),
      y: padTop + innerH - (num(day.totalDeduction) / top) * innerH,
      label: day.date.length >= 10 ? day.date.slice(5) : day.date,
      value: num(day.totalDeduction),
    }));
    let line = `M ${points[0].x} ${points[0].y}`;
    let area = `M ${points[0].x} ${bottom} L ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const tension = 0.35;
      const segment = ` C ${a.x + (b.x - a.x) * tension} ${a.y}, ${b.x - (b.x - a.x) * tension} ${b.y}, ${b.x} ${b.y}`;
      line += segment;
      area += segment;
    }
    area += ` L ${points[points.length - 1].x} ${bottom} Z`;
    const ticks = [0, 1, 2, 3, 4].map((i) => ({ value: (top * i) / 4, y: padTop + innerH - (innerH * i) / 4 }));
    const every = Math.max(1, Math.ceil(n / 10));
    return { line, area, points, ticks, every };
  }, [series, innerH, innerW]);
  if (!chart) {
    return <div className="otv-usage-trend-empty">{empty}</div>;
  }
  return (
    <div className="otv-usage-trend">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="consumption-trend">
        <defs>
          <linearGradient id="otv-consumption-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--otv-accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--otv-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {chart.ticks.map((tick) => (
          <g key={tick.y}>
            <line x1={padLeft} y1={tick.y} x2={width - padRight} y2={tick.y} stroke="var(--otv-border-subtle)" strokeWidth="1" />
            <text x={padLeft - 8} y={tick.y + 4} textAnchor="end" fill="var(--otv-text-3)" fontSize="10.5">
              {tick.value.toFixed(tick.value >= 100 ? 0 : tick.value >= 10 ? 1 : tick.value >= 1 ? 2 : 4)}
            </text>
          </g>
        ))}
        <path d={chart.area} fill="url(#otv-consumption-trend-fill)" />
        <path d={chart.line} fill="none" stroke="var(--otv-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {chart.points.map((point, index) => (
          <g key={`${point.label}-${index}`}>
            <circle cx={point.x} cy={point.y} r="3.2" fill="var(--otv-surface-1)" stroke="var(--otv-accent)" strokeWidth="1.8" />
            {index % chart.every === 0 ? (
              <text x={point.x} y={height - 8} textAnchor="middle" fill="var(--otv-text-3)" fontSize="10.5">
                {point.label}
              </text>
            ) : null}
            <title>{`${point.label} · ${point.value.toFixed(4)}`}</title>
          </g>
        ))}
      </svg>
    </div>
  );
}

function kindTone(type: string): { background: string; color: string } {
  if (type === 'recharge') return { background: 'color-mix(in srgb, var(--otv-accent) 14%, transparent)', color: 'var(--otv-accent)' };
  if (type === 'gift') return { background: 'color-mix(in srgb, var(--otv-gold) 16%, transparent)', color: 'var(--otv-gold)' };
  if (type === 'admin_adjust') return { background: 'color-mix(in srgb, var(--otv-danger) 14%, transparent)', color: 'var(--otv-danger)' };
  if (type === 'refund') return { background: 'color-mix(in srgb, var(--otv-success) 14%, transparent)', color: 'var(--otv-success)' };
  return { background: 'var(--otv-surface-2)', color: 'var(--otv-text-2)' };
}

export function UsageRecordsPanel() {
  const locale = useAppStore((s) => s.locale);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const activeAccountProviderId = useAppStore((s) => s.activeAccountProvider());
  const isZh = locale === 'zh-CN';
  const copy = isZh ? localCopy.zh : localCopy.en;
  const opening = useMemo(() => lastDays(7), []);
  const [modelType, setModelType] = useState<TypeFilter>('');
  const [dateFrom, setDateFrom] = useState(opening.from);
  const [dateTo, setDateTo] = useState(opening.to);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AccountUsageRecords | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api.getAccountUsage({
      page,
      limit: PAGE_SIZE,
      modelType: modelType || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    }).then((result) => {
      if (!active) return;
      setData(result);
      const totalPages = result.pagination?.totalPages ?? 1;
      if (totalPages > 0 && page > totalPages) setPage(totalPages);
    }).catch((err: unknown) => {
      if (!active) return;
      setError(err instanceof Error ? err.message : String(err));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [modelType, dateFrom, dateTo, page, tick, activeAccountProviderId]);

  const summary: UsageConsumptionSummary | null = data?.summary ?? null;
  const records: UsageConsumptionRecord[] = data?.records ?? [];
  const pagination = data?.pagination ?? { page, limit: PAGE_SIZE, total: 0, totalPages: 1 };
  const isUsd = data?.currency === 'usd';
  const aggregatedOnly = Boolean(data?.aggregatedOnly);
  const periodTotal = num(summary?.totalPoints) + num(summary?.totalOssPoints);
  const copyText = useCallback((text: string, key: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1400);
    }).catch(() => undefined);
  }, []);

  const money = (value: number | undefined | null) =>
    isUsd ? `$${num(value).toFixed(4)}` : num(value).toFixed(4);

  const cards: Array<{ key: string; label: string; value: string; color?: string }> = summary ? [
    { key: 'total', label: isUsd ? (isZh ? '累计消费额度' : 'Total spend') : copy.cards.totalPoints, value: money(summary.totalPoints), color: 'var(--otv-accent)' },
    { key: 'count', label: copy.cards.count, value: String(num(summary.totalCount)) },
    { key: 'chat', label: copy.cards.chat, value: money(summary.chatPoints) },
    { key: 'image', label: copy.cards.image, value: money(summary.imagePoints) },
    { key: 'video', label: copy.cards.video, value: money(summary.videoPoints) },
    { key: 'audio', label: copy.cards.audio, value: money(summary.audioPoints) },
    { key: 'oss', label: copy.cards.oss, value: money(summary.totalOssPoints) },
    { key: 'onlineRecharge', label: copy.cards.onlineRecharge, value: money(summary.onlineRecharge ?? summary.totalRecharge), color: 'var(--otv-success)' },
    { key: 'cardRecharge', label: copy.cards.cardRecharge, value: money(summary.cardRecharge), color: 'var(--otv-success)' },
    { key: 'online', label: copy.cards.online, value: money(num(summary.onlineRecharge ?? summary.totalRecharge) - num(summary.cardRecharge)), color: 'var(--otv-success)' },
    { key: 'gift', label: copy.cards.gift, value: money(summary.giftPoints), color: 'var(--otv-gold)' },
    { key: 'admin', label: copy.cards.adminAdjust, value: money(summary.adminAdjust), color: 'var(--otv-gold)' },
  ] : [];

  const kindLabel = (record: UsageConsumptionRecord): string => {
    if (record.modelType === 'recharge' && record.modelName === '增购积分') return copy.types.rebate;
    if (record.modelType === 'admin_adjust') {
      return record.modelName === '管理员扣减' || num(record.points) < 0 ? copy.types.adminDeduct : copy.types.adminRecharge;
    }
    return (copy.types as Record<string, string>)[record.modelType] ?? record.modelType ?? '-';
  };
  const modelShown = (record: UsageConsumptionRecord): string => {
    if (record.modelType === 'recharge' && record.modelName === '增购积分') return record.modelName;
    if (['recharge', 'gift', 'admin_adjust', 'refund'].includes(record.modelType)) return '-';
    return record.modelName || '-';
  };

  if (!accountStatus?.signedIn) {
    return (
      <div className="otv-usage-records-empty" data-testid="usage-records-panel">
        <span>{copy.signIn}</span>
      </div>
    );
  }

  return (
    <div className="otv-usage-records" data-testid="usage-records-panel">
      <div className="otv-section-head">
        <h2 className="otv-section-title">{isUsd ? (isZh ? 'OpenDesign 消费记录' : 'OpenDesign consumption') : copy.title}</h2>
        <span className="otv-section-meta">
          {isUsd
            ? (isZh
              ? '数据来自当前启用的 OpenDesign 账号。OpenDesign 桌面端凭证只能读取额度汇总，明细账单请在 OpenDesign 网页控制台查看。'
              : 'From the active OpenDesign account. Its desktop credentials can read credit totals only; see the OpenDesign web console for per-request records.')
            : copy.hint}
        </span>
      </div>

      {summary && (
        <div className="otv-usage-records-balances">
          <div className="otv-usage-records-balance otv-usage-records-balance--paid">
            <span>{isUsd ? (isZh ? '可用额度' : 'Available credits') : copy.balancePaid}</span>
            <strong data-testid="usage-records-balance-paid">{money(summary.balance)}</strong>
          </div>
          <div className="otv-usage-records-balance">
            <span>{isUsd ? (isZh ? '充值额度' : 'Recharge credits') : copy.balanceBonus}</span>
            <strong data-testid="usage-records-balance-bonus">{money(summary.bonusBalance)}</strong>
          </div>
          <div className="otv-usage-records-balance">
            <span>{isUsd ? (isZh ? '今日消费' : 'Today spend') : copy.balanceOss}</span>
            <strong>{isUsd ? money(summary.todayPoints) : money(summary.ossBalance)}</strong>
          </div>
        </div>
      )}

      {cards.length > 0 && (
        <div className="otv-usage-records-cards" data-testid="usage-records-summary">
          {cards.map((card) => (
            <div key={card.key} className="otv-usage-records-card" data-testid={`usage-records-card-${card.key}`}>
              <div className="otv-usage-records-card-value" style={card.color ? { color: card.color } : undefined}>{card.value}</div>
              <div className="otv-usage-records-card-label">{card.label}</div>
            </div>
          ))}
        </div>
      )}

      <div className="otv-usage-records-filter">
        <div className="otv-usage-records-filter-row">
          <label className="otv-usage-records-field">
            <span>{copy.filters.type}</span>
            <select
              value={modelType}
              data-testid="usage-records-type"
              onChange={(e) => { setModelType(e.target.value as TypeFilter); setPage(1); }}
            >
              <option value="">{copy.filters.all}</option>
              {TYPES.map((type) => <option key={type} value={type}>{(copy.types as Record<string, string>)[type] ?? type}</option>)}
            </select>
          </label>
          <label className="otv-usage-records-field">
            <span>{copy.filters.from}</span>
            <input type="date" value={dateFrom} data-testid="usage-records-from" onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
          </label>
          <label className="otv-usage-records-field">
            <span>{copy.filters.to}</span>
            <input type="date" value={dateTo} data-testid="usage-records-to" onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />
          </label>
          <div className="otv-usage-records-period">
            <span>{isUsd ? (isZh ? '所选范围消费额度' : 'Spend in range') : copy.periodTotal}</span>
            <strong data-testid="usage-records-period-total">{money(periodTotal)}</strong>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            data-testid="usage-records-refresh"
            icon={loading ? undefined : <RiRefreshLine size={13} aria-hidden="true" />}
            onClick={() => setTick((n) => n + 1)}
          >
            <span>{copy.refresh}</span>
          </Button>
        </div>
        <div className="otv-usage-records-trend-head">
          <span>{copy.trend}</span>
        </div>
        <TrendChart series={data?.series ?? []} empty={copy.trendEmpty} />
      </div>

      {error && (
        <div role="alert" className="otv-usage-records-error">
          <span>{copy.failed.replace('{error}', error)}</span>
          <Button type="button" variant="secondary" size="xs" onClick={() => setTick((n) => n + 1)}>{copy.retry}</Button>
        </div>
      )}

      {loading && records.length === 0 && !error ? (
        <div className="otv-usage-records-loading">
          <RiLoader4Line size={18} className="otv-usage-spin" aria-hidden="true" />
          <span>{copy.loading}</span>
        </div>
      ) : records.length === 0 && !error ? (
        <div className="otv-usage-records-empty" data-testid="usage-records-aggregate">
          {aggregatedOnly
            ? (isZh
              ? `OpenDesign 账号累计消费 ${money(summary?.totalPoints)}，累计充值 ${money(summary?.totalRecharge)}，共 ${num(summary?.totalCount)} 笔。逐笔明细请在 OpenDesign 网页控制台查看。`
              : `OpenDesign account total spend ${money(summary?.totalPoints)}, recharged ${money(summary?.totalRecharge)}, ${num(summary?.totalCount)} requests. Per-request records are available in the OpenDesign web console.`)
            : copy.empty}
        </div>
      ) : records.length > 0 ? (
        <>
          <div className="otv-usage-records-table-wrap">
            <table className="otv-usage-records-table" data-testid="usage-records-table">
              <thead>
                <tr>
                  <th>{copy.table.time}</th>
                  <th>{copy.table.task}</th>
                  <th className="otv-usage-records-center">{copy.table.type}</th>
                  <th className="otv-usage-records-right">{copy.table.deltaBalance}</th>
                  <th className="otv-usage-records-right">{copy.table.deltaBonus}</th>
                  <th className="otv-usage-records-right">{copy.table.oss}</th>
                  <th className="otv-usage-records-center">{copy.table.link}</th>
                </tr>
              </thead>
              <tbody>
                {summary && (
                  <tr className="otv-usage-records-summary-row" data-testid="usage-records-summary-row">
                    <td colSpan={3}>{copy.table.summary}</td>
                    <td className="otv-usage-records-right">
                      <div className="otv-usage-records-change" style={{ color: deltaColor(summary.totalDeltaBalance) }}>{change(summary.totalDeltaBalance)}</div>
                      <div className="otv-usage-records-bal">{balance(summary.balance)}</div>
                    </td>
                    <td className="otv-usage-records-right">
                      <div className="otv-usage-records-change" style={{ color: deltaColor(summary.totalDeltaBonus) }}>{change(summary.totalDeltaBonus)}</div>
                      <div className="otv-usage-records-bal">{balance(summary.bonusBalance)}</div>
                    </td>
                    <td className="otv-usage-records-right">
                      {num(summary.totalOssPoints) !== 0 ? `-${num(summary.totalOssPoints).toFixed(4)}` : '-'}
                    </td>
                    <td />
                  </tr>
                )}
                {records.map((record) => {
                  const link = record.storageUrl || record.videoUrl || null;
                  const key = String(record.id);
                  return (
                    <tr key={record.id} data-testid={`usage-record-${record.id}`}>
                      <td className="otv-usage-records-time">{compactTime(record.createdAt, locale)}</td>
                      <td>
                        <div className="otv-usage-records-model" title={modelShown(record)}>{modelShown(record)}</div>
                        {record.taskId ? (
                          <button
                            type="button"
                            className="otv-usage-records-copy"
                            title={copy.copyTask}
                            onClick={() => copyText(record.taskId!, `${key}-task`)}
                          >
                            {copied === `${key}-task` ? <RiCheckLine size={10} aria-hidden="true" /> : <RiFileCopyLine size={10} aria-hidden="true" />}
                            <span>{record.taskId.length > 26 ? `${record.taskId.slice(0, 26)}…` : record.taskId}</span>
                          </button>
                        ) : null}
                      </td>
                      <td className="otv-usage-records-center">
                        <span className="otv-usage-records-kind" style={kindTone(record.modelType)}>{kindLabel(record)}</span>
                      </td>
                      <td className="otv-usage-records-right">
                        <div className="otv-usage-records-change" style={{ color: deltaColor(record.deltaBalance) }}>{change(record.deltaBalance)}</div>
                        <div className="otv-usage-records-bal">{balance(record.balance)}</div>
                      </td>
                      <td className="otv-usage-records-right">
                        <div className="otv-usage-records-change" style={{ color: deltaColor(record.deltaBonus) }}>{change(record.deltaBonus)}</div>
                        <div className="otv-usage-records-bal">{balance(record.bonusBalance)}</div>
                      </td>
                      <td className="otv-usage-records-right" style={{ color: num(record.ossPoints) !== 0 ? 'var(--otv-danger)' : 'var(--otv-text-3)' }}>
                        {num(record.ossPoints) !== 0 ? num(record.ossPoints).toFixed(4) : '-'}
                      </td>
                      <td className="otv-usage-records-center">
                        {link ? (
                          <button
                            type="button"
                            className="otv-usage-records-link"
                            title={link}
                            onClick={() => copyText(link, `${key}-link`)}
                          >
                            {copied === `${key}-link` ? <RiCheckLine size={11} aria-hidden="true" /> : <RiLink size={11} aria-hidden="true" />}
                            <span>{copied === `${key}-link` ? copy.copied : copy.copyLink}</span>
                          </button>
                        ) : <span className="otv-usage-records-muted">-</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="otv-usage-records-pager">
            <span>{copy.total.replace('{count}', String(pagination.total))}</span>
            <div>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={loading || pagination.page <= 1}
                data-testid="usage-records-prev"
                onClick={() => setPage(Math.max(1, pagination.page - 1))}
              >
                <RiArrowLeftSLine size={13} aria-hidden="true" />
                <span>{copy.prev}</span>
              </Button>
              <span className="otv-usage-records-page">{copy.page.replace('{page}', String(pagination.page || 1)).replace('{pages}', String(pagination.totalPages || 1))}</span>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={loading || pagination.page >= pagination.totalPages}
                data-testid="usage-records-next"
                onClick={() => setPage(Math.min(pagination.totalPages, pagination.page + 1))}
              >
                <span>{copy.next}</span>
                <RiArrowRightSLine size={13} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
