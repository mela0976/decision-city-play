import {createRenderer as create2D} from './2d/render.js?v=49a66a1c';
import {googleKey,probeGoogle} from './google-session.js?v=49a66a1c';
import {createSimulation} from './simulation.js?v=49a66a1c';
import {breathe} from './data/baked.mjs?v=49a66a1c'; // R2 boot

function layerFor(canvas) {
  const layer=canvas.ownerDocument.createElement('canvas');
  layer.className='dc-engine-overlay';
  layer.setAttribute('aria-hidden','true');
  Object.assign(layer.style,{
    position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none',
  });
  canvas.after(layer);
  return layer;
}

export async function createEngine({canvas,minimapCanvas}) {
  Object.assign(canvas.style,{width:'100dvw',height:'100dvh'});
  for(const side of ['top','right','bottom','left']) {
    canvas.style.setProperty('--dc-safe-'+side,`env(safe-area-inset-${side}, 0px)`);
  }
  const query=new URLSearchParams(canvas.ownerDocument.defaultView.location.search);
  let draw,lastState,dispose3D;
  if (query.get('engine')==='2d') {
    draw=create2D(canvas,minimapCanvas);
    canvas.dataset.engine='2d';
    canvas.dataset.engineReason='網址指定 2D';
  } else {
    let failureContext=false;
    let overlay;
    const fallback=()=>{
      if (canvas.dataset.engine==='2d') return;
      dispose3D?.();
      draw=create2D(overlay??(failureContext?layerFor(canvas):canvas),minimapCanvas);
      canvas.dataset.engine='2d';
      canvas.dataset.engineReason='WebGL 不可使用或初始化失敗';
      canvas.removeAttribute('data-engine-stats');
    };
    try {
      // R2 boot：遠景資料不擋開機（見 3d/far-city.js）；要在 3D 模組第一次載入之前設好
      globalThis.__DC_LAZY_FAR_CITY__=true;
      const {createRendererAsync}=await import('./3d/render.js?v=49a66a1c');
      const context=canvas.getContext('webgl2',{alpha:false,antialias:false,powerPreference:'high-performance'});
      if (!context) throw Error('WebGL 2 unavailable');
      failureContext=true;
      overlay=layerFor(canvas);
      const mode=query.get('engine');
      let storage;
      try{storage=canvas.ownerDocument.defaultView.localStorage;}catch{}
      const key=mode==='stylized'?'':googleKey(query,storage);
      const googleLayer=key?async(...args)=>{
        const probe=await probeGoogle(key);
        if(!probe.ok){canvas.dataset.engineReason=probe.reason;return null;}
        try{
          const {createGoogleLayer}=await import('./3d/google.js?v=49a66a1c');
          return createGoogleLayer(...args,probe);
        }catch{
          canvas.dataset.engineReason='Google 圖磚載入器不可使用';
          return null;
        }
      }:null;
      canvas.dataset.engineReason=mode==='stylized'?'網址指定程式化 3D':key?'程式化街景；實景於高空啟用':'未設定 Google Maps 金鑰';
      let draw3D;
      // 分段建立（每 50 ms 讓出主執行緒一次），開機時標題畫面不會被整段卡住
      const build=async()=>{
        draw3D=await createRendererAsync(canvas,minimapCanvas,overlay,context,googleLayer,mode==='google');
        dispose3D=draw3D.dispose;
        if(query.has('memDebug'))canvas.ownerDocument.defaultView.__dcDraw=draw3D; // 記憶體量測用（tests/evidence/perf）
      };
      await build();
      // R2 boot：建完城市先讓出主執行緒一次。不然「建置的最後一段＋建立模擬＋遊戲接手後畫第一幀」會連成同一個長任務。
      await breathe();
      // 第三輪記憶體：低記憶體級以下（手機、平板、4 GB 以下的電腦），城市剛建完就請瀏覽器回收一次
      // （見 3d/gpu-only.js 的 reclaimNow；?reclaim=0 關掉）：之後序幕插畫與開場影片進來時，renderer 行程少七八十 MB。
      // 高畫質不做：這一下要停 100 ms 以上，而且排在交出引擎之前，電腦上「引擎就緒」會晚兩三百毫秒。
      // 第四輪記憶體起預設的標準級（電腦也是）都做。
      if(query.get('reclaim')!=='0'&&(await import('./3d/city-primitives.js?v=49a66a1c')).mobileTextures){(await import('./3d/gpu-only.js?v=49a66a1c')).reclaimNow();await breathe();}
      canvas.dataset.engine='stylized';
      // 量測用（?memDebug）：tests/evidence/perf/stream-speed.mjs 掛上 __dcPlayer 後，畫面用的主角位置換成它回傳的那一個
      // （模擬每秒 200–300 公尺的自動前往，看區塊串流撐不撐得住）；模擬本身的主角不動。一般遊戲沒有這個掛勾。
      const probe=query.has('memDebug')?canvas.ownerDocument.defaultView:null;
      const paint=state=>{
        lastState=state;
        const real=state.player,stand=probe?.__dcPlayer;
        try {
          if(stand)state.player=stand(real);
          draw3D(state);
        }
        catch(error) {
          if(query.has('collisionAudit'))console.error(error);
          fallback();
          draw(state);
        }
        if(stand)state.player=real;
      };
      // R2 boot：第一幀另外排到下一次畫面更新才畫。
      // 遊戲拿到引擎後呼叫 start()，裡面一口氣做「模擬第一步」加「畫第一幀」（三十幾支著色器程式都在這一幀編譯），
      // 手機上是一個 0.5 秒以上的長任務。第一次被要求畫的時候先記下狀態、馬上返回，等瀏覽器下一次要更新畫面之前
      // （requestAnimationFrame，在繪製之前執行，所以畫面不會先空一格；分頁在背景時不會觸發，另設 250 ms 的計時器保底）才真的畫。
      // 在那之前又被要求畫（遊戲接手時會連續要求好幾次）都只更新要畫的狀態，由排好的那一次畫最新的。之後每一幀都照常同步畫。
      let firstFrame='pending';
      const render3D=state=>{
        if(firstFrame==='done'){paint(state);return;}
        lastState=state;
        if(firstFrame==='scheduled')return;
        firstFrame='scheduled';
        const run=()=>{
          if(firstFrame!=='scheduled')return;
          firstFrame='done';
          if(draw===render3D&&lastState)paint(lastState);
        };
        const view=canvas.ownerDocument.defaultView;
        view.requestAnimationFrame(run);
        view.setTimeout(run,250);
      };
      draw=render3D;
      // E3 context 暫時失去：先在覆蓋層用 2D 畫；瀏覽器還回 context 就回到 3D。
      // 只有 3D 本身出錯（fallback）才永久換 2D。
      // P3 memory：幾何與貼圖上傳到 GPU 後已把 CPU 端的副本放掉（省下數百 MB），context 還回來時 Three.js 沒有資料可以重傳，
      // 所以整個 3D 場景重建一次（與開機時同一條路；約需幾秒，期間仍由 2D 畫面頂著）。
      let lost2D=null,lostReason=null,losses=0,rebuilding=false;
      canvas.addEventListener('webglcontextlost',event=>{
        event.preventDefault();
        losses++;
        if(canvas.dataset.engine==='2d')return;
        overlay.style.visibility=''; // 第六輪記憶體：平常藏著（見 3d/render.js），2D 備援要畫在它上面
        lost2D??=create2D(overlay,minimapCanvas);
        draw=state=>{lastState=state;lost2D(state);};
        lostReason=canvas.dataset.engineReason??'';
        canvas.dataset.engine='2d';
        canvas.dataset.engineReason='WebGL 暫時中斷，等待恢復';
        if (lastState) draw(lastState);
      });
      canvas.addEventListener('webglcontextrestored',async()=>{
        if(lostReason===null||draw===render3D||rebuilding)return;
        rebuilding=true;
        try{
          // 重建是分段進行的：途中若又遺失一次，這一輪建出來的 GPU 資源已經失效，等它還回來再重建一輪
          for(;;){
            const seen=losses,old=dispose3D;
            dispose3D=null;old?.();
            await build();
            if(losses===seen)break;
            if(context.isContextLost()){rebuilding=false;return;}
          }
        }catch(error){
          rebuilding=false;
          if(query.has('collisionAudit'))console.error(error);
          lostReason=null;
          canvas.dataset.engine='stylized'; // 讓 fallback() 走永久 2D（它只在還不是 2D 時動作）
          fallback();
          if (lastState) draw(lastState);
          return;
        }
        rebuilding=false;
        const reason=lostReason;
        lostReason=null;
        draw=render3D;
        canvas.dataset.engine='stylized';
        canvas.dataset.engineReason=reason;
        canvas.dataset.engineRebuilt=String(Number(canvas.dataset.engineRebuilt??0)+1);
        if (lastState) draw(lastState);
      });
    } catch(error) {
      if(query.has('collisionAudit'))console.error(error);
      fallback();
    }
  }
  const simulation=createSimulation(canvas,state=>draw(state),minimapCanvas);
  await breathe(); // 遊戲拿到引擎後會立刻畫第一幀（含著色器編譯）：和上面的建立模擬分開
  return simulation;
}
