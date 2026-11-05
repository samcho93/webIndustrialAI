import { useState } from 'react';
import { Plus, CircleCheck, CircleX } from 'lucide-react';
import { all, lastId, run, scalar, tx, useComputed, useQuery } from '../db/engine';
import { accountBalances, aging, costingTable, pnlByMonth } from '../domain/analytics';
import { createTask, dateAdd, deptFor, settleInvoice, today } from '../domain/ops';
import { Badge, DataTable, Empty, Field, Kpi, Modal, Panel, Tabs, attempt, num, pct, toast, won, wonShort } from '../ui/kit';
import { BarsChart, LinesChart, SERIES } from '../ui/charts';
import { DeptSelect, ToolShell } from './shell';

// ---------- 원가 ----------
export function CostingTool() {
  const rows = useComputed(() => costingTable());
  const [matUp, setMatUp] = useState(0);
  const [priceUp, setPriceUp] = useState(0);
  const sim = rows.map((r) => {
    const cost = r.mat * (1 + matUp / 100) + r.conv;
    const price = r.price * (1 + priceUp / 100);
    return { ...r, simCost: cost, simPrice: price, simMargin: price ? (price - cost) / price : 0 };
  });
  const chart = rows.map((r) => ({ name: r.name, 재료비: Math.round(r.mat), 가공비: Math.round(r.conv), 마진: Math.round(Math.max(0, r.margin)) }));
  return (
    <ToolShell id="costing">
      <div className="grid-2">
        <Panel title="제품별 판매가 구성" help="재료비는 BOM을 전개해 계산합니다. 가공비는 표준원가에서 재료비를 뺀 값입니다">
          <BarsChart stacked layout="vertical" height={Math.max(180, chart.length * 64)} data={chart} x="name" series={[{ key: '재료비', name: '재료비' }, { key: '가공비', name: '가공비' }, { key: '마진', name: '마진' }]} fmt={(v) => won(v)} yFmt={wonShort} />
        </Panel>
        <Panel title="원가 시뮬레이션" help="자재비 인상이나 판매가 조정이 마진에 주는 영향을 미리 봅니다. 저장되지 않습니다">
          <Field label={`자재비 변동 ${matUp > 0 ? '+' : ''}${matUp}%`}><input type="range" min={-20} max={40} value={matUp} onChange={(e) => setMatUp(+e.target.value)} /></Field>
          <Field label={`판매가 변동 ${priceUp > 0 ? '+' : ''}${priceUp}%`}><input type="range" min={-20} max={30} value={priceUp} onChange={(e) => setPriceUp(+e.target.value)} /></Field>
          <div className="stack-list">
            {sim.map((s) => (
              <div className="sim-row" key={s.id}><span>{s.name}</span><span className="num">{pct(s.marginRate)} → <b className={s.simMargin < 0.1 ? 'neg' : ''}>{pct(s.simMargin)}</b></span></div>
            ))}
          </div>
        </Panel>
      </div>
      <Panel flush title="제품 원가표">
        <DataTable csvName="제품원가" rowKey={(r) => r.id} rows={rows} cols={[
          { key: 'code', label: '코드' }, { key: 'name', label: '제품' }, { key: 'mat', label: '재료비', num: true, render: (r) => won(r.mat) }, { key: 'conv', label: '가공비', num: true, render: (r) => won(r.conv) },
          { key: 'std_cost', label: '표준원가', num: true, render: (r) => won(r.std_cost) }, { key: 'price', label: '판매가', num: true, render: (r) => won(r.price) },
          { key: 'marginRate', label: '마진율', num: true, render: (r) => (r.marginRate < 0.1 ? <Badge tone="warn">{pct(r.marginRate)}</Badge> : pct(r.marginRate)) },
          { key: 'shipped', label: '누적 출하', num: true, render: (r) => num(r.shipped) }, { key: 'profit', label: '누적 공헌', num: true, render: (r) => won(r.profit) },
        ]} />
      </Panel>
    </ToolShell>
  );
}

