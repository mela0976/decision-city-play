import * as T from '../vendor/three.module.min.js?v=49a66a1c';
import {mobileTextures} from './city-primitives.js?v=49a66a1c';
import {freeBuffer,loadTextureCanvas,releaseSource} from './gpu-only.js?v=49a66a1c'; // P3 memory

// gpuOnly（一般遊戲）：法線與粗糙度圖上傳後把 CPU 端的像素放掉（每種材質 2 MB，桌機合計約 50 MB）
export function surfaceMaps(doc,source,anisotropy,strength,gpuOnly=false){
  const size=mobileTextures?256:512,canvas=doc.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(source,0,0,size,size);
  const pixels=ctx.getImageData(0,0,size,size).data;
  canvas.width=canvas.height=0; // 暫用的畫布不等 GC
  // P1 perf: luma once per pixel and direct byte writes (was a per-pixel array allocation); same output bytes.
  const lum=new Float64Array(size*size);
  for(let i=0,k=0;i<lum.length;i++,k+=4)lum[i]=(.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2])/255;
  const luma=(x,y)=>lum[(y+size)%size*size+(x+size)%size];
  // 第二輪記憶體：粗糙度圖只有 G 通道有內容（著色器只讀 .g），改存兩個通道（RG8），貼圖記憶體減半；G 的數值與原本逐位元相同
  const normal=new Uint8Array(pixels.length),rough=new Uint8Array(size*size*2);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=y*size+x,p=4*i,nx=(luma(x-1,y)-luma(x+1,y))*strength;
    const ny=(luma(x,y+1)-luma(x,y-1))*strength;
    const inv=127/Math.hypot(nx,ny,1);
    normal[p]=128+nx*inv;normal[p+1]=128+ny*inv;normal[p+2]=128+inv;normal[p+3]=255;
    rough[2*i]=255;rough[2*i+1]=Math.round(255*Math.min(1,.48+.41*lum[i]));
  }
  // 第三輪記憶體：讀出來的像素與亮度表（每種材質 1 MB＋2 MB，電腦版二十幾種材質合計約 75 MB）算完就歸還，不等完整回收
  freeBuffer(pixels);freeBuffer(lum);
  const texture=(data,format)=>{
    const tex=new T.DataTexture(data,size,size,format);
    tex.wrapS=tex.wrapT=T.RepeatWrapping;
    tex.flipY=true;
    tex.generateMipmaps=true;
    tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter;
    tex.anisotropy=anisotropy;tex.needsUpdate=true;
    return gpuOnly?releaseSource(tex):tex;
  };
  return {normalMap:texture(normal,T.RGBAFormat),roughnessMap:texture(rough,T.RGFormat)};
}

// 第三輪記憶體：反射圖（PMREM）的大小跟著來源圖的寬度走：來源 512×256 時每張是 384×512 的半浮點貼圖（1.6 MB），
// 場上同時有 4 張（環境 1、天色 3）。低記憶體級的來源用 256×128，每張 336×256（0.7 MB）；反射本來就是模糊過的，看不出差別。
const reflectionWidth=mobileTextures?256:512,reflectionHeight=reflectionWidth/2;
export function makeEnvironment(doc,renderer){
  const canvas=doc.createElement('canvas');canvas.width=reflectionWidth;canvas.height=reflectionHeight;
  const ctx=canvas.getContext('2d');
  ctx.scale(reflectionWidth/512,reflectionHeight/256); // 下面的畫法以 512×256 為準
  const sky=ctx.createLinearGradient(0,0,0,256);
  for(const [offset,color] of [[0,'#45648f'],[.43,'#8daec3'],[.51,'#e5d4ae'],[.62,'#655e56'],[1,'#3b3b3e']])
    sky.addColorStop(offset,color);
  ctx.fillStyle=sky;ctx.fillRect(0,0,512,256);
  const halo=ctx.createRadialGradient(175,81,1,175,81,39);
  halo.addColorStop(0,'#fff7df');halo.addColorStop(1,'#fff7df00');
  ctx.fillStyle=halo;ctx.fillRect(130,36,90,90);
  const tex=new T.CanvasTexture(canvas);
  tex.colorSpace=T.SRGBColorSpace;tex.mapping=T.EquirectangularReflectionMapping;
  const generator=new T.PMREMGenerator(renderer),target=generator.fromEquirectangular(tex);
  generator.dispose();tex.dispose();
  return target;
}

