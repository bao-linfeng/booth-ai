(() => {
  'use strict';
  function install({esc,dialog,close}){
    const $=id=>document.getElementById(id);
    const root=$('layoutWorkspace');
    const labels={front:'正面平视',left:'左前 45° 低机位',right:'右侧鸟瞰'};
    let panel='',screen='visual',camera='right',preview=null,summary={},status='';
    let phase='',active=false;
    let orbit=null,orbitRequest=0,orbitSource='',orbitState='',faceHandler,viewHandler,highlighted=null;

    function start(saved=null){
      const model=/^\/api\/render\/[0-9a-f]{32}\/model\.glb$/.test(saved?.model)?saved.model:null;
      panel='';screen=model?'orbit':'visual';camera=labels[saved?.camera]?saved.camera:'right';preview=saved?.images?{
        images:saved.images,model,name:saved.name,variant:saved.variant,assemblyVersion:saved.assemblyVersion,
        stale:Boolean(saved.stale)||saved.assemblyVersion!==7}:null;
      orbitRequest++;orbitSource='';orbitState='';
      orbit?.clear();
      highlight(null);
      summary={};status='';phase='';
      for(const id of ['layoutBoard','layoutControls','layoutActions'])$(id).replaceChildren();
      $('layoutStatus').hidden=true;
    }
    function attach(kind,board,controls,actions){
      close();
      active=true;panel=kind;
      root.hidden=false;
      $('presetWorkspace').hidden=true;
      $('presetOverview').hidden=true;
      $('resumeLayout').hidden=true;
      $('intakeSource').classList.add('project-source-hidden');
      $('layoutBoard').innerHTML=board;
      $('layoutControls').innerHTML=controls;
      $('layoutActions').innerHTML=actions;
      select(kind==='art'&&preview?(preview.model&&screen!=='visual'?'orbit':'visual'):kind);
    }
    function deactivate(){
      active=false;root.hidden=true;
      $('presetWorkspace').hidden=false;$('presetOverview').hidden=false;
      $('intakeSource').classList.remove('project-source-hidden');
      start();
    }
    function select(view){
      screen=view;
      root.querySelectorAll('[data-workbench-view]').forEach(el=>
        el.setAttribute('aria-pressed',String(el.dataset.workbenchView===screen)));
      root.querySelectorAll('[data-workbench-panel]').forEach(el=>
        el.setAttribute('aria-pressed',String(el.dataset.workbenchPanel===panel)));
      $('layoutEffect').hidden=screen!=='visual';
      $('layoutOrbitView').hidden=screen!=='orbit';
      $('layoutFramework').hidden=screen!=='framework';
      $('layoutBom').hidden=screen!=='bom';
      $('layoutBoard').hidden=screen!=='plan'&&screen!=='art';
      showImage();
      if(screen==='orbit')showOrbit();
      viewHandler?.();
    }
    function showImage(){
      const src=preview?.images[camera];
      const stage=$('layoutStage');
      const img=$('layoutImage');
      img.hidden=!src;
      if(src&&img.getAttribute('src')!==src)img.src=src;
      img.alt=[summary.name,labels[camera]].filter(Boolean).join(' · ');
      stage.classList.toggle('photographic',Boolean(src));
      if(src)stage.style.setProperty('--angle-image','url("'+src+'")');
      $('layoutEmpty').hidden=Boolean(src);
      $('layoutEmpty').textContent=phase==='running'?'Blender 正在生成三个视角…':'完成布局或画面设置后，即可生成三维预览。';
      $('layoutEnlarge').hidden=!src;
      $('layoutStageLabel').textContent=phase==='running'?'正在渲染':preview?.stale?'上次渲染 · 待更新':src?'Blender 效果图':'等待渲染';
      $('layoutStageLabel').parentElement.classList.toggle('drawing',!src||preview?.stale===true);
      $('layoutStageTitle').textContent=summary.name||'展台方案';
      $('layoutStageDesc').textContent=preview?.name||'三维布局';
      $('layoutAngles').innerHTML=src?Object.entries(labels).map(([key,label])=>
        '<button type="button" class="angle '+(key===camera?'sel':'')+'" data-plan="camera" data-value="'+key+
        '" aria-pressed="'+(key===camera)+'"><span class="angle-thumb"><img src="'+esc(preview.images[key])+
        '" alt=""></span><span>'+label+'</span></button>').join(''):'';
      const link=$('layoutDownload');
      link.hidden=!src||screen!=='visual';
      if(src){
        link.href=src;
        link.download=(summary.name||'FS62 展台').replace(/[\\/:*?"<>|]/g,'_')+'_'+labels[camera]+'.png';
      }
    }
    function orbitStatus(){
      const ready=orbitState==='ready'&&orbitSource===preview?.model;
      $('layoutOrbitCanvas').hidden=!ready;
      $('layoutOrbitReset').hidden=!ready;
      $('layoutOrbitSelected').hidden=!ready||!highlighted;
      $('layoutOrbitEmpty').hidden=ready;
      const message=orbitState==='error'?'无法打开三维预览。可查看效果图，或重新生成后再试。':
        orbitState==='loading'?'正在打开三维模型…':phase==='running'?'正在生成三维模型…':
        preview?.model?'正在打开三维模型…':preview?.images?
          '此版本只有效果图。更新效果图后即可旋转查看。':'生成效果图后，即可旋转展台并点选画面。';
      $('layoutOrbitEmpty').textContent=message;
    }
    async function showOrbit(){
      const source=preview?.model;
      if(!source||orbitSource===source){orbitStatus();return;}
      orbitSource=source;
      const request=++orbitRequest;
      orbitState='loading';orbitStatus();
      try{
        const {createOrbit}=await import('./layout_orbit.js');
        if(request!==orbitRequest)return;
        orbit??=createOrbit($('layoutOrbitCanvas'),id=>faceHandler?.(id));
        const loaded=await orbit.load(source);
        if(request!==orbitRequest||!loaded)return;
        orbitState='ready';
        orbit.highlight(highlighted?.id||'');
      }catch(e){
        if(request!==orbitRequest)return;
        orbitState='error';
      }
      orbitStatus();
    }
    function highlight(face){
      if(highlighted?.id===face?.id&&highlighted?.name===face?.name)return;
      highlighted=face;
      $('layoutOrbitSelected').querySelector('b').textContent=face?.name||'';
      $('layoutOrbitSelected').hidden=orbitState!=='ready'||!face;
      orbit?.highlight(face?.id||'');
    }
    function describe(data){
      summary=data;
      $('layoutProjectInfo').textContent=data.size+' · '+data.detail;
      $('layoutStageTitle').textContent=data.name||'展台方案';
    }
    function dirty(){
      if(!preview||preview.stale)return;
      preview.stale=true;
      if(phase==='running')showImage();
      else setStatus('已修改，当前效果图待更新。');
    }
    function setStatus(message,kind=''){
      status=message;phase=kind;
      const badge=$('layoutStatus');
      badge.hidden=!status;
      badge.textContent=status;
      badge.dataset.phase=phase;
      showImage();
      if(screen==='orbit')orbitStatus();
    }
    function complete({images,model,assemblyVersion},selection,stale){
      const keepStill=screen==='visual'&&preview?.model;
      preview={images,model,name:selection?.name||'三维布局',variant:selection?.variant||null,assemblyVersion,stale};
      setStatus(stale?'上一版已生成，当前修改待重新渲染。':
        model?'三维预览和三个视角已更新。':'三个视角已更新，三维预览暂时不可用。');
      if(!stale&&screen!=='framework'&&screen!=='bom')select(model&&!keepStill?'orbit':'visual');
      else if(screen==='orbit')showOrbit();
    }
    function setCamera(value){
      if(!labels[value]||!preview)return;
      camera=value;
      showImage();
    }
    function enlarge(){
      if(!preview)return;
      dialog('layout-enlarge',labels[camera],'<div class="large-stage"><img src="'+
        esc(preview.images[camera])+'" alt="'+labels[camera]+'"></div>',true);
    }
    $('layoutImage').addEventListener('error',()=>{
      if(!preview)return;
      preview=preview.model?{...preview,images:{}}:null;
      $('layoutImage').removeAttribute('src');
      setStatus('本机预览文件已失效，可以重新渲染当前方案。','error');
    });
    $('layoutOrbitReset').addEventListener('click',()=>orbit?.reset());
    return {start,attach,deactivate,select,describe,dirty,setStatus,complete,setCamera,enlarge,highlight,
      view:()=>screen, onFacePick:handler=>{faceHandler=handler;}, onViewChange:handler=>{viewHandler=handler;},
      active:()=>active,hasPreview:()=>!!preview,hasArtwork:()=>!!preview?.variant,
      snapshot:()=>preview?{...preview,camera}:null};
  }
  window.FSLayoutWorkbench={install};
})();
