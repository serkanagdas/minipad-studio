"use strict";
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let tables = {keyboard:{}, consumer:{}};
let deviceState = null;
let currentLayer = 1;
let selected = {layer:1, idx:1};
let drafts = {};           // "layer|idx" -> action
let edit = null;           // working copy for selected slot
let selPair = 0;
let ledMode = 4, ledColorA = 5;
let encRot = {}; // base idx (16/19) -> knob rotation degrees

const MODS = [[1,"LCtrl"],[2,"LShift"],[4,"LAlt"],[8,"LGui"],[16,"RCtrl"],[32,"RShift"],[64,"RAlt"],[128,"RGui"]];
const WHEEL_MODS = [[1,"Ctrl"],[2,"Shift"],[4,"Alt"]];
const ENC_SLOTS = [
  {idx:16, name:"Döner 1 · Saat yönü →"}, {idx:17, name:"Döner 1 · Basma ↓"}, {idx:18, name:"Döner 1 · ← Saat tersi"},
  {idx:19, name:"Döner 2 · Saat yönü →"}, {idx:20, name:"Döner 2 · Basma ↓"}, {idx:21, name:"Döner 2 · ← Saat tersi"},
];
const LED_COLORS = [
  {v:1,name:"Kırmızı",css:"#ef4444"},{v:2,name:"Turuncu",css:"#f97316"},{v:3,name:"Sarı",css:"#eab308"},
  {v:4,name:"Yeşil",css:"#22c55e"},{v:5,name:"Camgöbeği",css:"#06b6d4"},{v:6,name:"Mavi",css:"#3b82f6"},
  {v:7,name:"Mor",css:"#a855f7"},
];

function keyName(code){ return tables.keyboard[String(code)] || ("0x"+Number(code).toString(16).toUpperCase()); }
function mediaName(code){ return tables.consumer[String(code)] || ("Medya 0x"+Number(code).toString(16).toUpperCase()); }
function modText(mask, bits=MODS){ return bits.filter(([b])=>mask&b).map(([,n])=>n); }

function describe(a){
  if(!a) return "(boş)";
  let s = "(boş)";
  if(a.type===1){
    const parts=(a.pairs||[]).map(p=>{ const m=modText(p.mod); return (m.length?m.join("+")+"+":"")+keyName(p.usage); });
    s = parts.length?parts.join(" + "):"(boş)";
  } else if(a.type===2){
    s = mediaName(a.usage);
  } else if(a.type===3){
    if(a.mouse===1) s="Mouse Sol"; else if(a.mouse===2) s="Mouse Orta"; else if(a.mouse===4) s="Mouse Sağ";
    else { const m=modText(a.wheel_mod||0,WHEEL_MODS); s=(m.length?m.join("+")+"+":"")+(a.wheel_dir===-1||a.wheel_dir===255?"Tekerlek Aşağı":"Tekerlek Yukarı"); }
  }
  if(a.delay) s += " · "+a.delay+"ms";
  return s;
}
function norm(a){
  if(!a) return {type:0,delay:0};
  if(a.type===1) return {type:1,delay:a.delay||0,pairs:(a.pairs||[]).map(p=>({mod:p.mod||0,usage:p.usage||0}))};
  if(a.type===2) return {type:2,delay:a.delay||0,usage:a.usage||0};
  if(a.type===3){
    if(a.mouse) return {type:3,delay:a.delay||0,mouse:a.mouse};
    return {type:3,delay:a.delay||0,mouse:0,wheel_mod:a.wheel_mod||0,wheel_dir:(a.wheel_dir===-1||a.wheel_dir===255)?-1:1};
  }
  return {type:0,delay:0};
}
function deviceAction(layer, idx){
  const r = deviceState && deviceState.layers && deviceState.layers[String(layer)] &&
            deviceState.layers[String(layer)][String(idx)];
  return r ? norm(r) : null;
}
function slotKey(layer,idx){ return layer+"|"+idx; }
function currentAction(layer,idx){ return drafts[slotKey(layer,idx)] || deviceAction(layer,idx); }
function isPending(layer,idx){
  const d = drafts[slotKey(layer,idx)];
  return !!d && JSON.stringify(norm(d)) !== JSON.stringify(deviceAction(layer,idx)||{type:0,delay:0});
}
function setStatus(msg){ $("#status-line").textContent = msg; }

