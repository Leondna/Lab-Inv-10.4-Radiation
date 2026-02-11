(() => {
  // -----------------------------
  // State
  // -----------------------------
  const STEPS = [0, 15, 30]; // minutes
  let stepIndex = 0;         // current step index
  let started = false;
  let startPerf = performance.now(); // reference for analytics timestamps
  let actionCount = 0;

  // Model parameters (classroom-friendly)
  const TmaxBase = 70;             // °C, approximate plateau under the lamp
  const kBlackBase = 0.055;        // per minute
  const kSilverBase = 0.032;       // per minute

  // Variable controls (locked unless enabled)
  let distanceCm = 10;             // cm
  let initTemp = 20;               // °C
  let useUncertainty = false;
  let enableVars = false;

  // Animation
  let continuousAnim = false;
  let animating = false;
  let animStart = 0;
  let animEnd = 0;
  let animFromTBlack = initTemp;
  let animFromTSilver = initTemp;
  let animToTBlack = initTemp;
  let animToTSilver = initTemp;
  let animReq = null;

  // Current displayed temps
  let currentTBlack = initTemp;
  let currentTSilver = initTemp;

  // Results table cache
  const results = {
    0:  {b: null, s: null},
    15: {b: null, s: null},
    30: {b: null, s: null}
  };

  // -----------------------------
  // DOM
  // -----------------------------
  const setupCanvas = document.getElementById('setupCanvas');
  const graphCanvas = document.getElementById('graphCanvas');
  const timeLabel = document.getElementById('timeLabel');

  const startBtn = document.getElementById('startBtn');
  const advanceBtn = document.getElementById('advanceBtn');
  const resetBtn = document.getElementById('resetBtn');

  const tempBlackEl = document.getElementById('tempBlack');
  const tempSilverEl = document.getElementById('tempSilver');

  const conceptHint = document.getElementById('conceptHint');

  const enableVarsEl = document.getElementById('enableVars');
  const varsPanel = document.getElementById('varsPanel');
  const distanceRange = document.getElementById('distanceRange');
  const distLabel = document.getElementById('distLabel');

  const initRange = document.getElementById('initRange');
  const initRangeLabel = document.getElementById('initRangeLabel');
  const initLabel = document.getElementById('initLabel');

  const uncertaintyEl = document.getElementById('uncertainty');
  const continuousAnimEl = document.getElementById('continuousAnim');

  // Table cells
  const t0b = document.getElementById('t0b');
  const t0s = document.getElementById('t0s');
  const t15b = document.getElementById('t15b');
  const t15s = document.getElementById('t15s');
  const t30b = document.getElementById('t30b');
  const t30s = document.getElementById('t30s');

  // Analytics
  const logBox = document.getElementById('logBox');
  const logMeta = document.getElementById('logMeta');
  const clearLogBtn = document.getElementById('clearLogBtn');
  const toggleLogBtn = document.getElementById('toggleLogBtn');
  const analyticsDetails = document.getElementById('analyticsDetails');

  // -----------------------------
  // Utilities
  // -----------------------------
  function fmt1(x){ return (Math.round(x*10)/10).toFixed(1); }
  function clamp(x,a,b){ return Math.max(a, Math.min(b,x)); }

  function relTimeSec(){
    const t = (performance.now() - startPerf) / 1000;
    return `t=${t.toFixed(1)}s`;
  }

  function stateSnapshot(){
    const minute = STEPS[stepIndex];
    return `time=${minute}min | T_black=${fmt1(currentTBlack)}°C | T_silver=${fmt1(currentTSilver)}°C | dist=${distanceCm}cm | T0=${initTemp}°C | vars=${enableVars ? "on":"off"} | ±1=${useUncertainty ? "on":"off"} | anim=${continuousAnim ? "on":"off"}`;
  }

  function logAction(symbol, desc){
    actionCount++;
    logMeta.textContent = `${actionCount} action${actionCount===1?"":"s"}`;
    const line = `${relTimeSec()}  ${symbol}  ${desc}\n    ↳ ${stateSnapshot()}\n`;
    logBox.textContent += line;
    logBox.scrollTop = logBox.scrollHeight;
  }

  function resetLog(){
    logBox.textContent = "";
    actionCount = 0;
    logMeta.textContent = "0 actions";
  }

  // -----------------------------
  // Physics model (simple + realistic)
  // -----------------------------
  function intensityFactor(distCm){
    // radiation intensity ~ 1/r^2 (scaled so 10cm => 1.0)
    const r = distCm;
    return (10*10) / (r*r);
  }

  function modelTemp(tMin, which){
    // T(t) = T0 + (Tmax - T0)(1 - e^{-k t})
    const I = enableVars ? intensityFactor(distanceCm) : 1.0;
    const Tmax = TmaxBase;
    const k = (which === "black" ? kBlackBase : kSilverBase) * I;
    return initTemp + (Tmax - initTemp) * (1 - Math.exp(-k * tMin));
  }

  function applyUncertainty(T, lastT){
    if(!useUncertainty) return T;
    const noise = (Math.random()*2 - 1) * 1.0; // ±1°C
    const noisy = T + noise;
    // Ensure monotonic: do not allow below lastT
    return Math.max(lastT, noisy);
  }

  // -----------------------------
  // Update UI
  // -----------------------------
  function updateReadouts(){
    tempBlackEl.textContent = `${fmt1(currentTBlack)}°C`;
    tempSilverEl.textContent = `${fmt1(currentTSilver)}°C`;
    timeLabel.textContent = `${STEPS[stepIndex]} min`;
  }

  function setTableCell(min){
    const b = results[min].b;
    const s = results[min].s;
    const valB = (b==null) ? "—" : fmt1(b);
    const valS = (s==null) ? "—" : fmt1(s);

    if(min===0){ t0b.textContent = valB; t0s.textContent = valS; }
    if(min===15){ t15b.textContent = valB; t15s.textContent = valS; }
    if(min===30){ t30b.textContent = valB; t30s.textContent = valS; }
  }

  function maybeShowHint(){
    conceptHint.style.display = (results[30].b != null && results[30].s != null) ? "block" : "none";
  }

  function computeStepTemps(min){
    const baseB = modelTemp(min, "black");
    const baseS = modelTemp(min, "silver");

    let prevMin = 0;
    if(min === 15) prevMin = 0;
    if(min === 30) prevMin = 15;

    const prevB = (results[prevMin].b ?? initTemp);
    const prevS = (results[prevMin].s ?? initTemp);

    const Tb = applyUncertainty(baseB, prevB);
    const Ts = applyUncertainty(baseS, prevS);

    return { Tb, Ts };
  }

  function commitStep(min, Tb, Ts){
    results[min].b = Tb;
    results[min].s = Ts;
    setTableCell(min);

    currentTBlack = Tb;
    currentTSilver = Ts;
    updateReadouts();
    drawAll();
    maybeShowHint();
  }

  // -----------------------------
  // Drawing (2D graphics)
  // -----------------------------
  function fitCanvas(canvas){
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    return {w: canvas.width, h: canvas.height, dpr};
  }

  function drawSetup(){
    const ctx = setupCanvas.getContext('2d');
    const {w,h} = fitCanvas(setupCanvas);

    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0,0,w,h);

    const midX = w/2;
    const groundY = h*0.82;

    const canW = w*0.16;
    const canH = h*0.33;
    const gap = w*0.10;
    const leftX = midX - gap - canW;
    const rightX = midX + gap;

    const srcX = midX;
    const srcY = h*0.38;

    const distText = `${distanceCm} cm`;

    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = Math.max(1, w*0.002);
    ctx.beginPath();
    ctx.moveTo(w*0.06, groundY);
    ctx.lineTo(w*0.94, groundY);
    ctx.stroke();

    const glowR = Math.min(w,h)*0.10;
    const grad = ctx.createRadialGradient(srcX, srcY, glowR*0.2, srcX, srcY, glowR);
    grad.addColorStop(0, "rgba(251,191,36,0.55)");
    grad.addColorStop(1, "rgba(251,191,36,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(srcX, srcY, glowR, 0, Math.PI*2);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,0.10)";
    ctx.strokeStyle = "rgba(255,255,255,0.20)";
    ctx.lineWidth = Math.max(1, w*0.002);
    ctx.beginPath();
    ctx.ellipse(srcX, srcY - h*0.08, w*0.08, h*0.06, 0, 0, Math.PI*2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(251,191,36,0.85)";
    ctx.beginPath();
    ctx.arc(srcX, srcY, Math.min(w,h)*0.018, 0, Math.PI*2);
    ctx.fill();

    ctx.strokeStyle = "rgba(251,191,36,0.35)";
    for(let i=-3; i<=3; i++){
      ctx.beginPath();
      ctx.moveTo(srcX, srcY);
      ctx.lineTo(srcX + i*w*0.06, srcY + h*0.22);
      ctx.stroke();
    }

    const leftCenterX = leftX + canW/2;
    const rightCenterX = rightX + canW/2;
    const markY = h*0.62;

    ctx.setLineDash([w*0.008, w*0.008]);
    ctx.strokeStyle = "rgba(96,165,250,0.35)";
    ctx.beginPath();
    ctx.moveTo(srcX, markY);
    ctx.lineTo(leftCenterX, markY);
    ctx.moveTo(srcX, markY);
    ctx.lineTo(rightCenterX, markY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = "rgba(219,231,255,0.95)";
    ctx.font = `${Math.max(12, Math.floor(w*0.018))}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(`Distance to each can: ${enableVars ? distText : "10 cm (fixed)"}`, midX, markY - h*0.03);

    function drawCan(x, label, isBlack){
      const y = groundY - canH;
      if(isBlack){
        ctx.fillStyle = "#111827";
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
      }else{
        const g = ctx.createLinearGradient(x, y, x+canW, y+canH);
        g.addColorStop(0, "#cbd5e1");
        g.addColorStop(0.5, "#94a3b8");
        g.addColorStop(1, "#64748b");
        ctx.fillStyle = g;
        ctx.strokeStyle = "rgba(255,255,255,0.18)";
      }
      ctx.lineWidth = Math.max(1, w*0.002);
      ctx.beginPath();
      ctx.roundRect(x, y, canW, canH, Math.min(canW,canH)*0.12);
      ctx.fill();
      ctx.stroke();

      const waterH = canH*0.55;
      ctx.fillStyle = "rgba(96,165,250,0.25)";
      ctx.beginPath();
      ctx.roundRect(x+canW*0.08, y+canH-waterH-canH*0.06, canW*0.84, waterH, canW*0.08);
      ctx.fill();

      const tx = x + canW*0.82;
      const ty = y + canH*0.10;
      const th = canH*0.85;

      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      ctx.lineWidth = Math.max(1, w*0.0018);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx, ty+th);
      ctx.stroke();

      ctx.fillStyle = "rgba(251,113,133,0.8)";
      ctx.beginPath();
      ctx.arc(tx, ty+th, Math.min(w,h)*0.010, 0, Math.PI*2);
      ctx.fill();

      const T = isBlack ? currentTBlack : currentTSilver;
      const frac = clamp((T - 20) / (TmaxBase - 20), 0, 1);
      const fillH = th * frac;
      ctx.strokeStyle = "rgba(251,113,133,0.75)";
      ctx.lineWidth = Math.max(2, w*0.004);
      ctx.beginPath();
      ctx.moveTo(tx, ty+th);
      ctx.lineTo(tx, ty+th - fillH);
      ctx.stroke();

      ctx.fillStyle = "rgba(219,231,255,0.95)";
      ctx.font = `${Math.max(12, Math.floor(w*0.017))}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(label, x+canW/2, y - h*0.03);

      ctx.fillStyle = "rgba(169,180,199,0.95)";
      ctx.font = `${Math.max(11, Math.floor(w*0.014))}px system-ui, sans-serif`;
      ctx.fillText("150 cm³ water", x+canW/2, y + canH + h*0.05);
    }

    drawCan(leftX, "Dull black can", true);
    drawCan(rightX, "Shiny silver can", false);

    ctx.fillStyle = "rgba(251,191,36,0.95)";
    ctx.font = `${Math.max(12, Math.floor(w*0.016))}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("Heat source (radiation)", srcX, srcY - h*0.13);

    if(enableVars){
      ctx.fillStyle = "rgba(219,231,255,0.85)";
      ctx.font = `${Math.max(11, Math.floor(w*0.014))}px system-ui, sans-serif`;
      ctx.fillText("Variables enabled: distance can be adjusted below.", midX, h*0.10);
    }
  }

  function drawGraph(){
    const ctx = graphCanvas.getContext('2d');
    const {w,h} = fitCanvas(graphCanvas);

    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0,0,w,h);

    const padL = w*0.12, padR = w*0.04, padT = h*0.10, padB = h*0.14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = Math.max(1, w*0.002);
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(padL, padT+plotH);
    ctx.lineTo(padL+plotW, padT+plotH);
    ctx.stroke();

    const xMin=0, xMax=30;
    const yMin=15, yMax=75;

    const xToPx = (x)=> padL + (x-xMin)/(xMax-xMin)*plotW;
    const yToPx = (y)=> padT + plotH - (y-yMin)/(yMax-yMin)*plotH;

    ctx.fillStyle = "rgba(169,180,199,0.95)";
    ctx.font = `${Math.max(11, Math.floor(w*0.032))}px system-ui, sans-serif`;

    [0,15,30].forEach(x=>{
      const px=xToPx(x);
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT+plotH);
      ctx.stroke();

      ctx.fillStyle = "rgba(169,180,199,0.95)";
      ctx.textAlign="center";
      ctx.fillText(String(x), px, padT+plotH + h*0.08);
    });

    [20,40,60,70].forEach(y=>{
      const py=yToPx(y);
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL+plotW, py);
      ctx.stroke();

      ctx.fillStyle = "rgba(169,180,199,0.95)";
      ctx.textAlign="right";
      ctx.fillText(String(y), padL - w*0.02, py + h*0.01);
    });

    ctx.fillStyle = "rgba(219,231,255,0.95)";
    ctx.textAlign="center";
    ctx.font = `${Math.max(12, Math.floor(w*0.036))}px system-ui, sans-serif`;
    ctx.fillText("Time (min)", padL + plotW/2, h - h*0.04);

    ctx.save();
    ctx.translate(w*0.035, padT + plotH/2);
    ctx.rotate(-Math.PI/2);
    ctx.fillText("Temperature (°C)", 0, 0);
    ctx.restore();

    const currentTime = STEPS[stepIndex];
    const maxTimeToDraw = started ? currentTime : 0;

    function drawCurve(which, strokeStyle){
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = Math.max(2, w*0.006);
      ctx.beginPath();
      const steps = 80;
      let startedPath = false;
      for(let i=0;i<=steps;i++){
        const t = (i/steps)*30;
        if(t > maxTimeToDraw) break;
        const T = modelTemp(t, which);
        const px = xToPx(t);
        const py = yToPx(T);
        if(!startedPath){ ctx.moveTo(px,py); startedPath=true; }
        else ctx.lineTo(px,py);
      }
      ctx.stroke();
    }

    drawCurve("black", "rgba(240, 248, 255, 0.92)");
    drawCurve("silver", "rgba(191, 201, 216, 0.92)");

    function point(x, y, fill){
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(xToPx(x), yToPx(y), Math.max(3, w*0.008), 0, Math.PI*2);
      ctx.fill();
    }

    [0,15,30].forEach(min=>{
      const rb = results[min].b;
      const rs = results[min].s;
      if(rb!=null) point(min, rb, "rgba(240,248,255,0.95)");
      if(rs!=null) point(min, rs, "rgba(191,201,216,0.95)");
    });

    ctx.fillStyle = "rgba(219,231,255,0.95)";
    ctx.textAlign = "left";
    ctx.font = `${Math.max(11, Math.floor(w*0.032))}px system-ui, sans-serif`;
    ctx.fillText("Dull black", padL + w*0.02, padT + h*0.06);
    ctx.fillStyle = "rgba(191,201,216,0.95)";
    ctx.fillText("Shiny silver", padL + w*0.02, padT + h*0.11);
  }

  function drawAll(){
    drawSetup();
    drawGraph();
  }

  // -----------------------------
  // Flow controls
  // -----------------------------
  function startExperiment(){
    if(started) return;
    started = true;
    advanceBtn.disabled = false;

    const {Tb, Ts} = computeStepTemps(0);
    commitStep(0, Tb, Ts);

    logAction("▶", "Start experiment");
  }

  function advanceTime(){
    if(!started || animating) return;

    if(stepIndex >= STEPS.length - 1){
      logAction("⏭", "Advance time (already at 30 min)");
      return;
    }

    const nextIndex = stepIndex + 1;
    const nextMin = STEPS[nextIndex];

    const {Tb, Ts} = computeStepTemps(nextMin);

    if(continuousAnim){
      animating = true;
      animStart = performance.now();
      animEnd = animStart + 900;
      animFromTBlack = currentTBlack;
      animFromTSilver = currentTSilver;
      animToTBlack = Tb;
      animToTSilver = Ts;

      stepIndex = nextIndex;
      updateReadouts();

      logAction("⏭", `Advance time to ${nextMin} min (animated)`);

      const tick = () => {
        const now = performance.now();
        const p = clamp((now - animStart) / (animEnd - animStart), 0, 1);
        const s = p*p*(3-2*p);

        currentTBlack = animFromTBlack + (animToTBlack - animFromTBlack) * s;
        currentTSilver = animFromTSilver + (animToTSilver - animFromTSilver) * s;
        updateReadouts();
        drawAll();

        if(p < 1){
          animReq = requestAnimationFrame(tick);
        }else{
          animating = false;
          animReq = null;
          commitStep(nextMin, animToTBlack, animToTSilver);
        }
      };
      animReq = requestAnimationFrame(tick);
    } else {
      stepIndex = nextIndex;
      commitStep(nextMin, Tb, Ts);
      logAction("⏭", `Advance time to ${nextMin} min`);
    }
  }

  function resetExperiment(){
    if(animReq) cancelAnimationFrame(animReq);
    animReq = null;
    animating = false;

    started = false;
    stepIndex = 0;

    results[0].b = results[0].s = null;
    results[15].b = results[15].s = null;
    results[30].b = results[30].s = null;
    setTableCell(0); setTableCell(15); setTableCell(30);

    currentTBlack = initTemp;
    currentTSilver = initTemp;

    advanceBtn.disabled = true;
    updateReadouts();
    drawAll();
    maybeShowHint();

    logAction("🔄", "Reset experiment");
  }

  // -----------------------------
  // Variable controls
  // -----------------------------
  function setEnableVars(val){
    enableVars = val;
    varsPanel.style.display = enableVars ? "block" : "none";
    logAction("☑", `Enable variable changes: ${enableVars ? "ON" : "OFF"}`);
    drawAll();
  }

  function setDistance(val){
    distanceCm = Number(val);
    distLabel.textContent = `${distanceCm} cm`;
    logAction("🎚", `Distance set to ${distanceCm} cm`);
    if(started){
      distanceCm = 10;
      distanceRange.value = 10;
      distLabel.textContent = "10 cm";
      logAction("⚠", "Distance change blocked during a run (Reset first)");
    }
    drawAll();
  }

  function setInitTemp(val){
    initTemp = Number(val);
    initRangeLabel.textContent = `${initTemp}°C`;
    initLabel.textContent = `${initTemp}°C`;
    logAction("🎚", `Initial temperature set to ${initTemp}°C`);
    if(started){
      initTemp = 20;
      initRange.value = 20;
      initRangeLabel.textContent = "20°C";
      initLabel.textContent = "20°C";
      logAction("⚠", "Initial temperature change blocked during a run (Reset first)");
    }
    currentTBlack = initTemp;
    currentTSilver = initTemp;
    updateReadouts();
    drawAll();
  }

  function setUncertainty(val){
    useUncertainty = val;
    logAction("☑", `Uncertainty ±1°C: ${useUncertainty ? "ON" : "OFF"}`);
  }

  function setContinuousAnim(val){
    continuousAnim = val;
    logAction("☑", `Continuous animation: ${continuousAnim ? "ON" : "OFF"}`);
  }

  // -----------------------------
  // Touch-friendly sliders (explicit touch listeners)
  // -----------------------------
  let dragging = false;
  function attachRangeTouch(rangeEl){
    const onTouchStart = () => { dragging = true; };
    const onTouchMove = () => { if(dragging) {} };
    const onTouchEnd = () => { dragging = false; };

    rangeEl.addEventListener('touchstart', onTouchStart, {passive:true});
    rangeEl.addEventListener('touchmove', onTouchMove, {passive:true});
    rangeEl.addEventListener('touchend', onTouchEnd, {passive:true});
  }
  attachRangeTouch(distanceRange);
  attachRangeTouch(initRange);

  // -----------------------------
  // Event listeners
  // -----------------------------
  startBtn.addEventListener('click', startExperiment);
  advanceBtn.addEventListener('click', advanceTime);
  resetBtn.addEventListener('click', resetExperiment);

  enableVarsEl.addEventListener('change', (e)=> setEnableVars(e.target.checked));
  distanceRange.addEventListener('input', (e)=> { distLabel.textContent = `${e.target.value} cm`; });
  distanceRange.addEventListener('change', (e)=> setDistance(e.target.value));

  initRange.addEventListener('input', (e)=> {
    initRangeLabel.textContent = `${e.target.value}°C`;
    initLabel.textContent = `${e.target.value}°C`;
  });
  initRange.addEventListener('change', (e)=> setInitTemp(e.target.value));

  uncertaintyEl.addEventListener('change', (e)=> setUncertainty(e.target.checked));
  continuousAnimEl.addEventListener('change', (e)=> setContinuousAnim(e.target.checked));

  clearLogBtn.addEventListener('click', () => {
    resetLog();
    logAction("🧹", "Clear log");
  });

  toggleLogBtn.addEventListener('click', () => {
    analyticsDetails.open = !analyticsDetails.open;
    logAction("☑", analyticsDetails.open ? "Analytics expanded" : "Analytics collapsed");
  });

  window.addEventListener('resize', () => drawAll());

  // -----------------------------
  // Init
  // -----------------------------
  function init(){
    distLabel.textContent = "10 cm";
    initRangeLabel.textContent = "20°C";
    initLabel.textContent = "20°C";
    updateReadouts();
    drawAll();
    resetLog();
    logAction("ℹ", "Simulation loaded");
  }
  init();

})();
