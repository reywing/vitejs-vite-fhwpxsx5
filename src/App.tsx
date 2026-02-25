import { useState, useEffect, useCallback } from "react";

// ─── 노션 DB 설정 ────────────────────────────────────────────────
const BUDGET_DS   = "collection://28878321-c7da-813b-8bbb-000b0c76736a"; // 예산 내역 잔액
const EXPENSE_DS  = "collection://28878321-c7da-81c7-84e9-000b6d01e18d"; // 지출금액 입력
const NOTION_MCP  = [{ type: "url", url: "https://mcp.notion.com/mcp", name: "notion" }];

const CATEGORIES = ["인건비","일반수용비","재료비","일반용역비","연구용역비","국내여비","사업추진비","유형자산구입비"];
const CAT_COLOR  = { 인건비:"#3B82F6", 일반수용비:"#6B7280", 재료비:"#10B981", 일반용역비:"#F97316", 연구용역비:"#8B5CF6", 국내여비:"#F59E0B", 사업추진비:"#EF4444", 유형자산구입비:"#92400E" };

const fmt    = n => (n||0).toLocaleString("ko-KR") + "원";
const fmtN   = n => (n||0).toLocaleString("ko-KR");
const fmtD   = d => d ? d.slice(0,10).replace(/-/g,"/") : "-";

// ─── Claude API 호출 (Notion MCP 포함) ───────────────────────────
async function callClaude(userPrompt, systemPrompt = "") {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4096,
      system: systemPrompt || "You are a Notion data assistant. Always respond ONLY with valid JSON. No markdown, no explanation.",
      mcp_servers: NOTION_MCP,
      messages: [{ role: "user", content: userPrompt }],
    }),
  });
  const data = await res.json();
  // 텍스트 블록만 추출
  const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  return text;
}

// ─── 노션에서 데이터 로드 ─────────────────────────────────────────
async function loadBudgets() {
  const text = await callClaude(
    `Fetch ALL pages from this Notion data source: ${BUDGET_DS}
Return ONLY a JSON array like:
[{"pageUrl":"...","category":"인건비","name":"...","amount":1000000}]
- category = the value of "원가통계비목" property
- name = the value of "산출내역" property (title)
- amount = the value of "예산현액" property (number)
If a field is missing use null or 0.`
  );
  try {
    const clean = text.replace(/```json|```/g,"").trim();
    return JSON.parse(clean);
  } catch { return []; }
}

async function loadExpenses() {
  const text = await callClaude(
    `Fetch ALL pages from this Notion data source: ${EXPENSE_DS}
Return ONLY a JSON array like:
[{"pageUrl":"...","content":"...","date":"2025-01-10","category":"인건비","qty":1,"unitPrice":100000,"payDate":"2025-01-15","payAmount":100000,"memo":"...","receiptDone":false}]
- content = "지출 내용" (title)
- date = "품의 날짜" start date (YYYY-MM-DD)
- category = linked "예산확인" page's "원가통계비목" if available, else ""
- qty = "수량"
- unitPrice = "단가"
- payDate = "지급 날짜" start date
- payAmount = "지급 금액"
- memo = "비고"
- receiptDone = "영수증 제출" checkbox
Use null/0/"" for missing values.`
  );
  try {
    const clean = text.replace(/```json|```/g,"").trim();
    return JSON.parse(clean);
  } catch { return []; }
}

async function createExpense(e) {
  const text = await callClaude(
    `Create a new page in the Notion data source ${EXPENSE_DS} with these properties:
- "지출 내용" (title): "${e.content}"
- "품의 날짜": "${e.date}"
- "수량": ${Number(e.qty)||1}
- "단가": ${Number(e.unitPrice)||0}
- "지급 날짜": "${e.payDate||e.date}"
- "지급 금액": ${Number(e.payAmount)||(Number(e.qty)*Number(e.unitPrice))||0}
- "비고": "${e.memo||""}"
- "영수증 제출": ${e.receiptDone ? "true" : "false"}
After creating, return ONLY JSON: {"ok":true,"pageUrl":"<the new page url>"}`
  );
  try { return JSON.parse(text.replace(/```json|```/g,"").trim()); }
  catch { return { ok: false }; }
}