async function loadTables(){
  const r = await fetch("/api/tables"); tables = await r.json();
  buildPickers(); buildMods(); buildLed();
}
async function refresh(){
  setStatus("Cihaz okunuyor…");
  let serverDown = false;
  try{
    const r = await fetch("/api/state"); deviceState = await r.json();
  }catch(e){ serverDown = true; deviceState = {connected:false, error:String(e)}; }
  const pill = $("#conn");
  if(serverDown){
    pill.className = "pill err";
    pill.textContent = "Uygulama çalışmıyor";
    setStatus("Yerel sunucuya ulaşılamıyor — MiniPad Studio uygulaması kapalı. Masaüstündeki 'MiniPad Studio' kısayolunu başlatıp bu sayfayı yenile (Ctrl+F5).");
  }else if(deviceState.connected){
    pill.className = "pill ok";
    pill.textContent = `Bağlı · PID ${deviceState.pid} · ${deviceState.keynum} tuş · ${deviceState.encoders} döner`;
    setStatus("Cihaz okundu. Değişiklikler sağ panelden işaretlenir, \"Cihaza yaz\" ile uygulanır.");
  }else{
    pill.className = "pill err";
    pill.textContent = "Cihaz bulunamadı";
    setStatus("Hata: " + (deviceState.error||"bilinmiyor") + " — Klavyenin USB ile takılı olduğundan emin ol.");
  }
  renderAll();
}

function slotButton(layer, idx, mainLabel){
  const a = currentAction(layer, idx);
  const b = document.createElement("button");
  b.className = "key-btn" + (selected.layer===layer && selected.idx===idx ? " selected" : "");
  b.innerHTML = `<span class="num">${idx}</span>` + (isPending(layer,idx)?`<span class="pendot">●</span>`:"") +
    `<span class="lab">${escapeHtml(describe(a))}</span><span class="lay">${escapeHtml(mainLabel||"")}</span>`;
  b.onclick = ()=>{ selected={layer,idx}; selPair=0; loadEdit(); renderGrid(); };
  return b;
}
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

function renderGrid(){
  $$("#layer-tabs button").forEach(b=>b.classList.toggle("on", Number(b.dataset.layer)===currentLayer));
  const g = $("#key-grid"); g.innerHTML = "";
  const n = (deviceState && deviceState.keynum) || 12;
  for(let i=1;i<=n;i++){
    const b = slotButton(currentLayer, i, "Tuş "+i);
    b.classList.add("key-slot");
    g.appendChild(b);
  }
  renderEncoders();
  updatePendingBar();
}