export function makePanoramas(doc,renderer){
  const keys=['sky_day','sky_dusk','sky_night'],images=new Map(),reflections=new Map();
  const canvas=doc.createElement('canvas');
  canvas.width=reflectionWidth;canvas.height=reflectionHeight;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  let disposed=false,generator;
  if(new URLSearchParams(doc.defaultView.location.search).get('textures')!=='0')
    fetch(new URL('../../../assets/manifest.json',import.meta.url))
      .then(r=>r.ok?r.json():null).then(manifest=>{
        // 第二輪記憶體：全景圖在看得到的天空裡只佔 7.5% 的權重（sky-light.js 的 panoWeight，其餘是程式算的漸層與雲），
        // 主要用途是算反射圖（縮成 512×256 再模糊）。原圖 2048×1024 每張在顯示記憶體佔 8.4 MB、三張 25 MB，
        // 改成解碼時就縮到 1024×512（每張 2.1 MB；低記憶體級以下 512×256）；算反射用的 512×256 小圖另留一份，大的上傳後放掉。
        for(const key of keys)if(manifest?.images?.[key]&&!disposed)
          loadTextureCanvas(new URL('../../../assets/tex/'+key+'.webp',import.meta.url).href,{maxSize:mobileTextures?512:1024,doc}).then(image=>{
            if(disposed){image.width=image.height=0;return;}
            const small=doc.createElement('canvas');
            small.width=reflectionWidth;small.height=reflectionHeight;
            small.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0,reflectionWidth,reflectionHeight);
            const texture=new T.Texture(image);
            texture.userData.small=small;
            texture.colorSpace=T.SRGBColorSpace;
            // P3 memory：天空在畫面上是放大取樣，用不到 mipmap；不產生可省四分之一的貼圖記憶體，
            // 也避開 atan 接縫處取到最小一層的那條線
            texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;
            texture.needsUpdate=true;releaseSource(texture);
            images.set(key,texture);
          },()=>{});
      }).catch(()=>{});
  return {
    at(time){
      const hour=time<=12?time:24-time+1.25;
      const edge=hour<6?1:0;
      const mix=edge?T.MathUtils.smoothstep(6-hour,0,1.25):T.MathUtils.smoothstep(8-hour,0,2);
      const a=images.get(keys[edge]),b=images.get(keys[edge+1]);
      if(!a||!b)return null;
      const step=Math.round(mix*8),key=edge+':'+step;
      if(!reflections.has(key)){
        ctx.globalAlpha=1;ctx.drawImage(a.userData.small,0,0);
        ctx.globalAlpha=step/8;ctx.drawImage(b.userData.small,0,0);ctx.globalAlpha=1;
        const source=new T.CanvasTexture(canvas);
        source.colorSpace=T.SRGBColorSpace;source.mapping=T.EquirectangularReflectionMapping;
        generator??=new T.PMREMGenerator(renderer);
        reflections.set(key,generator.fromEquirectangular(source));
        source.dispose();
        // P3 memory：天色一路往前走，舊的反射圖不會再用到；只留最近 3 張（每張約 1.5 MB 的半浮點貼圖）
        for(const old of reflections.keys()){
          if(reflections.size<=3)break;
          reflections.get(old).dispose();reflections.delete(old);
        }
      }
      return {a,b,mix,reflection:reflections.get(key).texture};
    },
    keys:()=>[...images.keys()],
    // E3 WebGL context 還回來之後，預先算好的反射圖（PMREM）內容已經不見，清掉讓它用到時重算
    reset(){
      for(const reflection of reflections.values())reflection.dispose();
      reflections.clear();
      generator?.dispose();generator=null;
    },
    dispose(){
      disposed=true;
      for(const image of images.values())image.dispose();
      for(const reflection of reflections.values())reflection.dispose();
      generator?.dispose();
    },
  };
}
