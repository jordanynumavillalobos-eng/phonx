"use strict";
const $=id=>document.getElementById(id), $$=s=>document.querySelectorAll(s);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const fmt=s=>{s=Math.max(0,s|0);return (s/60|0)+":"+String(s%60).padStart(2,"0")};
const COL=["#ff2bd6","#9d4bff","#22e8ff","#d8ff3e","#ff7a2b"];
const DIFF={
  chill:{name:"Chill",sub:1,nps:1.3,gap:.36,chord:0,hold:.10,approach:2.1,ghost:false},
  street:{name:"Street",sub:2,nps:2.6,gap:.2,chord:.14,hold:.14,approach:1.7,ghost:false},
  drift:{name:"Drift",sub:4,nps:4.3,gap:.105,chord:.24,hold:.17,approach:1.4,ghost:true}
};
const WIN={perfect:.045,great:.09,good:.135};
const LOOKS={
  full:{name:"Video full",vdim:.85,vblur:0,lane:.35},
  balanced:{name:"Balanceado",vdim:.5,vblur:2,lane:.62},
  pro:{name:"Lectura pro",vdim:.25,vblur:6,lane:.88}
};

/* ---------- ajustes (saneados al cargar) ---------- */
const DEFAULT_KEYS=["KeyA","KeyS","KeyD","KeyF","KeyJ"];
const RESERVED=["Space","ShiftLeft","ShiftRight","Escape","KeyP","KeyR","Tab","Enter","NumpadEnter","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","MetaLeft","MetaRight","ControlLeft","ControlRight","AltLeft","AltRight"];
const validKey=c=>typeof c==="string"&&!RESERVED.includes(c)&&/^(Key[A-Z]|Digit\d|Numpad\d|Semicolon|Quote|Comma|Period|Slash|Backslash|IntlBackslash|BracketLeft|BracketRight|Backquote|Minus|Equal)$/.test(c);
const cfg={v:2,vidOn:true,vdim:.5,vblur:2,lane:.62,fit:"contain",diff:"street",practice:false,rate:1,calm:matchMedia("(prefers-reduced-motion:reduce)").matches,sens:1,speed:1,sfx:false,bg:4,vol:.8,offset:0,keys:[...DEFAULT_KEYS]};
const store={
  get(k){try{const v=JSON.parse(localStorage.getItem(k));return v&&typeof v==="object"?v:{}}catch(e){return {}}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
};
(function sanitize(raw){
  if(Number.isInteger(raw.bg))cfg.bg=Math.abs(raw.bg)%5;
  const num=(k,a,b)=>{if(Number.isFinite(raw[k]))cfg[k]=clamp(raw[k],a,b)};
  num("lane",.25,.92);num("vdim",.1,1);num("vblur",0,12);num("sens",.6,1.5);num("speed",.7,1.6);num("vol",0,1);num("offset",-250,250);
  for(const k of ["vidOn","practice","calm","sfx"])if(typeof raw[k]==="boolean")cfg[k]=raw[k];
  if(["chill","street","drift"].includes(raw.diff))cfg.diff=raw.diff;
  if(raw.v===2&&["cover","contain"].includes(raw.fit))cfg.fit=raw.fit;   // los ajustes antiguos pasan a video completo
  if([1,.85,.7].includes(raw.rate))cfg.rate=raw.rate;
  const k=raw.keys;
  if(Array.isArray(k)&&k.length===5&&k.every(validKey)&&new Set(k).size===5)cfg.keys=[...k];
})(store.get("drift808"));
const save=()=>store.set("drift808",cfg);
const rawOffsets=store.get("drift808.songs"),songOffsets=Array.isArray(rawOffsets)?{}:rawOffsets;
const songKey=(name,duration)=>name.trim().toLowerCase()+"|"+Math.round(duration);

const JCOL={perfect:"#d8ff3e",great:"#22e8ff",good:"#c9a2ff",miss:"#ff4466"};
const REC="drift808.records";
const slot=(diff,custom)=>custom?"json-"+diff:diff;            // un mapa importado no compite con el automático
function getRecord(key,sl){
  const r=(store.get(REC)[key]||{})[sl];
  return r&&Number.isFinite(r.score)&&Number.isFinite(r.acc)?r:null;
}
function showRecord(){
  const r=song&&getRecord(song.key,slot(cfg.diff,song.custom));
  $("record").classList.toggle("hidden",!r);
  if(r)$("record").textContent=`Récord ${DIFF[cfg.diff].name}: ${r.score.toLocaleString("es")} · rango ${r.grade} · ${r.acc.toFixed(1)}%`;
}

/* ---------- audio ---------- */
let AC=null,master=null,analyser=null,spectrum=null;
function audio(){
  if(!AC){
    AC=new (window.AudioContext||window.webkitAudioContext)({latencyHint:"interactive"});
    master=AC.createGain();analyser=AC.createAnalyser();analyser.fftSize=256;analyser.smoothingTimeConstant=.7;
    spectrum=new Uint8Array(analyser.frequencyBinCount);
    master.connect(analyser);analyser.connect(AC.destination);
    master.gain.value=cfg.vol;
  }
  if(AC.state==="suspended")AC.resume();
  return AC;
}

const sfxLast={};
function sfx(bad){                              // directo a la salida: no altera el espectro visual
  if(!cfg.sfx||!AC||!cfg.vol)return;
  const t=AC.currentTime,k=bad?1:0;
  if(t-sfxLast[k]<.035)return;                  // un acorde suena una sola vez
  sfxLast[k]=t;
  const o=AC.createOscillator(),g=AC.createGain(),d=bad?.09:.03;
  o.type=bad?"sawtooth":"triangle";
  o.frequency.setValueAtTime(bad?130:2100,t);o.frequency.exponentialRampToValueAtTime(bad?55:1200,t+d);
  g.gain.setValueAtTime((bad?.16:.11)*cfg.vol,t);g.gain.exponentialRampToValueAtTime(.001,t+d);
  o.connect(g);g.connect(AC.destination);o.start(t);o.stop(t+d+.01);
  o.onended=()=>g.disconnect();
}

/* ---------- análisis: bandas -> onsets adaptativos -> tempo/fase -> corrección de deriva ---------- */
const SR=32000,HOP=256,FPS=SR/HOP;
const BANDS=[                       // sub/kick 40–130 · snare/voz 250–2500 · hi-hat 5–12 kHz
  {f:[["highpass",40],["lowpass",130],["lowpass",130]],win:1024},
  {f:[["highpass",250],["highpass",250],["lowpass",2500],["lowpass",2500]],win:512},
  {f:[["highpass",5000],["highpass",5000],["lowpass",12000]],win:512}];
const median=a=>{const s=[...a].sort((x,y)=>x-y);return s[s.length>>1]||0};
const quantile=(a,q)=>{const s=[...a].sort((x,y)=>x-y);return s[Math.floor((s.length-1)*q)]||0};
const breathe=()=>new Promise(r=>setTimeout(r,0));
async function analyze(buffer){
  const off=new OfflineAudioContext(3,Math.ceil(buffer.duration*SR),SR);
  const src=off.createBufferSource();src.buffer=buffer;
  const merger=off.createChannelMerger(3);
  BANDS.forEach((band,i)=>{
    let n=src;
    for(const [type,f] of band.f){const b=off.createBiquadFilter();b.type=type;b.frequency.value=f;b.Q.value=.707;n.connect(b);n=b}
    n.connect(merger,0,i);
  });
  merger.connect(off.destination);src.start();
  const out=await off.startRendering();
  const frames=Math.floor(out.length/HOP);
  const bands=BANDS.map((band,c)=>detect(out.getChannelData(c),frames,band.win));
  await breathe();
  const an={bands,frames,duration:buffer.duration,warp:[],grid:0};
  Object.assign(an,estimateTempo(bands,frames));
  await breathe();
  fitGrid(an);
  refinePhase(out.getChannelData(0),an);
  an.kicks=bands[0].onsets.filter(o=>o.s>.35);
  return an;
}
function detect(d,frames,win){
  const env=new Float32Array(frames),half=win>>1;
  for(let i=0;i<frames;i++){               // ventana centrada en i·HOP
    const a=Math.max(0,i*HOP-half),b=Math.min(d.length,i*HOP+half);let s=0;
    for(let j=a;j<b;j++)s+=d[j]*d[j];
    env[i]=Math.sqrt(s/Math.max(1,b-a));
  }
  const ref=quantile(env,.99)||1e-6,audible=ref>.003;
  for(let i=0;i<frames;i++)env[i]=audible?Math.min(1,env[i]/ref):0;
  const flux=new Float32Array(frames);
  for(let i=1;i<frames-1;i++)flux[i]=Math.max(0,Math.log1p(40*env[i+1])-Math.log1p(40*env[i-1]));
  // umbral adaptativo: mediana móvil de ±0,4 s
  const nov=new Float32Array(frames),R=Math.round(FPS*.4);let thr=0;
  for(let i=0;i<frames;i++){
    if(i%4===0)thr=1.5*median(flux.subarray(Math.max(0,i-R),Math.min(frames,i+R)))+.04;
    nov[i]=env[i]>.015?Math.max(0,flux[i]-thr):0;
  }
  // normalización local (±4 s) con suelo global: rescata partes suaves sin inflar el ruido
  const block=Math.round(FPS),tops=[];
  for(let i=0;i<frames;i+=block){let m=0;for(let j=i;j<Math.min(frames,i+block);j++)if(nov[j]>m)m=nov[j];tops.push(m)}
  const floor=Math.max(.05,.3*quantile(tops,.9));
  const refs=tops.map((_,i)=>Math.max(floor,quantile(tops.slice(Math.max(0,i-4),i+5),.75)));
  for(let i=0;i<frames;i++)nov[i]=Math.min(1.5,nov[i]/refs[i/block|0]);
  const onsets=[];
  for(let i=4;i<frames-4;i++){
    const v=nov[i];if(v<.15)continue;
    let top=true;for(let j=i-4;j<=i+4;j++)if(nov[j]>v||(j<i&&nov[j]===v)){top=false;break}
    if(top){const a=nov[i-1],c=nov[i+1],den=a-2*v+c;onsets.push({t:(i+(den?.5*(a-c)/den:0))/FPS,s:v})}
  }
  return {env,flux:nov,onsets};
}
function lerpAt(a,x){const i=x|0,f=x-i;return (a[i]||0)*(1-f)+(a[i+1]||0)*f}
function estimateTempo(bands,frames){
  const on=new Float32Array(frames);
  for(let i=0;i<frames;i++)on[i]=bands[0].flux[i]+.45*bands[1].flux[i]+.15*bands[2].flux[i];
  let best=140,bs=-1;
  for(let bpm=70;bpm<=185;bpm+=.5){
    const lag=FPS*60/bpm;let s=0,n=0;
    for(let i=0;i+lag*2+1<frames;i++){if(on[i]<.05)continue;s+=on[i]*(lerpAt(on,i+lag)+.5*lerpAt(on,i+lag*2));n++}
    s=(n?s/n:0)*Math.exp(-.5*Math.pow(Math.log2(bpm/140)/.6,2));
    if(s>bs){bs=s;best=bpm}
  }
  const smooth=new Float32Array(frames);
  for(let i=1;i<frames-1;i++)smooth[i]=Math.max(on[i],.6*on[i-1],.6*on[i+1]);
  const span=Math.min(frames,Math.round(FPS*60));      // fase inicial con el primer minuto
  let bpm=best,phase=0,top=-1;
  for(let c=best*.98;c<=best*1.02;c+=.05){
    const P=FPS*60/c;
    for(let ph=0;ph<P;ph++){
      let s=0,n=0;for(let x=ph;x<span-1;x+=P){s+=lerpAt(smooth,x);n++}
      s/=n||1;if(s>top){top=s;bpm=c;phase=ph}
    }
  }
  return {bpm,phase:phase/FPS};
}
const corrAt=(an,t)=>{
  const w=an.warp;if(!w.length)return 0;
  if(t<=w[0].t)return w[0].c;
  for(let i=1;i<w.length;i++)if(t<=w[i].t){const a=w[i-1],b=w[i];return a.c+(b.c-a.c)*(t-a.t)/(b.t-a.t)}
  return w[w.length-1].c;
};
// x = número de pulso. an.grid es el ajuste fino manual (s), separado de la fase detectada
const gridT=(an,x)=>{const t=an.phase+x*60/an.bpm;return t+corrAt(an,t)+an.grid};
const beatAt=(an,t)=>(t-an.grid-corrAt(an,t-an.grid)-an.phase)*an.bpm/60;      // inversa aproximada
function fitGrid(an){
  const ons=[...an.bands[0].onsets,...an.bands[1].onsets.map(o=>({t:o.t,s:o.s*.5}))].sort((a,b)=>a.t-b.t);
  let step=15/an.bpm,phase=an.phase;                      // rejilla de semicorcheas
  // mínimos cuadrados sobre horizontes crecientes: elimina la deriva acumulada
  let q=0;
  for(const H of [20,40,80,160,1e9])for(let it=0;it<2;it++){
    let W=0,K=0,T=0,KK=0,KT=0,n=0;
    for(const o of ons){
      if(o.t>H)break;
      const k=Math.round((o.t-phase)/step);
      if(Math.abs(o.t-phase-k*step)>Math.min(.045,step*.4))continue;
      const w=o.s*(((k%4)+4)%4===0?2:1);
      W+=w;K+=w*k;T+=w*o.t;KK+=w*k*k;KT+=w*k*o.t;n++;
    }
    const den=W*KK-K*K;if(n<8||!den)continue;
    const ns=(W*KT-K*T)/den;
    const inliers=n/Math.max(1,ons.filter(o=>o.t<=H).length);
    if(H>40&&inliers<q*.9)continue;
    if(Math.abs(ns/step-1)<.015){step=ns;phase=(T-ns*K)/W;q=Math.max(q,inliers)}
  }
  const beat=step*4;
  an.bpm=60/beat;an.phase=((phase%beat)+beat)%beat;
  // microvariaciones de tempo: seguidor de fase con velocidad (ventanas de 8 s cada 4 s)
  let c=0,v=0;const warp=[];
  for(let a=0;a<an.duration;a+=4){
    const pred=c+v,r=[];
    for(const o of ons){
      if(o.t<a-2||o.t>=a+6)continue;
      const x=o.t-pred-an.phase,d=x-Math.round(x/step)*step;
      if(Math.abs(d)<Math.min(.035,step*.35))r.push(d);
    }
    if(r.length>=6){
      let m=median(r);if(Math.abs(m)<.003)m=0;
      c=pred+m;v=clamp(v*.9+m*.25,-.03,.03);
    }else v*=.5;
    warp.push({t:a+2,c});
  }
  an.warp=warp;
  pickBeat(an);
}
// entre las 4 semicorcheas posibles, el pulso es donde más pegan bombo y caja
function pickBeat(an){
  const beat=60/an.bpm,rise=(b,i)=>Math.max(0,(an.bands[b].env[i+2]||0)-(an.bands[b].env[i-2]||0));
  const score=[0,1,2,3].map(j=>{
    let s=0;
    for(let k=0;;k++){
      const i=Math.round(gridT(an,k+j/4)*FPS);if(i>=an.frames-3)break;
      let l=0,m=0;for(let d=-2;d<=2;d++){l=Math.max(l,rise(0,i+d));m=Math.max(m,rise(1,i+d))}
      s+=l+m;
    }
    return s;
  });
  const j=score.indexOf(Math.max(...score));
  if(score[j]>score[0]*1.05)an.phase=(an.phase+j*beat/4)%beat;
}
// fija la fase al inicio real del golpe grave, muestra a muestra
function refinePhase(d,an){
  const beat=60/an.bpm,diffs=[],w=Math.round(SR*.06);
  for(let k=0;;k++){
    const t=gridT(an,k),c=Math.round(t*SR);
    if(c+w>=d.length)break;
    const a=Math.max(0,c-w);
    let peak=0;for(let i=a;i<c+w;i++)if(Math.abs(d[i])>peak)peak=Math.abs(d[i]);
    let before=0;for(let i=a;i<a+w/4;i++)before=Math.max(before,Math.abs(d[i]));
    if(peak<.05||before>peak*.3)continue;           // solo golpes limpios
    let i=a;while(i<c+w&&Math.abs(d[i])<peak*.2)i++;
    diffs.push(i/SR-FILTER_DELAY-t);
  }
  if(diffs.length>=8)an.phase=(((an.phase+median(diffs))%beat)+beat)%beat;
}
const FILTER_DELAY=.004;
function rng(seed){return()=>{seed=(seed+0x6D2B79F5)|0;let t=Math.imul(seed^seed>>>15,1|seed);t^=t+Math.imul(t^t>>>7,61|t);return((t^t>>>14)>>>0)/4294967296}}

function buildMap(an,diffKey,sens){
  const D=DIFF[diffKey],beat=60/an.bpm,step=beat/D.sub,rand=rng(Math.round(an.duration*1000)+D.sub);
  const win=Math.min(.05,step*.45);
  const peak=(flux,t)=>{let m=0;const a=Math.max(0,Math.round((t-win)*FPS)),b=Math.min(an.frames-1,Math.round((t+win)*FPS));for(let i=a;i<=b;i++)if(flux[i]>m)m=flux[i];return m};
  const slots=[];
  for(let k=-D.sub*(2+Math.ceil(Math.max(0,an.grid)/beat)),t=gridT(an,k/D.sub);t<an.duration-.3;k++,t=gridT(an,k/D.sub)){
    if(t<.25)continue;
    const a=t-an.grid;                       // el audio se mira sin el ajuste manual
    const l=peak(an.bands[0].flux,a),m=peak(an.bands[1].flux,a),h=peak(an.bands[2].flux,a);
    const onBeat=k%D.sub===0,half=D.sub>1&&k%(D.sub/2)===0;
    const score=(l+.55*m+.25*h)*(onBeat?1.2:half?1.05:.9);
    slots.push({k,t,l,m,h,score});
  }
  // cupo de notas por ventana de 2 compases, según la energía local
  const span=8*D.sub,chosen=[];
  const floor=.32/sens;
  for(let i=0;i<slots.length;i+=span){
    const part=slots.slice(i,i+span);
    let e=0;for(const s of part){const f=clamp(((s.t-an.grid)*FPS)|0,0,an.frames-1);e+=an.bands[0].env[f]+an.bands[1].env[f]}
    e/=part.length||1;
    const quota=Math.round(D.nps*sens*part.length*step*clamp(.45+e,.45,1.25));
    const picked=[];
    for(const s of [...part].sort((a,b)=>b.score-a.score||a.k-b.k)){
      if(picked.length>=quota||s.score<floor)break;
      if(picked.every(p=>Math.abs(p.t-s.t)>=D.gap-.004))picked.push(s);
    }
    chosen.push(...picked.sort((a,b)=>a.t-b.t));
  }
  // carriles, acordes y notas largas
  const notes=[],busy=[0,0,0,0,0],memory=new Map();
  let last=-1,lastT=-9;
  for(let i=0;i<chosen.length;i++){
    const s=chosen[i],next=chosen[i+1];
    const group=s.l>=s.m&&s.l>.35?[0,1,2]:s.m>=s.h?[2,3,4]:[1,3,4];
    const key=(s.k/(32*D.sub)|0)%3+":"+(s.k%(8*D.sub))+":"+group[0]; // patrón de 2 compases, varía por sección
    let lane=memory.get(key);
    if(lane===undefined){lane=group[rand()*3|0];memory.set(key,lane)}
    if(diffKey==="chill"&&last>=0&&Math.abs(lane-last)>2)lane=last+Math.sign(lane-last)*2;
    if(lane===last&&s.t-lastT<.3)lane=lane===4?3:lane+1;
    const free=[0,1,2,3,4].filter(x=>busy[x]<=s.t-.05);
    if(!free.length)continue;
    if(!free.includes(lane))lane=free.reduce((a,b)=>Math.abs(b-lane)<Math.abs(a-lane)?b:a);
    let dur=0;
    const room=next?next.t-s.t:beat*2;
    const reach=diffKey==="chill"?room-step*.5:Math.max(room-step*.5,beat);
    if(reach>=beat*.9&&rand()<D.hold){
      const run=sustained(an,s.t-an.grid,Math.min(beat*2,reach));      // solo si la energía se mantiene de verdad
      const q=Math.floor(run/(beat/2)+.15)*(beat/2);
      if(q>=Math.max(.35,beat*.9))dur=Math.min(q,reach);
    }
    notes.push({t:s.t,lane,dur});
    busy[lane]=s.t+dur+(dur?.12:0);
    if(D.chord&&s.l>.55&&s.m>.4&&rand()<D.chord*2){
      const opts=[lane-2,lane+2,lane-1,lane+1].filter(x=>x>=0&&x<5&&busy[x]<=s.t-.05);
      if(opts.length){const c=opts[rand()*Math.min(2,opts.length)|0];notes.push({t:s.t,lane:c,dur:0});busy[c]=s.t}
    }
    last=lane;lastT=s.t;
  }
  return notes;
}

function sustained(an,t,max){
  const e=f=>Math.max(an.bands[0].env[f]||0,an.bands[1].env[f]||0);
  const at=Math.round(t*FPS);let ref=0;
  for(let f=at;f<at+FPS*.12;f++)ref=Math.max(ref,e(f));
  if(ref<.3)return 0;
  let last=at,gap=0;
  for(let f=at;f<=at+max*FPS&&f<an.frames;f++){
    if(e(f)>=ref*.55){last=f;gap=0}else if(++gap>FPS*.07)break;
  }
  return (last-at)/FPS;
}

/* ---------- pista demo sintetizada (original) ---------- */
async function makeDemo(){
  const bpm=140,beat=60/bpm,bars=36,dur=bars*4*beat+1.5;
  const c=new OfflineAudioContext(2,Math.ceil(dur*44100),44100);
  const out=c.createDynamicsCompressor();out.threshold.value=-10;out.connect(c.destination);
  const gain=(t,v,d,dest=out)=>{const g=c.createGain();g.gain.setValueAtTime(.0001,t);g.gain.linearRampToValueAtTime(v,t+.004);g.gain.exponentialRampToValueAtTime(.001,t+d);g.connect(dest);return g};
  const osc=(type,f,t,d,dest)=>{const o=c.createOscillator();o.type=type;o.frequency.setValueAtTime(f,t);o.connect(dest);o.start(t);o.stop(t+d+.02);return o};
  const nbuf=c.createBuffer(1,44100,44100),nd=nbuf.getChannelData(0),r=rng(808);
  for(let i=0;i<nd.length;i++)nd[i]=r()*2-1;
  const noise=(t,d,v,type,f)=>{const s=c.createBufferSource();s.buffer=nbuf;const fl=c.createBiquadFilter();fl.type=type;fl.frequency.value=f;s.connect(fl);fl.connect(gain(t,v,d));s.start(t,r()*.5);s.stop(t+d)};
  const shaper=c.createWaveShaper(),curve=new Float32Array(1024);
  for(let i=0;i<1024;i++)curve[i]=Math.tanh(3*(i/512-1));
  shaper.curve=curve;const sg=c.createGain();sg.gain.value=.45;shaper.connect(sg);sg.connect(out);
  const kick=t=>{const o=osc("sine",160,t,.28,gain(t,1,.28));o.frequency.exponentialRampToValueAtTime(45,t+.12)};
  const bass=(t,f,d)=>{const g=c.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.6,t+.008);g.gain.setValueAtTime(.55,t+d*.85);g.gain.linearRampToValueAtTime(0,t+d);g.connect(shaper);osc("sine",f,t,d,g)};
  const bell=(t,f)=>{const bp=c.createBiquadFilter();bp.type="bandpass";bp.frequency.value=f*1.6;bp.Q.value=1.2;bp.connect(gain(t,.34,.22));osc("square",f,t,.22,bp);osc("square",f*1.483,t,.22,bp)};
  const roots=[43.65,43.65,51.91,38.89];
  const mel=[[698,0,698,831,0,698,0,932],[831,0,698,0,622,0,523,0],[698,0,698,831,0,1047,0,932],[831,698,0,622,0,698,0,0]];
  for(let b=0;b<bars;b++){
    const t0=b*4*beat,intro=b<4,brk=b>=20&&b<24,drop=!intro&&!brk;
    for(let s=0;s<16;s++){
      const t=t0+s*beat/4;
      if(drop&&[0,3,6,8,11,14].includes(s))kick(t);
      else if(!drop&&(s===0||s===8))kick(t);
      if((s===4||s===12)&&!intro){noise(t,.16,.5,"bandpass",1700)}
      if(s%2===0)noise(t,.05,s%4===2?.22:.12,"highpass",8000);
      if(drop&&b%4===3&&s>=12)noise(t,.04,.18,"highpass",8000);
    }
    const root=roots[b%4];
    if(drop){bass(t0,root,beat*1.4);bass(t0+beat*1.5,root,beat*.45);bass(t0+beat*2,root,beat*1.4);bass(t0+beat*3.5,root*1.5,beat*.45)}
    else bass(t0,root,beat*3.6);
    mel[b%4].forEach((f,i)=>{if(f&&(b>=2))bell(t0+i*beat/2,brk?f/2:f)});
  }
  const buf=await c.startRendering();
  return buf;
}

