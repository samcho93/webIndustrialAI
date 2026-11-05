import { useMemo, useState } from 'react';
import { ClipboardCheck, Pause, Play, Plus, Truck, Wrench } from 'lucide-react';
import { all, get, run, tx, useComputed, useQuery } from '../db/engine';
import { defectPareto, maintStats, oeeByEquipment, oeeTrend, spcAnalysis } from '../domain/analytics';
import { addInspection, createWorkOrder, dateAdd, dayDiff, logMaintenance, markDelivered, onHand, reportProduction, requiredMaterials, setEquipmentStatus, setWorkOrderStatus, shipSalesOrder, today } from '../domain/ops';
import { Badge, DataTable, Empty, Field, Help, Kpi, Modal, Panel, StatusBadge, Tabs, Tip, attempt, num, pct, statusLabel, toast, won } from '../ui/kit';
import { AreaTrend, BarsChart, LinesChart, Meter } from '../ui/charts';
import { EquipmentSelect, ItemSelect, ToolShell } from './shell';

// ---------- 작업지시 ----------
const COLUMNS = [{ key: 'PLANNED', label: '계획' }, { key: 'RUNNING', label: '진행 중' }, { key: 'HOLD', label: '보류' }, { key: 'DONE', label: '최근 완료' }];
export function WorkOrdersTool() {
  const [creating, setCreating] = useState(false);
  const [reporting, setReporting] = useState<any>(null);
  const rows = useQuery<any>(`SELECT w.*, i.name AS item, i.code AS item_code, i.unit, e.name AS equipment FROM work_orders w JOIN items i ON i.id=w.item_id LEFT JOIN equipment e ON e.id=w.equipment_id
    WHERE w.status<>'DONE' OR w.id IN (SELECT id FROM work_orders WHERE status='DONE' ORDER BY id DESC LIMIT 12) ORDER BY w.planned_start, w.id`);
  const norm = (s: string) => (s === 'RELEASED' ? 'PLANNED' : s);
  return (
    <ToolShell id="workorders" actions={<button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} />새 작업지시</button>}>
      <div className="kanban">
        {COLUMNS.map((c) => {
          const list = rows.filter((r) => norm(r.status) === c.key);
          return (
            <section className="kan-col" key={c.key}>
              <header><span>{c.label}</span><b>{list.length}</b></header>
              <div className="kan-list">
                {list.map((w) => {
                  const late = w.status !== 'DONE' && w.planned_end < today();
                  return (
                    <article className={late ? 'wo-card late' : 'wo-card'} key={w.id}>
                      <div className="wo-top"><b>{w.wo_no}</b>{late && <Badge tone="bad">지연</Badge>}</div>
                      <div className="wo-item">{w.item}</div>
                      <div className="wo-meta">{w.equipment ?? '설비 미지정'} · {w.planned_end?.slice(5)} 완료 예정</div>
                      <Meter value={w.good_qty / w.qty} right={`${num(w.good_qty)} / ${num(w.qty)} ${w.unit}`} />
                      {w.status !== 'DONE' && (
                        <div className="wo-actions">
                          <button className="btn primary sm" onClick={() => setReporting(w)}><ClipboardCheck size={13} />실적</button>
                          {w.status === 'HOLD'
                            ? <button className="btn ghost sm" onClick={() => setWorkOrderStatus(w.id, 'RUNNING')}><Play size={13} />재개</button>
                            : <Tip text="작업을 멈춰도 계획과 자재 소요에는 남습니다"><button className="btn ghost sm" onClick={() => setWorkOrderStatus(w.id, 'HOLD')}><Pause size={13} />보류</button></Tip>}
                        </div>
                      )}
                    </article>
                  );
                })}
                {!list.length && <p className="muted small center">없음</p>}
              </div>
            </section>
          );
        })}
      </div>
      {creating && <NewWO onClose={() => setCreating(false)} />}
      {reporting && <ReportModal wo={reporting} onClose={() => setReporting(null)} />}
    </ToolShell>
  );
}
function MaterialCheck({ itemId, qty }: { itemId: number; qty: number }) {
  if (!itemId || !qty) return null;
  const needs = requiredMaterials(itemId, qty);
  if (!needs.length) return <div className="callout warn">BOM이 없는 품목입니다. 데이터 관리에서 BOM을 등록하면 자재가 차감됩니다.</div>;
  const short = needs.filter((n) => n.short > 0);
  return (
    <div className={short.length ? 'callout warn' : 'callout good'}>
      <b>{short.length ? `자재 ${short.length}종 부족` : '자재 충족'}</b>
      <ul className="mini-list">{needs.map((n) => <li key={n.item_id}><span>{n.name}</span><span className="num">{num(n.need, 2)} / 현재고 {num(n.on_hand, 2)} {n.unit}{n.short > 0 && <b className="neg"> (부족 {num(n.short, 2)})</b>}</span></li>)}</ul>
    </div>
  );
}
function NewWO({ onClose }: { onClose: () => void }) {
  const [item, setItem] = useState<number | ''>('');
  const [qty, setQty] = useState<number | ''>('');
  const [eq, setEq] = useState<number | ''>('');
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState(dateAdd(today(), 3));
  const save = () => {
    if (!item || !qty) return toast('품목과 수량을 입력해 주세요', 'err');
    const r = attempt(() => createWorkOrder({ item_id: item, qty: Number(qty), equipment_id: eq || null, start, end }));
    if (r) { toast(`${r.no} 작업지시를 만들었습니다`); onClose(); }
  };
  return (
    <Modal title="새 작업지시" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>지시 생성</button></>}>
      <div className="form-grid">
        <Field label="품목"><ItemSelect types={['FG', 'WIP']} value={item} onChange={setItem} /></Field>
        <Field label="수량"><input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
        <Field label="설비"><EquipmentSelect value={eq} onChange={setEq} /></Field>
        <div />
        <Field label="시작일"><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="완료 예정일"><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      <MaterialCheck itemId={Number(item)} qty={Number(qty)} />
    </Modal>
  );
}
function ReportModal({ wo, onClose }: { wo: any; onClose: () => void }) {
  const remain = Math.max(0, wo.qty - wo.good_qty);
  const [good, setGood] = useState<number | ''>(remain);
  const [scrap, setScrap] = useState<number | ''>(0);
  const [runMin, setRun] = useState<number | ''>(420);
  const [down, setDown] = useState<number | ''>(0);
  const [shift, setShift] = useState('주간');
  const [defect, setDefect] = useState('');
  const defects = useMemo(() => {
    try { return (JSON.parse(get<any>("SELECT value FROM company_meta WHERE key='profile'")?.value ?? '{}').defects ?? []) as string[]; } catch { return []; }
  }, []);
  const save = () => {
    const r = attempt(() => reportProduction({ wo_id: wo.id, good_qty: Number(good) || 0, scrap_qty: Number(scrap) || 0, run_min: Number(runMin) || 0, down_min: Number(down) || 0, shift, defect_code: Number(scrap) > 0 ? defect || '기타' : null }));
    if (r) { toast(r.done ? `${wo.wo_no} 완료. 제품 재고에 반영했습니다.` : '실적을 등록했습니다. 자재 차감과 제품 입고가 반영되었습니다.'); onClose(); }
  };
  return (
    <Modal title={`${wo.wo_no} 생산 실적`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>실적 등록</button></>}>
      <p className="muted small">{wo.item} · 잔량 {num(remain)} {wo.unit}</p>
      <div className="form-grid">
        <Field label="양품 수량"><input type="number" min={0} value={good} onChange={(e) => setGood(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
        <Field label="불량 수량"><input type="number" min={0} value={scrap} onChange={(e) => setScrap(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
        <Field label="가동 시간(분)" help="실제 설비가 돌아간 시간. OEE 계산에 쓰입니다"><input type="number" min={0} value={runMin} onChange={(e) => setRun(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
        <Field label="비가동 시간(분)" help="고장, 대기, 셋업으로 멈춘 시간"><input type="number" min={0} value={down} onChange={(e) => setDown(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
        <Field label="근무조"><select value={shift} onChange={(e) => setShift(e.target.value)}><option>주간</option><option>야간</option></select></Field>
        {Number(scrap) > 0 && <Field label="불량 유형"><select value={defect} onChange={(e) => setDefect(e.target.value)}><option value="">선택</option>{defects.map((d) => <option key={d}>{d}</option>)}<option>기타</option></select></Field>}
      </div>
      <MaterialCheck itemId={wo.item_id} qty={(Number(good) || 0) + (Number(scrap) || 0)} />
    </Modal>
  );
}

// ---------- 간트 ----------
export function ScheduleTool() {
  const [days, setDays] = useState(21);
  const [edit, setEdit] = useState<any>(null);
  const start = dateAdd(today(), -5);
  const end = dateAdd(start, days);
  const eq = useQuery<any>('SELECT id, code, name FROM equipment ORDER BY code');
  const wos = useQuery<any>(`SELECT w.*, i.name AS item FROM work_orders w JOIN items i ON i.id=w.item_id WHERE w.planned_start<=? AND (w.status<>'DONE' OR w.planned_end>=?) ORDER BY w.planned_start, w.id`, [end, start]);
  const dates = Array.from({ length: days }, (_, i) => dateAdd(start, i));
  const rowsFor = (eqId: number | null) => {
    const bars = wos.filter((w) => w.equipment_id === eqId);
    const lanes: any[][] = [];
    bars.forEach((b) => {
      const lane = lanes.find((l) => l.at(-1).planned_end < b.planned_start);
      if (lane) lane.push(b); else lanes.push([b]);
    });
    return lanes;
  };
  const overlaps = eq.filter((e) => rowsFor(e.id).length > 1 && wos.filter((w) => w.equipment_id === e.id && w.status !== 'DONE').length > 1).length;
  const lateCount = wos.filter((w) => w.status !== 'DONE' && w.planned_end < today()).length;
  const pos = (d: string) => Math.max(0, Math.min(days, dayDiff(d, start)));
  return (
    <ToolShell id="schedule">
      <div className="kpi-row">
        <Kpi label="표시 중인 작업" value={`${wos.length}건`} />
        <Kpi label="계획 대비 지연" value={`${lateCount}건`} help="완료 예정일이 지났는데 끝나지 않은 작업입니다" />
        <Kpi label="일정 겹침 설비" value={`${overlaps}대`} help="같은 기간에 작업이 2건 이상 잡힌 설비입니다" />
      </div>
      <Panel title="설비별 일정" help="막대를 누르면 일정과 설비를 수정할 수 있습니다" actions={<select aria-label="표시 기간" value={days} onChange={(e) => setDays(+e.target.value)}><option value={14}>2주</option><option value={21}>3주</option><option value={35}>5주</option></select>}>
        <div className="gantt" style={{ '--days': days } as any}>
          <div className="gantt-head"><div className="gantt-label" />
            <div className="gantt-track">{dates.map((d) => <div key={d} className={d === today() ? 'gantt-day today' : 'gantt-day'}>{d.endsWith('-01') || dates[0] === d ? d.slice(5).replace('-', '/') : d.slice(8)}</div>)}</div>
          </div>
          {eq.map((e) => {
            const lanes = rowsFor(e.id);
            return (
              <div className="gantt-row" key={e.id}>
                <div className="gantt-label"><b>{e.code}</b><span>{e.name}</span></div>
                <div className="gantt-track lanes" style={{ height: Math.max(1, lanes.length) * 30 + 6 }}>
                  <div className="gantt-today" style={{ left: `${(pos(today()) / days) * 100}%` }} />
                  {lanes.flatMap((lane, li) => lane.map((b) => {
                    const a = pos(b.planned_start), z = Math.max(a + 1, pos(dateAdd(b.planned_end, 1)));
                    const late = b.status !== 'DONE' && b.planned_end < today();
                    return (
                      <Tip key={b.id} text={<><b>{b.wo_no}</b> {b.item}<br />{b.planned_start} ~ {b.planned_end} · {statusLabel(b.status)} · {num(b.good_qty)} / {num(b.qty)}</>}>
                        <button className={`gantt-bar ${late ? 'late' : b.status === 'DONE' ? 'done' : b.status === 'HOLD' ? 'hold' : ''}`} style={{ left: `${(a / days) * 100}%`, width: `${((z - a) / days) * 100}%`, top: li * 30 + 3 }} onClick={() => setEdit(b)}>{b.item}</button>
                      </Tip>
                    );
                  }))}
                </div>
              </div>
            );
          })}
          {!eq.length && <Empty title="설비가 없습니다" />}
        </div>
        <div className="legend-row"><span><i className="sw plan" />계획·진행</span><span><i className="sw done" />완료</span><span><i className="sw hold" />보류</span><span><i className="sw late" />지연</span></div>
      </Panel>
      {edit && <EditSchedule wo={edit} onClose={() => setEdit(null)} />}
    </ToolShell>
  );
}
function EditSchedule({ wo, onClose }: { wo: any; onClose: () => void }) {
  const [start, setStart] = useState(wo.planned_start);
  const [end, setEnd] = useState(wo.planned_end);
  const [eq, setEq] = useState<number | ''>(wo.equipment_id ?? '');
  const save = () => {
    if (end < start) return toast('완료 예정일이 시작일보다 빠릅니다', 'err');
    attempt(() => tx(() => run('UPDATE work_orders SET planned_start=?, planned_end=?, equipment_id=? WHERE id=?', [start, end, eq || null, wo.id])), '일정을 수정했습니다');
    onClose();
  };
  return (
    <Modal title={`${wo.wo_no} 일정 수정`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>저장</button></>}>
      <p className="muted small">{wo.item} · {num(wo.good_qty)} / {num(wo.qty)}</p>
      <Field label="설비"><EquipmentSelect value={eq} onChange={setEq} /></Field>
      <div className="form-grid"><Field label="시작일"><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field><Field label="완료 예정일"><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field></div>
    </Modal>
  );
}

// ---------- OEE ----------
export function OeeTool() {
  const [days, setDays] = useState(30);
  const rows = useComputed(() => oeeByEquipment(days), [days]);
  const trend = useComputed(() => oeeTrend(days).map((t) => ({ date: t.date.slice(5), OEE: +(t.oee * 100).toFixed(1) })), [days]);
  const active = rows.filter((r) => r.run + r.down > 0);
  const avg = (f: (r: any) => number) => (active.length ? active.reduce((s, r) => s + f(r), 0) / active.length : null);
  const worst = active.length ? [...active].sort((a, b) => a.oee - b.oee)[0] : null;
  const loss = worst && [{ k: '시간 손실(가용성)', v: worst.availability, tool: '설비 보전' }, { k: '속도 손실(성능)', v: worst.performance, tool: '공정 조건' }, { k: '불량 손실(품질)', v: worst.quality, tool: '품질 검사' }].sort((a, b) => a.v - b.v)[0];
  const tone = (v: number) => (v >= 0.85 ? 'good' : v >= 0.6 ? 'warn' : 'bad') as any;
  return (
    <ToolShell id="oee" actions={<select aria-label="기간" value={days} onChange={(e) => setDays(+e.target.value)}><option value={7}>최근 7일</option><option value={30}>최근 30일</option><option value={90}>최근 90일</option></select>}>
      <div className="kpi-row">
        <Kpi label="평균 OEE" value={pct(avg((r) => r.oee))} help="가용성 × 성능 × 품질. 세계적 수준은 85%입니다" />
        <Kpi label="가용성" value={pct(avg((r) => r.availability))} help="계획 시간 중 실제 가동 시간의 비율" />
        <Kpi label="성능" value={pct(avg((r) => r.performance))} help="가동 시간 동안 표준 속도 대비 생산한 비율" />
        <Kpi label="품질" value={pct(avg((r) => r.quality))} help="전체 생산 중 양품의 비율" />
      </div>
      {worst && loss && <div className="callout info"><b>{worst.name}</b>의 OEE가 {pct(worst.oee)}로 가장 낮고, 가장 큰 손실은 <b>{loss.k}</b> {pct(loss.v)}입니다. {loss.tool}부터 확인하세요.</div>}
      <div className="grid-2">
        <Panel title="일별 OEE 추이"><AreaTrend data={trend} x="date" y="OEE" name="OEE" fmt={(v) => `${v}%`} yFmt={(v) => `${v}%`} height={260} /></Panel>
        <Panel title="설비별 OEE" help="각 막대는 세 요소를 곱한 값입니다">
          {active.length ? <div className="stack-list">{active.map((r) => (
            <div key={r.id}><Meter value={r.oee} label={r.name} right={pct(r.oee)} tone={tone(r.oee)} /><div className="sub-metrics"><span>가용성 {pct(r.availability, 0)}</span><span>성능 {pct(r.performance, 0)}</span><span>품질 {pct(r.quality, 0)}</span></div></div>
          ))}</div> : <Empty title="실적이 없습니다">작업지시에 실적을 등록하면 계산됩니다.</Empty>}
        </Panel>
      </div>
    </ToolShell>
  );
}

// ---------- 품질 ----------
export function InspectionTool() {
  const [creating, setCreating] = useState(false);
  const [type, setType] = useState('ALL');
  const rows = useQuery<any>(`SELECT ins.*, i.name AS item FROM inspections ins LEFT JOIN items i ON i.id=ins.item_id ORDER BY ins.date DESC, ins.id DESC LIMIT 500`);
  const pareto = useComputed(() => defectPareto());
  const list = type === 'ALL' ? rows : rows.filter((r) => r.type === type);
  const rate = (t: string) => { const x = rows.filter((r) => r.type === t); return x.length ? x.filter((r) => r.result === 'PASS').length / x.length : null; };
  return (
    <ToolShell id="inspection" actions={<button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} />검사 등록</button>}>
      <div className="kpi-row">
        <Kpi label="수입검사 합격률" value={pct(rate('IQC'))} help="IQC: 입고 자재 검사" />
        <Kpi label="공정검사 합격률" value={pct(rate('PQC'))} help="PQC: 생산 중 검사" />
        <Kpi label="출하검사 합격률" value={pct(rate('OQC'))} help="OQC: 출하 전 검사" />
      </div>
      <div className="grid-2">
        <Panel title="불량 파레토 (최근 60일)" help="많은 순으로 정렬했습니다. 상위 항목을 먼저 해결하면 효과가 큽니다">
          {pareto.length ? <BarsChart layout="vertical" height={Math.max(180, pareto.length * 42)} data={pareto} x="code" series={[{ key: 'qty', name: '불량 수량' }]} fmt={(v) => num(v)} /> : <Empty title="불량 기록이 없습니다" />}
        </Panel>
        <Panel flush title="누적 비중">
          <DataTable pageSize={8} rows={pareto} rowKey={(r) => r.code} cols={[{ key: 'code', label: '불량 유형' }, { key: 'qty', label: '수량', num: true, render: (r) => num(r.qty) }, { key: 'cum', label: '누적', num: true, render: (r) => pct(r.cum, 0) }]} />
        </Panel>
      </div>
      <Panel flush title="검사 이력" actions={<Tabs value={type} onChange={setType} items={[{ key: 'ALL', label: '전체' }, { key: 'IQC', label: '수입' }, { key: 'PQC', label: '공정' }, { key: 'OQC', label: '출하' }]} />}>
        <DataTable search csvName="검사이력" rowKey={(r) => r.id} rows={list} cols={[{ key: 'date', label: '일자' }, { key: 'type', label: '유형' }, { key: 'item', label: '품목' }, { key: 'sample_qty', label: '샘플', num: true }, { key: 'defect_qty', label: '불량', num: true }, { key: 'defect_code', label: '불량 유형' }, { key: 'result', label: '판정', render: (r) => <StatusBadge value={r.result} /> }]} />
      </Panel>
      {creating && <NewInspection onClose={() => setCreating(false)} />}
    </ToolShell>
  );
}
function NewInspection({ onClose }: { onClose: () => void }) {
  const [type, setType] = useState<'IQC' | 'PQC' | 'OQC'>('PQC');
  const [item, setItem] = useState<number | ''>('');
  const [sample, setSample] = useState(30);
  const [defect, setDefect] = useState(0);
  const [code, setCode] = useState('');
  const save = () => {
    if (!item) return toast('품목을 선택해 주세요', 'err');
    if (attempt(() => addInspection({ type, item_id: item, sample_qty: sample, defect_qty: defect, defect_code: defect ? code || '기타' : null }) != null)) { toast('검사를 등록했습니다'); onClose(); }
  };
  return (
    <Modal title="검사 등록" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>등록</button></>}>
      <div className="form-grid">
        <Field label="유형"><select value={type} onChange={(e) => setType(e.target.value as any)}><option value="IQC">수입검사 (IQC)</option><option value="PQC">공정검사 (PQC)</option><option value="OQC">출하검사 (OQC)</option></select></Field>
        <Field label="품목"><ItemSelect value={item} onChange={setItem} /></Field>
        <Field label="샘플 수량"><input type="number" min={1} value={sample} onChange={(e) => setSample(+e.target.value)} /></Field>
        <Field label="불량 수량"><input type="number" min={0} value={defect} onChange={(e) => setDefect(+e.target.value)} /></Field>
        {defect > 0 && <Field label="불량 유형"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="예: 치수 불량" /></Field>}
      </div>
    </Modal>
  );
}

// ---------- SPC ----------
export function SpcTool() {
  const sets = useQuery<any>('SELECT DISTINCT s.item_id, s.char_name, i.name FROM spc_samples s JOIN items i ON i.id=s.item_id');
  const [idx, setIdx] = useState(0);
  const [adding, setAdding] = useState(false);
  const set = sets[idx] ?? sets[0];
  const a = useComputed(() => (set ? spcAnalysis(set.item_id, set.char_name) : null), [set?.item_id, set?.char_name]);
  if (!set || !a) return <ToolShell id="spc"><Empty title="측정 데이터가 없습니다">데이터 관리 &gt; SPC 측정값에서 CSV로 올리거나 행을 추가하세요.</Empty></ToolShell>;
  const data = a.points.map((p) => ({ label: p.date.slice(5), 평균: +p.mean.toFixed(4), 범위: +p.range.toFixed(4), ooc: p.ooc, trend: p.trend }));
  const dot = (props: any) => {
    const { cx, cy, payload, index } = props;
    if (payload.ooc) return <circle key={index} cx={cx} cy={cy} r={5} fill="var(--critical)" stroke="var(--surface)" strokeWidth={2} />;
    if (payload.trend) return <circle key={index} cx={cx} cy={cy} r={4} fill="var(--warning)" stroke="var(--surface)" strokeWidth={2} />;
    return <circle key={index} cx={cx} cy={cy} r={2} fill="var(--s1)" />;
  };
  const verdict = a.cpk == null ? null : a.cpk >= 1.33 ? ['good', '공정 능력이 충분합니다'] : a.cpk >= 1 ? ['warn', '규격은 맞추지만 여유가 적습니다. 산포를 줄이세요'] : ['bad', '불량 발생 위험이 큽니다. 즉시 개선이 필요합니다'];
  return (
    <ToolShell id="spc" actions={
      <><select aria-label="측정 특성" value={idx} onChange={(e) => setIdx(+e.target.value)}>{sets.map((s, i) => <option key={i} value={i}>{s.name} / {s.char_name}</option>)}</select>
        <button className="btn primary" onClick={() => setAdding(true)}><Plus size={15} />측정값 입력</button></>}>
      <div className="kpi-row">
        <Kpi label="Cpk" value={num(a.cpk, 2)} help="규격 대비 공정 능력. 1.33 이상이 일반적 목표입니다" sub={verdict && <Badge tone={verdict[0] as any}>{verdict[1]}</Badge>} />
        <Kpi label="Cp" value={num(a.cp, 2)} help="평균 치우침을 뺀 잠재 능력. Cp와 Cpk 차이가 크면 평균 조정이 필요합니다" />
        <Kpi label="관리 한계 이탈" value={`${a.oocCount}건`} help="관리 상·하한을 벗어난 부분군" />
        <Kpi label="8연속 치우침" value={`${a.trendCount}건`} help="평균의 한쪽에 8점 이상 연속. 공정 평균이 이동했다는 신호입니다" />
      </div>
      {(a.oocCount > 0 || a.trendCount > 0) && <div className="callout warn"><b>이상 신호가 있습니다.</b> 표시된 시점 전후의 자재 로트, 설비 조건, 작업자 변경을 확인하세요.</div>}
      <Panel title={`X-bar 관리도: ${set.char_name}`} help="부분군(5개 측정값)의 평균을 시간순으로 표시합니다. 빨간 점은 관리 한계 이탈, 노란 점은 연속 치우침입니다">
        <LinesChart data={data} x="label" height={300} series={[{ key: '평균', name: '부분군 평균' }]} dots={dot} domain={[Math.min(a.lcl, ...a.points.map((p) => p.mean)) - (a.ucl - a.lcl) * 0.2, Math.max(a.ucl, ...a.points.map((p) => p.mean)) + (a.ucl - a.lcl) * 0.2]}
          yFmt={(v) => v.toFixed(2)} refs={[{ y: a.ucl, label: `UCL ${a.ucl.toFixed(3)}`, color: 'var(--critical)' }, { y: a.xbar, label: `평균 ${a.xbar.toFixed(3)}` }, { y: a.lcl, label: `LCL ${a.lcl.toFixed(3)}`, color: 'var(--critical)' }]} />
      </Panel>
      <Panel title="R 관리도" help="부분군 안의 편차. 커지면 공정 산포가 나빠지고 있다는 뜻입니다">
        <LinesChart data={data} x="label" height={180} series={[{ key: '범위', name: '범위', color: 'var(--s3)' }]} yFmt={(v) => v.toFixed(2)} refs={[{ y: a.uclR, label: `UCL ${a.uclR.toFixed(3)}`, color: 'var(--critical)' }]} />
      </Panel>
      {adding && <AddSpc set={set} usl={a.usl} lsl={a.lsl} onClose={() => setAdding(false)} />}
    </ToolShell>
  );
}
function AddSpc({ set, usl, lsl, onClose }: { set: any; usl: number; lsl: number; onClose: () => void }) {
  const [text, setText] = useState('');
  const values = text.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && text.trim() !== '');
  const save = () => {
    if (values.length < 2) return toast('측정값을 2개 이상 입력해 주세요', 'err');
    attempt(() => tx(() => {
      const sg = (get<any>('SELECT MAX(subgroup) AS m FROM spc_samples')?.m ?? 0) + 1;
      values.forEach((v) => run('INSERT INTO spc_samples(item_id,char_name,date,subgroup,value,usl,lsl) VALUES(?,?,?,?,?,?,?)', [set.item_id, set.char_name, today(), sg, v, usl, lsl]));
    }), '측정값을 추가했습니다');
    onClose();
  };
  return (
    <Modal title={`${set.char_name} 측정값 입력`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>저장</button></>}>
      <Field label="측정값 (부분군 1개)" hint={`규격 ${lsl} ~ ${usl}. 공백이나 쉼표로 구분해 5개 정도 입력합니다.`}><textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="42.01, 41.98, 42.03, 42.00, 41.97" /></Field>
    </Modal>
  );
}

// ---------- 보전 ----------
export function MaintTool() {
  const [creating, setCreating] = useState<null | { eq?: number; type?: 'BM' | 'PM' }>(null);
  const stats = useComputed(() => maintStats());
  const events = useQuery<any>('SELECT m.*, e.name AS equipment FROM maint_events m JOIN equipment e ON e.id=m.equipment_id ORDER BY m.date DESC, m.id DESC LIMIT 300');
  const overdue = stats.filter((s) => s.pm_overdue);
  return (
    <ToolShell id="maint" actions={<button className="btn primary" onClick={() => setCreating({})}><Plus size={15} />보전 등록</button>}>
      <div className="kpi-row">
        <Kpi label="PM 기한 지남" value={`${overdue.length}대`} />
        <Kpi label="90일 고장" value={`${stats.reduce((s, x) => s + x.failures, 0)}건`} />
        <Kpi label="평균 MTBF" value={`${num(avgNon(stats.map((s) => s.mtbf)), 0)}시간`} help="고장 사이 평균 가동 시간. 길수록 좋습니다" />
        <Kpi label="평균 MTTR" value={`${num(avgNon(stats.map((s) => s.mttr)), 1)}시간`} help="고장 1건을 고치는 평균 시간. 짧을수록 좋습니다" />
      </div>
      <Panel flush title="설비 현황">
        <DataTable rowKey={(r) => r.id} rows={stats} rowClass={(r) => (r.pm_overdue ? 'row-alert' : '')} cols={[
          { key: 'code', label: '코드' }, { key: 'name', label: '설비' },
          { key: 'status', label: '상태', render: (r) => (
            <select className="mini" aria-label={`${r.name} 상태`} value={r.status} onChange={(e) => setEquipmentStatus(r.id, e.target.value)}><option value="RUN">가동</option><option value="IDLE">대기</option><option value="DOWN">고장</option><option value="PM">보전 중</option></select>) },
          { key: 'failures', label: '고장', num: true }, { key: 'mtbf', label: 'MTBF(h)', num: true, render: (r) => num(r.mtbf, 0) }, { key: 'mttr', label: 'MTTR(h)', num: true, render: (r) => num(r.mttr, 1) },
          { key: 'last_pm', label: '최근 PM' }, { key: 'next_pm', label: '다음 PM', render: (r) => (r.pm_overdue ? <Badge tone="bad">{r.next_pm} 지남</Badge> : r.next_pm) },
          { key: '_a', label: '', value: () => '', render: (r) => <button className="btn ghost sm" onClick={() => setCreating({ eq: r.id, type: r.pm_overdue ? 'PM' : 'BM' })}><Wrench size={13} />등록</button> },
        ]} />
      </Panel>
      <Panel flush title="보전 이력">
        <DataTable search csvName="보전이력" rowKey={(r) => r.id} rows={events} cols={[{ key: 'date', label: '일자' }, { key: 'equipment', label: '설비' }, { key: 'type', label: '유형', render: (r) => <StatusBadge value={r.type === 'PM' ? 'PM' : 'BM'} /> }, { key: 'minutes', label: '시간(분)', num: true }, { key: 'cause', label: '원인' }, { key: 'action', label: '조치' }, { key: 'cost', label: '비용', num: true, render: (r) => won(r.cost) }]} />
      </Panel>
      {creating && <NewMaint init={creating} onClose={() => setCreating(null)} />}
    </ToolShell>
  );
}
const avgNon = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
function NewMaint({ init, onClose }: { init: { eq?: number; type?: 'BM' | 'PM' }; onClose: () => void }) {
  const [eq, setEq] = useState<number | ''>(init.eq ?? '');
  const [type, setType] = useState<'BM' | 'PM'>(init.type ?? 'BM');
  const [minutes, setMinutes] = useState(60);
  const [cause, setCause] = useState('');
  const [action, setAction] = useState('');
  const [cost, setCost] = useState(0);
  const save = () => {
    if (!eq) return toast('설비를 선택해 주세요', 'err');
    if (attempt(() => { logMaintenance({ equipment_id: eq, type, minutes, cause, action, cost }); return true; })) { toast('보전 이력을 등록했습니다'); onClose(); }
  };
  return (
    <Modal title="보전 등록" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>등록</button></>}>
      <div className="form-grid">
        <Field label="설비"><EquipmentSelect value={eq} onChange={setEq} /></Field>
        <Field label="유형" help="BM: 고장 후 수리, PM: 계획된 예방 보전"><select value={type} onChange={(e) => setType(e.target.value as any)}><option value="BM">고장 수리 (BM)</option><option value="PM">예방 보전 (PM)</option></select></Field>
        <Field label="소요 시간(분)"><input type="number" value={minutes} onChange={(e) => setMinutes(+e.target.value)} /></Field>
        <Field label="비용(원)" help="입력하면 보전비 전표가 자동 생성됩니다"><input type="number" value={cost} onChange={(e) => setCost(+e.target.value)} /></Field>
      </div>
      <Field label="원인"><input value={cause} onChange={(e) => setCause(e.target.value)} /></Field>
      <Field label="조치 내용"><input value={action} onChange={(e) => setAction(e.target.value)} /></Field>
    </Modal>
  );
}

// ---------- 출하 ----------
export function ShippingTool() {
  const [shipping, setShipping] = useState<any>(null);
  const [tab, setTab] = useState<'queue' | 'history'>('queue');
  const queue = useQuery<any>(`SELECT s.*, c.name AS customer, (SELECT SUM((l.qty-l.shipped_qty)*l.unit_price) FROM so_lines l WHERE l.so_id=s.id) AS amount,
    (SELECT GROUP_CONCAT(i.name||' '||CAST(ROUND(l.qty-l.shipped_qty) AS INTEGER), ', ') FROM so_lines l JOIN items i ON i.id=l.item_id WHERE l.so_id=s.id AND l.qty>l.shipped_qty) AS items
    FROM sales_orders s LEFT JOIN partners c ON c.id=s.customer_id WHERE s.status IN ('OPEN','PARTIAL') ORDER BY s.due_date`);
  const enriched = useComputed(() => queue.map((q) => {
    const lines = all<any>('SELECT item_id, qty-shipped_qty AS remain FROM so_lines WHERE so_id=? AND qty>shipped_qty', [q.id]);
    const ready = lines.every((l) => onHand(l.item_id) >= l.remain);
    const partial = lines.some((l) => onHand(l.item_id) > 0);
    return { ...q, ready, partial, days: dayDiff(q.due_date, today()) };
  }), [queue]);
  const history = useQuery<any>(`SELECT sh.*, so.so_no, so.due_date, c.name AS customer, (SELECT SUM(qty) FROM shipment_lines WHERE shipment_id=sh.id) AS qty FROM shipments sh LEFT JOIN sales_orders so ON so.id=sh.so_id LEFT JOIN partners c ON c.id=so.customer_id ORDER BY sh.date DESC, sh.id DESC LIMIT 300`);
  const onTime = history.length ? history.filter((h) => h.date <= h.due_date).length / history.length : null;
  return (
    <ToolShell id="shipping">
      <div className="kpi-row">
        <Kpi label="출하 대기" value={`${enriched.length}건`} />
        <Kpi label="지금 출하 가능" value={`${enriched.filter((e) => e.ready).length}건`} help="잔량 전체가 재고로 있는 수주입니다" />
        <Kpi label="납기 지남" value={`${enriched.filter((e) => e.days < 0).length}건`} />
        <Kpi label="납기 준수율" value={pct(onTime)} help="납기일 이전에 출하한 건의 비율" />
      </div>
      <Panel flush title={<Tabs value={tab} onChange={setTab} items={[{ key: 'queue', label: '출하 대기' }, { key: 'history', label: '출하 이력' }]} />}>
        {tab === 'queue'
          ? <DataTable search rowKey={(r) => r.id} rows={enriched} rowClass={(r) => (r.days < 0 ? 'row-alert' : '')} cols={[
              { key: 'so_no', label: '수주번호' }, { key: 'customer', label: '고객' }, { key: 'items', label: '미출하 품목', render: (r) => <span className="clip">{r.items}</span> },
              { key: 'due_date', label: '납기', render: (r) => (r.days < 0 ? <Badge tone="bad">{r.due_date} ({-r.days}일 지남)</Badge> : r.days <= 3 ? <Badge tone="warn">{r.due_date} (D-{r.days})</Badge> : r.due_date) },
              { key: 'amount', label: '금액', num: true, render: (r) => won(r.amount) },
              { key: 'ready', label: '재고', value: (r) => (r.ready ? 1 : 0), render: (r) => (r.ready ? <Badge tone="good">출하 가능</Badge> : r.partial ? <Badge tone="warn">일부 가능</Badge> : <Badge tone="bad">재고 없음</Badge>) },
              { key: '_a', label: '', value: () => '', render: (r) => <button className="btn primary sm" disabled={!r.partial} onClick={() => setShipping(r)}><Truck size={13} />출하</button> },
            ]} />
          : <DataTable search csvName="출하이력" rowKey={(r) => r.id} rows={history} cols={[
              { key: 'ship_no', label: '출하번호' }, { key: 'so_no', label: '수주번호' }, { key: 'customer', label: '고객' }, { key: 'date', label: '출하일' }, { key: 'qty', label: '수량', num: true, render: (r) => num(r.qty) },
              { key: 'carrier', label: '운송' }, { key: 'freight_cost', label: '운반비', num: true, render: (r) => won(r.freight_cost) },
              { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> },
              { key: '_a', label: '', value: () => '', render: (r) => r.status === 'IN_TRANSIT' && <button className="btn ghost sm" onClick={() => attempt(() => markDelivered(r.id), '납품 완료로 처리했습니다')}>납품 완료</button> },
            ]} />}
      </Panel>
      {shipping && <ShipModal so={shipping} onClose={() => setShipping(null)} />}
    </ToolShell>
  );
}
function ShipModal({ so, onClose }: { so: any; onClose: () => void }) {
  const lines = useMemo(() => all<any>('SELECT l.*, i.name, i.unit FROM so_lines l JOIN items i ON i.id=l.item_id WHERE so_id=? AND l.qty>l.shipped_qty', [so.id]), [so.id]);
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries(lines.map((l) => [l.id, Math.min(l.qty - l.shipped_qty, Math.max(0, onHand(l.item_id)))])));
  const [carrier, setCarrier] = useState('자사 차량');
  const [vehicle, setVehicle] = useState('');
  const [freight, setFreight] = useState(0);
  const save = () => {
    const r = attempt(() => shipSalesOrder({ so_id: so.id, lines: lines.map((l) => ({ line_id: l.id, qty: qty[l.id] || 0 })), carrier, vehicle, freight }));
    if (r) { toast(`${r.no} 출하 완료. 매출 ${won(r.revenue)}과 매출채권이 생성되었습니다.`); onClose(); }
  };
  return (
    <Modal title={`${so.so_no} 출하`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>출하 처리</button></>}>
      {lines.map((l) => (
        <Field key={l.id} label={l.name} hint={`미출하 ${num(l.qty - l.shipped_qty)} / 현재고 ${num(onHand(l.item_id))} ${l.unit}`}><input type="number" min={0} value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: +e.target.value })} /></Field>
      ))}
      <div className="form-grid">
        <Field label="운송"><input value={carrier} onChange={(e) => setCarrier(e.target.value)} /></Field>
        <Field label="차량 번호"><input value={vehicle} onChange={(e) => setVehicle(e.target.value)} /></Field>
        <Field label="운반비(원)"><input type="number" value={freight} onChange={(e) => setFreight(+e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
