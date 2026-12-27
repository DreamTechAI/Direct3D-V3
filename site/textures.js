import stats from './texture-stats.js?v=e605812aad';
import {createViewer, readTexture} from './mesh-viewer.js?v=e605812aad';

const media=new URL('./media/textures/',import.meta.url);
const asset=(i,suffix)=>new URL(`texture${stats[i].id}${suffix}`,media).href;
const $=id=>document.getElementById(id);

async function readTexturedMesh(i,signal,onProgress) {
  const buffer=await readTexture(stats[i],signal,onProgress);
  signal.throwIfAborted();
  const header=new DataView(buffer);
  if(header.getUint32(0,true)!==0x46546c67 || header.getUint32(4,true)!==2)
    throw new Error('Incomplete GLB file.');
  const length=header.getUint32(12,true);
  const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
  const start=20+length+8;
  const primitive=gltf.meshes[0].primitives[0];
  const {POSITION,NORMAL,TEXCOORD_0}=primitive.attributes;
  function array(id,type,width) {
    const a=gltf.accessors[id], view=gltf.bufferViews[a.bufferView];
    const bytes=start+(view.byteOffset||0)+(a.byteOffset||0);
    return new type(buffer,bytes,a.count*width);
  }
  const map=gltf.materials[primitive.material].pbrMetallicRoughness.baseColorTexture;
  const source=gltf.images[gltf.textures[map.index].source];
  const view=gltf.bufferViews[source.bufferView];
  const blob=new Blob([new Uint8Array(buffer,start+(view.byteOffset||0),view.byteLength)],{type:source.mimeType});
  return {
    vertices:array(POSITION,Float32Array,3), normals:array(NORMAL,Float32Array,3),
    uv:array(TEXCOORD_0,Float32Array,2), indices:array(primitive.indices,Uint32Array,1),
    image:await createImageBitmap(blob)
  };
}

export function initTextures(showImage,expandViewer) {
  const gallery=$('texture-gallery'), result=$('texture-main'), poster=$('texture-poster');
  const load=$('texture-load'), expand=$('texture-expand'), status=$('texture-status');
  const reference=$('texture-reference');
  const views=[...result.querySelectorAll('[data-view]')];
  let selected=-1, request, viewer, canvas, frame;
  const camera={};
  let home;
  function pose(view) {
    const {yaw,pitch,center,scale}=stats[selected].views[view];
    return {yaw:yaw*Math.PI/180,pitch:pitch*Math.PI/180,zoom:1,center,scale};
  }
  function markView(view) {
    for(const button of views){
      button.setAttribute('aria-pressed',String(button.dataset.view===view));
    }
  }
  function setView(view) {
    Object.assign(camera,pose(view));
    markView(view);
    if(viewer)draw();
    else poster.src=asset(selected,`-${view}.webp`);
  }
  function orbit() {
    const match=views.find(button=>{
      const p=pose(button.dataset.view);
      return camera.yaw===p.yaw && camera.pitch===p.pitch;
    });
    markView(match?.dataset.view);
    status.textContent='';
    draw();
  }
  for(const button of views)button.onclick=()=>setView(button.dataset.view);
  reference.onclick=()=>showImage('Single input image',asset(selected,'.png'),'Input image');

  function draw() {
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;viewer?.draw();});
  }
  function select(index) {
    const i=(index+stats.length)%stats.length;
    if(selected===i)return;
    request?.abort();
    viewer?.dispose();
    viewer=null;
    canvas?.remove();
    canvas=null;
    selected=i;
    const item=stats[i];
    home=pose('front');
    Array.from(gallery.children).forEach((thumb,j)=>{
      thumb.setAttribute('aria-pressed',String(i===j));
      thumb.tabIndex=i===j?0:-1;
    });
    reference.querySelector('img').src=asset(i,'-input.webp');
    for(const button of views){
      const view=button.dataset.view;
      button.querySelector('img').src=asset(i,`-${view==='front'?'thumb':view}.webp`);
    }
    poster.hidden=false;
    setView('front');
    status.textContent='';
    delete status.dataset.hint;
    load.disabled=false;
    load.querySelector('span').textContent='Load 3D · '+Math.ceil(item.parts.reduce((a,b)=>a+b,0)/1e6)+' MB';
    load.querySelector('use').setAttribute('href','#cube');
    load.querySelector('svg').setAttribute('class','ico-cube');
  }

  load.onclick=async()=>{
    if(viewer){setView('front');return;}
    request=new AbortController();
    const {signal}=request;
    const label=load.querySelector('span');
    load.disabled=true;
    status.textContent='';
    label.textContent='Loading…';
    let last=0,mesh;
    try {
      mesh=await readTexturedMesh(selected,signal,percent=>{
        if(percent===last || signal.aborted)return;
        last=percent;
        label.textContent=percent<100?`Loading ${percent}%`:'Preparing 3D…';
      });
      if(signal.aborted)return;
      canvas=document.createElement('canvas');
      canvas.className='tile-canvas';
      canvas.tabIndex=0;
      canvas.dataset.triangles=String(mesh.indices.length/3);
      canvas.setAttribute('aria-label','Textured mesh. Drag or use arrows to orbit. Pinch, scroll or use plus and minus to zoom. Home resets the view.');
      poster.after(canvas);
      viewer=createViewer(canvas,{...mesh,home},camera,orbit);
      poster.hidden=true;
      status.dataset.hint='';
      status.textContent='Drag to orbit · Scroll or pinch to zoom';
      label.textContent='Reset view';
      load.querySelector('use').setAttribute('href','#reset');
      load.querySelector('svg').setAttribute('class','ic');
    } catch(error) {
      if(signal.aborted)return;
      canvas?.remove();
      status.textContent=error.message.includes('WebGL')?'WebGL 2 unavailable':'Could not load 3D';
      label.textContent='Retry 3D';
    } finally {
      mesh?.image.close();
      if(!signal.aborted)load.disabled=false;
    }
  };
  expand.onclick=()=>{
    if(!viewer){showImage('Textured mesh',poster.src,poster.alt);return;}
    expand.hidden=true;
    expandViewer(result,()=>{
      expand.hidden=false;
      expand.focus({preventScroll:true});
      draw();
    });
    draw();
  };
  poster.onclick=()=>expand.click();
  stats.forEach((_,i)=>{
    const button=document.createElement('button');
    button.type='button';
    button.setAttribute('aria-label',`Texture example ${i+1}`);
    const image=new Image();
    image.loading='lazy';
    image.src=asset(i,'-thumb.webp');
    image.alt='';
    image.width=image.height=192;
    button.append(image);
    button.onclick=()=>select(i);
    button.onkeydown=e=>{
      const columns=getComputedStyle(gallery).gridTemplateColumns.split(' ').length;
      const steps={ArrowLeft:-1,ArrowRight:1,ArrowDown:columns,ArrowUp:-columns,Home:-i,End:stats.length-i-1};
      if(!(e.key in steps))return;
      e.preventDefault();
      select(i+steps[e.key]);
      gallery.children[selected].focus({preventScroll:true});
    };
    gallery.append(button);
  });
  $('texture-prev').onclick=()=>select(selected-1);
  $('texture-next').onclick=()=>select(selected+1);
  select(0);
}