async function updateExpense(pageUrl, e) {
  const text = await callClaude(
    `Update the Notion page at URL: ${pageUrl}
Set these properties:
- "지출 내용" (title): "${e.content}"
- "품의 날짜": "${e.date}"
- "수량": ${Number(e.qty)||1}
- "단가": ${Number(e.unitPrice)||0}
- "지급 날짜": "${e.payDate||e.date}"
- "지급 금액": ${Number(e.payAmount)||(Number(e.qty)*Number(e.unitPrice))||0}
- "비고": "${e.memo||""}"
- "영수증 제출": ${e.receiptDone ? "true" : "false"}
Return ONLY JSON: {"ok":true}`
  );
  try { return JSON.parse(text.replace(/```json|```/g,"").trim()); }
  catch { return { ok: false }; }
}

async function deleteExpense(pageUrl) {
  const text = await callClaude(
    `Move the Notion page at URL: ${pageUrl} to trash (delete it).
Return ONLY JSON: {"ok":true}`
  );
  try { return JSON.parse(text.replace(/```json|```/g,"").trim()); }
  catch { return { ok: false }; }
}

async function updateBudgetAmount(pageUrl, amount) {
  const text = await callClaude(
    `Update the Notion page at URL: ${pageUrl}
Set "예산현액" property to: ${Number(amount)||0}
Return ONLY JSON: {"ok":true}`
  );
  try { return JSON.parse(text.replace(/```json|```/g,"").trim()); }
  catch { return { ok: false }; }
}

