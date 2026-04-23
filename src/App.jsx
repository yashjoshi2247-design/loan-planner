import { useState, useMemo, useCallback } from "react";

// ─── Tax Engine ──────────────────────────────────────────────────────────────
const SI = 0.1475;
function calcTax(ga) {
  const ed = ga<=1625000?550000:ga<=1800000?ga*.4-100000:ga<=3600000?ga*.3+80000:ga<=6600000?ga*.2+440000:ga<=8500000?ga*.1+1100000:1950000;
  const si = Math.round(ga*SI);
  const ti = ga-ed-480000-si;
  if(ti<=0) return {inc:0,res:0,si};
  let t=0;
  const B=[[1950000,.05,0],[3300000,.10,97500],[6950000,.20,427500],[9000000,.23,636000],[18000000,.33,1536000],[40000000,.40,2796000],[1e15,.45,4796000]];
  for(const[l,r,d]of B){if(ti<=l){t=ti*r-d;break;}}
  t=Math.round(t*1.021);
  const rt=ga-ed-430000-si;
  const res=Math.round(Math.max(0,rt)*.10+5000);
  return {inc:t,res,si};
}

// ─── Defaults ────────────────────────────────────────────────────────────────
const DEF = {
  principal: 6500000,
  rate: 10,
  loanStart: "2022-09",
  loanEnd: "2026-09",
  payStart: "2026-10",
  dadMonthly: 30000,
  salary: 310000,
  bonusMonths: 5,
  bonusTiming: [6,12],
  bonusLoanPct: 85,
  saveRate: 10,
  salaryGrowth: [5,5,5,5,5,5,5],
  rent: 30000,
  food: 40000,
  misc: 25000,
  trips: 30000,
  nisa: 40000,
  fxRate: 1.70,
};

// ─── Helpers ─────────────────────────────────────────────────────────────────
const fr=n=>"₹"+Math.round(n).toLocaleString("en-IN");
const fy=n=>"¥"+Math.round(n).toLocaleString();
const f=n=>Math.round(n).toLocaleString("en-IN");
function monthDiff(a,b){const[ay,am]=a.split("-").map(Number);const[by,bm]=b.split("-").map(Number);return(by-ay)*12+(bm-am);}
function addMonths(ym,n){let[y,m]=ym.split("-").map(Number);m+=n;while(m>12){m-=12;y++;}while(m<1){m+=12;y--;}return`${y}-${String(m).padStart(2,"0")}`;}