/* ---- rotary encoder knobs ---- */
function selectSlot(idx, rerender=true){
  selected = {layer: currentLayer, idx}; selPair = 0; loadEdit();
  if(rerender) renderGrid(); else highlightEnc();
}
function applyRotation(base){
  const k = document.querySelector(`.knob[data-base="${base}"]`);
  if(k) k.style.setProperty("--rot", (encRot[base]||0) + "deg");
}
function highlightEnc(){
  $$(".knob-act").forEach(el=>{
    el.classList.toggle("on", selected.layer===currentLayer && Number(el.dataset.idx)===selected.idx);
  });
  $$(".enc-unit").forEach(u=>{
    const b = Number(u.querySelector(".knob").dataset.base);
    u.classList.toggle("sel", [b,b+1,b+2].includes(selected.idx) && selected.layer===currentLayer);
  });
}
function rotateEnc(base, dir){
  encRot[base] = (encRot[base]||0) + dir*30;
  selectSlot(base + (dir>0 ? 0 : 2));
}
function pressEnc(base){
  const k = document.querySelector(`.knob[data-base="${base}"]`);
  if(k){ k.style.setProperty("--press","0.93"); }
  selectSlot(base+1, false);
  setTimeout(()=>{ if(k) k.style.setProperty("--press","1"); highlightEnc(); }, 180);
}
function actLabel(kind, idx){
  const names = {ccw:"↺ Saat tersi", press:"⬤ Basma", cw:"Saat yönü ↻"};
  return `<span class="t">${names[kind]}</span><span class="a">${escapeHtml(describe(currentAction(currentLayer, idx)))}</span>` +
         (isPending(currentLayer, idx) ? `<span class="pendot">●</span>` : "");
}
function renderEncoders(){
  const eg = $("#enc-grid"); eg.innerHTML = "";
  const encCount = (deviceState && deviceState.encoders) || 0;
  document.querySelector(".enc-title").style.display = encCount ? "" : "none";
  for(let e=0; e<encCount; e++){
    const base = 16 + e*3;
    const unit = document.createElement("div");
    unit.className = "enc-unit";
    unit.innerHTML = `
      <div class="enc-name">Döner düğme ${e+1}</div>
      <div class="knob-wrap">
        <div class="knob-ticks"></div>
        <div class="knob" data-base="${base}" tabindex="0" role="slider"
             aria-label="Döner düğme ${e+1}: sürükle, tekerlek çevir veya ok tuşları; ortasına bas">
          <div class="knob-pointer"></div>
          <div class="knob-cap"></div>
        </div>
      </div>
      <div class="enc-acts">
        <span class="knob-act left"  data-idx="${base+2}">${actLabel("ccw", base+2)}</span>
        <span class="knob-act"       data-idx="${base+1}">${actLabel("press", base+1)}</span>
        <span class="knob-act right" data-idx="${base}">${actLabel("cw", base)}</span>
      </div>`;
    eg.appendChild(unit);

    const knob = unit.querySelector(".knob");
    knob.style.setProperty("--rot", (encRot[base]||0) + "deg");
    unit.querySelectorAll(".knob-act").forEach(el=>{
      el.addEventListener("click", ()=>{
        const idx = Number(el.dataset.idx);
        if(idx === base) rotateEnc(base, 1);
        else if(idx === base+2) rotateEnc(base, -1);
        else pressEnc(base);
      });
    });
    knob.addEventListener("wheel", ev=>{
      ev.preventDefault();
      rotateEnc(base, ev.deltaY < 0 ? 1 : -1);
    }, {passive:false});
    knob.addEventListener("keydown", ev=>{
      if(ev.key==="ArrowRight"||ev.key==="ArrowUp"){ ev.preventDefault(); rotateEnc(base,1); }
      else if(ev.key==="ArrowLeft"||ev.key==="ArrowDown"){ ev.preventDefault(); rotateEnc(base,-1); }
      else if(ev.key==="Enter"||ev.key===" "){ ev.preventDefault(); pressEnc(base); }
    });

    let drag = null;
    knob.addEventListener("pointerdown", ev=>{
      ev.preventDefault();
      knob.focus({preventScroll:true});
      if(knob.setPointerCapture) knob.setPointerCapture(ev.pointerId);
      const r = knob.getBoundingClientRect();
      const cx = r.left + r.width/2, cy = r.top + r.height/2;
      drag = {cx, cy, sx: ev.clientX, sy: ev.clientY,
              startAng: Math.atan2(ev.clientY-cy, ev.clientX-cx) * 180/Math.PI,
              startRot: encRot[base]||0, lastSteps: 0, moved: false};
      knob.classList.add("dragging");
    });
    knob.addEventListener("pointermove", ev=>{
      if(!drag) return;
      if(Math.hypot(ev.clientX-drag.sx, ev.clientY-drag.sy) > 6) drag.moved = true;
      let ang = Math.atan2(ev.clientY-drag.cy, ev.clientX-drag.cx) * 180/Math.PI;
      let diff = ang - drag.startAng;
      if(diff > 180) diff -= 360; else if(diff < -180) diff += 360;
      encRot[base] = drag.startRot + diff;
      applyRotation(base);
      const steps = Math.round(diff/30);
      if(steps !== drag.lastSteps){
        const dir = steps > drag.lastSteps ? 1 : -1;
        selected = {layer: currentLayer, idx: base + (dir>0 ? 0 : 2)}; selPair = 0;
        loadEdit(); highlightEnc();
        drag.lastSteps = steps;
      }
    });
    const endDrag = ev=>{
      if(!drag) return;
      knob.classList.remove("dragging");
      if(!drag.moved){
        const r = knob.getBoundingClientRect();
        const dx = ev.clientX - drag.cx, dy = ev.clientY - drag.cy;
        const dist = Math.hypot(dx, dy);
        drag = null;
        if(dist < r.width * 0.19) pressEnc(base);
        else rotateEnc(base, dx >= 0 ? 1 : -1);
        return;
      }
      encRot[base] = Math.round((encRot[base]||0)/30) * 30;
      drag = null;
      applyRotation(base);
      renderEncoders();
    };
    knob.addEventListener("pointerup", endDrag);
    knob.addEventListener("pointercancel", ()=>{ drag = null; knob.classList.remove("dragging"); renderEncoders(); });
  }
  highlightEnc();
}