/* ---------- carga (audio o video) y video de fondo ---------- */
let song=null,preview=null,loadId=0,videoURL=null;
const vid=$("bgv");
function progress(p,msg){
  $("prog").classList.toggle("hidden",p===null);
  $("bCancel").classList.toggle("hidden",p===null);
  if(p!==null)$("prog").firstChild.style.width=p+"%";
  $("status").textContent=msg;
}
// prueba la imagen en un <video> aparte: el visible no se toca hasta tener éxito
function probeVideo(url){
  return new Promise(res=>{
    const v=document.createElement("video");v.muted=true;v.preload="auto";
    const done=r=>{clearTimeout(timer);v.onloadeddata=v.onerror=null;v.removeAttribute("src");v.load();res(r)};
    const timer=setTimeout(()=>done("timeout"),8000);
    v.onloadeddata=()=>done(v.videoWidth>0?"ok":"noimage");
    v.onerror=()=>done(v.error&&v.error.code===3?"decode":"unsupported");
    v.src=url;
  });
}
// busca las etiquetas de códec del contenedor MP4/MOV (suelen estar al principio o al final)
async function sniffCodecs(file){
  const n=3<<20;
  const parts=file.size>2*n?[file.slice(0,n),file.slice(-n)]:[file];
  let txt="";
  for(const p of parts)txt+=new TextDecoder("latin1").decode(await p.arrayBuffer());
  const find=t=>(t.find(([tag])=>txt.includes(tag))||[])[1];
  return {
    video:find([["hvc1","HEVC (H.265)"],["hev1","HEVC (H.265)"],["apch","Apple ProRes"],["apcn","Apple ProRes"],["ap4h","Apple ProRes"],["av01","AV1"],["avc1","H.264"],["mp4v","MPEG-4 Parte 2"]]),
    audio:find([["ec-3","Dolby Digital Plus"],["ac-3","Dolby Digital"],["alac","Apple Lossless"],["mp4a","AAC"]])
  };
}
const FIX=" Conviértelo a MP4 con video H.264 y audio AAC (en HandBrake, preajuste «Fast 1080p30»).";
async function diagnose(file,what,probe){
  if(!/\.(mp4|mov|m4v)$/i.test(file.name))
    return what==="audio"?"No se pudo decodificar el audio: archivo dañado, sin pista de sonido o códec no compatible con este navegador."
                         :"No se puede mostrar la imagen (códec no compatible con este navegador).";
  const c=await sniffCodecs(file).catch(()=>({}));
  if(what==="audio")return `No se pudo decodificar el audio. Motivo probable: ${c.audio?"este navegador no admite "+c.audio+" en este archivo":"el archivo no tiene pista de sonido o usa un códec no compatible"}.`+FIX;
  const why={timeout:"el navegador no llegó a leer la imagen a tiempo",decode:"error al decodificar la imagen (archivo dañado o perfil no admitido)",unsupported:"contenedor o códec no admitido por este navegador",noimage:"no hay una imagen que este navegador pueda decodificar"}[probe];
  return `No se puede mostrar el video. Motivo probable: ${c.video&&c.video!=="H.264"?"códec "+c.video+" no admitido por este navegador":why}.`+FIX;
}
function releaseVideo(){
  vid.pause();vid.removeAttribute("src");vid.load();clearAmbient();bars=null;
  if(videoURL){URL.revokeObjectURL(videoURL);videoURL=null}
}
function showReady(){
  $("ready").classList.toggle("hidden",!song);
  $("drop").classList.toggle("compact",!!song);
  $("bPlay").disabled=!song||!song.map.length;
  showOffsets();applyVideo();
}
let pendingURL=null;               // video en preparación, aún no asignado al reproductor
function dropPending(){if(pendingURL){URL.revokeObjectURL(pendingURL);pendingURL=null}}
function cancelLoad(){loadId++;dropPending();progress(null,"Carga cancelada.");showReady()}
// una carga nueva sustituye a la anterior; la canción actual se conserva hasta que la nueva esté lista
async function load(getBuffer,name,file){
  const id=++loadId,stale=()=>id!==loadId;
  let url=null,stage="audio";
  dropPending();stopPreview();$("ready").classList.add("hidden");$("bPlay").disabled=true;
  try{
    progress(15,"Decodificando «"+name+"»…");
    const buffer=await getBuffer();
    if(stale())return;
    if(buffer.duration<5)throw new Error("corto");
    let video=false,warn="";
    if(file&&(/^video\//.test(file.type)||/\.(mp4|webm|mov|m4v)$/i.test(name))){
      stage="video";progress(40,"Preparando el video…");
      url=pendingURL=URL.createObjectURL(file);
      const r=await probeVideo(url);
      if(stale())return;
      video=r==="ok";
      // un webm sin imagen es simplemente audio: no hace falta avisar
      if(!video&&!(r==="noimage"&&/\.webm$/i.test(name)))warn=" "+await diagnose(file,"video",r)+" Puedes jugar solo con el audio.";
      if(stale())return;
    }
    stage="analysis";progress(60,"Analizando bandas, onsets y tempo…");
    await new Promise(r=>setTimeout(r,30));
    const an=await analyze(buffer);
    if(stale())return;
    progress(90,"Generando notas…");
    releaseVideo();
    if(video){videoURL=url;url=pendingURL=null;vid.src=videoURL;vid.load()}
    const key=songKey(name,buffer.duration),own=songOffsets[key];
    song={name,buffer,an,video,key,off:Number.isFinite(own)?clamp(own,-250,250):null,custom:null};
    if(!video){cfg.bg=(cfg.bg+1)%5;save();showBg()}
    regen();progress(null,"Pista lista."+warn);
    showReady();$("bPlay").focus({preventScroll:true});
  }catch(e){
    console.error(e);
    const msg=stale()?"":e.message==="corto"?"El audio dura menos de 5 segundos. Elige otra pista.":
      stage==="analysis"?"No se pudo analizar la pista (puede ser demasiado grande para la memoria disponible).":
      file?await diagnose(file,"audio"):"No se pudo generar la pista.";
    if(!stale()){progress(null,msg);showReady()}
  }finally{
    if(url&&url===pendingURL)dropPending();     // fallida o sin imagen utilizable
  }
}
function regen(){
  if(!song)return;
  song.map=song.custom?song.custom:buildMap(song.an,cfg.diff,cfg.sens);
  const an=song.an,holds=song.map.filter(n=>n.dur).length,ms=Math.round(an.grid*1000);
  $("songName").textContent=song.name;
  $("info").textContent=` · ${song.video?"video":"audio"} · ${fmt(an.duration)} · ${an.bpm.toFixed(2).replace(/\.?0+$/,"")} BPM · ${song.map.length} notas${song.custom?" · MAPA IMPORTADO":""}`;
  $("summary").title=`${song.name} · ${holds} notas largas`;
  $("gridVal").textContent=ms?`rejilla ${ms>0?"+":""}${ms} ms`:"";
  $("bAuto").classList.toggle("hidden",!song.custom);
  $$("#bHalf,#bDouble,[data-bpm],[data-grid=half]").forEach(b=>b.disabled=!!song.custom);
  const empty=!song.map.length;
  $("bPlay").disabled=empty;
  showRecord();
  if(empty)$("status").textContent="No se detectaron golpes claros. Sube la sensibilidad.";
}
const loadFile=f=>{
  if(!f)return;
  if(/\.json$/i.test(f.name)){importFile(f);return}
  const ac=audio();load(async()=>ac.decodeAudioData(await f.arrayBuffer()),f.name,f);
};

/* ---------- exportar / importar el mapa de notas ---------- */
function mapJSON(){
  const r=v=>Math.round(v*1000)/1000;
  return '{"format":"drift808-map","version":1,"song":'+JSON.stringify(song.name)+',"duration":'+r(song.an.duration)+',"notes":[\n'+
    song.map.map(n=>JSON.stringify({t:r(n.t),lane:n.lane,dur:r(n.dur)})).join(",\n")+"\n]}";
}
function openMap(mode){
  if(!song)return;stopPreview();show("map");
  const out=mode==="export";
  $("mapTitle").textContent=out?"Exportar mapa":"Importar mapa";
  $("mapHelp").textContent=out?"t = segundos, lane = 0 a 4 (izquierda a derecha), dur = duración (0 = nota corta). Si no puedes descargar, usa Copiar y guárdalo como .json.":"Pega el JSON o elige un archivo. Se aplica a la canción cargada.";
  $("mapText").value=out?mapJSON():"";$("mapMsg").textContent="";
  $("expBtns").classList.toggle("hidden",!out);
  $("bDown").classList.toggle("hidden",!!window.claude);   // la página alojada bloquea descargas
  $("impBtns").classList.toggle("hidden",out);
}
function parseMap(text,duration){
  let data;try{data=JSON.parse(text)}catch(e){throw new Error("El texto no es un JSON válido.")}
  const raw=Array.isArray(data)?data:data&&data.notes;
  if(!Array.isArray(raw)||!raw.length||raw.length>20000)throw new Error("Falta la lista «notes» (entre 1 y 20000 notas).");
  raw.forEach((n,i)=>{
    if(!n||!Number.isFinite(n.t)||n.t<0||n.t>duration||!Number.isInteger(n.lane)||n.lane<0||n.lane>4||(n.dur!==undefined&&!(Number.isFinite(n.dur)&&n.dur>=0&&n.dur<=60)))
      throw new Error(`Nota ${i+1} no válida: revisa t (0–${Math.floor(duration)}), lane (0–4) y dur (0–60).`);
  });
  const free=[0,0,0,0,0],notes=[];let skipped=0;
  for(const n of [...raw].sort((a,b)=>a.t-b.t)){
    if(n.t<free[n.lane]){skipped++;continue}           // pisa otra nota del mismo carril
    const dur=Math.min(n.dur||0,duration-n.t);
    notes.push({t:n.t,lane:n.lane,dur});free[n.lane]=n.t+dur+.05;
  }
  return {notes,skipped,other:Number.isFinite(data.duration)&&Math.abs(data.duration-duration)>2};
}
function applyMap(text){
  try{
    const r=parseMap(text,song.an.duration);
    song.custom=r.notes;regen();show("menu");showReady();
    $("status").textContent=`Mapa importado: ${r.notes.length} notas`+(r.skipped?`, ${r.skipped} omitidas por solaparse`:"")+(r.other?". Aviso: se creó para una pista de otra duración.":".");
  }catch(e){$("mapMsg").textContent=e.message;if(state!=="map")$("status").textContent=e.message}
}
async function importFile(f){
  if(!song){$("status").textContent="Carga primero la canción y después su mapa.";return}
  if(f.size>5e6){$("mapMsg").textContent=$("status").textContent="Ese JSON es demasiado grande.";return}
  applyMap(await f.text());
}
function downloadMap(){
  const url=URL.createObjectURL(new Blob([$("mapText").value],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=song.name.replace(/\.[^.]+$/,"").replace(/[^\p{L}\p{N} _.-]/gu,"")+".drift808.json";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/* ---------- offset: global (equipo) y propio de cada canción ---------- */
const curOff=()=>song&&song.off!==null?song.off:cfg.offset;
function showOffsets(){
  const f=v=>(v>0?"+":"")+v+" ms",own=!!song&&song.off!==null;
  $$(".offVal").forEach(e=>e.textContent=f(curOff())+(own?" (propio)":" (global)"));
  $$(".useGlobal").forEach(b=>b.disabled=!own);
  $("gVal").textContent=f(cfg.offset);$("offRange").value=cfg.offset;
}
function offsetChanged(){if(G)G.errs.length=0;showOffsets()}
function setGlobalOffset(v){cfg.offset=clamp(Math.round(v),-250,250);save();offsetChanged()}
function setSongOffset(v){                  // v = null: volver al global
  if(!song)return v===null?undefined:setGlobalOffset(v);
  delete songOffsets[song.key];
  song.off=v===null?null:clamp(Math.round(v),-250,250);
  if(song.off!==null)songOffsets[song.key]=song.off;
  Object.keys(songOffsets).slice(0,-200).forEach(k=>delete songOffsets[k]);
  store.set("drift808.songs",songOffsets);offsetChanged();
}

function stopPreview(){
  if(!preview)return;
  preview.nodes.forEach(n=>{try{n.stop()}catch(e){}});clearTimeout(preview.timer);preview=null;
  $("bPrev").textContent="🔈 Escuchar rejilla";
}
function playPreview(){           // 8 s de la parte más fuerte con un clic sobre la rejilla detectada
  if(preview){stopPreview();return}
  if(!song)return;audio();
  const an=song.an,env=an.bands[0].env,L=Math.min(an.frames,Math.round(8*FPS));
  let best=0,top=-1;
  for(let a=0;a+L<=an.frames;a+=Math.round(FPS*2)){let s=0;for(let i=a;i<a+L;i+=4)s+=env[i];if(s>top){top=s;best=a/FPS}}
  const t0=AC.currentTime+.15,src=AC.createBufferSource();src.buffer=song.buffer;src.connect(master);src.start(t0,best,8);
  const nodes=[src];
  for(let k=Math.ceil(beatAt(an,best));gridT(an,k)<best+8;k++){
    const t=t0+gridT(an,k)-best;if(t<t0)continue;
    const o=AC.createOscillator(),g=AC.createGain();o.frequency.value=1800;
    g.gain.setValueAtTime(.35,t);g.gain.exponentialRampToValueAtTime(.001,t+.04);o.connect(g);g.connect(master);o.start(t);o.stop(t+.05);nodes.push(o);
  }
  preview={nodes,timer:setTimeout(stopPreview,8400)};
  $("bPrev").textContent="⏹ Detener vista previa";
}
function retempo(bpm){
  if(!song||bpm<50||bpm>260)return;
  stopPreview();
  const an=song.an;an.bpm=bpm;an.phase%=60/bpm;an.warp=[];regen();
}

const amb=$("amb"),ax=amb.getContext("2d");
let ambLast=0,bars=null;        // fracción de barra negra incrustada a cada lado
const probe=document.createElement("canvas");probe.width=64;probe.height=36;
const px=probe.getContext("2d",{willReadFrequently:true});
// Solo se ocultan columnas negras puras. La medida únicamente puede disminuir: si aparece imagen ahí, se muestra.
function detectBars(){
  if(!vid.videoWidth||vid.readyState<2||bars===0)return;
  px.drawImage(vid,0,0,64,36);
  const d=px.getImageData(0,0,64,36).data;
  const black=x=>{for(let y=0;y<36;y++){const i=(y*64+x)*4;if(d[i]>16||d[i+1]>16||d[i+2]>16)return false}return true};
  let n=0;while(n<24&&black(n)&&black(63-n))n++;
  if(n>=24&&black(31))return;                    // fotograma casi todo negro: no dice nada
  let f=Math.max(0,n-.5)/64;if(f<.06)f=0;
  if(bars===null||f<bars){bars=f;layoutVideo()}
}
const clearAmbient=()=>{ax.globalAlpha=1;ax.fillStyle="#05040a";ax.fillRect(0,0,amb.width,amb.height)};
// capa trasera: copia diminuta del mismo video (un solo decodificador, siempre sincronizada)
function drawAmbient(mixing){
  const w=vid.videoWidth,h=vid.videoHeight;
  if(!w||!h||vid.readyState<2||cfg.fit!=="contain")return;
  detectBars();
  // se muestrea solo el centro para no arrastrar las barras negras incrustadas en el archivo
  let sw=w*.56,sh=sw*amb.height/amb.width;
  if(sh>h*.8){sh=h*.8;sw=sh*amb.width/amb.height}
  ax.globalAlpha=mixing;ax.drawImage(vid,(w-sw)/2,(h-sh)/2,sw,sh,0,0,amb.width,amb.height);ax.globalAlpha=1;
}
function layoutVideo(){
  const f=$("vfront"),framed=cfg.fit==="contain"&&vid.videoWidth>0;
  let x=0,y=0,w=innerWidth,h=innerHeight;
  const cut=framed&&bars||0;
  vid.style.width=100/(1-2*cut)+"%";vid.style.marginLeft=-100*cut/(1-2*cut)+"%";
  if(framed){
    const cw=vid.videoWidth*(1-2*cut),top=48,pad=10,k=Math.min((w-pad*2)/cw,(h-top-pad)/vid.videoHeight);
    const vw=cw*k,vh=vid.videoHeight*k;
    x=(w-vw)/2;y=top+(h-top-pad-vh)/2;w=vw;h=vh;
  }
  f.classList.toggle("framed",framed);
  Object.assign(f.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});
}
const still=()=>cfg.calm||matchMedia("(prefers-reduced-motion:reduce)").matches;
const glides=new Map();
function glide(el,a,b){                  // mueve el deslizador hasta el valor nuevo
  cancelAnimationFrame(glides.get(el));
  if(still()||a===b)return;
  const t0=performance.now();
  const step=now=>{const k=clamp((now-t0)/260,0,1);el.value=a+(b-a)*(1-(1-k)**3);if(k<1)glides.set(el,requestAnimationFrame(step));else el.value=b};
  el.value=a;glides.set(el,requestAnimationFrame(step));
}
const lookKey=()=>Object.keys(LOOKS).find(k=>["vdim","vblur","lane"].every(p=>Math.abs(cfg[p]-LOOKS[k][p])<.001));
function setLook(k){
  const {vdim,vblur,lane}=LOOKS[k],from=["lane","vdim","vblur"].map(id=>[id,+$(id).value]);
  Object.assign(cfg,{vdim,vblur,lane});save();syncUI();
  from.forEach(([id,a])=>glide($(id),a,cfg[id]));
}
function applyVideo(){
  const has=!!(song&&song.video),on=has&&cfg.vidOn,contain=cfg.fit==="contain";
  $("stage").classList.toggle("hidden",!on);
  vid.style.filter=`brightness(${cfg.vdim})`+(cfg.vblur?` blur(${cfg.vblur}px)`:"");
  vid.style.objectFit=cfg.fit;
  vid.style.transform=cfg.vblur?"scale(1.04)":"none";       // el zoom solo tapa bordes del desenfoque
  amb.classList.toggle("hidden",!contain);
  amb.style.opacity=clamp(.15+cfg.vdim*.6,0,.65);
  layoutVideo();if(on)drawAmbient(1);
  $$("select.fit").forEach(e=>e.value=cfg.fit);
  $("pauseFit").classList.toggle("hidden",!has);
  $("vidOpts").classList.toggle("hidden",!has);
  const k=lookKey(),name=has&&!cfg.vidOn?"Video apagado":k?LOOKS[k].name:"Personalizado";
  $("bVid").innerHTML=`🎬<span class="vl"> ${name}</span>`;$("bVid").setAttribute("aria-label","Modo: "+name);
  $$("[data-look]").forEach(b=>b.classList.toggle("on",b.dataset.look===k));
  $("lane").value=cfg.lane;$("laneVal").textContent=Math.round(cfg.lane*100)+"%";
  if(!on)vid.pause();
}
function cycleVideo(){               // full → balanceado → lectura pro → (video apagado)
  const keys=Object.keys(LOOKS),i=keys.indexOf(lookKey()),has=!!(song&&song.video);
  if(has&&!cfg.vidOn){cfg.vidOn=true;setLook(keys[0])}
  else if(has&&i===keys.length-1){cfg.vidOn=false;save();syncUI()}
  else setLook(keys[(i+1)%keys.length]);
}
for(const ev of ["loadedmetadata","loadeddata","seeked"])vid.addEventListener(ev,()=>{layoutVideo();drawAmbient(1)});
const vs={check:0,seek:0,fix:false};
function syncVideo(target,now){     // el AudioContext manda; el video lo sigue
  if(!song||!song.video||!cfg.vidOn)return;
  const rate=G.rate,end=Number.isFinite(vid.duration)?vid.duration:Infinity;
  if(target<0){
    if(!vid.paused)vid.pause();
    if(vid.currentTime>.01&&!vid.seeking)vid.currentTime=0;
    return;
  }
  // video algo más corto que el audio: se deja terminar, sin más seeks ni play()
  if(target>=end-.25||(vid.ended&&target>=vid.currentTime-.3))return;
  if(vid.paused){
    // si play() falla (autoplay, pestaña), no repetir el seek en cada fotograma
    if(vid.seeking||now-vs.seek<300)return;
    if(Math.abs(vid.currentTime-target)>.05)vid.currentTime=target;
    vid.playbackRate=rate;vid.play().catch(()=>{});vs.seek=now;vs.fix=false;return;
  }
  if(now-vs.check<100||vid.seeking)return;
  vs.check=now;
  const d=vid.currentTime-target;
  if(Math.abs(d)>.25&&now-vs.seek>600){vid.currentTime=target+.06*rate;vs.seek=now;vs.fix=false;vid.playbackRate=rate;return}
  if(Math.abs(d)>.05)vs.fix=true;else if(Math.abs(d)<.015)vs.fix=false;
  const r=vs.fix?rate*(1-clamp(d*1.5,-.12,.12)):rate;
  if(Math.abs(vid.playbackRate-r)>.004)vid.playbackRate=r;
}
function holdVideo(t){
  vid.pause();
  if(!song||!song.video)return;
  const to=clamp(t,0,Number.isFinite(vid.duration)?Math.max(0,vid.duration-.05):t);
  if(Number.isFinite(to)&&Math.abs(vid.currentTime-to)>.02)vid.currentTime=to;
}

/* ---------- estado de juego ---------- */
let G=null,state="home",token=0;
function show(s){
  state=s;
  for(const id of ["home","menu","config","credits","library"])$(id).classList.toggle("hidden",s!==id);
  $("pause").classList.toggle("hidden",s!=="pause");
  $("results").classList.toggle("hidden",s!=="results");
  $("cal").classList.toggle("hidden",s!=="cal");
  $("map").classList.toggle("hidden",s!=="map");
  $("hud").classList.toggle("hidden",s!=="play"&&s!=="pause");
  if(document.activeElement&&s==="play")document.activeElement.blur();
}
function start(){
  if(!song||!song.map.length)return;
  stopPreview();audio();stopSource();holdVideo(0);remap=-1;
  G={fromRaw:0,startPos:0,holdsOk:0,holdsBroken:0,waves:[],banner:null,odMix:0,kick:0,ki:0,kt:0,notes:song.map.map(n=>({...n,state:0})),first:0,score:0,combo:0,maxCombo:0,life:70,od:0,odOn:false,
     n:{perfect:0,great:0,good:0,miss:0},weight:0,judged:0,errs:[],allErr:[],marks:[],fcLost:false,custom:!!song.custom,rate:cfg.practice?cfg.rate:1,
     practice:cfg.practice,diff:cfg.diff,held:[null,null,null,null,null],down:[0,0,0,0,0],flash:[0,0,0,0,0],pulse:[0,0,0,0,0],pops:[],parts:[],shake:0};
  $("tDur").textContent=fmt(song.an.duration);
  $("lifeLab").textContent=G.practice?"PRÁCTICA · SIN PERDER":"ENERGÍA";
  show("play");playFrom(0,3);
}
function playFrom(pos,lead){
  const src=AC.createBufferSource();src.buffer=song.buffer;src.playbackRate.value=G.rate;src.connect(master);
  const when=AC.currentTime+lead;src.start(when,pos);
  G.src=src;G.t0=when-pos/G.rate;G.startPos=pos;
}
function stopSource(){if(G&&G.src){try{G.src.stop()}catch(e){}G.src.disconnect();G.src=null}}
const rawTime=()=>(AC.currentTime-G.t0)*G.rate;                       // posición del audio
const gameTime=(lag=0)=>rawTime()-(curOff()/1000+lag)*G.rate;       // lo que se ve y se juzga
// fin de la cuenta atrás en tiempo de juego, siempre con el offset activo (aunque cambie en pausa)
const gateTime=()=>Math.max(0,G.fromRaw-curOff()/1000*G.rate);
function pause(){
  if(state!=="play")return;
  // pausar durante la cuenta atrás no debe retroceder ni la canción ni lo ya juzgado
  G.fromRaw=Math.max(G.fromRaw,rawTime());
  G.pos=clamp(Math.max(rawTime(),G.startPos),0,song.an.duration);stopSource();
  G.held.forEach(n=>{if(n)n.state=1});         // una nota larga cortada por la pausa se cierra sin castigo
  G.down.fill(0);G.held.fill(null);holdVideo(G.pos-curOff()/1000*G.rate);showOffsets();show("pause");
}
function resume(){if(state!=="pause")return;audio();show("play");playFrom(G.pos,2)}
function quit(){stopSource();G=null;holdVideo(0);show("home")}

function judge(name,lane){
  G.n[name]++;G.judged++;
  G.weight+={perfect:1,great:.7,good:.4,miss:0}[name];
  G.pops[lane]={text:name.toUpperCase(),life:1,col:JCOL[name]};
  sfx(name==="miss");
  if(name==="miss"){breakCombo();damage(6);return}
  G.combo++;G.maxCombo=Math.max(G.maxCombo,G.combo);
  G.score+={perfect:100,great:70,good:40}[name]*mult();
  G.life=Math.min(100,G.life+{perfect:2,great:1.3,good:.5}[name]);
  if(!G.odOn)G.od=Math.min(100,G.od+{perfect:2.2,great:1.4,good:.5}[name]);
  if(G.combo%25===0){
    const big=G.combo%50===0;G.banner={text:G.combo+" DE RACHA",life:1,big};
    if(!cfg.calm){G.shake=big?.8:.3;for(let l=0;l<5;l+=big?1:4)burst(l,big?16:14)}
  }
}
const mult=()=>Math.min(4,1+(G.combo/10|0))*(G.odOn?2:1);
function breakCombo(){if(G.combo)G.fcLost=true;G.combo=0}
function damage(v){
  if(G.practice)return;
  G.life-=v;if(G.life<=0){G.life=0;finish(true)}
}
function press(lane,stamp){
  if(G.down[lane]++)return;
  G.flash[lane]=1;
  const lag=stamp?clamp((performance.now()-stamp)/1000,0,.1):0;
  const t=gameTime(lag);
  if(t<gateTime()-WIN.good*G.rate)return;          // cuenta atrás: se mide en tiempo de juego, ya con el offset
  let hit=null,best=WIN.good*G.rate;
  for(let i=G.first;i<G.notes.length;i++){
    const n=G.notes[i];
    if(n.t-t>WIN.good*G.rate)break;
    if(n.lane===lane&&n.state===0&&Math.abs(n.t-t)<=best){hit=n;best=Math.abs(n.t-t)}
  }
  if(!hit){
    if(DIFF[G.diff].ghost&&t>0){sfx(true);breakCombo();damage(1.5)}
    return;
  }
  const err=(t-hit.t)/G.rate,a=Math.abs(err);
  G.errs.push(err);if(G.errs.length>16)G.errs.shift();
  G.allErr.push(err);
  hit.state=hit.dur?2:1;
  if(hit.dur)G.held[lane]=hit;
  const perfect=a<=WIN.perfect;
  if(perfect&&!cfg.calm)G.pulse[lane]=1;
  burst(lane,(perfect?16:7)*(G.odOn?1.7:1));
  if(!cfg.calm&&G.waves.length<30){
    G.waves.push({l:lane,life:1,strong:perfect||G.odOn});
    if(perfect&&G.odOn)G.waves.push({l:lane,life:1.3,strong:false});
  }
  const verdict=a<=WIN.perfect?"perfect":a<=WIN.great?"great":"good";
  G.marks.push({err,life:1,col:JCOL[verdict]});if(G.marks.length>40)G.marks.shift();
  judge(verdict,lane);
}
function release(lane){
  if(!G||!G.down[lane])return;
  if(--G.down[lane])return;
  const n=G.held[lane];
  if(!n)return;
  G.held[lane]=null;
  if(gameTime()>=n.t+n.dur-.14*G.rate)completeHold(n);
  else{
    n.state=3;n.broken=true;G.holdsBroken++;
    G.pops[lane]={text:"✖ SOLTADA",life:1,col:"#ff4466"};
  }
}
function completeHold(n){
  n.state=1;G.holdsOk++;
  G.score+=50*mult();
  if(!G.odOn)G.od=Math.min(100,G.od+3);
  G.pops[n.lane]={text:"✔ HOLD +"+50*mult(),life:1.2,col:"#ffffff"};
  G.flash[n.lane]=1;
  burst(n.lane,cfg.calm?4:28);
  if(!cfg.calm)G.waves.push({l:n.lane,life:1.4,strong:true,col:"#ffffff"});
}
function activateOD(){
  if(state==="play"&&!G.odOn&&G.od>=50){G.odOn=true;G.shake=cfg.calm?0:1;for(let l=0;l<5;l++)burst(l,12)}
}
function burst(lane,count){
  if(cfg.calm)count=Math.min(count,4);
  const x=laneX(lane,0),y=V.hitY;
  for(let i=0;i<count&&G.parts.length<260;i++)
    G.parts.push({x,y,vx:(Math.random()-.5)*380,vy:-Math.random()*430-60,life:.35+Math.random()*.35,col:G.odOn?"#fff":COL[lane]});
}
function update(dt){
  const t=gameTime(),miss=WIN.good*G.rate;
  for(let i=G.first;i<G.notes.length;i++){
    const n=G.notes[i];
    if(n.t>t)break;
    if(n.state===0&&t-n.t>miss){n.state=3;judge("miss",n.lane);if(state!=="play")return}
  }
  while(G.first<G.notes.length){const n=G.notes[G.first];if(n.state!==0&&n.state!==2&&t-n.t-n.dur>.5)G.first++;else break}
  for(let l=0;l<5;l++){
    const n=G.held[l];if(!n)continue;
    const end=n.t+n.dur;
    G.score+=60*mult()*dt;
    if(!G.odOn)G.od=Math.min(100,G.od+5*dt);
    G.flash[l]=.8;
    if(Math.random()<dt*25)burst(l,1);
    if(t>=end){G.held[l]=null;completeHold(n)}
  }
  if(G.odOn){G.od-=100/(16*60/song.an.bpm)*dt;if(G.od<=0){G.od=0;G.odOn=false}}
  if(rawTime()>song.an.duration+.4)finish(false);
}
function finish(failed){
  if(state!=="play")return;
  stopSource();vid.pause();
  const acc=G.judged?G.weight/G.judged*100:0;
  const grade=acc>=95?"S":acc>=88?"A":acc>=75?"B":acc>=60?"C":"D";
  $("rTitle").textContent=failed?"TE QUEDASTE SIN ENERGÍA":"PISTA COMPLETADA · RANGO "+grade;
  $("rScore").textContent=Math.round(G.score).toLocaleString("es");
  const items=[["Precisión",acc.toFixed(1)+"%"],["Racha máxima",G.maxCombo],["Notas juzgadas",G.judged+" / "+G.notes.length],["Dificultad",DIFF[G.diff].name+(G.practice?" · práctica":"")],
    ["Perfect",G.n.perfect],["Great",G.n.great],["Good",G.n.good],["Miss",G.n.miss]];
  $("rStats").innerHTML=items.map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join("");
  let tip="";
  if(G.allErr.length>=12){
    const m=median(G.allErr)*1000;
    tip=Math.abs(m)<15?"Tu sincronía está bien centrada.":`En promedio pulsaste ${Math.abs(m).toFixed(0)} ms ${m>0?"tarde":"pronto"}. Si el patrón se repite, prueba un offset de ${clamp(Math.round(curOff()+m),-250,250)} ms.`;
  }
  const holds=G.holdsOk+G.holdsBroken?`Notas largas: ${G.holdsOk} completas, ${G.holdsBroken} soltadas antes. `:"";
  $("rTip").textContent=holds+tip;
  saveRecord(failed,acc,grade);drawDist(G.allErr);
  show("results");
}

function saveRecord(failed,acc,grade){
  const el=$("rRecord"),sl=slot(G.diff,G.custom),old=getRecord(song.key,sl),score=Math.round(G.score);
  const prev=old?`${old.score.toLocaleString("es")} · rango ${old.grade} · ${old.acc.toFixed(1)}%`:"";
  if(G.practice||failed){
    el.textContent=(G.practice?"La práctica no guarda récords.":"Sin energía: esta partida no guarda récord.")+(prev?" Récord: "+prev:"");return;
  }
  const isNew=!old||score>old.score,betterAcc=!old||acc>old.acc;
  if(isNew||betterAcc){          // puntaje y precisión/rango se conservan cada uno en su mejor valor
    const all=store.get(REC);
    all[song.key]={...all[song.key],[sl]:{score:isNew?score:old.score,acc:betterAcc?acc:old.acc,grade:betterAcc?grade:old.grade}};
    store.set(REC,all);
  }
  el.textContent=isNew?"¡NUEVO RÉCORD!"+(old?" Antes: "+old.score.toLocaleString("es"):" Primera marca."):`Récord a superar: ${prev}`;
  showRecord();
}
function drawDist(errs){
  const c=$("rDist"),q=c.getContext("2d"),W=c.width,N=27,bins=Array(N).fill(0),n=[0,0,0];
  c.classList.toggle("hidden",!errs.length);q.clearRect(0,0,W,c.height);
  if(!errs.length)return;
  for(const e of errs){
    bins[clamp(Math.floor((e/WIN.good+1)/2*N),0,N-1)]++;
    n[e<-WIN.perfect?0:e>WIN.perfect?2:1]++;
  }
  const top=Math.max(...bins),bw=W/N;
  bins.forEach((v,i)=>{
    const ms=Math.abs((i+.5)/N*2-1)*WIN.good,h=v?Math.max(2,v/top*62):1;
    q.fillStyle=ms<=WIN.perfect?JCOL.perfect:ms<=WIN.great?JCOL.great:JCOL.good;
    q.fillRect(i*bw+1,68-h,bw-2,h);
  });
  q.fillStyle="#ffffff88";q.fillRect(W/2,0,1,70);
  const pct=i=>Math.round(n[i]/errs.length*100)+"%";
  q.font="600 14px 'Chakra Petch',sans-serif";q.fillStyle="#fff";
  const txt=[`◀ Pronto ${pct(0)}`,`Perfecto ${pct(1)}`,`Tarde ${pct(2)} ▶`];
  ["left","center","right"].forEach((a,i)=>{q.textAlign=a;q.fillText(txt[i],[2,W/2,W-2][i],90)});
  c.setAttribute("aria-label","Distribución de golpes: "+txt.join(", "));
}

/* ---------- dibujo ---------- */
const cv=$("cv"),cx=cv.getContext("2d");
const V={roadA:null,glow:[],w:0,h:0,hitY:0,hor:0,half:0,base:0,sky:document.createElement("canvas"),city:document.createElement("canvas"),tap:[],head:[]};
const mix=(a,b,m)=>"#"+[1,3,5].map(i=>Math.round(parseInt(a.substr(i,2),16)*(1-m)+parseInt(b.substr(i,2),16)*m).toString(16).padStart(2,"0")).join("");
function sprite(c,hold){
  const s=document.createElement("canvas");s.width=160;s.height=90;const q=s.getContext("2d");
  const oval=(rx,ry,y,fill)=>{q.fillStyle=fill;q.beginPath();q.ellipse(80,y,rx,ry,0,0,7);q.fill()};
  if(!hold){q.shadowColor="#000";q.shadowBlur=8;oval(65,28,45,"#05030acc")}     // halo oscuro de contraste
  else{q.shadowColor="#000";q.shadowBlur=8;q.strokeStyle="#05030acc";q.lineWidth=14;q.lineJoin="round";q.beginPath();
    [[24,32],[48,16],[112,16],[136,32],[136,56],[112,74],[48,74],[24,56]].forEach((p,i)=>i?q.lineTo(...p):q.moveTo(...p));q.closePath();q.stroke()}
  q.shadowColor=c;q.shadowBlur=hold?18:12;
  if(!hold){oval(56,21,45,c);q.shadowBlur=0;oval(42,13,42,"#0b0812");oval(24,7,41,"#fff")}
  else{                              // cabeza de nota larga: octógono con barras de agarre
    q.fillStyle="#fff";q.beginPath();
    [[24,32],[48,16],[112,16],[136,32],[136,56],[112,74],[48,74],[24,56]].forEach((p,i)=>i?q.lineTo(...p):q.moveTo(...p));
    q.closePath();q.fill();q.shadowBlur=0;oval(48,21,44,c);
    q.fillStyle="#fff";for(const x of [62,76,90])q.fillRect(x,32,8,24);
  }
  return s;
}
// receptor 3D pre-renderizado: base, anillo de neón y pozo oscuro
function receptor(c,on){
  const s=document.createElement("canvas");s.width=200;s.height=130;const q=s.getContext("2d");
  const oval=(rx,ry,y)=>{q.beginPath();q.ellipse(100,y,rx,ry,0,0,7)};
  const dip=on?5:0;
  q.shadowColor="#000";q.shadowBlur=12;oval(82,34,74);q.fillStyle="#05030ae6";q.fill();
  q.shadowBlur=0;oval(76,30,71);q.fillStyle=mix(c,"#000000",.62);q.fill();             // canto inferior
  q.shadowColor=c;q.shadowBlur=on?28:14;oval(76,30,61+dip);q.fillStyle=on?mix(c,"#ffffff",.25):c;q.fill();
  q.shadowBlur=0;oval(62,23,61+dip);q.fillStyle="#08060f";q.fill();
  const g=q.createRadialGradient(100,68+dip,2,100,64+dip,56);
  if(on){g.addColorStop(0,"#ffffff");g.addColorStop(.35,c);g.addColorStop(1,c+"33")}
  else{g.addColorStop(0,"#000000");g.addColorStop(.7,"#14101f");g.addColorStop(1,c+"55")}
  oval(52,18,63+dip);q.fillStyle=g;q.fill();
  q.strokeStyle="#ffffffaa";q.lineWidth=2.5;q.beginPath();q.ellipse(100,61+dip,72,27,0,Math.PI*1.12,Math.PI*1.88);q.stroke();
  return s;
}
// degradado translúcido de la pista; se rehace solo al cambiar tamaño u opacidad
function roadFill(){
  let a=cfg.lane;
  if(V.roadA!==null&&!still()&&Math.abs(a-V.roadA)>.005)a=V.roadA+(a-V.roadA)*.2;
  if(V.roadA!==a){
    V.roadA=a;
    const g=cx.createLinearGradient(0,yAt(1.15),0,V.h),c=a=>`rgba(11,8,21,${a.toFixed(3)})`;
    g.addColorStop(0,c(V.roadA*.45));g.addColorStop(.45,c(V.roadA*.85));g.addColorStop(1,c(V.roadA));
    V.road=g;
  }
  return V.road;
}
function resize(){
  const dpr=Math.min(devicePixelRatio||1,1.5);
  V.w=innerWidth;V.h=innerHeight;
  cv.width=V.w*dpr;cv.height=V.h*dpr;cx.setTransform(dpr,0,0,dpr,0,0);
  V.hitY=V.h-95;V.hor=V.h*.16;V.half=Math.min(V.w*.46,330);V.base=V.h*.3;
  V.sky.width=V.w;V.sky.height=V.h;let g=V.sky.getContext("2d");
  const sky=g.createLinearGradient(0,0,0,V.h);
  sky.addColorStop(0,"#05040a");sky.addColorStop(.3,"#1a0b2e");sky.addColorStop(1,"#08070c");
  g.fillStyle=sky;g.fillRect(0,0,V.w,V.h);
  const sun=g.createLinearGradient(0,V.base-130,0,V.base);sun.addColorStop(0,"#ff2bd6");sun.addColorStop(1,"#3a0f66");
  g.fillStyle=sun;g.beginPath();g.arc(V.w/2,V.base,Math.min(110,V.w*.18),Math.PI,0);g.fill();
  g.fillStyle="#0b0814";for(let i=0;i<7;i++)g.fillRect(0,V.base-8-i*12,V.w,1+(6-i)*.6);
  V.city.width=V.w;V.city.height=110;g=V.city.getContext("2d");
  const r=rng(7);
  for(let x=0;x<V.w-20;){const w=Math.min(18+r()*46,V.w-x),h=12+r()*76;g.fillStyle="#0a0712";g.fillRect(x,110-h,w,h);
    g.fillStyle=r()>.5?"#22e8ff66":"#ff2bd666";for(let i=0;i<5;i++)g.fillRect(x+3+r()*(w-8),110-r()*h,3,3);x+=w+2}
  V.glow=COL.map(c=>{          // un degradado por carril; solo cambia al redimensionar
    const gr=cx.createLinearGradient(0,V.hitY,0,yAt(.8));gr.addColorStop(0,c+"aa");gr.addColorStop(1,c+"00");return gr;
  });
  V.roadA=null;layoutVideo();
  V.pad=COL.map(c=>[receptor(c,false),receptor(c,true)]);
  V.tap=COL.map(c=>sprite(c,false)).concat(sprite("#bdfaff",false));
  V.head=COL.map(c=>sprite(c,true)).concat(sprite("#bdfaff",true));
}
const persp=z=>1/(1+z*2.4);
const yAt=z=>V.hor+(V.hitY-V.hor)*persp(z);
const xAt=(u,z)=>V.w/2+(u-2.5)*(V.half*2/5)*persp(z);   // u: 0..5
const laneX=(l,z)=>xAt(l+.5,z);
function quad(u1,u2,z1,z2,fill){
  cx.fillStyle=fill;cx.beginPath();
  cx.moveTo(xAt(u1,z1),yAt(z1));cx.lineTo(xAt(u2,z1),yAt(z1));cx.lineTo(xAt(u2,z2),yAt(z2));cx.lineTo(xAt(u1,z2),yAt(z2));cx.fill();
}
let scroll=0;
const BGS=["Ciudad Neon","Vórtice Cósmico","Lluvia Digital","Horizonte Touge","Núcleo de Energía"];
function showBg(){$("bBgMenu").textContent="🧭  "+BGS[cfg.bg];$("bBg").title="Fondo: "+BGS[cfg.bg]}
function nextBg(){cfg.bg=(cfg.bg+1)%5;save();showBg()}
function drawScene(dt,kick,odMix,live,kind=cfg.bg,cy=V.base){        // fondos para audio sin video
  const calm=cfg.calm,cxm=V.w/2,W=V.w,H=V.h,big=Math.max(W,H);
  scroll+=dt*(song?song.an.bpm/120:.8)*(calm?.35:1+kick*2+odMix);
  const on=live&&!calm,sp=i=>on?spectrum[i]/255:0;
  const p=calm?0:Math.max(kick,Math.pow((sp(0)+sp(1)+sp(2))/3,3)*.6);     // pulso de graves
  const a=mix("#ff2bd6","#22e8ff",odMix),b=mix("#9d4bff","#22e8ff",odMix),t=scroll;
  const line=(col,w,al)=>{cx.strokeStyle=col;cx.lineWidth=w;cx.globalAlpha=Math.min(1,al)};
  const fill=c=>{cx.globalAlpha=1;cx.fillStyle=c;cx.fillRect(0,0,W,H)};
  const glow=(y,r,col,al)=>{const g=cx.createRadialGradient(cxm,y,0,cxm,y,r);g.addColorStop(0,col);g.addColorStop(1,"transparent");cx.globalAlpha=al;cx.fillStyle=g;cx.fillRect(cxm-r,y-r,r*2,r*2)};
  if(kind===0){
  cx.drawImage(V.sky,0,0,V.w,V.h);
  const a=mix("#ff2bd6","#22e8ff",odMix),b=mix("#9d4bff","#22e8ff",odMix);
  if(live&&!calm){                               // ecualizador radial alrededor del sol
    const R=Math.min(120,V.w*.19)+kick*10;
    cx.strokeStyle=a;cx.lineWidth=3;cx.globalAlpha=.6;cx.beginPath();
    for(let i=0;i<48;i++){
      const ang=Math.PI+i/47*Math.PI,len=4+spectrum[i<24?i*2:(47-i)*2]/255*55,c=Math.cos(ang),s=Math.sin(ang);
      cx.moveTo(cxm+c*R,V.base+s*R);cx.lineTo(cxm+c*(R+len),V.base+s*(R+len));
    }
    cx.stroke();cx.globalAlpha=1;
  }
  const shift=(scroll*14)%V.w,top=V.base-108;
  cx.drawImage(V.city,-shift,top);cx.drawImage(V.city,V.w-shift,top);
  cx.strokeStyle=b;cx.lineWidth=1;cx.globalAlpha=.3+p*.3;cx.beginPath();
  for(let i=-12;i<=12;i++){cx.moveTo(cxm+i*14,V.base);cx.lineTo(cxm+i*V.w*.14,V.h)}
  for(let i=0;i<14;i++){const p=((i+scroll*1.5)%14)/14,y=V.base+(V.h-V.base)*p*p;cx.moveTo(0,y);cx.lineTo(V.w,y)}
  cx.stroke();
  if(!calm){                                     // túnel de arcos que se acerca
    cx.lineWidth=2;
    for(let i=0;i<5;i++){
      const p=((i+scroll*.6)%5)/5,r=40+p*p*Math.max(V.w,V.h)*.8;
      cx.globalAlpha=.22*p*(1+kick);cx.beginPath();cx.arc(cxm,V.base,r,Math.PI,0);cx.stroke();
    }
  }
  cx.globalAlpha=1;
    if(p>.02){cx.globalAlpha=p*.35;cx.fillStyle=a;cx.beginPath();cx.arc(cxm,V.base,Math.min(110,W*.18)*(1+p*.08),Math.PI,0);cx.fill()}
  }else if(kind===1){
    fill("#05031a");glow(cy,big*.4,b,.35+p*.2);
    const C=[a,"#2b5bff",b,"#22e8ff"];
    const hm=state==="home"||state==="credits",N=hm?30:16,boost=hm?1.9:1;
    if(hm){
      cx.globalCompositeOperation="lighter";
      for(const [x,y,r,c] of [[0,H,.45,"#7a14c8"],[W,H,.45,"#3a1ad8"],[W*.3,cy,.22,"#a012a8"],[W*.7,cy,.22,"#2440d0"]]){
        const g=cx.createRadialGradient(x,y,0,x,y,big*r);g.addColorStop(0,c);g.addColorStop(1,"transparent");
        cx.globalAlpha=.55;cx.fillStyle=g;cx.fillRect(0,0,W,H);
      }
    }
    for(let i=0;i<N;i++){
      const q=((i+t*.8)%N)/N,r=(30+q*q*big*.75)*(1+p*.06),an=t*.4+i*.9;
      for(const k of [0,Math.PI]){line(C[i%4],1+q*4+p*2,q*(.55+p*.3)*boost);cx.beginPath();cx.arc(cxm,cy,r,an+k,an+k+2.3);cx.stroke()}
    }
    for(let i=0;i<80;i++){
      const q=(i*.618+t*.09)%1,an=i*2.4+t*.25+q*2,r=q*big*.65;
      cx.globalAlpha=Math.min(1,q*(.45+sp(24+i%40))*boost);cx.fillStyle=C[i%4];cx.fillRect(cxm+Math.cos(an)*r,cy+Math.sin(an)*r,1+q*3,1+q*3);
    }
    cx.globalCompositeOperation="source-over";
  }else if(kind===2){
    fill("#02060f");glow(V.base,big*.35,"#1b2a7a",.5+p*.3);
    for(let i=0;i<90;i++){
      const q=(i*.37+t*(.35+i%5*.07))%1,z=q*q,u=(i*.618%1)*2-1,x=cxm+u*W*(.2+z*.6),y=V.hor*.3+z*H,len=8+z*90*(1+sp(8+i%30));
      line(i%3?"#22e8ff":b,1+z*2,.12+q*.4);cx.beginPath();cx.moveTo(x,y);cx.lineTo(x,y+len);cx.stroke();
      if(p>.25&&i%4===0){cx.globalAlpha=p*.6;cx.fillStyle="#bdfaff";cx.fillRect(x-2,y+len,4,4)}
    }
    line(b,1,.2+p*.25);cx.beginPath();
    for(let i=-10;i<=10;i++){cx.moveTo(cxm+i*16,V.base);cx.lineTo(cxm+i*W*.15,H)}
    for(let i=0;i<10;i++){const q=((i+t*2)%10)/10,y=V.base+(H-V.base)*q*q;cx.moveTo(0,y);cx.lineTo(W,y)}
    cx.stroke();
  }else if(kind===3){
    fill("#0a0418");glow(V.base,big*.4,"#c01850",.45+p*.3);
    [["#220b36","#3a7bff",.6],["#16071f",a,1.2],["#0b0410","#ff3355",2.4]].forEach(([body,edge,v],k)=>{
      cx.beginPath();cx.moveTo(0,H);
      for(let x=0;x<=W+24;x+=24){
        const u=(x+t*v*30)*.006+k*2,h=(Math.abs(Math.sin(u))*60+Math.abs(Math.sin(u*2.7))*30)*(1+p*.12);
        cx.lineTo(x,V.base+k*38+20-h);
      }
      cx.lineTo(W,H);cx.globalAlpha=1;cx.fillStyle=body;cx.fill();line(edge,2,.4+p*.4);cx.stroke();
    });
    for(let i=0;i<28;i++){
      const side=i%2?1:-1,q=(i*.43+t*.8)%1,r=.25+q*q*.8,d=(i*.618%1)*H*.9-H*.25;
      line(["#ff3355","#ff2bd6","#3a7bff"][i%3],1+q*2+p*2,q*.6);cx.beginPath();
      cx.moveTo(cxm+side*r*W*.65,V.base+d*r);cx.lineTo(cxm+side*(r+.05+q*.12)*W*.65,V.base+d*(r+.05+q*.12));cx.stroke();
    }
  }else{
    fill("#070414");glow(V.base,big*.3*(1+p*.15),a,.35+p*.25);
    for(let i=0;i<9;i++){
      const r=(34+i*i*7+i*24)*(1+p*.08+sp(4+i*6)*.15),rot=t*.25*(i%2?-1:1);
      line(i%3===0?a:i%3===1?b:"#2b6bff",1.5+sp(3+i*7)*4+p*2,.6-i*.045);cx.beginPath();
      for(let k=0;k<=6;k++){const g=rot+k*Math.PI/3;cx.lineTo(cxm+Math.cos(g)*r,V.base+Math.sin(g)*r)}
      cx.stroke();
    }
  }
  if(on){                                        // medios: onda en el horizonte · agudos: barras laterales
    if(kind){line(a,2,.4);cx.beginPath();for(let i=0;i<=48;i++)cx.lineTo(i*W/48,V.base-sp(6+Math.abs(24-i))*45*(i%2?1:.4));cx.stroke()}
    cx.fillStyle=b;cx.globalAlpha=.3;
    for(let i=0;i<24;i++){const h=sp(16+i*2)*110,y=H-8-i*11;cx.fillRect(0,y,h,7);cx.fillRect(W-h,y,h,7)}
  }
  cx.globalAlpha=1;
}
let prev=performance.now();
function frame(now){
  requestAnimationFrame(frame);
  const dt=Math.min(.05,(now-prev)/1000);prev=now;
  if(state==="play")update(dt);
  if(state!=="play"&&$("vfront").style.transform)$("vfront").style.transform="";
  if(state==="home"||state==="credits"||state==="library"){drawScene(dt,0,0,false,1,V.h*.5);return}
  if(state==="menu"&&!(song&&song.video&&cfg.vidOn)){drawScene(dt,0,0,!!preview&&!!analyser&&!cfg.calm&&(analyser.getByteFrequencyData(spectrum),true));return}
  const playing=G&&(state==="play"||state==="pause");
  const t=playing?(state==="pause"?G.pos-curOff()/1000*G.rate:gameTime()):0;
  if(state==="play")syncVideo(t,now);
  let kick=0;
  if(playing){
    if(state==="play"){                         // pulso con cada kick detectado
      const K=song.an.kicks;
      if(t<G.kt-.05){G.ki=0;while(G.ki<K.length&&K[G.ki].t<t)G.ki++}
      G.kt=t;
      while(G.ki<K.length&&K[G.ki].t<=t){if(t-K[G.ki].t<.1)G.kick=Math.min(1,K[G.ki].s);G.ki++}
      G.kick*=Math.exp(-dt*9);
      G.odMix+=((G.odOn?1:0)-G.odMix)*Math.min(1,dt*5);
    }
    kick=cfg.calm?0:G.kick;
  }
  const odMix=playing?G.odMix:0;
  if(state==="play")$("vfront").style.transform=kick>.01&&song.video&&cfg.vidOn?`scale(${(1+kick*.015).toFixed(4)})`:"";
  // el espectro solo se lee si algo lo va a dibujar
  const live=!!analyser&&!cfg.calm&&(state==="play"||!!preview);
  if(live)analyser.getByteFrequencyData(spectrum);
  if(song&&song.video&&cfg.vidOn){
    // Ambilight: 15 fps; con efectos reducidos, 5 fps con fundido muy suave
    if(!vid.paused&&now-ambLast>(cfg.calm?200:66)){ambLast=now;drawAmbient(cfg.calm?.15:.5)}
    cx.clearRect(0,0,V.w,V.h);
    if(kick>.02){cx.globalAlpha=kick*.08;cx.fillStyle=mix("#ff2bd6","#22e8ff",odMix);cx.fillRect(0,0,V.w,V.h);cx.globalAlpha=1}
  }else{
    drawScene(state==="pause"?0:dt,kick,odMix,live);
    if(kick>.02){cx.globalAlpha=kick*.13;cx.fillStyle=mix("#ff2bd6","#22e8ff",odMix);cx.fillRect(0,0,V.w,V.h);cx.globalAlpha=1}
  }
  cx.save();
  if(playing){
    const sx=G.shake>0?(Math.random()-.5)*7*G.shake:0,sy=G.shake>0?(Math.random()-.5)*7*G.shake:0;
    G.shake=Math.max(0,G.shake-dt*3);
    const z=1+kick*.032;                        // zoom de cámara anclado en la línea de golpeo
    cx.translate(V.w/2+sx,V.hitY+sy);cx.scale(z,z);cx.translate(-V.w/2,-V.hitY);
  }
  drawHighway(t,playing,kick,odMix,dt);
  cx.restore();
  if(playing){drawTiming(dt);hud(t)}     // fuera de la cámara: no tiembla
}
function drawHighway(t,playing,kick,odMix,dt){
  const far=1.15,near=-.09,calm=cfg.calm;
  quad(0,5,near,far,roadFill());
  for(let l=0;l<5;l++){
    const f=playing?G.flash[l]:0;
    if(f>0){cx.globalAlpha=f*.2;quad(l,l+1,near,far*.55,COL[l]);cx.globalAlpha=1;if(state==="play")G.flash[l]=Math.max(0,f-dt*5)}
    if(playing&&G.held[l]){                      // carril encendido mientras se sostiene
      cx.globalCompositeOperation="lighter";cx.globalAlpha=calm?.5:1;
      quad(l,l+1,0,.8,V.glow[l]);
      cx.globalAlpha=1;cx.globalCompositeOperation="source-over";
    }
  }
  cx.lineWidth=1;cx.strokeStyle="#ffffff30";cx.beginPath();
  for(let u=1;u<5;u++){cx.moveTo(xAt(u,near),yAt(near));cx.lineTo(xAt(u,far),yAt(far))}
  cx.stroke();
  cx.beginPath();
  for(const u of [0,5]){cx.moveTo(xAt(u,near),yAt(near));cx.lineTo(xAt(u,far),yAt(far))}
  cx.lineWidth=8+odMix*2+kick*3;cx.strokeStyle="#05030ab0";cx.stroke();                    // contorno oscuro
  cx.lineWidth=3+odMix*2+kick*3;cx.strokeStyle=mix("#9d4bff","#22e8ff",odMix);cx.stroke();
  if(kick>.4){                                    // golpe fuerte: halo en los bordes
    cx.globalAlpha=(kick-.4)*.7;cx.lineWidth=12+kick*8;cx.stroke();cx.globalAlpha=1;
  }
  if(playing&&!calm&&analyser){                   // 3. ecualizador que sale de los bordes
    cx.fillStyle=cx.strokeStyle;cx.globalAlpha=.6;
    for(let i=0;i<18;i++){
      const z=i/17,s=persp(z),v=spectrum[2+i*3]/255,len=v*v*V.half*.32*s,h=2+4*s,gap=4+8*s,y=yAt(z)-h/2;
      cx.fillRect(xAt(0,z)-gap-len,y,len,h);cx.fillRect(xAt(5,z)+gap,y,len,h);
    }
    cx.globalAlpha=1;
  }
  const ap=playing?DIFF[G.diff].approach/cfg.speed*G.rate:1.7;
  if(playing){
    const an=song.an;
    for(let k=Math.ceil(beatAt(an,t+near*ap));;k++){
      const z=(gridT(an,k)-t)/ap;if(z>far)break;if(z<near)continue;
      const bar=k%4===0;cx.fillStyle=!bar?"#ffffff18":`rgba(255,255,255,${.27+kick*.45})`;
      cx.fillRect(xAt(0,z),yAt(z),xAt(5,z)-xAt(0,z),bar?2+kick*3:1);
    }
  }
  const lw=V.half*2/5;
  const rw=lw*1.02*(1+kick*.06),rh=rw*.65;
  for(let l=0;l<5;l++){
    const on=playing&&(G.down[l]>0||!!G.held[l]);
    const q=playing?G.pulse[l]:0,m=1+q*.14;
    if(q>0&&state==="play")G.pulse[l]=Math.max(0,q-dt*7);
    cx.drawImage(V.pad[l][on?1:0],laneX(l,0)-rw*m/2,V.hitY-rh*m/2,rw*m,rh*m);
  }
  const labels=()=>{cx.font="700 18px 'Chakra Petch',sans-serif";cx.textAlign="center";
    for(let l=0;l<5;l++){
      const x=laneX(l,0),y=V.hitY+lw*.24+30,t=keyName(cfg.keys[l]);
      cx.fillStyle="#05030ad9";cx.fillRect(x-17,y-19,34,26);cx.fillStyle=COL[l];cx.fillRect(x-17,y+7,34,3);
      cx.fillStyle="#fff";cx.fillText(t,x,y);
    }};
  if(!playing){labels();return}
  let end=G.first;while(end<G.notes.length&&(G.notes[end].t-t)/ap<=far)end++;
  for(let i=end-1;i>=G.first;i--){              // de la más lejana a la más cercana
    const n=G.notes[i];
    if(n.state===1)continue;
    const holding=n.state===2,broken=n.state===3;
    const z=holding?0:(n.t-t)/ap;
    if(n.dur){
      // la barra se consume en la línea de impacto: nunca baja de z = 0
      const tail=(n.t+n.dur-t)/ap,z2=Math.min(far,tail),z1=Math.max(0,z),u=n.lane;
      if(z2>z1){
        const bad=n.broken,col=bad?"#6d6878":mix(COL[u],"#bdfaff",odMix),edge=bad?"#ff4466":col;
        const a=broken&&!bad?.2:1;
        cx.globalAlpha=a*.75;quad(u+.23,u+.29,z1,z2,"#05030a");quad(u+.71,u+.77,z1,z2,"#05030a");
        cx.globalAlpha=a*(holding?.55:.34);quad(u+.29,u+.71,z1,z2,col);
        cx.globalAlpha=a;quad(u+.29,u+.35,z1,z2,edge);quad(u+.65,u+.71,z1,z2,edge);
        cx.globalAlpha=a*(holding?.95:.45);quad(u+.485,u+.515,z1,z2,"#ffffff");
        if(!bad&&tail<=far){cx.globalAlpha=a;quad(u+.16,u+.84,Math.max(z1,z2-.022),z2+.012,"#fff");quad(u+.22,u+.78,Math.max(z1,z2-.013),z2+.004,col)}
        cx.globalAlpha=1;
      }
    }
    if(z<near||z>far||(broken&&n.dur&&z<0))continue;
    const w=lw*persp(z)*(n.dur?1.3:1.14),x=laneX(n.lane,z),y=yAt(z),set=n.dur?V.head:V.tap;
    cx.globalAlpha=broken?.25:1;
    cx.drawImage(set[n.lane],x-w/2,y-w*.28,w,w*.5625);
    if(odMix>.02){cx.globalAlpha*=odMix*.8;cx.drawImage(set[5],x-w/2,y-w*.28,w,w*.5625)}
    cx.globalAlpha=1;
  }
  drawChords(t,ap,far,near,end);
  labels();
  for(let i=G.waves.length-1;i>=0;i--){
    const w=G.waves[i];
    if(state==="play")w.life-=dt*3;
    if(w.life<=0){G.waves.splice(i,1);continue}
    const p=Math.max(0,1-w.life),r=lw*(.35+p*(w.strong?1:.6));
    cx.globalAlpha=Math.min(1,w.life);cx.strokeStyle=w.col||(G.odOn?"#bdfaff":COL[w.l]);cx.lineWidth=(w.strong?7:3)*Math.min(1,w.life)+1;
    cx.beginPath();cx.ellipse(laneX(w.l,0),V.hitY,r,r*.42,0,0,7);cx.stroke();
    if(G.combo>=20||G.odOn){                      // racha alta u Overdrive: onda más luminosa
      cx.globalCompositeOperation="lighter";cx.globalAlpha*=.4;cx.lineWidth*=2.2;cx.stroke();cx.globalCompositeOperation="source-over";
    }
  }
  for(let i=G.parts.length-1;i>=0;i--){
    const p=G.parts[i];
    if(state==="play"){p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=900*dt}
    if(p.life<=0){G.parts[i]=G.parts[G.parts.length-1];G.parts.pop();continue}
    cx.globalAlpha=Math.min(1,p.life*3);cx.fillStyle=p.col;cx.fillRect(p.x-2,p.y-2,4,4);
  }
  cx.globalAlpha=1;cx.textAlign="center";
  for(let l=0;l<5;l++){
    const p=G.pops[l];if(!p||p.life<=0)continue;
    if(state==="play")p.life-=dt*2.2;
    cx.globalAlpha=clamp(p.life*2,0,1);cx.fillStyle=p.col;cx.font="700 "+Math.min(18,lw*.22)+"px 'Chakra Petch',sans-serif";
    cx.fillText(p.text,laneX(l,0),V.hitY-48-(1-p.life)*20);
  }
  const b=G.banner;
  if(b&&b.life>0){                               // hito de racha: sobre el horizonte, sin tapar notas
    if(state==="play")b.life-=dt*.8;
    const pop=calm?1:1+Math.max(0,b.life-.75)*1.6;
    cx.globalAlpha=clamp(b.life*2.5,0,1);cx.font=`${Math.round((b.big?40:30)*pop)}px 'Rubik Glitch',Impact,sans-serif`;
    cx.fillStyle=b.big?"#d8ff3e":"#22e8ff";cx.fillText(b.text,V.w/2,V.hor-8);
    if(!calm){const half=(1-b.life)*V.w*.4+60;cx.fillRect(V.w/2-half,V.hor+4,half*2,2)}
  }
  cx.globalAlpha=1;
}
function drawChords(t,ap,far,near,end){
  for(let i=G.first,j;i<end;i=j){
    const time=G.notes[i].t;let a=5,b=-1;
    for(j=i;j<end&&G.notes[j].t===time;j++){const n=G.notes[j];if(n.state===0){a=Math.min(a,n.lane);b=Math.max(b,n.lane)}}
    const z=(time-t)/ap;
    if(b<=a||z<near||z>far)continue;
    const y=yAt(z),p=persp(z);
    cx.beginPath();cx.moveTo(laneX(a,z),y);cx.lineTo(laneX(b,z),y);
    cx.lineWidth=2+4*p;cx.strokeStyle="#05030a99";cx.stroke();
    cx.lineWidth=1+2*p;cx.strokeStyle="#ffffffc0";cx.stroke();
  }
}
function drawTiming(dt){
  const w=Math.min(300,V.w*.6),mid=V.w/2,y=V.h-12,u=w/2/WIN.good,calm=cfg.calm;
  cx.fillStyle="#05030a99";cx.fillRect(mid-w/2-4,y-7,w+8,14);
  cx.fillStyle="#d8ff3e22";cx.fillRect(mid-WIN.perfect*u,y-5,WIN.perfect*u*2,10);
  cx.fillStyle="#ffffff44";cx.fillRect(mid-w/2,y,w,1);
  cx.fillStyle="#ffffffcc";cx.fillRect(mid-1,y-7,2,14);
  cx.font="600 10px 'Chakra Petch',sans-serif";cx.fillStyle="#ffffff88";
  cx.textAlign="right";cx.fillText("PRONTO",mid-w/2-10,y+4);
  cx.textAlign="left";cx.fillText("TARDE",mid+w/2+10,y+4);
  for(let i=G.marks.length-1;i>=0;i--){
    const m=G.marks[i];
    if(state==="play")m.life-=dt/1.5;
    if(m.life<=0){G.marks.splice(i,1);continue}
    const x=mid+clamp(m.err,-WIN.good,WIN.good)*u;
    cx.globalAlpha=calm?.55:m.life;cx.fillStyle=m.col;
    const h=calm?5:5+Math.max(0,m.life-.85)*20;
    cx.fillRect(x-1.5,y-h,3,h*2);
  }
  cx.globalAlpha=1;
}
const cache={};
function set(id,v){if(cache[id]!==v){cache[id]=v;$(id).textContent=v}}
function hud(t){
  set("score",Math.round(G.score).toLocaleString("es"));
  set("combo",String(G.combo));set("mult","×"+mult());
  $("right").classList.toggle("fc",!G.n.miss&&!G.fcLost&&G.combo>0);
  set("acc",(G.judged?G.weight/G.judged*100:100).toFixed(1)+"%");
  $("life").style.width=(G.practice?100:G.life)+"%";
  $("od").style.width=G.od+"%";
  set("odHint",G.odOn?"¡OVERDRIVE ×2!":G.od>=50?"PULSA ESPACIO":"llena al 50%");
  const pos=clamp(state==="pause"?G.pos:rawTime(),0,song.an.duration);
  set("tNow",fmt(pos));
  $("bar").firstChild.style.width=pos/song.an.duration*100+"%";
  const wait=state==="play"?(gateTime()-gameTime())/G.rate:0;
  set("count",wait>.02?String(Math.ceil(wait)):"");
  if(G.errs.length>=6){
    const m=Math.round(median(G.errs)*1000);
    set("errHint",Math.abs(m)<15?"sincronía OK":`pulsas ${Math.abs(m)} ms ${m>0?"tarde → sube":"pronto → baja"} el offset`);
  }else set("errHint","← → ±10 · ↓ ↑ ±1");
}

/* ---------- calibración ---------- */
let cal=null;
function calStop(){if(cal){cal.nodes.forEach(o=>{try{o.stop()}catch(e){}});clearTimeout(cal.timer);cal=null}}
function calStart(){
  calStop();audio();
  const gap=.6,t0=AC.currentTime+.6;
  cal={clicks:[],taps:[],nodes:[]};
  for(let i=0;i<16;i++){
    const o=AC.createOscillator(),g=AC.createGain(),t=t0+i*gap;
    o.frequency.value=i<4?700:1300;g.gain.setValueAtTime(.5,t);g.gain.exponentialRampToValueAtTime(.001,t+.07);
    o.connect(g);g.connect(master);o.start(t);o.stop(t+.08);cal.nodes.push(o);
    if(i>=4)cal.clicks.push(t);
  }
  $("calMsg").textContent="0 / 12";$("calUse").disabled=true;
  cal.timer=setTimeout(()=>{
    if(cal.taps.length<6){$("calMsg").textContent="Pocos golpes, repite";return}
    cal.result=clamp(Math.round(median(cal.taps)*1000),-250,250);
    $("calMsg").textContent=cal.result+" ms";$("calUse").disabled=false;
  },(16*gap+1)*1000);
}
function calTap(stamp){
  if(!cal)return;
  const now=AC.currentTime-clamp((performance.now()-stamp)/1000,0,.1);
  let d=9;for(const c of cal.clicks)if(Math.abs(now-c)<Math.abs(d))d=now-c;
  if(Math.abs(d)<.3){cal.taps.push(d);$("calMsg").textContent=Math.min(12,cal.taps.length)+" / 12"}
}

/* ---------- controles ---------- */
const keyName=c=>c.replace(/^(Key|Digit)/,"").replace("Numpad","N").replace("Semicolon","Ñ").replace("Comma",",").replace("Period",".").replace("Slash","-");
let remap=-1;
function syncUI(){
  $$("[data-diff]").forEach(b=>b.classList.toggle("on",b.dataset.diff===cfg.diff));
  $("bPractice").classList.toggle("on",cfg.practice);
  $("rate").disabled=!cfg.practice;$("rate").value=cfg.rate;
  $("calm").checked=cfg.calm;$("sfx").checked=cfg.sfx;$("sens").value=cfg.sens;$("speed").value=cfg.speed;$("vol").value=cfg.vol;
  $("keys").innerHTML="";
  cfg.keys.forEach((k,i)=>{
    const b=document.createElement("button");b.className="key"+(remap===i?" on":"");b.style.borderBottomColor=COL[i];
    b.textContent=remap===i?"…":keyName(k);b.onclick=()=>{b.blur();remap=i;syncUI()};$("keys").append(b);
  });
  const preset=cfg.keys.join(",");
  $("preset").value=[...$("preset").options].some(o=>o.value===preset)?preset:"";
  showOffsets();
  $("vidOn").checked=cfg.vidOn;$("vdim").value=cfg.vdim;$("vblur").value=cfg.vblur;
  $("bFx").classList.toggle("on",cfg.calm);document.body.classList.toggle("calm",cfg.calm);
  applyVideo();
}
// durante el remapeo, Enter y Espacio no deben "pulsar" el botón que tenga el foco
for(const type of ["keydown","keyup"])addEventListener(type,e=>{
  if(remap>=0&&["Enter","NumpadEnter","Space"].includes(e.code))e.preventDefault();
},true);
addEventListener("keydown",e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(remap>=0){
    e.preventDefault();
    if(e.code!=="Escape"){
      if(!validKey(e.code))return;
      const j=cfg.keys.indexOf(e.code);if(j>=0)cfg.keys[j]=cfg.keys[remap];
      cfg.keys[remap]=e.code;
    }
    remap=-1;syncUI();return;
  }
  if(state==="library"){if(e.code==="Escape"){e.preventDefault();show("menu")}return}
  if(["menu","config","credits"].includes(state)){if(e.code==="Escape"){e.preventDefault();goHome()}return}
  if(state==="map"){if(e.code==="Escape")show("menu");return}
  if(state==="cal"){if(e.code==="Space"){e.preventDefault();if(!e.repeat)calTap(e.timeStamp)}else if(e.code==="Escape"){calStop();show("config")}return}
  if(state!=="play"&&state!=="pause")return;
  const lane=cfg.keys.indexOf(e.code);
  const arrow={ArrowLeft:-10,ArrowRight:10,ArrowDown:-1,ArrowUp:1}[e.code];
  if(arrow){e.preventDefault();setSongOffset(curOff()+arrow);return}
  if(e.code==="Escape"||e.code==="KeyP"){e.preventDefault();if(!e.repeat)state==="play"?pause():resume();return}
  if(e.code==="KeyR"){if(!e.repeat)start();return}
  if(state!=="play")return;
  if(lane>=0){e.preventDefault();if(!e.repeat)press(lane,e.timeStamp)}
  else if(e.code==="Space"||e.key==="Shift"){e.preventDefault();activateOD()}
});
addEventListener("keyup",e=>{
  const lane=cfg.keys.indexOf(e.code);
  if(lane>=0&&state==="play")release(lane);
  if(e.code==="Space"&&state==="play")e.preventDefault();
});
addEventListener("blur",pause);
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause()});
const touches=new Map();
cv.addEventListener("pointerdown",e=>{
  if(state!=="play")return;
  const l=Math.floor((e.clientX-V.w/2)/(V.half*2/5)+2.5);
  if(l>=0&&l<5){touches.set(e.pointerId,l);press(l,e.timeStamp)}
});
for(const ev of ["pointerup","pointercancel"])addEventListener(ev,e=>{
  const l=touches.get(e.pointerId);if(l!==undefined){touches.delete(e.pointerId);if(state==="play")release(l)}
});

