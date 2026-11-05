import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ReactNode } from 'react';

// Categorical slots in fixed order; hues follow the entity and never cycle.
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];
const axis = { stroke: 'var(--axis)', tick: { fill: 'var(--muted)', fontSize: 11 }, tickLine: false as const };
const grid = <CartesianGrid vertical={false} stroke="var(--grid)" />;

function ChartTip({ active, payload, label, fmt }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      {label != null && <div className="chart-tip-title">{label}</div>}
      {payload.filter((p: any) => p.value != null).map((p: any) => (
        <div key={p.dataKey} className="chart-tip-row">
          <i style={{ background: p.color || p.payload?.fill }} /><span>{p.name}</span><b>{fmt ? fmt(p.value, p) : p.value?.toLocaleString?.('ko-KR', { maximumFractionDigits: 2 })}</b>
        </div>
      ))}
    </div>
  );
}
const legend = <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'var(--text-2)' }} />;

export interface SeriesDef { key: string; name: string; color?: string }
export function BarsChart({ data, x, series, height = 240, fmt, yFmt, stacked, layout = 'horizontal', colorBy, refLine }: { data: any[]; x: string; series: SeriesDef[]; height?: number; fmt?: (v: number) => string; yFmt?: (v: number) => string; stacked?: boolean; layout?: 'horizontal' | 'vertical'; colorBy?: (row: any, i: number) => string; refLine?: { y: number; label: string } }) {
  const horizontal = layout === 'vertical';
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout={layout} barGap={2} margin={{ top: 8, right: 16, bottom: 0, left: horizontal ? 4 : 0 }}>
        {horizontal ? <CartesianGrid horizontal={false} stroke="var(--grid)" /> : grid}
        {horizontal ? <><XAxis type="number" {...axis} tickFormatter={yFmt} /><YAxis type="category" dataKey={x} width={110} {...axis} axisLine={false} /></> : <><XAxis dataKey={x} {...axis} /><YAxis {...axis} axisLine={false} width={56} tickFormatter={yFmt} /></>}
        <Tooltip cursor={{ fill: 'var(--hover)' }} content={<ChartTip fmt={fmt} />} />
        {series.length > 1 && legend}
        {refLine && <ReferenceLine y={refLine.y} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: refLine.label, fill: 'var(--muted)', fontSize: 11, position: 'insideTopRight' }} />}
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color ?? SERIES[i]} stackId={stacked ? 'a' : undefined} radius={stacked && i < series.length - 1 ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={30} stroke="var(--surface)" strokeWidth={stacked ? 2 : 0} isAnimationActive={false}>
            {colorBy && data.map((row, j) => <Cell key={j} fill={colorBy(row, j)} />)}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
export function LinesChart({ data, x, series, height = 240, fmt, yFmt, domain, refs, dots }: { data: any[]; x: string; series: SeriesDef[]; height?: number; fmt?: (v: number) => string; yFmt?: (v: number) => string; domain?: any; refs?: { y: number; label: string; color?: string }[]; dots?: (props: any) => any }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
        {grid}
        <XAxis dataKey={x} {...axis} minTickGap={28} />
        <YAxis {...axis} axisLine={false} width={56} domain={domain ?? ['auto', 'auto']} tickFormatter={yFmt} />
        <Tooltip content={<ChartTip fmt={fmt} />} />
        {series.length > 1 && legend}
        {refs?.map((r) => <ReferenceLine key={r.label} y={r.y} stroke={r.color ?? 'var(--muted)'} strokeDasharray="4 4" label={{ value: r.label, fill: r.color ?? 'var(--muted)', fontSize: 11, position: 'insideTopRight' }} />)}
        {series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color ?? SERIES[i]} strokeWidth={2} dot={dots ?? false} activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />)}
      </LineChart>
    </ResponsiveContainer>
  );
}
export function AreaTrend({ data, x, y, name, height = 200, fmt, yFmt, color = 'var(--s1)' }: { data: any[]; x: string; y: string; name: string; height?: number; fmt?: (v: number) => string; yFmt?: (v: number) => string; color?: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
        {grid}
        <XAxis dataKey={x} {...axis} minTickGap={28} />
        <YAxis {...axis} axisLine={false} width={48} tickFormatter={yFmt} />
        <Tooltip content={<ChartTip fmt={fmt} />} />
        <Area type="monotone" dataKey={y} name={name} stroke={color} strokeWidth={2} fill={color} fillOpacity={0.12} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
export function RadarView({ data, height = 300 }: { data: { label: string; score: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <RadarChart data={data} outerRadius="72%">
        <PolarGrid stroke="var(--grid)" />
        <PolarAngleAxis dataKey="label" tick={{ fill: 'var(--text-2)', fontSize: 12 }} />
        <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
        <Radar dataKey="score" name="점수" stroke="var(--s1)" fill="var(--s1)" fillOpacity={0.18} strokeWidth={2} isAnimationActive={false} />
        <Tooltip content={<ChartTip />} />
      </RadarChart>
    </ResponsiveContainer>
  );
}
export function Meter({ value, label, right, tone }: { value: number; label?: ReactNode; right?: ReactNode; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div className="meter">
      {(label || right) && <div className="meter-head"><span>{label}</span><span className="num">{right}</span></div>}
      <div className="meter-track"><div className={`meter-fill ${tone ?? ''}`} style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }} /></div>
    </div>
  );
}