function updatePendingBar(){
  const keys = Object.keys(drafts).filter(k=>{ const [l,i]=k.split("|").map(Number); return isPending(l,i); });
  $("#pending-info").textContent = keys.length ? `${keys.length} değişiklik yazılmayı bekliyor` : "Değişiklik yok";
  $("#btn-apply").disabled = !keys.length;
}

function buildMods(){
  const box = $("#mod-box"); box.innerHTML = "";
  MODS.forEach(([bit,name])=>{
    const l=document.createElement("label");
    l.innerHTML = `<input type="checkbox" data-bit="${bit}"> ${name}`;
    l.querySelector("input").addEventListener("change", e=>{
      if(!edit || edit.type!==1) return;
      ensurePairs();
      let m = edit.pairs[selPair].mod||0;
      m = e.target.checked ? (m|bit) : (m & ~bit);
      edit.pairs[selPair].mod = m;
      stage(); renderChips();
    });
    box.appendChild(l);
  });
  const wb = $("#wheel-mod-box"); wb.innerHTML = "";
  WHEEL_MODS.forEach(([bit,name])=>{
    const l=document.createElement("label");
    l.innerHTML = `<input type="checkbox" data-bit="${bit}"> ${name}`;
    l.querySelector("input").addEventListener("change", e=>{
      if(!edit) return;
      let m = edit.wheel_mod||0;
      m = e.target.checked ? (m|bit) : (m & ~bit);
      edit.wheel_mod = m; stage();
    });
    wb.appendChild(l);
  });
}
function buildPickers(){
  const kb = $("#kb-picker"); kb.innerHTML = "";
  Object.keys(tables.keyboard).sort((a,b)=>a-b).forEach(code=>{
    const b=document.createElement("button");
    b.textContent = tables.keyboard[code]; b.dataset.code = code; b.title = "HID 0x"+Number(code).toString(16).toUpperCase();
    b.onclick = ()=>{ if(!edit) return; edit.type=1; ensurePairs(); edit.pairs[selPair].usage=Number(code); stage(); renderEditor(false); };
    kb.appendChild(b);
  });
  const md = $("#media-picker"); md.innerHTML = "";
  Object.keys(tables.consumer).sort((a,b)=>a-b).forEach(code=>{
    const b=document.createElement("button");
    b.textContent = tables.consumer[code]; b.dataset.code = code;
    b.onclick = ()=>{ if(!edit) return; edit.type=2; edit.usage=Number(code); stage(); renderEditor(false); };
    md.appendChild(b);
  });
}
function buildLed(){
  const m = $("#led-mode"); m.innerHTML = "";
  for(let i=0;i<=5;i++){
    const b=document.createElement("button"); b.textContent="Mod "+i; if(i===ledMode) b.className="on";
    b.onclick=()=>{ ledMode=i; buildLed(); };
    m.appendChild(b);
  }
  const mk = (elId, get, set) => {
    const el=$(elId); el.innerHTML="";
    LED_COLORS.forEach(c=>{
      const b=document.createElement("button");
      b.className="swatch"+(get()===c.v?" on":""); b.style.background=c.css; b.title=c.name;
      b.onclick=()=>{ set(c.v); buildLed(); };
      el.appendChild(b);
    });
  };
  mk("#led-color-a", ()=>ledColorA, v=>ledColorA=v);
}