export default function Dashboard() {
  const [p, setP] = useState(DEF);
  const [tab, setTab] = useState("results");
  const [collapsed, setCollapsed] = useState({loan:false,salary:false,budget:false,strategy:false});

  const set = useCallback((k,v) => setP(prev => ({...prev, [k]:v})), []);
  const setGrowth = useCallback((i,v) => setP(prev => {
    const g = [...prev.salaryGrowth];
    g[i] = v;
    return {...prev, salaryGrowth: g};
  }), []);
  const toggleCollapse = useCallback((k) => setCollapsed(prev => ({...prev, [k]:!prev[k]})), []);

  // ─── SIMULATION ──────────────────────────────────────────────────────────
  const sim = useMemo(() => {
    const rate = p.rate / 100;
    const mRate = rate / 12;
    const morMonths = monthDiff(p.loanStart, p.payStart);
    const inrPerJpy = 1 / p.fxRate;

    // Moratorium interest (simple, on full principal as approximation of staggered)
    // More accurate: assume drawn evenly over loan period
    const drawPeriod = monthDiff(p.loanStart, p.loanEnd);
    const numTranches = Math.max(1, Math.round(drawPeriod / 6));
    const trancheAmt = p.principal / numTranches;
    let totalMorInt = 0;
    const tranches = [];
    for (let i = 0; i < numTranches; i++) {
      const drawMonth = Math.round(i * drawPeriod / numTranches);
      const drawDate = addMonths(p.loanStart, drawMonth);
      const monthsToRepay = monthDiff(drawDate, p.payStart);
      const yrs = monthsToRepay / 12;
      const interest = trancheAmt * rate * yrs;
      totalMorInt += interest;
      tranches.push({ date: drawDate, amount: Math.round(trancheAmt), months: monthsToRepay, interest: Math.round(interest) });
    }

    const dadTotal = morMonths * p.dadMonthly;
    const netMorInt = Math.max(0, Math.round(totalMorInt) - dadTotal);
    const openBal = p.principal + netMorInt;

    // Monthly simulation
    let bal = openBal;
    let totalPaid = 0, totalInt = 0, months = 0;
    const yearData = [];
    let yPaid = 0, yInt = 0;
    const [startY, startM] = p.payStart.split("-").map(Number);

    while (bal > 0 && months < 180) {
      const cm = ((startM - 1 + months) % 12) + 1;
      const cy = startY + Math.floor((startM - 1 + months) / 12);
      const yi = cy - startY;
      
      // Salary with per-year growth
      let gm = p.salary;
      for (let g = 0; g < yi && g < p.salaryGrowth.length; g++) {
        gm = Math.round(gm * (1 + p.salaryGrowth[g] / 100));
      }

      const ga = gm * 12;
      const tx = calcTax(ga);
      // No resident tax first ~8 months
      const hasRes = !(cy === startY || (cy === startY + 1 && cm < 6));
      const net = gm - Math.round(gm * SI) - Math.round(tx.inc / 12) - (hasRes ? Math.round(tx.res / 12) : 0);
      const expenses = p.rent + p.food + p.misc + p.trips + p.nisa;
      const surplus = net - expenses;
      const toLoan = Math.round(Math.max(0, surplus) * (1 - p.saveRate / 100));

      let bonus = 0;
      if (p.bonusTiming.includes(cm)) {
        const bPerEvent = p.bonusMonths / p.bonusTiming.length;
        const bNet = Math.round(gm * bPerEvent * (1 - SI) * 0.80);
        bonus = Math.round(bNet * (p.bonusLoanPct / 100));
      }

      const mInt = bal * mRate;
      bal += mInt;
      totalInt += mInt; yInt += mInt;

      const pay = Math.min(bal, (toLoan + bonus) * inrPerJpy);
      bal -= pay;
      totalPaid += pay; yPaid += pay;
      months++;

      if (cm === 12 || bal <= 0) {
        yearData.push({ year: cy, gm, net, paid: yPaid, int: yInt, bal: Math.max(0, bal), toLoan, surplus, expenses, savings: Math.round(surplus * p.saveRate / 100) });
        yPaid = 0; yInt = 0;
      }
    }

    return { openBal, totalMorInt: Math.round(totalMorInt), dadTotal, netMorInt, totalPaid, totalInt, months, years: (months/12).toFixed(1), yearData, tranches, numTranches };
  }, [p]);

  const ok = sim.months <= 60;

  // ─── INPUT COMPONENTS ────────────────────────────────────────────────────
  const NumInput = ({label, value, onChange, prefix="", suffix="", step=1, min=0, max=999999999, small}) => (
    <div style={{marginBottom:small?6:10}}>
      <div style={{fontSize:10,color:"#7b8ba3",marginBottom:3,fontWeight:600,letterSpacing:0.5}}>{label}</div>
      <div style={{display:"flex",alignItems:"center",gap:4,background:"#0a1020",border:"1px solid #1c2d44",borderRadius:6,padding:"6px 10px"}}>
        {prefix && <span style={{fontSize:12,color:"#4a6080"}}>{prefix}</span>}
        <input type="number" value={value} onChange={e=>onChange(Number(e.target.value)||0)} step={step} min={min} max={max}
          style={{flex:1,background:"transparent",border:"none",color:"#e0e8f4",fontSize:14,fontFamily:"'IBM Plex Mono',monospace",outline:"none",width:"100%",fontVariantNumeric:"tabular-nums"}} />
        {suffix && <span style={{fontSize:11,color:"#4a6080"}}>{suffix}</span>}
      </div>
    </div>
  );

  const MonthInput = ({label, value, onChange}) => (
    <div style={{marginBottom:10}}>
      <div style={{fontSize:10,color:"#7b8ba3",marginBottom:3,fontWeight:600,letterSpacing:0.5}}>{label}</div>
      <input type="month" value={value} onChange={e=>onChange(e.target.value)}
        style={{width:"100%",background:"#0a1020",border:"1px solid #1c2d44",borderRadius:6,padding:"7px 10px",color:"#e0e8f4",fontSize:13,fontFamily:"'IBM Plex Mono',monospace"}} />
    </div>
  );

  const SliderInput = ({label, value, onChange, min=0, max=100, step=5, suffix="%"}) => (
    <div style={{marginBottom:10}}>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#7b8ba3",marginBottom:2}}>
        <span style={{fontWeight:600,letterSpacing:0.5}}>{label}</span>
        <span style={{color:"#c0ccdd",fontWeight:700}}>{value}{suffix}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e=>onChange(Number(e.target.value))}
        style={{width:"100%",accentColor:"#4d8af0",height:4}} />
    </div>
  );

  const Section = ({id, icon, title, children}) => (
    <div style={{marginBottom:2}}>
      <button onClick={()=>toggleCollapse(id)} style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"space-between",background:"#0d1520",border:"1px solid #1c2d44",borderRadius:collapsed[id]?8:"8px 8px 0 0",padding:"12px 14px",cursor:"pointer",color:"#c8d4e6"}}>
        <span style={{fontFamily:"'Outfit'",fontWeight:700,fontSize:14,display:"flex",alignItems:"center",gap:8}}>{icon} {title}</span>
        <span style={{fontSize:18,color:"#4a6080",transform:collapsed[id]?"rotate(-90deg)":"rotate(0)",transition:"transform 0.2s"}}>▾</span>
      </button>
      {!collapsed[id] && <div style={{background:"#0a1018",border:"1px solid #1c2d44",borderTop:"none",borderRadius:"0 0 8px 8px",padding:"14px"}}>{children}</div>}
    </div>
  );

  const TabBtn = ({id, label, icon}) => (
    <button onClick={()=>setTab(id)} style={{flex:1,padding:"10px 4px",background:tab===id?"#1a2a44":"transparent",border:tab===id?"1px solid #2a4060":"1px solid transparent",borderRadius:8,color:tab===id?"#e0e8f4":"#4a6080",fontFamily:"'Outfit'",fontWeight:tab===id?700:500,fontSize:12,cursor:"pointer",transition:"all 0.15s",letterSpacing:0.3}}>
      {icon} {label}
    </button>
  );

  return (
    <div style={{fontFamily:"'IBM Plex Mono',monospace",background:"#060a12",color:"#dce4f0",minHeight:"100vh",padding:"16px 12px",maxWidth:680,margin:"0 auto"}}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500;600;700&family=Outfit:wght@400;500;600;700;800;900&display=swap');
        *{box-sizing:border-box;margin:0;padding:0}
        input[type="number"]::-webkit-inner-spin-button,input[type="number"]::-webkit-outer-spin-button{opacity:1}
        input[type="month"]{color-scheme:dark}
        ::-webkit-scrollbar{width:4px}::-webkit-scrollbar-track{background:#0a1018}::-webkit-scrollbar-thumb{background:#1c2d44;border-radius:4px}
        .row{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #111a28;font-size:12px;align-items:baseline;gap:6px}
        .row:last-child{border-bottom:none}
        .bl{color:#4d8af0}.gn{color:#4ade80}.rd{color:#f87171}.am{color:#fbbf24}
        .g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
        .g3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
        .mc{background:#080e1a;border:1px solid #1c2d44;border-radius:8px;padding:11px;text-align:center}
        .mc .n{font-family:'Outfit',sans-serif;font-size:17px;font-weight:800}
        .mc .l{font-size:8px;color:#3d5070;margin-top:3px;text-transform:uppercase;letter-spacing:1.5px;font-weight:700}
        .mc .s{font-size:9px;color:#3d5070;margin-top:2px}
        .br{display:flex;align-items:center;gap:5px;margin:4px 0;font-size:11px}
        .by{width:34px;color:#6b7f99;font-weight:600;font-variant-numeric:tabular-nums;font-size:10px}
        .bt{flex:1;height:20px;background:#111a28;border-radius:3px;overflow:hidden}
        .bf{height:100%;border-radius:3px;transition:width 0.4s ease}
        .bv{width:82px;text-align:right;color:#bfc9d9;font-weight:500;font-size:10px;font-variant-numeric:tabular-nums}
        .nt{background:#080e1e;border-left:3px solid #4d8af0;padding:10px 12px;border-radius:0 8px 8px 0;font-size:11px;color:#6b7f99;line-height:1.7;margin-top:8px}
        .pill{display:inline-block;font-size:9px;padding:3px 10px;border-radius:99px;font-weight:700;letter-spacing:0.8px}
        .pill-g{background:#052e16;color:#4ade80}.pill-a{background:#431407;color:#fbbf24}
        .hero{font-family:'Outfit',sans-serif;font-weight:900;letter-spacing:-1px}
        .tbl{width:100%;border-collapse:collapse;font-size:11px}
        .tbl th{text-align:left;color:#3d5070;font-size:9px;text-transform:uppercase;letter-spacing:1.2px;font-weight:700;padding:6px 4px;border-bottom:1px solid #1c2d44}
        .tbl td{padding:5px 4px;border-bottom:1px solid #111a28;font-variant-numeric:tabular-nums;color:#bfc9d9}
        .tbl tr:last-child td{border-bottom:none}
        .check-row{display:flex;align-items:center;gap:8px;padding:4px 0;font-size:12px;color:#7b8ba3;cursor:pointer}
        .check-row input{accent-color:#4d8af0}
      `}</style>

      {/* ── HEADER ── */}
      <div style={{textAlign:"center",marginBottom:20,padding:"12px 0"}}>
        <div style={{fontFamily:"'Outfit'",fontSize:9,letterSpacing:7,color:"#4d8af0",textTransform:"uppercase",fontWeight:700}}>Fully Adjustable</div>
        <div style={{fontFamily:"'Outfit'",fontSize:22,fontWeight:900,color:"#f1f5f9",marginTop:4,letterSpacing:-0.5}}>Loan Repayment Simulator</div>
      </div>

      {/* ── TABS ── */}
      <div style={{display:"flex",gap:4,marginBottom:16,background:"#0a0f18",borderRadius:10,padding:4,border:"1px solid #141e30"}}>
        <TabBtn id="config" label="Configure" icon="⚙️" />
        <TabBtn id="results" label="Results" icon="📊" />
        <TabBtn id="detail" label="Detail" icon="📋" />
      </div>

      {/* ════════════════ CONFIG TAB ════════════════ */}
      {tab === "config" && <>
        <Section id="loan" icon="🏦" title="Loan Parameters">
          <NumInput label="PRINCIPAL (₹)" prefix="₹" value={p.principal} onChange={v=>set("principal",v)} />
          <NumInput label="INTEREST RATE" suffix="%" value={p.rate} onChange={v=>set("rate",v)} step={0.25} max={30} />
          <div className="g2">
            <MonthInput label="LOAN START" value={p.loanStart} onChange={v=>set("loanStart",v)} />
            <MonthInput label="LOAN END (LAST DRAW)" value={p.loanEnd} onChange={v=>set("loanEnd",v)} />
          </div>
          <MonthInput label="REPAYMENT START" value={p.payStart} onChange={v=>set("payStart",v)} />
          <NumInput label="DAD'S MONTHLY INTEREST PAYMENT (₹)" prefix="₹" value={p.dadMonthly} onChange={v=>set("dadMonthly",v)} />
          <NumInput label="FX RATE (JPY PER ₹1)" value={p.fxRate} onChange={v=>set("fxRate",v)} step={0.01} suffix="¥/₹" />
        </Section>

        <div style={{height:8}} />

        <Section id="salary" icon="💰" title="Salary & Bonus">
          <NumInput label="MONTHLY GROSS SALARY (¥)" prefix="¥" value={p.salary} onChange={v=>set("salary",v)} />
          <div style={{fontSize:10,color:"#7b8ba3",marginBottom:6,fontWeight:600,letterSpacing:0.5}}>SALARY GROWTH PER YEAR (%)</div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(70px,1fr))",gap:4,marginBottom:12}}>
            {p.salaryGrowth.map((g,i) => (
              <div key={i}>
                <div style={{fontSize:8,color:"#3d5070",marginBottom:2,textAlign:"center"}}>Y{i+1}</div>
                <input type="number" value={g} onChange={e=>setGrowth(i,Number(e.target.value)||0)} step={0.5} min={-10} max={50}
                  style={{width:"100%",background:"#0a1020",border:"1px solid #1c2d44",borderRadius:5,padding:"5px 4px",color:"#e0e8f4",fontSize:13,fontFamily:"'IBM Plex Mono',monospace",textAlign:"center"}} />
              </div>
            ))}
          </div>
          <div className="g2">
            <NumInput label="BONUS (MONTHS OF SALARY)" value={p.bonusMonths} onChange={v=>set("bonusMonths",v)} step={0.5} suffix="mo" />
            <div>
              <div style={{fontSize:10,color:"#7b8ba3",marginBottom:3,fontWeight:600,letterSpacing:0.5}}>BONUS MONTHS</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:4}}>
                {[1,2,3,4,5,6,7,8,9,10,11,12].map(m => {
                  const active = p.bonusTiming.includes(m);
                  return <button key={m} onClick={() => {
                    const next = active ? p.bonusTiming.filter(x=>x!==m) : [...p.bonusTiming, m].sort((a,b)=>a-b);
                    if(next.length > 0) set("bonusTiming", next);
                  }} style={{width:28,height:28,borderRadius:5,border:active?"1px solid #4d8af0":"1px solid #1c2d44",background:active?"#1a2a44":"#0a1020",color:active?"#e0e8f4":"#3d5070",fontSize:10,fontWeight:700,cursor:"pointer",fontFamily:"'IBM Plex Mono'"}}>
                    {m}
                  </button>;
                })}
              </div>
            </div>
          </div>
        </Section>

        <div style={{height:8}} />

        <Section id="budget" icon="🏠" title="Monthly Budget (¥)">
          <div className="g2">
            <NumInput label="RENT & UTILITIES" prefix="¥" value={p.rent} onChange={v=>set("rent",v)} small />
            <NumInput label="FOOD & DINING" prefix="¥" value={p.food} onChange={v=>set("food",v)} small />
            <NumInput label="MISCELLANEOUS" prefix="¥" value={p.misc} onChange={v=>set("misc",v)} small />
            <NumInput label="TRIPS FUND" prefix="¥" value={p.trips} onChange={v=>set("trips",v)} small />
            <NumInput label="NISA / INVESTMENTS" prefix="¥" value={p.nisa} onChange={v=>set("nisa",v)} small />
          </div>
          <div style={{borderTop:"1px solid #1c2d44",marginTop:8,paddingTop:8,display:"flex",justifyContent:"space-between",fontSize:13,fontWeight:700}}>
            <span style={{color:"#7b8ba3"}}>Total Fixed</span>
            <span className="am">{fy(p.rent+p.food+p.misc+p.trips+p.nisa)}/mo</span>
          </div>
        </Section>

        <div style={{height:8}} />

        <Section id="strategy" icon="🎯" title="Repayment Strategy">
          <SliderInput label="SURPLUS → SAVINGS" value={p.saveRate} onChange={v=>set("saveRate",v)} max={50} />
          <SliderInput label="BONUS → LOAN" value={p.bonusLoanPct} onChange={v=>set("bonusLoanPct",v)} min={0} />
        </Section>

        <div style={{height:12}} />
        <button onClick={()=>setTab("results")} style={{width:"100%",padding:"14px",background:"linear-gradient(135deg,#1a2a44,#243656)",border:"1px solid #2a4060",borderRadius:10,color:"#e0e8f4",fontFamily:"'Outfit'",fontSize:15,fontWeight:700,cursor:"pointer",letterSpacing:0.5}}>
          📊 View Results
        </button>
      </>}

      {/* ════════════════ RESULTS TAB ════════════════ */}
      {tab === "results" && <>
        {/* Moratorium Summary */}
        <div style={{background:"#0c1018",border:"1px solid #1c2d44",borderRadius:10,padding:16,marginBottom:12}}>
          <div style={{fontFamily:"'Outfit'",fontSize:9,letterSpacing:2.5,color:"#3d5070",fontWeight:700,textTransform:"uppercase",marginBottom:10}}>Opening Balance (at repayment start)</div>
          <div className="g3">
            <div style={{textAlign:"center"}}><div style={{fontSize:10,color:"#7b8ba3",marginBottom:2}}>Principal</div><div style={{fontFamily:"'Outfit'",fontSize:15,fontWeight:800,color:"#bfc9d9"}}>{fr(p.principal)}</div></div>
            <div style={{textAlign:"center"}}><div style={{fontSize:10,color:"#7b8ba3",marginBottom:2}}>Mor. Interest</div><div style={{fontFamily:"'Outfit'",fontSize:15,fontWeight:800,color:"#f87171"}}>{fr(sim.totalMorInt)}</div></div>
            <div style={{textAlign:"center"}}><div style={{fontSize:10,color:"#7b8ba3",marginBottom:2}}>Dad Paid</div><div style={{fontFamily:"'Outfit'",fontSize:15,fontWeight:800,color:"#4ade80"}}>-{fr(sim.dadTotal)}</div></div>
          </div>
          <div style={{borderTop:"2px solid #4d8af0",marginTop:12,paddingTop:10,textAlign:"center"}}>
            <div style={{fontSize:10,color:"#7b8ba3",marginBottom:2}}>Net Opening Balance</div>
            <div className="hero" style={{fontSize:28,color:"#4d8af0"}}>{fr(sim.openBal)}</div>
          </div>
        </div>

        {/* Payoff */}
        <div style={{background:ok?"#040f08":"#140804",border:`1px solid ${ok?"#166534":"#7c2d12"}`,borderRadius:10,padding:16,marginBottom:12}}>
          <div className="g2">
            <div style={{textAlign:"center"}}>
              <div className="hero" style={{fontSize:44,color:ok?"#4ade80":"#f87171"}}>{sim.years}<span style={{fontSize:14}}>yr</span></div>
              <div style={{fontSize:9,color:"#3d5070",textTransform:"uppercase",letterSpacing:1.5,fontWeight:700}}>Payoff Time</div>
              <div style={{fontSize:11,color:"#6b7f99",marginTop:4}}>{sim.months} months</div>
            </div>
            <div style={{textAlign:"center"}}>
              <div className="hero" style={{fontSize:20,color:"#fbbf24"}}>{fr(sim.totalPaid)}</div>
              <div style={{fontSize:9,color:"#3d5070",textTransform:"uppercase",letterSpacing:1.5,fontWeight:700,marginTop:2}}>Total Paid</div>
              <div style={{fontSize:11,color:"#f87171",marginTop:4}}>Interest: {fr(sim.totalInt)}</div>
              <div style={{fontSize:10,color:"#6b7f99",marginTop:2}}>Cost ratio: {((sim.totalInt/p.principal)*100).toFixed(0)}% of principal</div>
            </div>
          </div>
          <div style={{textAlign:"center",marginTop:12}}>
            {ok ? <span className="pill pill-g">✓ WITHIN 5-YEAR TARGET</span> : <span className="pill pill-a">⚠ {sim.months > 180 ? "NEVER PAYS OFF — INCREASE PAYMENTS" : "EXCEEDS 5 YEARS"}</span>}
          </div>
        </div>

        {/* Allocation */}
        <div className="g2" style={{marginBottom:12}}>
          {sim.yearData[0] && <div className="mc"><div className="n bl">{fy(sim.yearData[0].toLoan)}</div><div className="l">Loan/mo Y1</div><div className="s">≈{fr(sim.yearData[0].toLoan/p.fxRate)}/mo INR</div></div>}
          {sim.yearData[Math.min(2,sim.yearData.length-1)] && <div className="mc"><div className="n bl">{fy(sim.yearData[Math.min(2,sim.yearData.length-1)].toLoan)}</div><div className="l">Loan/mo Y{Math.min(3,sim.yearData.length)}</div></div>}
          {sim.yearData[0] && <div className="mc"><div className="n gn">{fy(sim.yearData[0].savings)}</div><div className="l">Savings/mo</div></div>}
          <div className="mc"><div className="n am">{fy(Math.round(p.salary * (p.bonusMonths/p.bonusTiming.length) * (1-SI) * 0.80 * p.bonusLoanPct/100))}</div><div className="l">Per Bonus → Loan</div><div className="s">×{p.bonusTiming.length}/yr</div></div>
        </div>

        {/* Balance Meltdown */}
        <div style={{background:"#0c1018",border:"1px solid #1c2d44",borderRadius:10,padding:16,marginBottom:12}}>
          <div style={{fontFamily:"'Outfit'",fontSize:9,letterSpacing:2.5,color:"#3d5070",fontWeight:700,textTransform:"uppercase",marginBottom:10}}>Balance Meltdown</div>
          {sim.yearData.map((y,i) => {
            const pct = Math.max(0,(y.bal/sim.openBal)*100);
            return (<div key={i} className="br"><div className="by">{y.year}</div><div className="bt"><div className="bf" style={{width:`${pct}%`,background:pct>60?"#ef4444":pct>30?"#f59e0b":pct>0?"#22c55e":"#4d8af0"}} /></div><div className="bv">{fr(y.bal)}</div></div>);
          })}
        </div>

        <div style={{display:"flex",gap:6}}>
          <button onClick={()=>setTab("config")} style={{flex:1,padding:"12px",background:"#0a1020",border:"1px solid #1c2d44",borderRadius:8,color:"#7b8ba3",fontFamily:"'Outfit'",fontSize:13,fontWeight:600,cursor:"pointer"}}>⚙️ Edit Config</button>
          <button onClick={()=>setTab("detail")} style={{flex:1,padding:"12px",background:"#0a1020",border:"1px solid #1c2d44",borderRadius:8,color:"#7b8ba3",fontFamily:"'Outfit'",fontSize:13,fontWeight:600,cursor:"pointer"}}>📋 Year Detail</button>
        </div>
      </>}

      {/* ════════════════ DETAIL TAB ════════════════ */}
      {tab === "detail" && <>
        {/* Tranche Table */}
        <div style={{background:"#0c1018",border:"1px solid #1c2d44",borderRadius:10,padding:14,marginBottom:12}}>
          <div style={{fontFamily:"'Outfit'",fontSize:9,letterSpacing:2.5,color:"#3d5070",fontWeight:700,textTransform:"uppercase",marginBottom:10}}>Disbursement Tranches ({sim.numTranches})</div>
          <div style={{overflowX:"auto"}}>
            <table className="tbl">
              <thead><tr><th>Draw</th><th style={{textAlign:"right"}}>Amount</th><th style={{textAlign:"right"}}>Months</th><th style={{textAlign:"right"}}>Interest</th></tr></thead>
              <tbody>
                {sim.tranches.map((t,i) => (
                  <tr key={i}><td>{t.date}</td><td style={{textAlign:"right"}}>{fr(t.amount)}</td><td style={{textAlign:"right"}}>{t.months}</td><td style={{textAlign:"right"}} className="rd">{fr(t.interest)}</td></tr>
                ))}
                <tr style={{fontWeight:700}}><td>Total</td><td style={{textAlign:"right"}}>{fr(p.principal)}</td><td></td><td style={{textAlign:"right"}} className="rd">{fr(sim.totalMorInt)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Year-by-Year Detail */}
        <div style={{background:"#0c1018",border:"1px solid #1c2d44",borderRadius:10,padding:14,marginBottom:12}}>
          <div style={{fontFamily:"'Outfit'",fontSize:9,letterSpacing:2.5,color:"#3d5070",fontWeight:700,textTransform:"uppercase",marginBottom:10}}>Year-by-Year Breakdown</div>
          <div style={{overflowX:"auto"}}>
            <table className="tbl">
              <thead><tr><th>Year</th><th style={{textAlign:"right"}}>Gross/mo</th><th style={{textAlign:"right"}}>Net/mo</th><th style={{textAlign:"right"}}>→Loan/mo</th><th style={{textAlign:"right"}}>Yr Paid</th><th style={{textAlign:"right"}}>Yr Int</th><th style={{textAlign:"right"}}>End Bal</th></tr></thead>
              <tbody>
                {sim.yearData.map((y,i) => (
                  <tr key={i}>
                    <td>{y.year}</td>
                    <td style={{textAlign:"right"}}>{fy(y.gm)}</td>
                    <td style={{textAlign:"right"}} className="gn">{fy(y.net)}</td>
                    <td style={{textAlign:"right"}} className="bl">{fy(y.toLoan)}</td>
                    <td style={{textAlign:"right"}}>{fr(y.paid)}</td>
                    <td style={{textAlign:"right"}} className="rd">{fr(y.int)}</td>
                    <td style={{textAlign:"right",fontWeight:700}}>{fr(y.bal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Salary Progression */}
        <div style={{background:"#0c1018",border:"1px solid #1c2d44",borderRadius:10,padding:14,marginBottom:12}}>
          <div style={{fontFamily:"'Outfit'",fontSize:9,letterSpacing:2.5,color:"#3d5070",fontWeight:700,textTransform:"uppercase",marginBottom:10}}>Salary Progression</div>
          {sim.yearData.map((y,i) => {
            const maxG = sim.yearData[sim.yearData.length-1]?.gm || p.salary;
            const pct = (y.gm/maxG)*100;
            return (<div key={i} className="br"><div className="by">{y.year}</div><div className="bt"><div className="bf" style={{width:`${pct}%`,background:"linear-gradient(90deg,#1a3a5c,#4d8af0)"}} /></div><div className="bv">{fy(y.gm)}</div></div>);
          })}
        </div>

        {/* Notes */}
        <div className="nt">
          <strong style={{color:"#4d8af0"}}>Tax model:</strong> Japanese income tax (progressive brackets + 2.1% surtax), resident tax (10% + ¥5K flat), social insurance (14.75%). No resident tax in first ~8 months.
          <br/><br/>
          <strong style={{color:"#4d8af0"}}>Bonus tax:</strong> ~20% effective deduction on bonus (social insurance + income tax at marginal rate). Actual may vary.
          <br/><br/>
          <strong style={{color:"#4d8af0"}}>FX:</strong> Using {p.fxRate} JPY per ₹1. All loan payments converted at this rate. Real rates fluctuate.
          <br/><br/>
          <strong style={{color:"#4d8af0"}}>Tranches:</strong> Modeled as {sim.numTranches} equal draws spread evenly over the loan draw period. Adjust loan start/end dates to change this.
        </div>

        <div style={{height:8}} />
        <button onClick={()=>setTab("results")} style={{width:"100%",padding:"12px",background:"#0a1020",border:"1px solid #1c2d44",borderRadius:8,color:"#7b8ba3",fontFamily:"'Outfit'",fontSize:13,fontWeight:600,cursor:"pointer"}}>← Back to Results</button>
      </>}

      <div style={{height:40}} />
    </div>
  );
}