// ─── 메인 컴포넌트 ─────────────────────────────────────────────────
export default function App() {
  const [budgets,   setBudgets]   = useState([]);
  const [expenses,  setExpenses]  = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [saving,    setSaving]    = useState(false);
  const [tab,       setTab]       = useState("overview");
  const [showForm,  setShowForm]  = useState(false);
  const [editingE,  setEditingE]  = useState(null);
  const [filterCat, setFilterCat] = useState("전체");
  const [editBudget,setEditBudget]= useState(false);
  const [budgetDraft,setBudgetDraft]=useState({});
  const [toast,     setToast]     = useState(null);
  const [form, setForm] = useState({ date:"", content:"", category:"인건비", qty:"", unitPrice:"", payDate:"", payAmount:"", memo:"", receiptDone:false });

  const showToast = (msg, type="success") => { setToast({msg,type}); setTimeout(()=>setToast(null),2800); };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [b, e] = await Promise.all([loadBudgets(), loadExpenses()]);
      setBudgets(b);
      setExpenses(e);
    } catch { showToast("데이터 로드 실패", "error"); }
    setLoading(false);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  // ─ 계산
  const totalBudget  = budgets.reduce((s,b)=>s+(b.amount||0),0);
  const totalSpent   = expenses.reduce((s,e)=>s+((e.qty||0)*(e.unitPrice||0)),0);
  const totalPaid    = expenses.reduce((s,e)=>s+(e.payAmount||0),0);
  const getCatBudget = cat => budgets.find(b=>b.category===cat)?.amount||0;
  const getCatSpent  = cat => expenses.filter(e=>e.category===cat).reduce((s,e)=>s+(e.qty||0)*(e.unitPrice||0),0);
  const execRate     = totalBudget>0 ? Math.round(totalSpent/totalBudget*100) : 0;
  const filtered     = filterCat==="전체" ? expenses : expenses.filter(e=>e.category===filterCat);

  // ─ 지출 저장
  const submitForm = async () => {
    if (!form.date||!form.content||!form.qty||!form.unitPrice) { showToast("필수 항목을 입력해 주세요","error"); return; }
    setSaving(true);
    try {
      if (editingE) {
        await updateExpense(editingE.pageUrl, form);
        showToast("수정됐어요 ✓");
      } else {
        await createExpense(form);
        showToast("추가됐어요 ✓");
      }
      setShowForm(false);
      await loadAll();
    } catch { showToast("저장 실패", "error"); }
    setSaving(false);
  };

  const handleDelete = async (e) => {
    if (!window.confirm(`"${e.content}" 을(를) 삭제할까요?`)) return;
    setSaving(true);
    try {
      await deleteExpense(e.pageUrl);
      showToast("삭제됐어요");
      await loadAll();
    } catch { showToast("삭제 실패","error"); }
    setSaving(false);
  };

  const openForm = (e=null) => {
    if (e) { setForm({...e}); setEditingE(e); }
    else   { setForm({date:"",content:"",category:"인건비",qty:"",unitPrice:"",payDate:"",payAmount:"",memo:"",receiptDone:false}); setEditingE(null); }
    setShowForm(true);
  };

  const saveBudgets = async () => {
    setSaving(true);
    try {
      await Promise.all(budgets.map(b => {
        const newAmt = Number(budgetDraft[b.category]??b.amount);
        if (newAmt !== b.amount && b.pageUrl) return updateBudgetAmount(b.pageUrl, newAmt);
        return Promise.resolve();
      }));
      showToast("예산이 저장됐어요 ✓");
      setEditBudget(false);
      await loadAll();
    } catch { showToast("저장 실패","error"); }
    setSaving(false);
  };

  // ─ 스타일
  const S = {
    wrap:   { fontFamily:"'Noto Sans KR',sans-serif", background:"#EEF2F7", minHeight:"100vh", padding:"24px 16px" },
    inner:  { maxWidth:940, margin:"0 auto" },
    card:   { background:"#fff", borderRadius:16, padding:"20px 22px", boxShadow:"0 2px 14px rgba(0,0,0,0.06)", marginBottom:16 },
    th:     { background:"#F8FAFC", color:"#64748B", fontWeight:600, padding:"10px 12px", textAlign:"left", borderBottom:"1.5px solid #E2E8F0", whiteSpace:"nowrap", fontSize:13 },
    td:     { padding:"10px 12px", borderBottom:"1px solid #F1F5F9", verticalAlign:"middle", fontSize:13 },
  };

  if (loading) return (
    <div style={{...S.wrap, display:"flex", alignItems:"center", justifyContent:"center", flexDirection:"column", gap:16}}>
      <div style={{width:48,height:48,border:"4px solid #E2E8F0",borderTop:"4px solid #1E3A5F",borderRadius:"50%",animation:"spin 0.8s linear infinite"}} />
      <p style={{color:"#64748B",fontFamily:"'Noto Sans KR',sans-serif",margin:0}}>노션에서 데이터를 불러오는 중…</p>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  return (
    <div style={S.wrap}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@300;400;500;700&display=swap');
        *{box-sizing:border-box}
        .btn{border:none;border-radius:10px;cursor:pointer;font-weight:600;font-family:'Noto Sans KR',sans-serif;transition:all 0.15s}
        .btn:hover{opacity:0.85;transform:translateY(-1px)}
        .btn:disabled{opacity:0.5;cursor:not-allowed;transform:none}
        .btn-primary{background:#1E3A5F;color:#fff;padding:9px 20px;font-size:13px}
        .btn-sm{background:#F1F5F9;color:#475569;padding:5px 12px;font-size:12px}
        .btn-danger{background:#FEE2E2;color:#DC2626;padding:5px 12px;font-size:12px}
        .btn-ghost{background:transparent;color:#64748B;padding:7px 18px;font-size:13px}
        .tab{padding:7px 18px;border-radius:20px;border:none;cursor:pointer;font-size:13px;font-weight:600;font-family:'Noto Sans KR',sans-serif;transition:all 0.2s}
        .tab.on{background:#1E3A5F;color:#fff}
        .tab:not(.on){background:transparent;color:#64748B}
        .tab:not(.on):hover{background:#E2E8F0}
        .input{width:100%;border:1.5px solid #E2E8F0;border-radius:10px;padding:8px 12px;font-size:13px;outline:none;transition:border 0.2s;font-family:'Noto Sans KR',sans-serif}
        .input:focus{border-color:#1E3A5F}
        .badge{display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:600}
        .pbar{height:7px;border-radius:7px;background:#E2E8F0;overflow:hidden}
        .pfill{height:100%;border-radius:7px;transition:width 0.7s ease}
        tr:hover td{background:#FAFBFD}
        .overlay{position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:200;display:flex;align-items:center;justify-content:center;padding:16px}
        .modal{background:#fff;border-radius:20px;padding:28px;width:100%;max-width:520px;max-height:90vh;overflow-y:auto;box-shadow:0 24px 64px rgba(0,0,0,0.18)}
        .toast{position:fixed;bottom:28px;left:50%;transform:translateX(-50%);padding:12px 24px;border-radius:12px;font-size:14px;font-weight:500;font-family:'Noto Sans KR',sans-serif;z-index:999;box-shadow:0 8px 24px rgba(0,0,0,0.15);animation:fadeup 0.3s ease}
        @keyframes fadeup{from{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translate(-50%,0)}}
      `}</style>

      <div style={S.inner}>
        {/* 헤더 */}
        <div style={{display:"flex",alignItems:"flex-end",justifyContent:"space-between",flexWrap:"wrap",gap:12,marginBottom:22}}>
          <div>
            <p style={{margin:0,fontSize:11,color:"#94A3B8",fontWeight:600,letterSpacing:1}}>RESEARCH BUDGET · 노션 연동</p>
            <h1 style={{margin:"4px 0 0",fontSize:26,fontWeight:700,color:"#1E3A5F"}}>예산 사용 관리</h1>
          </div>
          <div style={{display:"flex",gap:4,background:"#fff",padding:"6px 8px",borderRadius:24,boxShadow:"0 2px 8px rgba(0,0,0,0.07)"}}>
            {[["overview","📊 개요"],["expenses","📋 지출내역"],["budget","💰 예산설정"]].map(([t,l])=>(
              <button key={t} className={`tab ${tab===t?"on":""}`} onClick={()=>setTab(t)}>{l}</button>
            ))}
          </div>
        </div>

        {/* 상단 요약 */}
        <div style={{display:"flex",gap:12,marginBottom:18,flexWrap:"wrap"}}>
          {[
            {label:"총 예산",value:fmt(totalBudget),color:"#1E3A5F",sub:"전체 배정 예산"},
            {label:"지출 총액",value:fmt(totalSpent),color:"#F59E0B",sub:`집행률 ${execRate}%`},
            {label:"지급 총액",value:fmt(totalPaid),color:"#10B981",sub:"실제 지급 완료"},
            {label:"잔액",value:fmt(totalBudget-totalSpent),color:totalBudget-totalSpent>=0?"#3B82F6":"#EF4444",sub:"남은 예산"},
          ].map((s,i)=>(
            <div key={i} style={{...S.card,flex:"1 1 150px",margin:0,padding:"18px 20px"}}>
              <p style={{margin:0,fontSize:11,color:"#94A3B8",fontWeight:600,letterSpacing:0.5}}>{s.label}</p>
              <p style={{margin:"6px 0 2px",fontSize:20,fontWeight:700,color:s.color}}>{s.value}</p>
              <p style={{margin:0,fontSize:11,color:"#94A3B8"}}>{s.sub}</p>
            </div>
          ))}
        </div>

        {/* ── 개요 탭 ── */}
        {tab==="overview" && <>
          <div style={S.card}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
              <h3 style={{margin:0,fontSize:15,fontWeight:700,color:"#1E293B"}}>비목별 예산 현황</h3>
              <button className="btn btn-sm" onClick={loadAll} disabled={loading||saving}>↻ 새로고침</button>
            </div>
            {CATEGORIES.map(cat=>{
              const budget=getCatBudget(cat), spent=getCatSpent(cat);
              const rate=budget>0?Math.min(Math.round(spent/budget*100),100):0;
              const color=CAT_COLOR[cat];
              return (
                <div key={cat} style={{marginBottom:14}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:5,flexWrap:"wrap",gap:4}}>
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <span style={{width:9,height:9,borderRadius:"50%",background:color,display:"inline-block"}}/>
                      <span style={{fontSize:13,fontWeight:600,color:"#334155"}}>{cat}</span>
                    </div>
                    <div style={{display:"flex",gap:12,fontSize:12,flexWrap:"wrap"}}>
                      <span style={{color:"#94A3B8"}}>예산 <b style={{color:"#334155"}}>{fmtN(budget)}</b></span>
                      <span style={{color:"#94A3B8"}}>지출 <b style={{color}}>{fmtN(spent)}</b></span>
                      <span style={{color:"#94A3B8"}}>잔액 <b style={{color:budget-spent<0?"#EF4444":"#10B981"}}>{fmtN(budget-spent)}</b></span>
                      <span className="badge" style={{background:rate>80?"#FEE2E2":"#EFF6FF",color:rate>80?"#DC2626":"#3B82F6"}}>{rate}%</span>
                    </div>
                  </div>
                  <div className="pbar"><div className="pfill" style={{width:`${rate}%`,background:color}}/></div>
                </div>
              );
            })}
          </div>

          <div style={S.card}>
            <h3 style={{margin:"0 0 14px",fontSize:15,fontWeight:700,color:"#1E293B"}}>최근 지출 내역</h3>
            {expenses.length===0
              ? <p style={{color:"#94A3B8",textAlign:"center",padding:"20px 0",margin:0}}>아직 지출 내역이 없어요</p>
              : <div style={{overflowX:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse"}}>
                  <thead><tr>
                    {["품의 날짜","지출 내용","비목","총액","지급 날짜","지급 금액"].map(h=><th key={h} style={{...S.th,textAlign:h.includes("액")?"right":"left"}}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {[...expenses].reverse().slice(0,6).map((e,i)=>(
                      <tr key={i}>
                        <td style={{...S.td,color:"#64748B",whiteSpace:"nowrap"}}>{fmtD(e.date)}</td>
                        <td style={{...S.td,fontWeight:500,color:"#1E293B"}}>{e.content}</td>
                        <td style={S.td}><span className="badge" style={{background:(CAT_COLOR[e.category]||"#888")+"22",color:CAT_COLOR[e.category]||"#888"}}>{e.category||"-"}</span></td>
                        <td style={{...S.td,textAlign:"right",fontWeight:600}}>{fmtN((e.qty||0)*(e.unitPrice||0))}</td>
                        <td style={{...S.td,color:"#64748B",whiteSpace:"nowrap"}}>{fmtD(e.payDate)}</td>
                        <td style={{...S.td,textAlign:"right",color:"#10B981",fontWeight:600}}>{fmtN(e.payAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          </div>
        </>}

        {/* ── 지출내역 탭 ── */}
        {tab==="expenses" && (
          <div style={S.card}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:10}}>
              <h3 style={{margin:0,fontSize:15,fontWeight:700,color:"#1E293B"}}>지출 내역</h3>
              <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                <button className="btn btn-sm" onClick={loadAll} disabled={loading||saving}>↻ 새로고침</button>
                <select className="input" style={{width:"auto",padding:"6px 12px",fontSize:12}} value={filterCat} onChange={e=>setFilterCat(e.target.value)}>
                  <option>전체</option>
                  {CATEGORIES.map(c=><option key={c}>{c}</option>)}
                </select>
                <button className="btn btn-primary" onClick={()=>openForm()} disabled={saving}>+ 지출 추가</button>
              </div>
            </div>
            <div style={{overflowX:"auto"}}>
              <table style={{width:"100%",borderCollapse:"collapse"}}>
                <thead><tr>
                  {["품의 날짜","지출 내용","비목","수량","단가","총액","지급 날짜","지급 금액","영수증","비고",""].map((h,i)=>(
                    <th key={i} style={{...S.th,textAlign:["수량","단가","총액","지급 금액"].includes(h)?"right":"left"}}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {filtered.length===0
                    ? <tr><td colSpan={11} style={{...S.td,textAlign:"center",color:"#94A3B8",padding:"30px 0"}}>지출 내역이 없어요</td></tr>
                    : filtered.map((e,i)=>(
                      <tr key={i}>
                        <td style={{...S.td,color:"#64748B",whiteSpace:"nowrap"}}>{fmtD(e.date)}</td>
                        <td style={{...S.td,fontWeight:500,minWidth:120}}>{e.content}</td>
                        <td style={S.td}><span className="badge" style={{background:(CAT_COLOR[e.category]||"#888")+"22",color:CAT_COLOR[e.category]||"#888"}}>{e.category||"-"}</span></td>
                        <td style={{...S.td,textAlign:"right"}}>{fmtN(e.qty)}</td>
                        <td style={{...S.td,textAlign:"right"}}>{fmtN(e.unitPrice)}</td>
                        <td style={{...S.td,textAlign:"right",fontWeight:600}}>{fmtN((e.qty||0)*(e.unitPrice||0))}</td>
                        <td style={{...S.td,color:"#64748B",whiteSpace:"nowrap"}}>{fmtD(e.payDate)}</td>
                        <td style={{...S.td,textAlign:"right",color:"#10B981",fontWeight:600}}>{fmtN(e.payAmount)}</td>
                        <td style={{...S.td,textAlign:"center"}}>{e.receiptDone?"✅":"⬜"}</td>
                        <td style={{...S.td,color:"#94A3B8",fontSize:12}}>{e.memo}</td>
                        <td style={S.td}>
                          <div style={{display:"flex",gap:4}}>
                            <button className="btn btn-sm" onClick={()=>openForm(e)} disabled={saving}>수정</button>
                            <button className="btn btn-danger" onClick={()=>handleDelete(e)} disabled={saving}>삭제</button>
                          </div>
                        </td>
                      </tr>
                    ))
                  }
                </tbody>
                {filtered.length>0 && (
                  <tfoot>
                    <tr style={{background:"#F8FAFC"}}>
                      <td colSpan={5} style={{...S.td,fontWeight:700,color:"#334155"}}>합계</td>
                      <td style={{...S.td,textAlign:"right",fontWeight:700,color:"#1E3A5F"}}>{fmtN(filtered.reduce((s,e)=>s+(e.qty||0)*(e.unitPrice||0),0))}</td>
                      <td/>
                      <td style={{...S.td,textAlign:"right",fontWeight:700,color:"#10B981"}}>{fmtN(filtered.reduce((s,e)=>s+(e.payAmount||0),0))}</td>
                      <td colSpan={3}/>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}

        {/* ── 예산설정 탭 ── */}
        {tab==="budget" && (
          <div style={S.card}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
              <h3 style={{margin:0,fontSize:15,fontWeight:700,color:"#1E293B"}}>예산 설정</h3>
              {!editBudget
                ? <div style={{display:"flex",gap:8}}>
                    <button className="btn btn-sm" onClick={loadAll} disabled={loading||saving}>↻ 새로고침</button>
                    <button className="btn btn-primary" onClick={()=>{ setBudgetDraft(Object.fromEntries(CATEGORIES.map(c=>[c,getCatBudget(c)]))); setEditBudget(true); }}>수정</button>
                  </div>
                : <div style={{display:"flex",gap:8}}>
                    <button className="btn btn-ghost" onClick={()=>setEditBudget(false)}>취소</button>
                    <button className="btn btn-primary" onClick={saveBudgets} disabled={saving}>{saving?"저장 중…":"노션에 저장"}</button>
                  </div>
              }
            </div>
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              {CATEGORIES.map(cat=>{
                const budget=getCatBudget(cat), spent=getCatSpent(cat), color=CAT_COLOR[cat];
                return (
                  <div key={cat} style={{display:"flex",alignItems:"center",gap:14,padding:"14px 16px",borderRadius:12,border:"1.5px solid #E2E8F0"}}>
                    <span style={{width:10,height:10,borderRadius:"50%",background:color,display:"inline-block",flexShrink:0}}/>
                    <span style={{fontSize:13,fontWeight:600,color:"#334155",width:110,flexShrink:0}}>{cat}</span>
                    <div style={{flex:1}}>
                      {editBudget
                        ? <input className="input" type="number" value={budgetDraft[cat]??budget} onChange={e=>setBudgetDraft({...budgetDraft,[cat]:e.target.value})} style={{maxWidth:160}}/>
                        : <span style={{fontWeight:700,fontSize:15,color:"#1E293B"}}>{fmt(budget)}</span>
                      }
                    </div>
                    <div style={{fontSize:12,color:"#94A3B8",textAlign:"right",display:"flex",gap:14,flexWrap:"wrap"}}>
                      <span>지출 <b style={{color}}>{fmt(spent)}</b></span>
                      <span>잔액 <b style={{color:budget-spent>=0?"#10B981":"#EF4444"}}>{fmt(budget-spent)}</b></span>
                    </div>
                  </div>
                );
              })}
              <div style={{padding:"14px 16px",borderRadius:12,background:"#F8FAFC",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <span style={{fontWeight:700,color:"#1E293B"}}>총 예산</span>
                <span style={{fontWeight:700,fontSize:16,color:"#1E3A5F"}}>{fmt(totalBudget)}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── 지출 입력 모달 ── */}
      {showForm && (
        <div className="overlay" onClick={e=>e.target===e.currentTarget&&!saving&&setShowForm(false)}>
          <div className="modal">
            <h3 style={{margin:"0 0 20px",fontSize:16,fontWeight:700,color:"#1E293B"}}>{editingE?"지출 내역 수정":"지출 내역 추가"}</h3>
            <div style={{display:"flex",flexDirection:"column",gap:12}}>
              <div style={{display:"flex",gap:10}}>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>품의 날짜 *</label>
                  <input className="input" type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/>
                </div>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>비목 *</label>
                  <select className="input" value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>
                    {CATEGORIES.map(c=><option key={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>지출 내용 *</label>
                <input className="input" placeholder="예: 연구원 인건비" value={form.content} onChange={e=>setForm({...form,content:e.target.value})}/>
              </div>
              <div style={{display:"flex",gap:10}}>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>수량 *</label>
                  <input className="input" type="number" placeholder="1" value={form.qty} onChange={e=>setForm({...form,qty:e.target.value})}/>
                </div>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>단가 *</label>
                  <input className="input" type="number" placeholder="0" value={form.unitPrice} onChange={e=>setForm({...form,unitPrice:e.target.value})}/>
                </div>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>총액</label>
                  <input className="input" readOnly value={form.qty&&form.unitPrice?fmtN(Number(form.qty)*Number(form.unitPrice)):""} style={{background:"#F8FAFC",color:"#1E3A5F",fontWeight:700}}/>
                </div>
              </div>
              <div style={{display:"flex",gap:10}}>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>지급 날짜</label>
                  <input className="input" type="date" value={form.payDate} onChange={e=>setForm({...form,payDate:e.target.value})}/>
                </div>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>지급 금액</label>
                  <input className="input" type="number" placeholder="비워두면 총액과 동일" value={form.payAmount} onChange={e=>setForm({...form,payAmount:e.target.value})}/>
                </div>
              </div>
              <div style={{display:"flex",gap:10}}>
                <div style={{flex:1}}>
                  <label style={{fontSize:11,color:"#64748B",fontWeight:600,display:"block",marginBottom:4}}>비고</label>
                  <input className="input" placeholder="메모" value={form.memo} onChange={e=>setForm({...form,memo:e.target.value})}/>
                </div>
                <div style={{display:"flex",alignItems:"flex-end",paddingBottom:2}}>
                  <label style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer",fontSize:13,color:"#475569",fontWeight:500}}>
                    <input type="checkbox" checked={form.receiptDone} onChange={e=>setForm({...form,receiptDone:e.target.checked})} style={{width:16,height:16}}/>
                    영수증 제출
                  </label>
                </div>
              </div>
            </div>
            <div style={{display:"flex",gap:8,marginTop:22,justifyContent:"flex-end"}}>
              <button className="btn btn-ghost" onClick={()=>setShowForm(false)} disabled={saving}>취소</button>
              <button className="btn btn-primary" onClick={submitForm} disabled={saving}>{saving?"노션에 저장 중…":editingE?"수정 완료":"노션에 추가"}</button>
            </div>
          </div>
        </div>
      )}

      {/* 토스트 */}
      {toast && <div className="toast" style={{background:toast.type==="error"?"#FEF2F2":"#F0FDF4",color:toast.type==="error"?"#DC2626":"#16A34A",border:`1px solid ${toast.type==="error"?"#FECACA":"#BBF7D0"}`}}>{toast.msg}</div>}
    </div>
  );
}