function ensurePairs(){
  if(!edit.pairs || !edit.pairs.length) edit.pairs=[{mod:0,usage:4}];
  if(selPair>=edit.pairs.length) selPair=edit.pairs.length-1;
}
function stage(){
  if(!edit) return;
  const k = slotKey(selected.layer, selected.idx);
  const n = norm(edit);
  const dev = deviceAction(selected.layer, selected.idx) || {type:0,delay:0};
  if(JSON.stringify(n)===JSON.stringify(dev)) delete drafts[k]; else drafts[k]=n;
  updatePendingBar(); renderGridCountsOnly();
}
function renderGridCountsOnly(){ renderGrid(); }

function loadEdit(){
  const a = currentAction(selected.layer, selected.idx);
  edit = a ? JSON.parse(JSON.stringify(norm(a))) : {type:1,delay:0,pairs:[{mod:0,usage:4}]};
  if(edit.type===1) ensurePairs();
  const isEnc = selected.idx>=16;
  const encName = (ENC_SLOTS.find(s=>s.idx===selected.idx)||{}).name;
  $("#editor-title").textContent = isEnc ? encName : ("Tuş "+selected.idx);
  $("#editor-sub").textContent = `Katman ${selected.layer} · cihaz indeksi ${selected.idx}`;
  renderEditor(true);
}
function renderEditor(rebuildType){
  if(!edit) return;
  const t = edit.type===0?0:edit.type;
  $$("#type-tabs button").forEach(b=>b.classList.toggle("on", Number(b.dataset.type)===t));
  $("#pane-keyboard").hidden = t!==1;
  $("#pane-media").hidden = t!==2;
  $("#pane-mouse").hidden = t!==3;
  if(t===1){ ensurePairs(); renderChips(); syncMods(); syncKbPicker(); }
  if(t===2) syncMediaPicker();
  if(t===3) syncMouse();
  $("#delay-input").value = edit.delay||0;
  $("#editor-current").textContent = "Şu an: " + describe(currentAction(selected.layer,selected.idx));
}
function renderChips(){
  const c = $("#pair-chips"); c.innerHTML="";
  (edit.pairs||[]).forEach((p,i)=>{
    const b=document.createElement("button");
    b.className="chip"+(i===selPair?" on":"");
    const m=modText(p.mod); b.textContent=(m.length?m.join("+")+"+":"")+keyName(p.usage);
    b.onclick=()=>{ selPair=i; renderEditor(false); };
    c.appendChild(b);
  });
}
function syncMods(){
  $$("#mod-box input").forEach(inp=>{
    const bit=Number(inp.dataset.bit);
    inp.checked = !!((edit.pairs[selPair].mod||0)&bit);
  });
}
function syncKbPicker(){
  const cur = edit.pairs[selPair].usage;
  $$("#kb-picker button").forEach(b=>b.classList.toggle("on", Number(b.dataset.code)===cur));
}
function syncMediaPicker(){
  $$("#media-picker button").forEach(b=>b.classList.toggle("on", Number(b.dataset.code)===edit.usage));
}
function syncMouse(){
  $$("#mouse-opts button").forEach(b=>{
    const bm=Number(b.dataset.mouse);
    const on = bm===0 ? (edit.mouse===0 && Number(b.dataset.dir||1)===(edit.wheel_dir===-1?-1:1))
                      : (edit.mouse===bm);
    b.classList.toggle("on", on);
  });
  $$("#wheel-mod-box input").forEach(inp=>{ inp.checked = !!((edit.wheel_mod||0)&Number(inp.dataset.bit)); });
}

function renderAll(){ renderGrid(); loadEdit(); }

async function applyAll(){
  const keys = Object.keys(drafts).filter(k=>{ const [l,i]=k.split("|").map(Number); return isPending(l,i); });
  if(!keys.length) return;
  const actions = {};
  keys.forEach(k=>actions[k]=drafts[k]);
  $("#btn-apply").disabled = true;
  setStatus("Cihaza yazılıyor…");
  try{
    const r = await fetch("/api/apply",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({actions})});
    const data = await r.json();
    if(data.error && !data.connected) throw new Error(data.error);
    deviceState = data; drafts = {};
    renderAll();
    setStatus(`${data.changed_count||0} kayıt cihaza yazıldı ve geri okunarak doğrulandı.`);
  }catch(e){ setStatus("Yazma hatası: "+e); $("#btn-apply").disabled=false; }
}