// ---------- 채권·채무 ----------
export function ReceivablesTool() {
  const [kind, setKind] = useState<'AR' | 'AP'>('AR');
  const [settling, setSettling] = useState<any>(null);
  const data = useComputed(() => aging(kind), [kind]);
  const ar = useComputed(() => aging('AR'));
  const ap = useComputed(() => aging('AP'));
  const verb = kind === 'AR' ? '수금' : '지급';
  return (
    <ToolShell id="receivables">
      <div className="kpi-row">
        <Kpi label="매출채권 잔액" value={wonShort(ar.total)} />
        <Kpi label="연체 매출채권" value={wonShort(ar.rows.filter((r) => r.late > 0).reduce((s, r) => s + r.open, 0))} help="만기가 지났는데 수금하지 못한 금액" />
        <Kpi label="매입채무 잔액" value={wonShort(ap.total)} />
        <Kpi label="순 운전자본 차이" value={wonShort(ar.total - ap.total)} help="매출채권 잔액 - 매입채무 잔액" />
      </div>
      <div className="grid-2">
        <Panel title={`${kind === 'AR' ? '매출채권' : '매입채무'} 연체 구간`} actions={<Tabs value={kind} onChange={setKind} items={[{ key: 'AR', label: '매출채권' }, { key: 'AP', label: '매입채무' }]} />}>
          <BarsChart data={data.buckets} x="label" series={[{ key: 'amount', name: '잔액' }]} fmt={(v) => won(v)} yFmt={wonShort} height={240} />
        </Panel>
        <Panel title="거래처별 잔액">
          <BarsChart layout="vertical" height={240} data={Object.values(data.rows.reduce((m: any, r: any) => { (m[r.partner] ??= { name: r.partner, open: 0 }).open += r.open; return m; }, {})).sort((a: any, b: any) => b.open - a.open)} x="name" series={[{ key: 'open', name: '잔액', color: SERIES[kind === 'AR' ? 0 : 1] }]} fmt={(v) => won(v)} yFmt={wonShort} />
        </Panel>
      </div>
      <Panel flush title="미결제 목록">
        <DataTable search csvName={kind === 'AR' ? '매출채권' : '매입채무'} rowKey={(r) => r.id} rows={data.rows} rowClass={(r) => (r.late > 30 ? 'row-alert' : '')} cols={[
          { key: 'inv_no', label: '번호' }, { key: 'partner', label: '거래처' }, { key: 'date', label: '발생일' }, { key: 'due_date', label: '만기', render: (r) => (r.late > 0 ? <Badge tone={r.late > 30 ? 'bad' : 'warn'}>{r.due_date} ({r.late}일)</Badge> : r.due_date) },
          { key: 'amount', label: '금액', num: true, render: (r) => won(r.amount) }, { key: 'open', label: '잔액', num: true, render: (r) => won(r.open) },
          { key: '_a', label: '', value: () => '', render: (r) => <button className="btn ghost sm" onClick={() => setSettling(r)}>{verb}</button> },
        ]} empty="미결제 내역이 없습니다" />
      </Panel>
      {settling && <SettleModal inv={settling} verb={verb} onClose={() => setSettling(null)} />}
    </ToolShell>
  );
}
function SettleModal({ inv, verb, onClose }: { inv: any; verb: string; onClose: () => void }) {
  const [amount, setAmount] = useState(Math.round(inv.open));
  const save = () => { if (attempt(() => { settleInvoice(inv.id, Math.min(amount, inv.open)); return true; })) { toast(`${verb} 처리하고 전표를 만들었습니다`); onClose(); } };
  return (
    <Modal title={`${inv.inv_no} ${verb}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>{verb} 처리</button></>}>
      <p className="muted small">{inv.partner} · 잔액 {won(inv.open)}</p>
      <Field label={`${verb} 금액(원)`} hint="일부 금액도 처리할 수 있습니다"><input type="number" value={amount} onChange={(e) => setAmount(+e.target.value)} /></Field>
    </Modal>
  );
}

// ---------- 손익 ----------
export function PnlTool() {
  const pnl = useComputed(() => pnlByMonth(6));
  const bal = useComputed(() => accountBalances());
  const entries = useQuery<any>(`SELECT j.id, j.date, j.memo, SUM(l.debit) AS amount, GROUP_CONCAT(a.name, ' / ') AS accounts FROM journal_entries j JOIN je_lines l ON l.je_id=j.id JOIN accounts a ON a.code=l.account GROUP BY j.id ORDER BY j.date DESC, j.id DESC LIMIT 500`);
  const [fixed, setFixed] = useState(0);
  const [cmRate, setCmRate] = useState(35);
  const full = pnl.length > 1 ? pnl.slice(0, -1) : pnl;
  const last = full.at(-1);
  const bep = cmRate > 0 ? fixed / (cmRate / 100) : 0;
  return (
    <ToolShell id="pnl">
      <div className="kpi-row">
        <Kpi label={`${last?.month ?? ''} 매출`} value={wonShort(last?.revenue)} />
        <Kpi label="매출총이익" value={wonShort(last?.gross)} sub={last?.revenue ? pct(last.gross / last.revenue) : ''} />
        <Kpi label="영업이익" value={wonShort(last?.profit)} sub={last?.revenue ? pct(last.profit / last.revenue) : ''} help="매출 - 매출원가 - 제조경비 잔액 - 판매비. 전표에서 집계합니다" />
      </div>
      <p className="muted small">진행 중인 달은 월초 경비가 먼저 반영되어 이익이 낮게 보일 수 있어, 위 수치는 마지막으로 끝난 달 기준입니다.</p>
      <div className="grid-2">
        <Panel title="월별 매출과 영업이익">
          <BarsChart data={pnl} x="month" series={[{ key: 'revenue', name: '매출' }, { key: 'profit', name: '영업이익' }]} fmt={(v) => won(v)} yFmt={wonShort} height={260} />
        </Panel>
        <Panel title="손익분기 계산기" help="고정비와 공헌이익률로 손익분기 매출을 계산합니다">
          <div className="form-grid">
            <Field label="월 고정비(원)"><input type="number" value={fixed} onChange={(e) => setFixed(+e.target.value)} placeholder="예: 150000000" /></Field>
            <Field label="공헌이익률(%)" help="(매출 - 변동비) / 매출"><input type="number" value={cmRate} onChange={(e) => setCmRate(+e.target.value)} /></Field>
          </div>
          <div className="calc-result"><div><span>손익분기 매출</span><b>{won(bep)}</b></div><div><span>최근 월 매출 대비</span><b>{last?.revenue && bep ? pct(bep / last.revenue, 0) : '-'}</b></div></div>
        </Panel>
      </div>
      <div className="grid-2">
        <Panel flush title="계정 잔액">
          <DataTable pageSize={16} rowKey={(r) => r.code} rows={bal} cols={[{ key: 'code', label: '코드' }, { key: 'name', label: '계정' }, { key: 'debit', label: '차변', num: true, render: (r) => won(r.debit) }, { key: 'credit', label: '대변', num: true, render: (r) => won(r.credit) }]} />
        </Panel>
        <Panel flush title="전표">
          <DataTable search pageSize={12} csvName="전표" rowKey={(r) => r.id} rows={entries} cols={[{ key: 'date', label: '일자' }, { key: 'memo', label: '적요' }, { key: 'amount', label: '금액', num: true, render: (r) => won(r.amount) }]} />
        </Panel>
      </div>
    </ToolShell>
  );
}

// ---------- 인력 ----------
export function WorkforceTool() {
  const [adding, setAdding] = useState(false);
  const rows = useQuery<any>('SELECT e.*, d.name AS dept FROM employees e LEFT JOIN departments d ON d.id=e.dept_id ORDER BY e.emp_no');
  const byDept = useQuery<any>("SELECT d.name, COUNT(e.id) AS n, SUM(CASE WHEN e.shift='야간' THEN 1 ELSE 0 END) AS night FROM departments d LEFT JOIN employees e ON e.dept_id=d.id AND e.status='재직' GROUP BY d.id ORDER BY n DESC");
  const active = rows.filter((r) => r.status === '재직');
  const good = scalar<number>("SELECT COALESCE(SUM(good_qty),0) FROM prod_logs WHERE date>=?", [dateAdd(today(), -30)]) ?? 0;
  const prodStaff = scalar<number>("SELECT COUNT(*) FROM employees e JOIN departments d ON d.id=e.dept_id WHERE ','||d.functions||',' LIKE '%,PROD,%' AND e.status='재직'") ?? 0;
  return (
    <ToolShell id="workforce" actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus size={15} />직원 등록</button>}>
      <div className="kpi-row">
        <Kpi label="재직 인원" value={`${active.length}명`} />
        <Kpi label="야간 근무" value={`${active.filter((r) => r.shift === '야간').length}명`} />
        <Kpi label="생산 인당 월 산출" value={prodStaff ? num(good / prodStaff) : '-'} help="최근 30일 양품 수량 / 생산 부서 인원" />
      </div>
      <div className="grid-2">
        <Panel title="부서별 인원"><BarsChart layout="vertical" height={Math.max(200, byDept.length * 34)} data={byDept.map((d) => ({ name: d.name, 주간: d.n - d.night, 야간: d.night }))} x="name" stacked series={[{ key: '주간', name: '주간' }, { key: '야간', name: '야간' }]} fmt={(v) => `${v}명`} /></Panel>
        <Panel flush title="직원 명부">
          <DataTable search csvName="직원명부" pageSize={10} rowKey={(r) => r.id} rows={rows} cols={[{ key: 'emp_no', label: '사번' }, { key: 'name', label: '이름' }, { key: 'dept', label: '부서' }, { key: 'position', label: '직책' }, { key: 'shift', label: '근무조' }]} />
        </Panel>
      </div>
      {adding && <NewEmployee onClose={() => setAdding(false)} />}
    </ToolShell>
  );
}
function NewEmployee({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [dept, setDept] = useState<number | ''>('');
  const [position, setPosition] = useState('사원');
  const [shift, setShift] = useState('주간');
  const save = () => {
    if (!name.trim() || !dept) return toast('이름과 부서를 입력해 주세요', 'err');
    attempt(() => tx(() => {
      const no = `E${String((scalar<number>('SELECT COALESCE(MAX(id),0)+1 FROM employees') ?? 1)).padStart(4, '0')}`;
      run('INSERT INTO employees(emp_no,name,dept_id,position,shift,hire_date) VALUES(?,?,?,?,?,?)', [no, name.trim(), dept, position, shift, today()]);
      run('UPDATE departments SET headcount=(SELECT COUNT(*) FROM employees WHERE dept_id=?) WHERE id=?', [dept, dept]);
    }), '직원을 등록했습니다');
    onClose();
  };
  return (
    <Modal title="직원 등록" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>등록</button></>}>
      <div className="form-grid">
        <Field label="이름"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="부서"><DeptSelect value={dept} onChange={setDept} /></Field>
        <Field label="직책"><input value={position} onChange={(e) => setPosition(e.target.value)} /></Field>
        <Field label="근무조"><select value={shift} onChange={(e) => setShift(e.target.value)}><option>주간</option><option>야간</option></select></Field>
      </div>
    </Modal>
  );
}

// ---------- 안전 ----------
const CHECK_ITEMS: { item: string; func: string }[] = [
  { item: '비상구와 대피로가 막혀 있지 않다', func: 'EHS' }, { item: '소화기 위치와 압력이 정상이다', func: 'EHS' }, { item: '작업자가 보호구를 착용했다', func: 'PROD' },
  { item: '설비 방호 장치가 정상 작동한다', func: 'MAINT' }, { item: '비상 정지 버튼이 정상 작동한다', func: 'MAINT' }, { item: '수리 작업에 잠금 표지(LOTO)를 적용했다', func: 'MAINT' },
  { item: '위험물·화학물질을 지정 장소에 보관했다', func: 'WH' }, { item: '지게차 통행로와 보행로가 구분되어 있다', func: 'LOG' }, { item: '바닥 누유와 미끄럼 위험이 없다', func: 'PROD' }, { item: '전기 패널이 닫혀 있고 주변이 정돈되어 있다', func: 'MAINT' },
];
export function SafetyTool() {
  const t = today();
  const rows = useQuery<any>('SELECT * FROM safety_checks ORDER BY date DESC, id DESC LIMIT 500');
  const todayRows = rows.filter((r) => r.date === t);
  const resultOf = (item: string) => todayRows.find((r) => r.item === item)?.result;
  const mark = (c: { item: string; func: string }, result: string) => {
    attempt(() => tx(() => {
      run('DELETE FROM safety_checks WHERE date=? AND item=?', [t, c.item]);
      run('INSERT INTO safety_checks(date,item,result,dept_id) VALUES(?,?,?,?)', [t, c.item, result, deptFor('EHS')]);
      if (result === '미흡') {
        const dup = scalar<number>("SELECT COUNT(*) FROM tasks WHERE title=? AND status<>'DONE'", [`안전 미흡 조치: ${c.item}`]);
        if (!dup) createTask({ title: `안전 미흡 조치: ${c.item}`, dept_id: deptFor(c.func), due_date: dateAdd(t, 1), priority: '높음', source_type: 'safety' });
      }
    }));
    if (result === '미흡') toast('담당 부서에 조치 할 일을 등록했습니다', 'info');
  };
  const done = todayRows.length;
  const history = useComputed(() => all<any>("SELECT date, SUM(CASE WHEN result='양호' THEN 1 ELSE 0 END) AS good, SUM(CASE WHEN result='미흡' THEN 1 ELSE 0 END) AS bad FROM safety_checks GROUP BY date ORDER BY date DESC LIMIT 14").reverse());
  return (
    <ToolShell id="safety">
      <div className="kpi-row">
        <Kpi label="오늘 점검" value={`${done} / ${CHECK_ITEMS.length}`} />
        <Kpi label="오늘 미흡" value={`${todayRows.filter((r) => r.result === '미흡').length}건`} />
        <Kpi label="안전 이슈" value={`${scalar<number>("SELECT COUNT(*) FROM issues WHERE type='SAFETY' AND status NOT IN ('RESOLVED','CLOSED')") ?? 0}건`} help="이슈 센터에 등록된 미해결 안전·환경 이슈" />
      </div>
      <div className="grid-2">
        <Panel title={`일상 안전 점검표 (${t})`} help="미흡을 누르면 담당 부서 협업함에 할 일이 등록됩니다">
          <div className="check-list">
            {CHECK_ITEMS.map((c) => {
              const r = resultOf(c.item);
              return (
                <div className="check-row" key={c.item}>
                  <span>{c.item}</span>
                  <div>
                    <button className={r === '양호' ? 'btn sm chk good on' : 'btn sm chk'} aria-pressed={r === '양호'} onClick={() => mark(c, '양호')}><CircleCheck size={13} />양호</button>
                    <button className={r === '미흡' ? 'btn sm chk bad on' : 'btn sm chk'} aria-pressed={r === '미흡'} onClick={() => mark(c, '미흡')}><CircleX size={13} />미흡</button>
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
        <Panel title="최근 점검 결과">
          {history.length ? <BarsChart data={history.map((h) => ({ date: h.date.slice(5), 양호: h.good, 미흡: h.bad }))} x="date" stacked series={[{ key: '양호', name: '양호', color: 'var(--s3)' }, { key: '미흡', name: '미흡', color: 'var(--s2)' }]} height={280} /> : <Empty title="점검 기록이 없습니다">왼쪽 점검표를 체크하면 쌓입니다.</Empty>}
        </Panel>
      </div>
    </ToolShell>
  );
}