$("bFile").onclick=()=>{audio();$("file").click()};
$("file").onchange=e=>{loadFile(e.target.files[0]);e.target.value=""};
$("bDemo").onclick=()=>{audio();load(makeDemo,"Demo · Neon Touge")};
$("bCancel").onclick=cancelLoad;
$("bExport").onclick=()=>openMap("export");
$("bImport").onclick=()=>openMap("import");
$("bAuto").onclick=()=>{song.custom=null;regen();$("status").textContent="Mapa automático restaurado."};
$("bMapClose").onclick=()=>{show("menu");showReady()};
$("bDown").onclick=downloadMap;
$("bCopy").onclick=async()=>{
  try{await navigator.clipboard.writeText($("mapText").value);$("mapMsg").textContent="Copiado."}
  catch(e){$("mapText").select();$("mapMsg").textContent="Pulsa Ctrl+C para copiar."}
};
$("bApply").onclick=()=>applyMap($("mapText").value);
$("bJson").onclick=()=>$("jsonFile").click();
$("jsonFile").onchange=e=>{if(e.target.files[0])importFile(e.target.files[0]);e.target.value=""};
addEventListener("dragover",e=>{e.preventDefault();if(state==="menu")$("drop").classList.add("over")});
addEventListener("dragleave",e=>{if(!e.relatedTarget)$("drop").classList.remove("over")});
addEventListener("drop",e=>{
  e.preventDefault();$("drop").classList.remove("over");
  if(state==="results"||state==="home")show("menu");
  const f=e.dataTransfer.files[0];
  if(state==="map"&&f){importFile(f);return}
  if(state==="menu")loadFile(f);
});
$("bPlay").onclick=start;
function goHome(){stopPreview();remap=-1;syncUI();show("home")}
$("goPlay").onclick=()=>{audio();show("menu")};
$("goCfg").onclick=()=>show("config");
$("goCred").onclick=()=>show("credits");
$$(".back").forEach(b=>b.onclick=goHome);
$("bBgMenu").onclick=nextBg;$("bBg").onclick=e=>{nextBg();e.currentTarget.blur()};
$("bHalf").onclick=()=>song&&retempo(song.an.bpm*.5);$("bDouble").onclick=()=>song&&retempo(song.an.bpm*2);
$$("[data-bpm]").forEach(b=>b.onclick=()=>song&&retempo(song.an.bpm+ +b.dataset.bpm));
$$("[data-grid]").forEach(b=>b.onclick=()=>{
  if(!song)return;stopPreview();
  const an=song.an;
  if(b.dataset.grid==="half"){              // corrige la detección: se vuelven a elegir las notas
    an.phase=(an.phase+30/an.bpm)%(60/an.bpm);regen();
  }else{                                    // ajuste fino: mismas notas, desplazadas
    const d=+b.dataset.grid/1000;
    an.grid=Math.round((an.grid+d)*1000)/1000;
    if(song.custom)song.custom=song.custom.map(n=>({...n,t:Math.max(0,n.t+d)}));
    regen();
  }
  playPreview();
});
$("bPrev").onclick=playPreview;
$("bVid").onclick=e=>{cycleVideo();e.currentTarget.blur()};
$("bFx").onclick=e=>{cfg.calm=!cfg.calm;save();syncUI();e.currentTarget.blur()};
$("vidOn").onchange=e=>{cfg.vidOn=e.target.checked;save();syncUI()};
$("vdim").oninput=e=>{cfg.vdim=+e.target.value;save();applyVideo()};
$("vblur").oninput=e=>{cfg.vblur=+e.target.value;save();applyVideo()};
$$("[data-diff]").forEach(b=>b.onclick=()=>{cfg.diff=b.dataset.diff;save();syncUI();regen()});
$("bPractice").onclick=()=>{cfg.practice=!cfg.practice;save();syncUI()};
$("rate").onchange=e=>{cfg.rate=+e.target.value;save()};
$("calm").onchange=e=>{cfg.calm=e.target.checked;save();syncUI()};
$("sfx").onchange=e=>{cfg.sfx=e.target.checked;save();if(cfg.sfx){audio();sfx(false)}};
$("sens").oninput=e=>{cfg.sens=+e.target.value;save();regen()};
$("speed").oninput=e=>{cfg.speed=+e.target.value;save()};
$("vol").oninput=e=>{cfg.vol=+e.target.value;if(master)master.gain.value=cfg.vol;save()};
$("preset").onchange=e=>{cfg.keys=e.target.value.split(",");remap=-1;save();syncUI();e.target.blur()};
$$("[data-look]").forEach(b=>b.onclick=()=>{cfg.vidOn=true;setLook(b.dataset.look)});
$("lane").oninput=e=>{cfg.lane=+e.target.value;save();applyVideo()};
$$("[data-off]").forEach(b=>b.onclick=()=>{setSongOffset(curOff()+ +b.dataset.off);b.blur()});
$$("[data-goff]").forEach(b=>b.onclick=()=>{setGlobalOffset(cfg.offset+ +b.dataset.goff);b.blur()});
$$(".useGlobal").forEach(b=>b.onclick=()=>setSongOffset(null));
$("bMakeGlobal").onclick=()=>{const v=curOff();setSongOffset(null);setGlobalOffset(v)};
$$("select.fit").forEach(e=>e.onchange=()=>{cfg.fit=e.value;save();applyVideo();e.blur()});
$("offRange").oninput=e=>setGlobalOffset(+e.target.value);
$("bCal").onclick=()=>{stopPreview();show("cal");$("calMsg").textContent="—";$("calUse").disabled=true};
$("calGo").onclick=e=>{e.target.blur();calStart()};
$("calUse").onclick=()=>{
  setGlobalOffset(cal.result);calStop();show("config");
  if(song&&song.off!==null)$("status").textContent="Offset global guardado. La canción cargada usa su offset propio: pulsa «Usar global» para aplicar el nuevo.";
};
$("calClose").onclick=()=>{calStop();show("config")};
$("bPause").onclick=()=>state==="play"?pause():resume();
$("bRestart").onclick=start;$("bAgain").onclick=start;$("bRetry").onclick=start;
$("bResume").onclick=resume;$("bQuit").onclick=quit;
$("bChange").onclick=()=>{G=null;holdVideo(0);show("menu")};