async function applyLed(){
  setStatus("LED ayarları yazılıyor…");
  try{
    const r = await fetch("/api/apply",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({actions:{}, led:{led_mode:ledMode, color:ledColorA, all_layers:$("#led-all").checked}})});
    const data = await r.json();
    if(data.connected){ deviceState=data; renderAll(); }
    setStatus("LED ayarları cihaza yazıldı. (Cihazdan geri okunamaz.)");
  }catch(e){ setStatus("LED hatası: "+e); }
}

async function downloadBackup(){
  const r = await fetch("/api/backup"); const data = await r.json();
  const blob = new Blob([JSON.stringify(data,null,1)],{type:"application/json"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob);
  a.download="minikey-backup.json"; a.click(); URL.revokeObjectURL(a.href);
  setStatus("Yedek indirildi (tüm katmanların ham kayıtları).");
}
async function restoreFile(file){
  try{
    const data = JSON.parse(await file.text());
    setStatus("Yedek cihaza yazılıyor…");
    const r = await fetch("/api/restore",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
    const out = await r.json();
    if(out.error) throw new Error(out.error);
    deviceState = out; drafts={}; renderAll();
    setStatus(`Yedek yüklendi: ${out.changed_count||0} kayıt güncellendi.`);
  }catch(e){ setStatus("Yükleme hatası: "+e); }
}

document.addEventListener("DOMContentLoaded", async ()=>{
  $$("#layer-tabs button").forEach(b=>b.onclick=()=>{ currentLayer=Number(b.dataset.layer); selected.layer=currentLayer; selPair=0; loadEdit(); renderGrid(); });
  $$("#type-tabs button").forEach(b=>b.onclick=()=>{
    if(!edit) return;
    const t=Number(b.dataset.type); edit.type=t;
    if(t===1) ensurePairs();
    if(t===3 && !edit.mouse && edit.mouse!==0) edit.mouse=1;
    stage(); renderEditor(true);
  });
  $$("#mouse-opts button").forEach(b=>b.onclick=()=>{
    if(!edit) return; edit.type=3;
    const bm=Number(b.dataset.mouse);
    if(bm===0){ edit.mouse=0; edit.wheel_dir=Number(b.dataset.dir||1); if(edit.wheel_mod===undefined) edit.wheel_mod=0; }
    else { edit.mouse=bm; }
    stage(); renderEditor(false);
  });
  $("#pair-add").onclick=()=>{ if(!edit) return; ensurePairs(); edit.pairs.push({mod:0,usage:4}); selPair=edit.pairs.length-1; stage(); renderEditor(false); };
  $("#pair-del").onclick=()=>{ if(!edit||edit.type!==1) return; ensurePairs(); if(edit.pairs.length>1) edit.pairs.splice(selPair,1); selPair=0; stage(); renderEditor(false); };
  $("#delay-input").addEventListener("change", e=>{ if(!edit) return; edit.delay=Math.max(0,Math.min(65535,parseInt(e.target.value||"0",10)||0)); stage(); });
  $("#btn-stage").onclick=()=>{ stage(); setStatus("Değişiklik işaretlendi. Yazmak için aşağıdaki \"Cihaza yaz\" düğmesini kullan."); };
  $("#btn-clear-slot").onclick=()=>{ if(!edit) return; edit={type:0,delay:0}; stage(); renderEditor(true); };
  $("#btn-apply").onclick=applyAll;
  $("#btn-led").onclick=applyLed;
  $("#btn-refresh").onclick=async ()=>{ drafts={}; await refresh(); };
  $("#btn-backup").onclick=downloadBackup;
  $("#file-restore").addEventListener("change", e=>{ if(e.target.files[0]) restoreFile(e.target.files[0]); e.target.value=""; });

  await loadTables();
  await refresh();
});