addEventListener("resize",resize);
addEventListener("pagehide",e=>{if(!e.persisted)releaseVideo()});

/* ---------- biblioteca ---------- */
const SAMPLE=[["Murder In My Mind","KORDHELL","video",148,"2:24","drift"],["Close Eyes","DVRST","video",132,"2:12","street"],
  ["Phonk Town","PLAYAPHONK","audio",150,"2:35","drift"],["Metamorphosis","INTERWORLD","video",142,"2:21","street"],
  ["SCOPIN","KORDHELL","audio",155,"2:40","chill"],["RAVE","Dxrk","video",145,"2:10","drift"]]
  .map(([title,artist,type,bpm,duration,difficulty])=>({title,artist,type,bpm,duration,difficulty,file:""}));
const lib={songs:[],artist:null};
const DIFF_TAG={chill:"🍃 Chill - Fácil",street:"⚡ Street - Medio",drift:"🔥 Drift - Difícil"};
const plain=v=>String(v).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const isVideo=f=>/\.(mp4|webm|mov|m4v)$/i.test(f);
function cleanSong(x){
  const file=typeof x.file==="string"?x.file.trim():"";
  return {file,title:String(x.title||file.split("/").pop()||"Sin título"),artist:String(x.artist||"Desconocido"),
    type:x.type==="video"||x.type==="audio"?x.type:isVideo(file)?"video":"audio",bpm:+x.bpm||0,duration:String(x.duration||""),
    difficulty:DIFF_TAG[x.difficulty]?x.difficulty:"street",added:String(x.added||"")};
}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function renderLib(){
  const all=lib.songs,names=[...new Set(all.map(x=>x.artist))],count=a=>all.filter(x=>x.artist===a).length;
  if(!names.includes(lib.artist))lib.artist=null;
  $("libArtists").replaceChildren(...[null,...names.sort((a,b)=>count(b)-count(a)||a.localeCompare(b))].map(a=>{
    const on=a===lib.artist,b=el("button","art"+(on?" on":""));
    b.setAttribute("aria-pressed",on);
    b.append(el("span","",a===null?"Todos":a),on?"🔥":"",el("b","",a===null?all.length:count(a)));
    b.onclick=()=>{lib.artist=a;renderLib()};return b;
  }));
  $("libPct").textContent=all.length?Math.round((lib.artist===null?all.length:count(lib.artist))/all.length*100)+"%":"";
  const q=plain($("libQ").value.trim()),sort=$("libSort").value;
  const list=all.filter(x=>(lib.artist===null||x.artist===lib.artist)&&plain(x.title+" "+x.artist).includes(q));
  list.sort(sort==="az"?(a,b)=>a.title.localeCompare(b.title):sort==="bpm"?(a,b)=>b.bpm-a.bpm:(a,b)=>b.added.localeCompare(a.added));
  $("libCount").textContent="("+list.length+")";
  $("libSongs").replaceChildren(...list.map(x=>{
    const row=el("article","song"),who=el("div","who"),go=el("button","","▶ JUGAR");
    who.append(el("strong","",x.title.toUpperCase()),el("small","",x.artist));
    row.append(who,el("span","tag "+x.type,x.type==="video"?"🎞 VIDEO":"♫ AUDIO"));
    if(x.bpm)row.append(el("span","tag",x.bpm+" BPM"));
    row.append(el("span","",x.duration),el("span","tag "+x.difficulty,DIFF_TAG[x.difficulty]),go);
    go.onclick=()=>playFromLibrary(x);return row;
  }));
  if(!list.length)$("libSongs").append(el("p","note",all.length?"Ninguna canción coincide con la búsqueda.":"songs.json no tiene canciones todavía."));
}
async function openLibrary(){
  stopPreview();show("library");$("libMsg").textContent="Cargando…";
  let songs=null,note="";
  if(location.protocol!=="file:")try{
    const r=await fetch("./songs.json",{cache:"no-cache"});
    if(r.ok){const d=await r.json(),list=Array.isArray(d)?d:d.songs;if(Array.isArray(list))songs=list.filter(Boolean).map(cleanSong)}
    else if(r.status!==404)note="No se pudo leer songs.json. ";
  }catch(e){note="songs.json tiene un error de formato o no se pudo leer. "}
  lib.songs=songs||SAMPLE.map(cleanSong);
  $("libMsg").textContent=note+(songs?"":"Mostrando la lista de ejemplo.");
  renderLib();
}
async function playFromLibrary(x){
  if(!x.file){$("libMsg").textContent="«"+x.title+"» es un ejemplo sin archivo. Sube el tuyo a songs/ y añádelo a songs.json.";return}
  const ac=audio(),id=++loadId;
  cfg.diff=x.difficulty;save();syncUI();
  show("menu");$("ready").classList.add("hidden");$("bPlay").disabled=true;progress(5,"Descargando «"+x.title+"»…");
  try{
    const url=/^https?:/i.test(x.file)?x.file:x.file.split("/").map(encodeURIComponent).join("/");
    const r=await fetch(url);
    if(!r.ok)throw new Error("HTTP "+r.status);
    const blob=await r.blob();
    if(id!==loadId)return;                      // cancelada o sustituida por otra carga
    const ext=x.file.split(".").pop().toLowerCase();
    const type=isVideo(x.file)?(ext==="webm"?"video/webm":ext==="mov"?"video/quicktime":"video/mp4"):blob.type;
    const file=new File([blob],x.artist+" - "+x.title+"."+ext,{type});
    load(async()=>ac.decodeAudioData(await file.arrayBuffer()),file.name,file);
  }catch(e){
    if(id===loadId){progress(null,"No se pudo descargar «"+x.file+"». Revisa la ruta en songs.json.");showReady()}
  }
}
$("bLib").onclick=openLibrary;
$("libBack").onclick=()=>show("menu");
$("libQ").oninput=renderLib;
$("libSort").onchange=renderLib;

resize();syncUI();showBg();requestAnimationFrame(frame);
