(() => {
  'use strict';
  const UNIT = 496;
  const GRID = 500;
  const HOLE_PITCH = 62;
  const COLUMN_SIZE = 62;
  const COLUMN_COLOR = '#4c786a';
  const WALL_ANGLES = [0,45,60,90,-45,-60,-90];
  const cornerNames={'FS62-AC0014':'角点相接','FS62-AC0015':'端面贴侧面','FS62-AC0016':'侧接竖缝','FS62-AC0017':'侧接横缝'};
  const JOIN_SNAP = 124;
  const DECK = 15;
  const ARCH_MIN_REACH = 2*UNIT;
  const ARCH_MAX_REACH = 4000;
  const ARCH_MAX_SPAN = 2*UNIT;
  const CLOSED_WALL_DEPTHS = [434, 620, 1116];
  const THICKNESS = [62,...CLOSED_WALL_DEPTHS];
  const colors = {
    purple: ['靛紫画面','#514782'], white: ['浅色画面','#aaa2a9'],
    blue: ['海军蓝画面','#335778'], gray: ['炭灰画面','#58616b'],
    sand: ['暖砂画面','#a9866c'], green: ['草本绿画面','#567a38'], brown: ['铜棕画面','#8f5537'], teal: ['青蓝画面','#11a3b3'], bare: ['铝框外露','#788991']
  };
  const types = [
    ['标准布画面墙',62,'purple','单排实体框'],
    ['厚展示墙',CLOSED_WALL_DEPTHS[0],'white','双排实体框 · 默认 310 mm 端框'],
    ['裸框隔断',62,'bare','可见框孔']
  ];
  const modules = {
    display: {name:'展柜',width:992,depth:496,color:'#e2eaf4'},
    counter: {name:'接待台',width:1240,depth:496,color:'#f3e5d5'},
    meeting: {name:'洽谈桌椅',width:1488,depth:1240,color:'#e0ece4'},
    other: {name:'通用家具',width:600,depth:600,color:'#e6ebed'}
  };
  const storage = 'fs62.layout.draft.v1';
  const imageTypes=/^image\/(jpeg|png|webp)$/;
  async function prepareReference(file){
    if(!file||!imageTypes.test(file.type)||file.size>30*1024*1024)throw new Error('请选择 30 MB 以内的 JPG、PNG 或 WebP 图片。');
    const objectURL=URL.createObjectURL(file);
    try{
      const image=new Image();
      image.src=objectURL;
      await image.decode();
      const scale=Math.min(1,1800/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const context=canvas.getContext('2d');
      context.fillStyle='#fff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);
      return {name:file.name,size:file.size,url:canvas.toDataURL('image/jpeg',.85)};
    }finally{URL.revokeObjectURL(objectURL);}
  }
  const base = {width:6000,depth:3000,height:2495,walls:[],columns:[],fixtures:[],brief:{theme:'',decor:''},cornerParts:{}};
  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (n,min,max) => Math.max(min,Math.min(n,max));
  const snap = n => Math.round(n/UNIT)*UNIT;
  const isWall = item => Boolean(item&&'length' in item);
  const isColumn = item => Boolean(item?.id?.startsWith('p'));
  const wallPostInset = wall => wall.cornerMode==='posts'?COLUMN_SIZE:0;
  const DOOR_HEIGHTS=[1984,2418,2480,2976];
  const STORAGE_CORNERS={'rear-left':'左后方','rear-right':'右后方','front-left':'左前方','front-right':'右前方'};
  const wallPlanLength = wall => wall.length+2*wallPostInset(wall);
  const dims = item => isColumn(item)?[COLUMN_SIZE,COLUMN_SIZE]:isWall(item)?[wallPlanLength(item),item.thickness]:[item.width,item.depth];
  const radians = angle => angle*Math.PI/180;
  const normalizeAngle = angle => {
    const turn=angle%360;
    return turn<0?turn+360:turn;
  };
  function frame(item){
    const [w,d]=dims(item),angle=normalizeAngle(item.angle);
    const [c,s]=angle%90===0?[[1,0],[0,1],[-1,0],[0,-1]][angle/90]:
      [Math.cos(radians(angle)),Math.sin(radians(angle))];
    return {x:item.x-Math.min(0,w*c)-Math.min(0,-d*s),
      y:item.y-Math.min(0,w*s)-Math.min(0,d*c),w,d,c,s};
  }
  function toPlan(f,u,v){
    return [f.x+u*f.c-v*f.s,f.y+u*f.s+v*f.c];
  }
  function toLocal(f,x,y){
    return [(x-f.x)*f.c+(y-f.y)*f.s,-(x-f.x)*f.s+(y-f.y)*f.c];
  }
  function rectBounds(f,a,b,w,d){
    const [x,y]=toPlan(f,a,b);
    const dx=w*f.c,dy=w*f.s,ex=-d*f.s,ey=d*f.c;
    return [x+Math.min(0,dx)+Math.min(0,ex),y+Math.min(0,dy)+Math.min(0,ey),
      x+Math.max(0,dx)+Math.max(0,ex),y+Math.max(0,dy)+Math.max(0,ey)];
  }
  function archRect(wall,arch,leg=false){
    const {side,reach,span,offset}=arch;
    const d=leg?62:reach;
    return [offset+wallPostInset(wall),side===1?wall.thickness+reach-d:-reach,span,d];
  }
  function rectangle(f,a,b,w,d){
    return {corners:[[a,b],[a+w,b],[a+w,b+d],[a,b+d]].map(([u,v])=>toPlan(f,u,v)),
      axes:[[f.c,f.s],[-f.s,f.c]]};
  }
  function overlaps(first,second){
    return [...first.axes,...second.axes].every(([x,y])=>{
      const a=first.corners.map(p=>p[0]*x+p[1]*y),b=second.corners.map(p=>p[0]*x+p[1]*y);
      return Math.min(Math.max(...a),Math.max(...b))-Math.max(Math.min(...a),Math.min(...b))>1e-6;
    });
  }
  function translationRange(min,max,limit,speed){
    if(speed===0)return min>=-1e-7&&max<=limit+1e-7?[-Infinity,Infinity]:[Infinity,-Infinity];
    const a=-min/speed,b=(limit-max)/speed;
    return speed>0?[a,b]:[b,a];
  }
  function wallRect(wall){
    const f=frame(wall);
    return rectangle(f,0,0,f.w,f.d);
  }
  function groundWallBounds(layout){
    return layout.walls.filter(w=>!w.baseZ).map(w=>{
      const f=frame(w);
      return rectBounds(f,0,0,f.w,f.d);
    });
  }
  function entranceGap(layout,side,occupied){
    const horizontal=side==='bottom'||side==='top';
    const limit=horizontal?layout.width:layout.depth;
    const depth=horizontal?layout.depth:layout.width;
    const margin=Math.min(620,depth*.14);
    const intervals=occupied
      .filter(([x0,y0,x1,y1])=>({top:y0,bottom:layout.depth-y1,left:x0,right:layout.width-x1})[side]<=margin)
      .map(r=>horizontal?[r[0],r[2]]:[r[1],r[3]]).sort((a,b)=>a[0]-b[0]);
    let end=0,open=0,center=limit/2;
    for(const [start,finish] of [...intervals,[limit,limit]]){
      if(start-end>open){open=start-end;center=(start+end)/2;}
      end=Math.max(end,finish);
    }
    return {ratio:open/limit,center};
  }
  function inferredEntrance(layout,hint){
    const sides=['bottom','top','left','right'];
    const occupied=groundWallBounds(layout);
    const gap=Object.fromEntries(sides.map(side=>[side,entranceGap(layout,side,occupied).ratio]));
    // A span over an outside opening is stronger evidence than a missing wall alone.
    const gates=layout.walls.flatMap(w=>{
      if(w.kind!=='portal'||!w.baseZ||w.length<2*UNIT)return [];
      const f=frame(w);
      const [x0,y0,x1,y1]=rectBounds(f,0,0,f.w,f.d);
      const horizontal=x1-x0>y1-y0;
      const distances=horizontal?[['bottom',layout.depth-y1],['top',y0]]:[['left',x0],['right',layout.width-x1]];
      const [side,distance]=distances.reduce((a,b)=>a[1]<=b[1]?a:b);
      const outerLimit=Math.min(1240,(horizontal?layout.depth:layout.width)*.24);
      return distance<=outerLimit?[{side,primary:/正面|主入口|正门|主立面/.test(w.name),
        secondary:/侧面|次入口|副入口|左侧|右侧/.test(w.name)}]:[];
    });
    const primary=gates.find(gate=>gate.primary);
    if(primary&&gates.every(gate=>!gate.primary||gate.side===primary.side))return primary.side;
    if(sides.includes(hint)&&(gap[hint]>.25||gates.some(g=>g.side===hint)))return hint;
    const first=gates[0]?.side;
    if(first&&gates.every(gate=>gate.side===first)&&(gap.bottom<.45||gates.some(gate=>!gate.secondary)))return first;
    if(gap.bottom>=.45)return 'bottom';
    const best=sides.reduce((a,b)=>gap[a]>=gap[b]?a:b);
    return gap[best]>=gap.bottom+.25?best:'bottom';
  }

  function entranceRotation(layout,side){
    const {width,depth}=layout;
    const turn={top:180,left:-90,right:90}[side];
    const point={
      top:(x,y)=>[width-x,depth-y],
      left:(x,y)=>[y,width-x],
      right:(x,y)=>[depth-y,x],
    }[side];
    if(!point)return null;
    const reversed=new Set();
    function rotate(item){
      const f=frame(item);
      const corners=rectangle(f,0,0,f.w,f.d).corners.map(p=>point(...p));
      const angle=normalizeAngle(item.angle+turn);
      const x=Math.max(0,Math.min(...corners.map(p=>p[0])));
      const y=Math.max(0,Math.min(...corners.map(p=>p[1])));
      if(!isWall(item)&&!isColumn(item))return {...item,x,y,angle};
      const allowed=WALL_ANGLES.find(a=>normalizeAngle(a)===angle);
      if(allowed!==undefined)return {...item,x,y,angle:allowed};
      const opposite=WALL_ANGLES.find(a=>normalizeAngle(a+180)===angle);
      if(opposite===undefined)return null;
      if(isColumn(item))return {...item,x,y,angle:opposite};
      reversed.add(item.id);
      const arches=item.arches.map(a=>({...a,side:-a.side,offset:item.length-a.offset-a.span}));
      const doorReversed=item.doorSku?{doorReversed:!item.doorReversed}:{};
      return {...item,x,y,angle:opposite,arches,...doorReversed};
    }
    const walls=layout.walls.map(rotate),columns=layout.columns.map(rotate),fixtures=layout.fixtures.map(rotate);
    if([...walls,...columns].includes(null))return null;
    const swapped=side!=='top';
    const result={...layout,width:swapped?depth:width,depth:swapped?width:depth,walls,columns,fixtures};
    const reverseFace=(key)=>key.replace(/(^|:)(w\d+)-(front|back|start|end)$/,
      (all,prefix,id,face)=>reversed.has(id)?prefix+id+'-'+({front:'back',back:'front',start:'end',end:'start'})[face]:all);
    const remap=items=>Object.fromEntries(Object.entries(items).map(([key,value])=>[reverseFace(key),value]));
    if(layout.surfaceOptions)result.surfaceOptions=remap(layout.surfaceOptions);
    if(layout.artwork?.overrides)result.artwork={...layout.artwork,overrides:remap(layout.artwork.overrides)};
    return {layout:result,point};
  }

  function turnTopStructures(items,point){
    return items?.map(item=>({...item,outline:item.outline.map(coord=>point(...coord))}));
  }

  function boundaryHit(target,x,y){
    const [u,v]=toLocal(target,x,y),e=1e-5;
    return u>=-e&&u<=target.w+e&&v>=-e&&v<=target.d+e&&
      Math.min(Math.abs(u),Math.abs(u-target.w),Math.abs(v),Math.abs(v-target.d))<=e;
  }
  function wallJoint(a,b,rectA=wallRect(a),rectB=wallRect(b)){
    if(overlaps(rectA,rectB))return null;
    const af=frame(a),bf=frame(b);
    const points=rectA.corners.filter(p=>boundaryHit(bf,...p)).concat(rectB.corners.filter(p=>boundaryHit(af,...p)));
    if(!points.length)return null;
    const gap=Math.abs(a.angle-b.angle)%180,angle=Math.min(gap,180-gap);
    if(angle===0){
      const [u]=toLocal(af,...points[0]);
      if(Math.min(Math.abs(u),Math.abs(u-af.w))>1e-5||
         points.some(p=>Math.abs(toLocal(af,...p)[0]-u)>1e-5))return null;
    }
    const [x,y]=points[0];
    const hasEdge=points.some(([px,py])=>Math.hypot(px-x,py-y)>1e-5);
    if(!hasEdge&&angle===0)return null;
    return {a,b,angle,points};
  }
  function sideContacts(wall,other){
    if(Math.abs(wall.angle-other.angle)%180!==90)return [];
    return [false,true].flatMap(movingHost=>[0,1].map(face=>({other,movingHost,face})));
  }
  function alignToSide(wall,{other,movingHost,face}){
    const host=frame(movingHost?wall:other);
    const branch=wallRect(movingHost?other:wall);
    const span=movingHost?other.thickness:wall.thickness;
    const travel=host.w-span;
    if(travel<0)return null;
    const points=branch.corners.map(p=>toLocal(host,...p));
    const start=Math.min(...points.map(p=>p[0]));
    const far=face?Math.min(...points.map(p=>p[1])):Math.max(...points.map(p=>p[1]));
    const gap=face?far-host.d:-far;
    const along=clamp(Math.round(start/HOLE_PITCH)*HOLE_PITCH,0,travel)-start;
    const across=face?-gap:gap;
    const sign=movingHost?-1:1;
    const dx=sign*(along*host.c-across*host.s);
    const dy=sign*(along*host.s+across*host.c);
    return {wall:{...wall,x:wall.x+dx,y:wall.y+dy},distance:Math.hypot(dx,dy),gap,
      tangent:[host.c,host.s],fullWidth:start>=-1e-5&&start<=travel+1e-5};
  }
  function columnEnds(wall){
    if(wallPostInset(wall))return [];
    const f=frame(wall);
    const half=COLUMN_SIZE/2,lanes=f.d===COLUMN_SIZE?[half]:[half,f.d-half];
    return [-half,f.w+half].flatMap(u=>lanes.map(v=>toPlan(f,u,v)));
  }
  const columnAxesMatch=(wall,column)=>Math.abs(wall.angle-column.angle)%90===0;

  function install({dialog,esc,icon,toast,workbench,onStart}) {
    const $ = id => document.getElementById(id);
    const modal = $('modal');
    let images=[],layout=clone(base),picked=null,nextId=1;
    let pickedArch=null,nextArch=1;
    let nextFixture=1,nextColumn=1;
    let report=null,trail=[],drag=null,measure=null,observer=null,requestId=0,busy=false;
    let planView={zoom:1,x:0,y:0},verifiedJoints=[],resolvedColumns=[],jointSource='',jointError='';
    let renderTicket=0,renderBusy=false,revision=0;
    let chatReady=false, configuredModel='';
    let planMode='simulation', sampleImage='', companyPlan=false, photoReviewReady=false;
    let footprint={};
    let concept=null,artworkReference=null;
    let fixtureModels=[],fixtureCatalogState='loading';
    const fixtureModel=item=>fixtureModels.find(model=>model.id===item.modelId);
    const activeConcept=()=>concept?.image===images[0]?concept:null;
    const artworkEditor=window.FSArtwork.install({
      esc,icon,layout:()=>layout,conceptReference:()=>artworkReference,workbench,render,markChanged,renderBusy:()=>renderBusy
    });
    const inspection=window.FSLayoutInspection.install({esc,getLayout:()=>layout,getReport:()=>report,getView:workbench.view});
    workbench.onViewChange(inspection.refresh);
    workbench.onFacePick(edit=>{
      showArtwork();
      if($('artPreview'))artworkEditor.focusFace(edit);
    });
    function showResume(){
      $('resumeLayout').hidden=workbench.active()||!savedDraft()?.layout;
    }
    showResume();
    fetch('/api/fixture-models',{cache:'no-store'}).then(response=>{
      if(!response.ok)throw new Error();
      return response.json();
    }).then(body=>{
      fixtureModels=body.models;
      fixtureCatalogState='ready';
    }).catch(()=>{
      fixtureCatalogState='unavailable';
    }).finally(()=>{
      if($('layoutCanvas'))refresh();
    });
    function describe(){
      const columns=layout.columns.length+4*layout.walls.filter(wallPostInset).length;
      workbench.describe({
        name:layout.artwork?.brand||layout.brief?.theme||'展台方案',
        size:layout.width+' × '+layout.depth+' mm',
        detail:'总高 '+totalHeight()+' mm · '+layout.walls.length+' 道墙'+(columns?' · '+columns+' 根立柱':'')+
          ' · '+layout.fixtures.length+' 件展具 · '+layout.walls.filter(w=>w.kind==='portal'&&w.baseZ).length+' 道门楣 · '+allArches().length+' 处拱形'
      });
    }
    function markChanged(){
      revision++;
      workbench.dirty();
      describe();
      inspection.changed();
    }
    function beginWorkspace(preview=null,reference=null){
      artworkReference=reference;
      renderTicket++;renderBusy=false;revision=0;trail=[];
      planView={zoom:1,x:0,y:0};
      jointSource='';verifiedJoints=[];resolvedColumns=[];jointError='';
      inspection.clear();
      onStart();
      workbench.start(preview);
    }
    function showArtwork(viewProof=false){
      if(!layout.walls.length){
        if(viewProof)toast('先添加墙体，再设计画面。');
        return;
      }
      if(!$('artPreview')){
        if(observer)observer.disconnect();
        artworkEditor.show();
      }
      if(viewProof)workbench.select('art');
      describe();
    }

    function savedDraft(){
      try { return JSON.parse(localStorage.getItem(storage)||'null'); } catch { return null; }
    }
    function button(act,text,kind='secondary',extra=''){
      return '<button type="button" class="'+kind+'" data-plan="'+act+'" '+extra+'>'+text+'</button>';
    }
    function error(message) {
      const panel=modal.open?$('planError'):$('inlinePlanError');
      if(panel)panel.textContent=message;
      else if(workbench.active()&&message)workbench.setStatus(message,'error');
    }
    function thumbs(){
      return images.map(({name,url},idx)=>'<button type="button" title="'+esc(name)+'" data-plan="reference-image" data-value="'+idx+'" class="plan-thumb"><img src="'+esc(url)+'" alt="'+esc(name)+'"><span>'+(idx+1)+'</span></button>').join('');
    }
    function upload(){
      busy=false;
      const previous=savedDraft();
      const chosen=activeConcept();
      dialog('layout-upload',chosen?'将概念图转为 FS62 方案':'上传现有展台方案',
        '<p class="modal-bodytext" id="planMethodCopy">可上传已在当前对话推导的参考图，后台将打开对应的平面初稿。</p>'+
        '<label class="layout-upload-box"><strong>'+icon('image')+'选择参考图</strong><span>支持 JPG、PNG、WebP，最多 6 张。可以一次多选或分批添加。</span><input id="layoutFiles" type="file" multiple accept="image/jpeg,image/png,image/webp"></label>'+
        button('use-sample','使用本次 Edifier 参考图','text-btn','id="planSample" hidden')+
        '<div class="layout-references" id="layoutUploadRefs"></div>'+
        '<details class="plan-setup"'+(chosen?' open':'')+'><summary>'+(chosen?'沿用概念图的展台尺寸':'补充已知尺寸与布局（可选）')+'</summary><div class="intake-fields">'+
        dimensionalInput('knownW','正面宽',992,24000,footprint.width||'',false,'m')+
        dimensionalInput('knownD','进深',992,24000,footprint.depth||'',false,'m')+
        dimensionalInput('knownH','限高',511,6000,footprint.height||chosen?.limit||'',false,'m')+'</div>'+
        select('knownStorage','已知储藏间位置',option('','由图片识别',footprint.storageCorner||'')+
          Object.entries(STORAGE_CORNERS).map(([key,label])=>option(key,label,footprint.storageCorner)).join(''))+
        (chosen?'<p class="hint">场馆限高 '+esc(chosen.limit/1000)+' m · 生成平面后仍可调整</p>':'')+'</details>'+
        '<details class="plan-setup" id="chatSetup" hidden><summary id="chatSummary">ChatGPT API 配置</summary>'+
        '<p class="hint">密钥仅用于当前工作站服务，本页和草稿都不会保存它。</p>'+
        '<div class="plan-credentials"><input id="chatKey" class="input" type="password" autocomplete="off" aria-label="OpenAI API 密钥" placeholder="粘贴 OpenAI API 密钥" spellcheck="false">'+
        button('chat-config','保存密钥')+'</div></details>'+
        '<div id="planError" class="plan-error" role="status"></div>'+
        '<div class="modal-actions">'+(chosen?'<button class="secondary" type="button" data-act="idea-results">返回概念方案</button>':previous?button('restore','继续上次平面'):'')+
        button('blank','从空白平面开始')+
        button('clear-images','清空图片')+button('infer','生成平面初稿 '+icon('arrow'),'primary','id="layoutInfer"')+'</div>');
      updateUpload();
      fetch('/api/status',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(config=>{
        if(!$('layoutInfer')||!config)return;
        planMode=config.planMode||'simulation';
        photoReviewReady=config.photoReviewAvailable===true;
        sampleImage=config.sampleImage||'';
        chatReady=Boolean(config.planReady);
        configuredModel=config.planModel||'';
        companyPlan=config.planProvider==='公司 API';
        $('chatSetup').hidden=planMode!=='live'||companyPlan;
        updateUpload();
        chatStatus();
      }).catch(()=>{});
    }
    function fromIdea(image,selection,dimensions){
      requestId++;
      images=[image];
      footprint={width:dimensions.width,depth:dimensions.depth};
      concept={image,selection,limit:dimensions.height};
      upload();
    }
    function chatStatus(){
      const summary=$('chatSummary');
      if(summary)summary.textContent=chatReady?'ChatGPT API 已配置 · '+configuredModel:'ChatGPT API 配置 · 未配置';
    }
    async function configureChat(){
      const field=$('chatKey');
      if(!field.value.trim()){field.focus();return;}
      try{
        const response=await fetch('/api/chatgpt-config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:field.value.trim()})});
        field.value='';
        const body=await response.json();
        if(!response.ok)throw new Error(body.error||'保存密钥失败。');
        chatReady=true;
        configuredModel=body.model||'';
        chatStatus();
        error('');
        if($('chatSetup'))$('chatSetup').open=false;
        toast('API 密钥已配置，可生成平面初稿');
      }catch(exc){field.value='';error(exc.message);}
    }
    function updateUpload(){
      if(!$('layoutInfer')) return;
      $('layoutInfer').disabled=!images.length||busy;
      $('layoutInfer').innerHTML=busy?'正在处理参考图…':'生成平面初稿 '+icon('arrow');
      $('layoutUploadRefs').innerHTML=thumbs()+(images.length?'<small>'+images.length+' / 6 张</small>':'');
      const chosen=activeConcept();
      $('planSample').hidden=Boolean(chosen)||!sampleImage;
      $('planMethodCopy').textContent=companyPlan?'当前使用公司 API 的 '+configuredModel+' 推导。点击生成时，参考图会发送到 cliapi.ai。':chosen?(planMode==='live'?
        '已带入选中的概念图。生成平面时，参考图将提交给 ChatGPT 识别。':
        '已带入选中的概念图。Demo 将按对应的展台布局模拟 FS62 转化。'):
        planMode==='live'?'可上传同一展台的多角度图片。生成时会把参考图提交给 OpenAI，由 ChatGPT 推导平面。':
          '可上传已在当前对话推导的参考图，后台将打开对应的平面初稿。';
    }
    async function useSample(){
      if(busy||!sampleImage)return;
      const field=$('layoutFiles');
      try{
        const res=await fetch(sampleImage);
        if(!res.ok)throw new Error();
        const blob=await res.blob();
        if(field!==$('layoutFiles'))return;
        const reference=new File([blob],'Edifier 官方方案详情页.jpg',{type:'image/jpeg'});
        await addImages([reference]);
      }catch{error('无法载入本次参考图，请选择本地的 Edifier 方案详情页。');}
    }
    async function addImages(fileList) {
      const files=[...fileList];
      const field=$('layoutFiles');
      busy=true;updateUpload();field.disabled=true;
      let skipped=0;
      for (const file of files) {
        if (images.length>=6) {
          skipped++;
          continue;
        }
        if(images.some(item=>item.name===file.name&&item.size===file.size)){skipped++;continue;}
        try {
          const prepared=await prepareReference(file);
          if(field!==$('layoutFiles')) return;
          images.push(prepared);
        } catch { skipped++; }
      }
      if(field!==$('layoutFiles')) return;
      busy=false;
      field.disabled=false;
      field.value='';
      updateUpload();
      error(skipped?'有 '+skipped+' 张未添加。请选不同的 JPG、PNG 或 WebP 文件，每张最大 30 MB。':'');
    }
    async function infer(){
      if(!images.length||busy)return;
      footprint={};
      for(const [id,key] of [['knownW','width'],['knownD','depth'],['knownH','height']]){
        const field=$(id);
        if(!field.value)continue;
        if(!field.checkValidity())return error('已知尺寸请填 '+field.min+' 至 '+field.max+' m，最多三位小数。');
        footprint[key]=Math.round(Number(field.value)*1000);
      }
      if($('knownStorage').value)footprint.storageCorner=$('knownStorage').value;
      const marker=++requestId;
      busy=true;
      updateUpload();
      $('layoutInfer').textContent=planMode==='live'?(photoReviewReady?'正在复核效果图并推导平面…':'正在推导平面…'):'后台正在匹配本次推导结果…';
      $('layoutFiles').disabled=true;
      error('');
      try{
        const chosen=activeConcept();
        const result=await fetch('/api/infer-layout',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({images:images.map(i=>i.url.split(',',2)[1]),footprint,...(chosen?{concept:chosen.selection}:{})})
        });
        const body=await result.json();
        if(marker!==requestId||!$('layoutInfer'))return;
        if(!result.ok)throw new Error(body.error||'参考图分析失败。');
        openInference(body,chosen?.image);
      } catch(e) {
        if(marker===requestId&&$('layoutFiles')){
          busy=false;
          $('layoutFiles').disabled=false;
          updateUpload();
          error(location.protocol==='file:'?'请通过「启动设计工作台」打开网页，再提交图片给服务器。':e.message);
          if(/密钥/.test(e.message)&&$('chatSetup'))$('chatSetup').open=true;
        }
      } finally { busy=false; }
    }
    function openInference(body,reference=null){
      report=body;
      const {width,depth,height,walls,columns,fixtures,brief}=body.layout;
      layout={width,depth,height,walls,columns:columns||[],fixtures:fixtures||[],brief:brief||clone(base.brief)};
      loadSelection();
      if(!report.reference&&!report.overhead){
        const entry=inferredEntrance(layout,report.entrySide);
        const turned=entranceRotation(layout,entry);
        if(turned){
          layout=turned.layout;
          report={...report,topStructures:turnTopStructures(report.topStructures,turned.point),
            checks:['已将识别到的主入口转到平面图下方。',...(report.checks||[])]};
        }
      }
      beginWorkspace(null,reference);
      busy=false;
      openEditor();
    }
    async function openDemo(reference,{fresh=false}={}){
      const saved=fresh?null:savedDraft();
      if(saved?.layout&&!(reference==='pharmacy'&&saved.report?.reference===reference&&
          !saved.report.layout?.walls?.some(w=>w.doorSku))&&(saved.report?.reference===reference||
          (reference==='getein'&&!saved.report?.reference&&saved.report?.overhead?.label==='直线门楣'))){
        restore(saved);
        return;
      }
      try{
        const response=await fetch('/api/infer-layout/demo/'+encodeURIComponent(reference),{cache:'no-store'});
        if(!response.ok)throw new Error();
        const body=await response.json();
        if(workbench.active()||modal.open)return;
        openInference(body);
      }catch{toast('无法打开参考方案的平面初稿');}
    }

    function dimensionalInput(id,label,min,max,value,readonly=false,unit='mm'){
      const scale=unit==='m'?1000:1;
      const shown=value===''?'':value/scale;
      return '<label class="plan-input" for="'+id+'"><span>'+label+'</span><span><input id="'+id+'" type="number" min="'+min/scale+'" max="'+max/scale+'" step="'+1/scale+'" value="'+shown+'"'+(readonly?' readonly':'')+'><small>'+unit+'</small></span></label>';
    }
    function loadSelection(){
      layout.fixtures??=[];
      layout.columns??=[];
      layout.brief??=clone(base.brief);
      layout.cornerParts??={};
      nextId=Math.max(0,...layout.walls.map(w=>Number(w.id.slice(1))||0))+1;
      nextColumn=Math.max(0,...layout.columns.map(p=>Number(p.id?.slice(1))||0))+1;
      for(const column of layout.columns){
        if(!column.id)column.id='p'+nextColumn++;
        column.angle??=0;
        column.name??='62 立柱 '+column.id.slice(1);
      }
      nextFixture=Math.max(0,...layout.fixtures.map(f=>Number(f.id?.slice(1))||0))+1;
      for(const f of layout.fixtures){
        if(!f.id)f.id='f'+nextFixture++;
        if(f.angle==null){
          const rotation=f.rotation??(f.depth>f.width?90:0);
          f.angle=normalizeAngle(-rotation);
          if(rotation%180)[f.width,f.depth]=[f.depth,f.width];
        }
        delete f.rotation;
      }
      for(const wall of layout.walls){
        wall.arches??=wall.arch?[wall.arch]:[];
        delete wall.arch;
        if(wall.angle==null){
          wall.angle=wall.axis==='y'?90:0;
          if(wall.angle===90)for(const arch of wall.arches)arch.side=-arch.side;
        }
        delete wall.axis;
        for(const arch of wall.arches){
          if(arch.span==null){
            arch.span=Math.min(ARCH_MAX_SPAN,wall.length);
            arch.offset=wall.angle===90?wall.length-arch.span:Math.floor((wall.length-arch.span)/2);
            arch.reach=Math.max(ARCH_MIN_REACH,Math.min(snap(arch.reach),maxArchReach(wall,arch)));
            delete arch.rise;
          }else{
            arch.reach=Math.min(arch.reach,Math.floor(ARCH_MAX_REACH/UNIT)*UNIT);
          }
        }
        fitArchToWall(wall);
      }
      nextArch=Math.max(0,...layout.walls.flatMap(w=>w.arches.map(a=>Number(a.id?.slice(1))||0)))+1;
      for(const w of layout.walls)for(const a of w.arches)if(!a.id)a.id='a'+nextArch++;
      picked=layout.walls[0]?.id||layout.columns[0]?.id||layout.fixtures[0]?.id||null;
      pickedArch=null;
    }
    function blank(){
      requestId++;busy=false;images=[];report=null;
      beginWorkspace();
      layout=clone(base);
      loadSelection();
      openEditor();
    }
    function artworkHome(){
      if(workbench.active()&&layout.walls.length){
        showArtwork(true);
        return;
      }
      const saved=savedDraft();
      if(!workbench.active()&&saved?.layout?.walls?.length){
        restore(saved);
        showArtwork(true);
        return;
      }
      if(!workbench.active()){
        requestId++;busy=false;images=[];report=null;beginWorkspace();
        layout=clone(base);
      }
      const length=Math.min(6*UNIT,Math.floor(layout.width/UNIT)*UNIT);
      layout.walls.push({id:'w1',name:'主视觉墙',x:Math.floor((layout.width-length)/2),y:0,
        length,thickness:62,finish:'white',angle:0,arches:[]});
      loadSelection();
      showArtwork(true);
    }
    function openArtworkSample(){
      requestId++;busy=false;images=[];report=null;
      beginWorkspace();
      layout=clone(base);
      layout.brief.theme='蓝白医药展';
      layout.artwork={brand:'LINGTONG',title:'蓝白医药展',overrides:{}};
      layout.walls=[
        {id:'w1',name:'医药展主墙',x:1016,y:0,length:3968,angle:0},
        {id:'w2',name:'左侧展墙',x:1016,y:62,length:1488,angle:90},
        {id:'w3',name:'右侧展墙',x:4922,y:62,length:1488,angle:90},
      ].map(wall=>({...wall,thickness:62,finish:'white',arches:[]}));
      loadSelection();
      if(observer)observer.disconnect();
      artworkEditor.showSample();
      workbench.select('art');
      describe();
    }
    async function sampleArtwork(){
      try{
        const response=await fetch('/assets/swim-layout.json');
        if(!response.ok)throw new Error();
        const sample=await response.json();
        requestId++;busy=false;images=[];report=null;
        beginWorkspace();
        layout=sample;loadSelection();
        showArtwork();
      }catch{toast('无法打开三拱画面样板。');}
    }
    function openEditor(){
      if($('layoutCanvas')){workbench.select('plan');return;}
      if(observer) observer.disconnect();
      const spans=report?.wallSpans||[];
      const pendingTops=report?.topStructures||[];
      const topNotes=pendingTops.length?'<p>'+pendingTops.map(item=>esc(item.name)+' · '+esc(item.reason)).join('；')+'</p>':'';
      const observations=report?.photoReview?.observations||[];
      const reviewNotes=observations.length?'<details><summary>效果图识别依据</summary><ul>'+
        observations.map(item=>'<li>'+esc(item.name)+' · 图 '+esc(item.images.join('、'))+
          ' · '+esc({visible:'可见',partial:'部分可见',unclear:'待确认'}[item.visibility])+ ' · '+esc(item.evidence)+'</li>').join('')+'</ul></details>':'';
      const lengths=spans.length?'<details><summary>墙长适配记录</summary><ul>'+
        spans.map(item=>'<li>'+esc(item.name)+' · '+esc(item.source)+' '+esc(item.estimated)+' mm → FS62 '+esc(item.built)+' mm</li>').join('')+
        '</ul></details>':'';
      const board=
        (report?.note||report?.checks?.length||reviewNotes||lengths||topNotes?'<details class="plan-analysis"'+(report.geometryIssues?' open':'')+'><summary>识别结果与待核对项</summary>'+
        (report.scale?'<p>'+esc(report.scale)+'</p>':'')+(report.note?'<p>'+esc(report.note)+'</p>':'')+
        (report.checks?.length?'<ul>'+report.checks.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul>':'')+topNotes+reviewNotes+lengths+'</details>':'')+
        '<section class="plan-board" aria-label="展台平面编辑区">'+
        '<div class="plan-canvas-wrap"><canvas id="layoutCanvas" tabindex="0" aria-label="展台平面。选中对象后可用方向键移动，Delete 删除。"></canvas>'+
        '<div class="plan-width">'+dimensionalInput('layoutW','正面宽',992,24000,layout.width)+'</div>'+
        '<div class="plan-depth">'+dimensionalInput('layoutD','进深',992,24000,layout.depth)+'</div></div>'+
        '<div class="plan-toolbar"><span><b>500 mm</b> / 格 <span class="plan-module-size">· 墙体模数 496 mm</span></span><span id="planDragHint"></span>'+
        '<div class="plan-zoom">'+button('front-from-top','上边设为主入口','text-btn','id="frontFromTop" title="旋转整座展台，将当前上边转到下方"')+
        button('reset-plan-zoom','100%','text-btn','id="planZoom" aria-label="恢复平面缩放"')+
        button('undo','撤销','text-btn','id="planUndo"')+'</div></div>'+
        (report?.overhead?'<p class="plan-overhead-note">橙色虚线 · '+esc(report.overhead.label)+'的照片投影，结构待核</p>':'')+
        (pendingTops.length?'<p class="plan-overhead-note">琥珀色虚线表示待核对的顶部投影</p>':'')+'</section>';
      const controls='<aside class="plan-sidebar">'+
        '<div class="plan-maximum">'+dimensionalInput('layoutH','展台限高',511,6000,layout.height)+'<small id="planActual"></small></div>'+
        '<section class="plan-add"><h3>添加墙体</h3>'+
        types.map(([name,_,finish,detail],index)=>'<button type="button" class="plan-wall-type" data-plan="add-wall" data-value="'+index+'"><span style="background:'+colors[finish][1]+'"></span><span><strong>'+name+'</strong><small>'+detail+'</small></span><b>+</b></button>').join('')+
        '<button type="button" class="plan-wall-type" data-plan="add-column"><span style="background:'+COLUMN_COLOR+'"></span>'+
        '<span><strong>62 立柱</strong><small>W3094 · 用于连接墙端</small></span><b>+</b></button></section>'+
        '<section class="plan-add"><h3>门模块</h3>'+
        select('newDoorHeight','成品门尺寸',DOOR_HEIGHTS.map(h=>option(h,'992 × '+h+' mm'+(h===1984?'（开启态）':''),2480)).join(''))+
        button('add-door','添加成品门 +','secondary')+'</section>'+
        '<section class="plan-add"><h3>功能模块</h3><div class="plan-module-grid">'+
        Object.keys(modules).map(k=>button('add-fixture',modules[k].name+' +','plan-module','data-value="'+k+'" style="--module-color:'+modules[k].color+'"')).join('')+'</div></section>'+
        '<section class="plan-add"><h3>顶部造型</h3><label class="plan-host">依附墙体<select id="archHost" class="selectbox"></select></label>'+
        '<button type="button" class="plan-wall-type plan-arch-button" data-plan="add-arch" id="planArch"><span></span><span><strong>顶部拱形</strong><small>平顶伸出，圆角转向落地立板</small></span><b>+</b></button></section>'+
        '<section id="planInspector" class="plan-inspector"></section><div class="layout-references plan-internal-refs">'+thumbs()+'</div>'+
        '<section class="plan-add plan-brief"><h3>主题与装饰</h3>'+
        '<label class="intake-field">展示主题<input class="input" id="planTheme" maxlength="80" value="'+esc(layout.brief.theme)+'" placeholder="例如 新品体验展"></label>'+
        '<label class="intake-field">装饰与效果要求<textarea class="input" id="planDecor" maxlength="800" rows="4" placeholder="例如 主色、墙面画面、灯光和软装">'+esc(layout.brief.decor)+'</textarea></label></section></aside>'+
        '<div id="inlinePlanError" class="plan-error" role="status"></div>';
      const actions=button('brief','填写主题与装饰','text-btn')+
        button('render',layout.walls.length&&workbench.hasArtwork()?'更新效果图':'检查三维布局','secondary','id="planRender"')+
        button('artwork','画面设计 '+icon('arrow'),'primary','id="planArtwork"');
      workbench.attach('plan',board,controls,actions);
      const canvas=$('layoutCanvas');
      canvas.addEventListener('pointerdown',startDrag);
      canvas.addEventListener('pointermove',moveDrag);
      canvas.addEventListener('pointerup',endDrag);
      canvas.addEventListener('pointercancel',endDrag);
      canvas.addEventListener('wheel',zoomPlan,{passive:false});
      canvas.addEventListener('keydown',moveKeys);
      observer=new ResizeObserver(draw);
      observer.observe(canvas);
      refresh();
    }
    const structuralItems=()=>[...layout.walls,...layout.columns];
    const canRender=()=>layout.walls.length||layout.columns.length;
    const selected=()=>structuralItems().find(w=>w.id===picked)||layout.fixtures.find(f=>f.id===picked);
    const activeArch=wall=>wall?.arches?.find(a=>a.id===pickedArch)||wall?.arches?.[0];
    const allArches=()=>layout.walls.flatMap(wall=>wall.arches.map(arch=>({wall,arch})));
    async function checkJoints(){
      const {width,depth,height,walls,columns}=layout;
      const source=JSON.stringify({layout:{width,depth,height,walls,columns}});
      if(source===jointSource)return;
      jointSource=source;verifiedJoints=[];resolvedColumns=[];jointError='';
      if(walls.length<2&&!columns.length)return;
      try{
        const response=await fetch('/api/layout-joints',{method:'POST',headers:{'Content-Type':'application/json'},body:source});
        const data=await response.json();
        if(source!==jointSource||!$('layoutCanvas'))return;
        if(!response.ok)throw new Error(data.error);
        const find=id=>(id[0]==='p'?columns:walls)[Number(id.slice(1))-1];
        resolvedColumns=data.columns||[];
        verifiedJoints=data.joints.map(j=>({...j,a:find(j.a),b:find(j.b),peer:j.peer?find(j.peer):null})).filter(j=>j.a&&j.b);
      }catch(e){
        if(source!==jointSource)return;
        jointError='转角识别暂不可用。请核对墙体是否都在地台内。';
      }
      if($('layoutCanvas')&&!drag){
        const section=$('planInspector')?.querySelector('.plan-wall-joints');
        if(section)section.innerHTML=jointDetails(selected());
        if($('columnActual'))$('columnActual').textContent=columnHeightText(selected());
        updateActualHeight();
        draw();
      }
    }
    function snapDistance(){
      return Math.min(JOIN_SNAP,22/(measure?.ratio||.16));
    }
    function clearWallPlacement(wall,rectangles){
      if(!inside(wall)||archConflict(wall))return false;
      const rect=wallRect(wall);
      return !rectangles.some(other=>overlaps(rect,other));
    }
    function attachedSide(wall){
      for(const other of layout.walls){
        if(other.id===wall.id)continue;
        for(const contact of sideContacts(wall,other)){
          const aligned=alignToSide(wall,contact);
          if(!aligned?.fullWidth)continue;
          if(Math.abs(aligned.gap)<1e-5)return contact;
          if(aligned.gap>0&&aligned.gap<=1.05&&verifiedJoints.some(j=>j.part==='FS62-AC0016'&&
            ((j.a===wall&&j.b===other)||(j.b===wall&&j.a===other))))return contact;
        }
      }
      return null;
    }
    function slideWall(wall,contact){
      const aligned=alignToSide(wall,contact);
      if(!aligned)return null;
      const others=structuralItems().filter(other=>other.id!==wall.id).map(wallRect);
      return clearWallPlacement(aligned.wall,others)?aligned.wall:null;
    }
    function snapWall(wall,columnsOnly=false){
      const moving=wallRect(wall),others=layout.walls.filter(other=>other.id!==wall.id);
      const rectangles=others.map(wallRect);
      const obstacles=rectangles.concat(layout.columns.map(wallRect));
      let closest=null,best=snapDistance();
      function consider(candidate,distance){
        if(distance>best+1e-6||(closest&&distance>=best-1e-6))return;
        if(!clearWallPlacement(candidate,obstacles))return;
        closest=candidate;best=distance;
      }
      for(const column of layout.columns){
        if(!columnAxesMatch(wall,column))continue;
        const [cx,cy]=center(column);
        for(const [ex,ey] of columnEnds(wall)){
          const dx=cx-ex,dy=cy-ey;
          consider({...wall,x:wall.x+dx,y:wall.y+dy},Math.hypot(dx,dy));
        }
      }
      if(columnsOnly)return closest;
      for(const [i,other] of others.entries()){
        const fixed=rectangles[i],target=frame(other);
        const sides=sideContacts(wall,other);
        for(const contact of sides){
          const aligned=alignToSide(wall,contact);
          if(aligned)consider(aligned.wall,aligned.distance);
        }
        for(const a of moving.corners){
          const [u]=toLocal(target,...a);
          const targets=sides.length||u<=0||u>=target.w?fixed.corners:
            fixed.corners.concat([toPlan(target,u,0),toPlan(target,u,target.d)]);
          for(const b of targets){
            const dx=b[0]-a[0],dy=b[1]-a[1],distance=Math.hypot(dx,dy);
            if(distance>best+1e-6)continue;
            const candidate={...wall,x:wall.x+dx,y:wall.y+dy},rect=wallRect(candidate);
            if(wallJoint(candidate,other,rect,fixed))consider(candidate,distance);
          }
        }
      }
      return closest;
    }
    function snapColumn(column){
      const [cx,cy]=center(column);
      const obstacles=structuralItems().filter(item=>item.id!==column.id).map(wallRect);
      let closest=null,best=snapDistance();
      for(const wall of layout.walls){
        if(!columnAxesMatch(wall,column))continue;
        for(const [x,y] of columnEnds(wall)){
          const dx=x-cx,dy=y-cy,distance=Math.hypot(dx,dy);
          if(distance>best+1e-6||(closest&&distance>=best-1e-6))continue;
          const candidate={...column,x:column.x+dx,y:column.y+dy};
          if(!clearWallPlacement(candidate,obstacles))continue;
          closest=candidate;best=distance;
        }
      }
      return closest;
    }
    function clearsWallObstacles(wall){
      const rect=wallRect(wall);
      return layout.columns.every(column=>!overlaps(rect,wallRect(column))) &&
        layout.walls.every(other=>other.id===wall.id||(!wallPostInset(wall)&&!wallPostInset(other))||!overlaps(rect,wallRect(other)));
    }
    function clearColumnPlacement(column){
      return clearWallPlacement(column,structuralItems().filter(item=>item.id!==column.id).map(wallRect));
    }
    function columnPlacement(column){
      return snapColumn(column)||(clearColumnPlacement(column)?column:null);
    }
    function archConflict(item){
      if(!item.arches?.length)return false;
      const f=frame(item),current=item.arches.map(a=>rectangle(f,...archRect(item,a)));
      const others=allArches().filter(({wall})=>wall.id!==item.id)
        .map(({wall,arch})=>rectangle(frame(wall),...archRect(wall,arch)));
      return current.some((r,index)=>current.slice(index+1).some(p=>overlaps(r,p))||others.some(p=>overlaps(r,p)));
    }
    const option=(v,name,current)=>'<option value="'+esc(v)+'" '+(v===current?'selected':'')+'>'+esc(name)+'</option>';
    const select=(id,label,options)=>'<label class="intake-field" for="'+id+'"><span>'+label+'</span><select class="selectbox" id="'+id+'">'+options+'</select></label>';
    const fixtureSize=model=>model.width+' × '+model.depth+' × '+model.height+' mm';
    function fixtureImage(model,lazy=false){
      return '<span class="fixture-image" aria-hidden="true">'+(model?.thumbnail?
        '<img src="'+esc(model.thumbnail)+'" alt="" decoding="async"'+(lazy?' loading="lazy"':'')+'>':
        icon('cube'))+'</span>';
    }
    function fixturePicker(item){
      const model=fixtureModel(item),current=item.modelId||'';
      const previous=$('fixtureModel');
      const open=previous?.open&&previous.dataset.object===item.id;
      const choices=fixtureModels.filter(asset=>asset.kind===item.kind);
      const groups=['公司展具','通用展具'].map(label=>{
        const models=choices.filter(asset=>asset.group===label);
        if(!models.length)return '';
        return '<div class="fixture-group"><h4>'+label+'</h4><div class="fixture-options">'+models.map(asset=>
          button('fixture-model',fixtureImage(asset,true)+'<span class="fixture-option-meta"><strong>'+
            esc(asset.name)+'</strong><small>'+fixtureSize(asset)+'</small>'+
            (asset.height+DECK>layout.height?'<small class="fixture-over-limit">超出当前限高</small>':'')+'</span>',
          'fixture-option','data-value="'+esc(asset.id)+'" aria-pressed="'+(asset.id===current)+'"')).join('')+'</div></div>';
      }).join('');
      const name=model?.name||(current?'已保存型号 · 暂不可用':'默认示意模型');
      const detail=model?
        [model.publisher,model.license,'模型尺寸 '+fixtureSize(model)].filter(Boolean).join(' · '):
        fixtureCatalogState==='loading'?'正在读取展具模型…':
        fixtureCatalogState==='unavailable'||current?'模型库或已存型号暂不可用。':'默认示意模型可自由调整宽度和深度。';
      return '<div class="plan-fixture-model"><span class="fixture-field-label" id="fixtureModelLabel">展具模型</span>'+
        '<details class="fixture-picker" id="fixtureModel" data-object="'+esc(item.id)+'"'+(open?' open':'')+'>'+
        '<summary class="fixture-trigger" id="fixtureModelTrigger" aria-labelledby="fixtureModelLabel fixtureModelName">'+
        fixtureImage(model)+'<strong id="fixtureModelName">'+esc(name)+'</strong></summary>'+
        '<div class="fixture-gallery">'+button('fixture-model','默认示意模型','fixture-default',
          'data-value="" aria-pressed="'+!current+'"')+groups+'</div></details>'+
        '<p class="hint">'+esc(detail)+'</p></div>';
    }
    function jointDetails(wall){
      const joints=verifiedJoints.filter(j=>j.a===wall||j.b===wall||j.peer===wall);
      if(!joints.length)return '<p class="hint">'+esc(jointError||(isColumn(wall)?
        '墙端吸附到立柱侧面后会识别连接件。':'墙端贴合后会识别连接件。'))+'</p>';
      return '<ul>'+joints.map(j=>{
        const other=j.a===wall?j.b:j.a;
        if(j.doorConnector!==undefined)return '<li><strong>'+esc(j.doorConnector||'待核对')+
          '</strong> · 待核对孔位<small>'+esc(other.name)+'</small></li>';
        if(isColumn(j.b)||isColumn(j.a))return '<li><strong>'+esc(j.part||'待核对')+'</strong> · '+
          esc(j.part?'立柱连接':j.reason||'待核对')+'<small>'+esc(other.name)+'</small></li>';
        const label=other.name+' · '+j.angle+'°';
        if(j.angle!==90)return '<li>'+esc(label)+' · 贴合</li>';
        return '<li><strong>'+esc(j.part||'待核对')+'</strong> · '+esc(cornerNames[j.part]||j.reason||'待核对')+
          '<small>'+esc(label)+'</small></li>';
      }).join('')+'</ul>';
    }

    function inspector(){
      const target=$('planInspector'),wall=selected();
      const objects=[...structuralItems(),...layout.fixtures];
      const picker=select('planObject','选中对象',option('','请选择',picked||'')+objects.map(o=>option(o.id,o.name,picked)).join(''));
      if(!wall){
        target.innerHTML=picker;
        return;
      }
      if(isColumn(wall)){
        target.innerHTML=picker+
          '<input class="input plan-name" id="columnName" maxlength="32" aria-label="立柱名称" value="'+esc(wall.name)+'">'+
          '<div class="plan-properties">'+
          dimensionalInput('columnHeight','含封盖高度',UNIT,layout.height-DECK,wall.height??'')+
          select('columnAngle','角度',WALL_ANGLES.map(a=>option(a,(a<0?'逆时针 ':'')+Math.abs(a)+'°',wall.angle)).join(''))+'</div>'+
          '<p id="columnActual" class="hint">'+columnHeightText(wall)+'</p>'+
          '<section class="plan-wall-joints">'+jointDetails(wall)+'</section>'+
          button('remove','删除选中立柱','text-btn plan-delete');
        return;
      }
      if(!isWall(wall)){
        const limit=Math.floor(Math.hypot(layout.width,layout.depth));
        const fixed=Boolean(wall.modelId);
        target.innerHTML=picker+'<input class="input plan-name" id="fixtureName" maxlength="32" aria-label="展具名称" value="'+esc(wall.name)+'">'+
          fixturePicker(wall)+
          '<div class="plan-properties">'+dimensionalInput('fixtureW','展具宽',1,limit,wall.width,fixed)+
          dimensionalInput('fixtureD','展具深',1,limit,wall.depth,fixed)+'</div>'+
          '<label class="intake-field plan-rotation">角度（°）<input class="input" id="fixtureAngle" type="number" step="any" value="'+wall.angle+'"></label>'+
          button('remove','删除展具','text-btn plan-delete');
        return;
      }
      if(wall.doorSku){
        target.innerHTML=picker+
          '<input class="input plan-name" id="wallTitle" maxlength="32" aria-label="门名称" value="'+esc(wall.name)+'">'+
          '<p class="hint">'+esc(wall.doorSku)+' · 992 × '+wall.height+' mm'+
            (wall.height===1984?' · 源模型为开启态':'')+'</p>'+
          select('wallAngle','角度',WALL_ANGLES.map(a=>option(a,(a<0?'逆时针 ':'')+Math.abs(a)+'°',wall.angle)).join(''))+
          '<div class="plan-wall-joints">'+jointDetails(wall)+'</div>'+button('remove','删除所选门','text-btn plan-delete');
        return;
      }
      const lengthOptions=[];
      const max=Math.floor(maxWallLength(wall)/UNIT);
      for(let i=1;i<=max;i++) lengthOptions.push(i*UNIT);
      if(!lengthOptions.includes(wall.length)) lengthOptions.push(wall.length);
      const arch=activeArch(wall);
      const available=THICKNESS.includes(wall.thickness);
      const cornerMode=wall.cornerMode||'connectors';
      target.innerHTML=picker+
        '<input class="input plan-name" id="wallTitle" maxlength="32" aria-label="墙体名称" value="'+esc(wall.name)+'">'+
        '<div class="plan-properties">'+
        select('wallLength',wallPostInset(wall)?'主框长度':'长度',lengthOptions.map(v=>option(v,v+' mm',wall.length)).join(''))+
        select('wallThickness','厚度',THICKNESS.map(v=>option(v,
          v===62?'62 mm（单排）':(v-2*COLUMN_SIZE)+' mm 端框 · 外厚 '+v+' mm',wall.thickness)).join('')+
          (!available?option(wall.thickness,wall.thickness+' mm（需调整）',wall.thickness):''))+'</div>'+
        '<div class="plan-properties">'+
        select('wallAngle','角度',WALL_ANGLES.map(a=>option(a,(a<0?'逆时针 ':'')+Math.abs(a)+'°',wall.angle)).join(''))+
        select('wallFinish','面材',Object.entries(colors).map(([k,[label]])=>option(k,label,wall.finish)).join(''))+'</div>'+
        (CLOSED_WALL_DEPTHS.includes(wall.thickness)?
          select('wallCornerMode','厚墙四角',option('connectors','AC0015 连接件',cornerMode)+option('posts','四角 62 立柱',cornerMode)):'')+
        '<div class="plan-properties">'+dimensionalInput('wallBase','框底离地台面',0,Math.max(0,layout.height-DECK-UNIT),wall.baseZ||0)+
        select('wallHeight','框体高度',option(0,'跟随限高',wall.height||0)+Array.from({length:Math.floor((6000-DECK)/UNIT)},(_,i)=>
          option((i+1)*UNIT,((i+1)*UNIT)+' mm',wall.height)).join(''))+'</div>'+
        (arch?'<div class="plan-arch-settings">'+select('archObject','顶部造型',wall.arches.map((a,i)=>option(a.id,'拱形 '+(i+1),arch.id)).join(''))+'<div class="plan-properties">'+
          archSize('archReach','伸出长度',ARCH_MIN_REACH,maxArchReach(wall,arch),arch.reach)+
          archSize('archSpan','门架带宽',UNIT,Math.min(ARCH_MAX_SPAN,wall.length),arch.span)+'</div><div class="plan-properties">'+
          dimensionalInput('archOffset','距墙起点',0,wall.length-arch.span,arch.offset)+
          select('archSide','伸出方向',option(1,'墙体一侧',arch.side)+option(-1,'墙体另一侧',arch.side))+'</div>'+
          '<p class="hint">按 496 mm 模数，最长可选 3968 mm。</p>'+button('remove-arch','移除所选拱形','text-btn')+'</div>':
          wall.height?'<p class="hint">估算墙高 '+fittedHeight(wall)+' mm</p>':'')+
        (wall.thickness>62?'<p class="hint">'+(available?
          ('端框 '+(wall.thickness-2*COLUMN_SIZE)+' mm · 外厚 '+wall.thickness+' mm。'+
           (wallPostInset(wall)?'含四角立柱外长 '+wallPlanLength(wall)+' mm，两端各增 62 mm。':'端面只在中间端框上卡布。切换四角立柱时，外长增加 124 mm。')):
          '当前墙厚或墙高没有匹配的实体端框。请选可拼装厚度，再生成框架图。')+'</p>':'')+
        ([45,60].includes(Math.abs(wall.angle))?'<p class="hint">斜角加固待录入配件和安装规则。</p>':'')+
        '<section class="plan-wall-joints">'+jointDetails(wall)+'</section>'+
        button('remove','删除选中墙体','text-btn plan-delete');
    }
    function archSize(id,label,min,max,current){
      const sizes=[];
      for(let n=min;n<=max;n+=UNIT)sizes.push(option(n,n+' mm',current));
      if(current>max)sizes.push(option(current,current+' mm（超出地台）',current));
      return select(id,label,sizes.join(''));
    }
    function fittedHeight(wall){
      if(wall.doorSku)return wall.height;
      const available=layout.height-DECK-(wall.baseZ||0);
      return Math.min(wall.height??Infinity,Math.max(UNIT,Math.floor(available/UNIT)*UNIT));
    }
    function fittedColumnHeight(column){
      const resolved=resolvedColumns[layout.columns.indexOf(column)];
      return resolved?.height??column.height??Math.floor((layout.height-DECK)/UNIT)*UNIT;
    }
    function columnHeightText(column){
      const height=fittedColumnHeight(column);
      return '含上下封盖 '+height+' mm · W3094 型材 '+(height-20)+' mm · 高度留空随所接墙体';
    }
    function totalHeight(){
      return DECK+Math.max(0,...layout.walls.map(w=>fittedHeight(w)+(w.baseZ||0)),...layout.columns.map(fittedColumnHeight),
        ...layout.fixtures.map(item=>fixtureModel(item)?.height||0));
    }
    function updateActualHeight(){
      const actual=totalHeight();
      describe();
      $('planActual').textContent='搭建含地面总高 '+actual+' mm'+(actual>layout.height?'，已超限':'');
    }
    function updateArchButton(){
      const host=layout.walls.find(w=>w.id===$('archHost').value);
      $('planArch').disabled=!host||Boolean(host.baseZ);
      $('planArch').querySelector('strong').textContent='添加顶部拱形';
    }
    function revealSettings(id){
      $(id)?.focus({preventScroll:true});
      $(id)?.scrollIntoView({block:'nearest'});
    }
    function clearance(wall,side,offset,span){
      const f=frame(wall);
      const [l,t,r,b]=rectBounds(f,offset+wallPostInset(wall),side===1?f.d:0,span,0);
      const dx=-f.s*side,dy=f.c*side;
      const limitX=dx>0?(layout.width-r)/dx:dx<0?l/-dx:Infinity;
      const limitY=dy>0?(layout.depth-b)/dy:dy<0?t/-dy:Infinity;
      return Math.max(0,Math.min(limitX,limitY));
    }
    function maxArchReach(wall,arch){
      return Math.floor((Math.min(ARCH_MAX_REACH,clearance(wall,arch.side,arch.offset,arch.span))+1e-7)/UNIT)*UNIT;
    }
    function archOffsetRange(wall,arch){
      const f=frame(wall),[,v,w,d]=archRect(wall,arch);
      const [l,t,r,b]=rectBounds(f,wallPostInset(wall),v,w,d);
      const xrange=translationRange(l,r,layout.width,f.c),yrange=translationRange(t,b,layout.depth,f.s);
      const min=Math.max(0,xrange[0],yrange[0]),max=Math.min(wall.length-w,xrange[1],yrange[1]);
      return [Math.ceil((min-1e-7)/HOLE_PITCH)*HOLE_PITCH,Math.floor((max+1e-7)/HOLE_PITCH)*HOLE_PITCH];
    }
    function maxWallLength(wall){
      const {c,s,d}=frame(wall);
      const available=Math.min(c?(layout.width-d*Math.abs(s))/Math.abs(c):Infinity,
        s?(layout.depth-d*Math.abs(c))/Math.abs(s):Infinity);
      return Math.max(UNIT,Math.floor(available-2*wallPostInset(wall)+1e-7));
    }
    function fitArchToWall(wall){
      for(const arch of wall.arches){
        arch.span=Math.min(ARCH_MAX_SPAN,wall.length,arch.span);
        arch.offset=Math.min(arch.offset,wall.length-arch.span);
      }
    }
    function refresh(){
      if(!$('layoutCanvas'))return;
      checkJoints();
      updateActualHeight();
      const host=$('archHost'),wall=selected();
      $('planDragHint').textContent=pickedArch?'沿墙每步 62 mm · 方点调带宽 · 菱形调伸出长度':
        isColumn(wall)?'把立柱拖至墙端，或把墙端拖至立柱侧面':
          isWall(wall)&&attachedSide(wall)?'端面贴合 · 沿墙每步 62 mm · 向外拖动可脱离':
            '滚轮缩放 · 中键拖动平移 · 点击墙体或立柱查看接头';
      const hosts=layout.walls.filter(w=>!w.doorSku);
      const hostId=isWall(wall)&&!wall.doorSku?wall.id:host.value;
      host.innerHTML=hosts.length?hosts.map(w=>option(w.id,w.name,hostId)).join(''):'<option>先添加一道墙体</option>';
      host.disabled=!hosts.length;
      updateArchButton();
      $('planUndo').disabled=!trail.length;
      $('frontFromTop').disabled=!structuralItems().length&&!layout.fixtures.length;
      $('planRender').disabled=!canRender()||renderBusy;
      $('planArtwork').disabled=!layout.walls.length;
      inspector();
      draw();
    }
    function remember(){
      trail.push({layout:clone(layout),picked,pickedArch});
      if(trail.length>40)trail.shift();
      markChanged();
    }
    function footprintBounds(item){
      const f=frame(item),base=rectBounds(f,0,0,f.w,f.d);
      for(const arch of item.arches||[]){
        const top=rectBounds(f,...archRect(item,arch));
        base[0]=Math.min(base[0],top[0]);base[1]=Math.min(base[1],top[1]);
        base[2]=Math.max(base[2],top[2]);base[3]=Math.max(base[3],top[3]);
      }
      return base;
    }
    function inside(item){
      const [l,t,r,b]=footprintBounds(item);
      return l>=-1e-7&&t>=-1e-7&&r<=layout.width+1e-7&&b<=layout.depth+1e-7;
    }
    function keepInside(item){
      const [l,t,r,b]=footprintBounds(item);
      const xMin=item.x-l,yMin=item.y-t;
      const xMax=item.x+layout.width-r,yMax=item.y+layout.depth-b;
      if(xMin>xMax||yMin>yMax)return false;
      item.x=clamp(item.x,xMin,xMax);
      item.y=clamp(item.y,yMin,yMax);
      return true;
    }
    function center(item){
      const f=frame(item);
      return toPlan(f,f.w/2,f.d/2);
    }
    function setCenter(item,x,y){
      const [cx,cy]=center(item);
      item.x+=x-cx;item.y+=y-cy;
    }

    function draw(){
      const canvas=$('layoutCanvas');
      if(!canvas)return;
      const rect=canvas.getBoundingClientRect();
      if(rect.width<5||rect.height<5)return;
      const w=rect.width,h=rect.height;
      const dpi=Math.min(2,window.devicePixelRatio||1);
      canvas.width=Math.round(w*dpi);canvas.height=Math.round(h*dpi);
      const ctx=canvas.getContext('2d');
      ctx.setTransform(dpi,0,0,dpi,0,0);
      ctx.fillStyle='#f2f5f2';ctx.fillRect(0,0,w,h);
      const margin=w<430?56:100;
      const ratio=Math.min((w-margin-45)/layout.width,(h-138)/layout.depth)*planView.zoom;
      const floorW=layout.width*ratio,floorH=layout.depth*ratio;
      const midpointX=(w+margin*.36)/2,midpointY=h/2;
      const left=midpointX-floorW/2+planView.x,top=midpointY-floorH/2+planView.y;
      measure={left,top,ratio,midpointX,midpointY};
      $('planZoom').textContent=Math.round(planView.zoom*100)+'%';
      $('planZoom').disabled=planView.zoom===1&&!planView.x&&!planView.y;
      const posX=value=>left+value*ratio;
      const posY=value=>top+value*ratio;
      const stroke=(x,y,a,b)=>{
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();
      };
      ctx.fillStyle='#fff';ctx.fillRect(left,top,floorW,floorH);
      ctx.setLineDash([3,4]);ctx.strokeStyle='#d2dbd7';ctx.lineWidth=1;
      for(let x=GRID;x<layout.width;x+=GRID)stroke(posX(x),top,posX(x),top+floorH);
      for(let y=GRID;y<layout.depth;y+=GRID)stroke(left,posY(y),left+floorW,posY(y));
      ctx.setLineDash([]);
      ctx.strokeStyle='#83978d';ctx.strokeRect(left,top,floorW,floorH);
      ctx.strokeStyle='#9aada3';
      stroke(left,top-19,left+floorW,top-19);
      stroke(left,top-24,left,top-14);stroke(left+floorW,top-24,left+floorW,top-14);
      stroke(left-18,top,left-18,top+floorH);
      stroke(left-22,top,left-13,top);stroke(left-22,top+floorH,left-13,top+floorH);
      const widthLabel=canvas.parentElement.querySelector('.plan-width');
      Object.assign(widthLabel.style,{left:clamp(left+floorW/2,60,w-60)+'px',top:clamp(top-25,32,h-65)+'px'});
      const depthLabel=canvas.parentElement.querySelector('.plan-depth');
      Object.assign(depthLabel.style,{left:'7px',top:(w<430?10:clamp(top+floorH/2-30,52,h-72))+'px'});
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='600 12px "Microsoft YaHei", Arial';
      const overhead=report?.overhead;
      const entrance=entranceGap(layout,'bottom',groundWallBounds(layout));
      const label=overhead?.outline?'四面开放 · 主入口 ↑':'↑ 主入口';
      const padding=ctx.measureText(label).width/2+5;
      const labelX=clamp(posX(entrance.center),padding,w-padding);
      ctx.fillStyle='#4d6b61';ctx.fillText(label,labelX,top+floorH+29);
      const applyFrame=f=>ctx.transform(f.c,f.s,-f.s,f.c,posX(f.x),posY(f.y));
      if(overhead?.outline?.length>2){
        ctx.save();
        ctx.strokeStyle='#b76a2e';ctx.setLineDash([6,4]);ctx.lineWidth=1.5;
        ctx.beginPath();
        for(const [index,[ox,oy]] of overhead.outline.entries()){
          if(index===0)ctx.moveTo(posX(ox),posY(oy));else ctx.lineTo(posX(ox),posY(oy));
        }
        ctx.closePath();ctx.stroke();ctx.restore();
      }else if(overhead){
        ctx.textAlign='left';
        ctx.fillText('← 侧向入口',left+floorW+9,top+floorH*.70,Math.max(20,w-left-floorW-12));
        ctx.textAlign='center';
        const from=layout.walls.find(item=>item.id===overhead.from);
        const to=layout.walls.find(item=>item.id===overhead.to);
        if(from&&to){
          const [ax,ay]=center(from),[bx,by]=center(to);
          const reach=Math.hypot(bx-ax,by-ay)*ratio;
          const band=Math.max(8,Math.min(from.thickness,to.thickness)*ratio);
          ctx.save();
          ctx.translate(posX(ax),posY(ay));
          ctx.rotate(Math.atan2(by-ay,bx-ax));
          ctx.fillStyle='#fbefda';ctx.fillRect(0,-band/2,reach,band);
          ctx.strokeStyle='#b76a2e';ctx.setLineDash([6,4]);ctx.lineWidth=1.5;
          ctx.strokeRect(0,-band/2,reach,band);
          ctx.restore();
        }
      }
      for(const {name,outline} of report?.topStructures||[]){
        ctx.save();
        ctx.setLineDash([5,4]);ctx.strokeStyle='#ae742c';ctx.lineWidth=1.4;
        ctx.beginPath();
        for(const [i,[x,y]] of outline.entries()){
          if(i===0)ctx.moveTo(posX(x),posY(y));else ctx.lineTo(posX(x),posY(y));
        }
        ctx.closePath();ctx.stroke();
        if(outline.length){
          ctx.fillStyle='#865821';ctx.font='500 11px "Microsoft YaHei", Arial';
          ctx.fillText(name,posX((outline[0][0]+outline[2][0])/2),posY(outline[0][1])-9);
        }
        ctx.restore();
      }
      for(const prop of layout.fixtures||[]){
        const f=frame(prop),w=f.w*ratio,h=f.d*ratio;
        const active=prop.id===picked;
        ctx.save();applyFrame(f);
        ctx.fillStyle=modules[prop.kind].color;ctx.fillRect(0,0,w,h);
        ctx.strokeStyle=inside(prop)?(active?'#cb6438':'#829294'):'#bc472c';
        ctx.lineWidth=active?2.5:1;ctx.strokeRect(0,0,w,h);
        if(prop.kind==='meeting'&&Math.min(w,h)>25){
          const short=Math.min(w,h);
          ctx.strokeStyle='#8ca99a';ctx.lineWidth=1;
          ctx.beginPath();ctx.arc(w/2,h/2,short*.24,0,2*Math.PI);ctx.stroke();
          for(const sign of [-1,1])ctx.strokeRect(w/2+sign*w*.35-short*.07,h/2-short*.13,short*.14,short*.26);
        }else if(w>20&&h>9){
          ctx.strokeStyle='#829294';ctx.lineWidth=2;stroke(w*.25,h,w*.75,h);
        }
        ctx.restore();
        if(w>=44&&h>=15){
          const [x,y]=center(prop);
          ctx.fillStyle='#405759';ctx.font='500 10px "Microsoft YaHei", Arial';
          ctx.fillText(prop.name,posX(x),posY(y),Math.min(w,h+30)-4);
        }
      }

      for(const {wall,arch} of allArches()){
        const [x,y,cw,ch]=archRect(wall,arch).map(n=>n*ratio);
        const active=pickedArch===arch.id;
        ctx.save();applyFrame(frame(wall));
        ctx.fillStyle='rgba(157,226,238,.16)';
        ctx.fillRect(x,y,cw,ch);
        ctx.strokeStyle=active?'#298b9d':'#83d8e9';ctx.lineWidth=2.5;ctx.setLineDash([7,4]);
        ctx.strokeRect(x,y,cw,ch);
        const [lx,ly,lw,lh]=archRect(wall,arch,true).map(n=>n*ratio);
        ctx.setLineDash([]);ctx.fillStyle='#76b8c6';
        ctx.fillRect(lx,ly,lw,lh);
        ctx.strokeStyle='#468592';ctx.lineWidth=1;
        ctx.strokeRect(lx,ly,lw,lh);
        ctx.restore();
      }
      for(const wall of layout.walls){
        const f=frame(wall),ww=f.w*ratio,hh=f.d*ratio;
        const color=colors[wall.finish][1];
        ctx.save();applyFrame(f);
        if(wall.baseZ)ctx.setLineDash([5,3]);
        else {
          ctx.fillStyle=color;
          ctx.fillRect(0,0,Math.max(ww,3),Math.max(hh,3));
        }
        const active=!pickedArch&&wall.id===picked;
        ctx.lineWidth=active?2:1;
        ctx.strokeStyle=inside(wall)?(active?'#f08049':wall.doorSku?'#0a7180':'#314e49'):'#bc472c';
        ctx.strokeRect(0,0,Math.max(ww,3),Math.max(hh,3));
        if(wall.doorSku&&ww>=52){
          ctx.fillStyle='#0a5562';
          ctx.font='600 11px "Microsoft YaHei", Arial';
          ctx.textAlign='center';
          ctx.textBaseline='bottom';
          ctx.fillText('门',ww/2,-3);
        }
        if(wallPostInset(wall)){
          const size=COLUMN_SIZE*ratio;
          ctx.fillStyle=COLUMN_COLOR;
          for(const x of [0,ww-size])for(const y of [0,hh-size])ctx.fillRect(x,y,size,size);
        }
        ctx.restore();
        if((ww>85&&hh>20)||(wall.baseZ&&Math.max(ww,hh)>60)){
          const [x,y]=center(wall);
          ctx.fillStyle=wall.baseZ?'#61452f':wall.finish==='white'?'#2e4047':'#fff';
          ctx.font='600 11px "Microsoft YaHei", Arial';
          ctx.fillText(wall.name,posX(x),posY(y),Math.max(ww,hh)-10);
        }
      }
      for(const column of layout.columns){
        const f=frame(column),size=COLUMN_SIZE*ratio;
        const active=column.id===picked;
        ctx.save();applyFrame(f);
        ctx.fillStyle=COLUMN_COLOR;ctx.fillRect(0,0,size,size);
        ctx.lineWidth=active?2:1;
        ctx.strokeStyle=inside(column)?(active?'#f08049':'#254f43'):'#bc472c';
        ctx.strokeRect(0,0,size,size);
        if(size>10){
          ctx.lineWidth=1;ctx.strokeStyle='#edf7ef';
          ctx.strokeRect(3,3,size-6,size-6);
        }
        ctx.restore();
      }
      for(const joint of verifiedJoints){
        const [a,b]=joint.point,x=posX(a),y=posY(b),isCorner=joint.angle===90||isColumn(joint.b);
        ctx.fillStyle=isCorner?(joint.part?'#278373':'#a65f35'):'#476a82';
        ctx.beginPath();ctx.arc(x,y,3.8,0,Math.PI*2);ctx.fill();
        if(isCorner&&planView.zoom>1.25&&x>=3&&x<=w-3&&y>=3&&y<=h-3){
          const label=joint.part?.slice(5)||'待核';
          ctx.font='600 11px "Microsoft YaHei", Arial';
          const tw=ctx.measureText(label).width+12;
          const lx=clamp(x+7,3,w-tw-3),ly=clamp(y-23,3,h-20);
          ctx.fillRect(lx,ly,tw,17);
          ctx.fillStyle='#fff';ctx.fillText(label,lx+tw/2,ly+8.5);
        }
      }
      if(!pickedArch&&selected()){
        for(const h of handles(selected())){
          ctx.strokeStyle='#db754a';ctx.lineWidth=1.9;
          if(h.kind==='rotate')stroke(h.fromX,h.fromY,h.x,h.y);
          ctx.beginPath();ctx.arc(h.x,h.y,h.kind==='rotate'?8:5,0,Math.PI*2);
          ctx.fillStyle=h.kind==='thickness'?'#344d50':'#fff';
          ctx.fill();ctx.stroke();
          if(h.kind==='rotate'){
            ctx.fillStyle='#9f4926';ctx.font='700 12px Arial';
            ctx.fillText('↻',h.x,h.y);
          }
        }
      }
      if(pickedArch&&activeArch(selected())){
        const wall=selected(),arch=activeArch(wall);
        ctx.strokeStyle='#298b9d';ctx.fillStyle='#effdff';ctx.lineWidth=1.8;
        for(const handle of archHandles(wall,arch)){
          const {x,y}=handle;
          ctx.beginPath();
          if(handle.kind==='arch-reach'){
            ctx.moveTo(x,y-6);ctx.lineTo(x+6,y);ctx.lineTo(x,y+6);ctx.lineTo(x-6,y);ctx.closePath();
          }else{
            ctx.rect(x-4.5,y-4.5,9,9);
          }
          ctx.fill();ctx.stroke();
        }
        if(drag?.record){
          const [u,v,w,d]=archRect(wall,arch);
          const [x,y]=toPlan(frame(wall),u+w/2,v+d/2);
          ctx.font='600 11px "Microsoft YaHei", Arial';
          ctx.fillStyle='#23575f';
          ctx.fillText(arch.span+' × '+arch.reach+' mm',posX(x),posY(y)-14);
        }
      }
    }
    function handles(wall) {
      const f=frame(wall),{ratio}=measure;
      const edge=screenPoint(f,f.w/2,0);
      const rotation={kind:'rotate',...screenPoint(f,f.w/2,-21/ratio),fromX:edge.x,fromY:edge.y,cursor:'grab'};
      if(!isWall(wall)||wall.doorSku)return [rotation];
      return [
        {kind:'start',...screenPoint(f,0,f.d/2)},
        {kind:'end',...screenPoint(f,f.w,f.d/2)},
        {kind:'thickness',...screenPoint(f,f.w/2,Math.max(11/ratio,f.d))},
        rotation
      ];
    }
    function archHandles(wall,arch){
      const f=frame(wall),[a,b,w,d]=archRect(wall,arch),side=arch.side;
      const horizontal=Math.abs(f.c)>Math.abs(f.s);
      const along=horizontal?'ew-resize':'ns-resize',across=horizontal?'ns-resize':'ew-resize';
      return [
        {kind:'arch-width-start',...screenPoint(f,a,b+d/2),cursor:along},
        {kind:'arch-width-end',...screenPoint(f,a+w,b+d/2),cursor:along},
        {kind:'arch-reach',...screenPoint(f,a+w/2,side===1?b+d:b),cursor:across}
      ];
    }
    function screenPoint(f,u,v){
      const {left,top,ratio}=measure,[x,y]=toPlan(f,u,v);
      return {x:left+x*ratio,y:top+y*ratio};
    }
    function localPointer(item,x,y){
      const {left,top,ratio}=measure;
      return toLocal(frame(item),(x-left)/ratio,(y-top)/ratio);
    }
    function pointer(event){
      const r=event.currentTarget.getBoundingClientRect();
      return [event.clientX-r.left,event.clientY-r.top];
    }
    function hit(wall,x,y,pad) {
      const [a,b]=dims(wall),[u,v]=localPointer(wall,x,y),extra=pad/measure.ratio;
      return u>=-extra&&u<=a+extra&&v>=-extra&&v<=b+extra;
    }
    function hitCanopy(wall,arch,x,y,outline=false){
      const [a,b,w,h]=archRect(wall,arch),{ratio}=measure,[u,v]=localPointer(wall,x,y);
      const px=(u-a)*ratio,py=(v-b)*ratio,right=w*ratio,bottom=h*ratio;
      if(!outline)return px>=0&&py>=0&&px<=right&&py<=bottom;
      return px>=-4&&py>=-4&&px<=right+4&&py<=bottom+4&&
        Math.min(Math.abs(px),Math.abs(py),Math.abs(px-right),Math.abs(py-bottom))<=4;
    }
    function planTarget(x,y){
      const current=selected();
      if(current){
        const arch=pickedArch?activeArch(current):null;
        const options=arch?archHandles(current,arch):handles(current);
        const handle=options.map(h=>({h,distance:Math.hypot(h.x-x,h.y-y)}))
          .filter(({h,distance})=>distance<=(h.kind==='thickness'?7:9))
          .sort((a,b)=>a.distance-b.distance)[0]?.h;
        if(handle)return {wall:current,arch,kind:handle.kind,cursor:handle.cursor};
      }
      const column=[...layout.columns].reverse().find(p=>hit(p,x,y,2));
      if(column)return {wall:column,kind:'move'};
      const walls=[...layout.walls].reverse();
      const wall=walls.find(w=>hit(w,x,y,6))||layout.columns.find(p=>hit(p,x,y,6));
      if(wall)return {wall,kind:'move'};
      const arches=allArches().reverse();
      const edge=arches.find(({wall,arch})=>hitCanopy(wall,arch,x,y,true));
      if(edge)return {...edge,kind:'arch-move'};
      const fixture=[...layout.fixtures].reverse().find(f=>hit(f,x,y,2));
      if(fixture)return {wall:fixture,kind:'move'};
      return {...arches.find(({wall,arch})=>hitCanopy(wall,arch,x,y)),kind:'arch-move'};
    }
    function zoomPlan(event){
      if(!measure)return;
      event.preventDefault();
      if(drag)return;
      const [x,y]=pointer(event),{left,top,ratio,midpointX,midpointY}=measure;
      const step=event.deltaMode===1?24:1;
      const zoom=clamp(planView.zoom*Math.exp(-event.deltaY*step*.0015),1,10);
      if(zoom===planView.zoom)return;
      if(zoom===1){resetPlanZoom();return;}
      const next=ratio*zoom/planView.zoom;
      planView={zoom,x:x-(x-left)*next/ratio-midpointX+layout.width*next/2,
        y:y-(y-top)*next/ratio-midpointY+layout.depth*next/2};
      draw();
    }
    function resetPlanZoom(){
      planView={zoom:1,x:0,y:0};
      draw();
    }
    function startDrag(event){
      if(!measure)return;
      if(event.button===1){
        event.preventDefault();
        const [x,y]=pointer(event);
        drag={kind:'pan',x,y,screenX:planView.x,screenY:planView.y};
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.style.cursor='grabbing';
        return;
      }
      if(event.button!==0)return;
      const [x,y]=pointer(event);
      const {wall,arch,kind,cursor}=planTarget(x,y);
      picked=wall?.id||null;
      pickedArch=arch?.id||null;
      refresh();
      if(!wall)return;
      event.currentTarget.focus({preventScroll:true});
      event.currentTarget.setPointerCapture(event.pointerId);
      drag={x,y,kind,wall,archId:pickedArch,original:clone(wall),before:clone(layout),record:false,
        attachment:kind==='move'&&isWall(wall)?attachedSide(wall):null};
      event.currentTarget.style.cursor=cursor||'grabbing';
      event.preventDefault();
    }
    function setArch(wall,arch){
      const candidate={...wall,arches:wall.arches.map(a=>a.id===arch.id?arch:a)};
      if(!inside(candidate)||archConflict(candidate))return false;
      wall.arches=candidate.arches;
      return true;
    }
    function resizeOrMoveArch(wall,original,kind,along,across){
      const initial=original.arches.find(a=>a.id===drag.archId),arch={...initial};
      if(kind==='arch-move'){
        const [min,max]=archOffsetRange(original,arch);
        if(min<=max)arch.offset=clamp(Math.round((initial.offset+along)/HOLE_PITCH)*HOLE_PITCH,min,max);
      }else if(kind==='arch-reach'){
        const max=maxArchReach(wall,arch);
        if(max>=ARCH_MIN_REACH)arch.reach=clamp(snap(initial.reach+across*arch.side),ARCH_MIN_REACH,max);
      }else{
        const fromStart=kind==='arch-width-start';
        const fixedEnd=initial.offset+initial.span;
        const available=fromStart?fixedEnd:wall.length-initial.offset;
        const max=Math.min(ARCH_MAX_SPAN,Math.floor(available/UNIT)*UNIT);
        arch.span=clamp(snap(initial.span+(fromStart?-along:along)),UNIT,max);
        if(fromStart)arch.offset=fixedEnd-arch.span;
      }
      error(setArch(wall,arch)?'':'拱形须在地台内，且彼此不能重叠。');
    }
    function rotateTo(item,angle,pivot){
      const result={...item,angle};
      setCenter(result,...pivot);
      if(isColumn(item))return clearColumnPlacement(result)?result:null;
      return inside(result)&&!archConflict(result)&&(!isWall(item)||clearsWallObstacles(result))?result:null;
    }
    function dragRotation(wall,original,x,y,dx,dy){
      const pivot=center(original),point=screenPoint({x:pivot[0],y:pivot[1],c:1,s:0},0,0);
      const start=Math.atan2(y-dy-point.y,x-dx-point.x),end=Math.atan2(y-point.y,x-point.x);
      const target=normalizeAngle(original.angle+(end-start)*180/Math.PI);
      const angleDistance=a=>Math.abs(((target-a+540)%360)-180);
      const angle=isWall(wall)||isColumn(wall)?WALL_ANGLES.reduce((a,b)=>angleDistance(b)<angleDistance(a)?b:a):normalizeAngle(Math.round(target*10)/10);
      const result=rotateTo(original,angle,pivot);
      if(result){Object.assign(wall,result);error('');}
      else error('以中心旋转后会超出地台或造成重叠。');
    }
    function dragWallSize(wall,original,kind,along,across){
      const f=frame(original),candidate=clone(original);
      if(kind==='thickness'){
        const desired=original.thickness+across;
        const sizes=original.thickness>62?CLOSED_WALL_DEPTHS:THICKNESS;
        candidate.thickness=sizes.reduce((a,b)=>Math.abs(b-desired)<Math.abs(a-desired)?b:a);
      }else{
        const delta=snap(along)*(kind==='start'?-1:1);
        candidate.length=clamp(original.length+delta,UNIT,Math.floor(maxWallLength(original)/UNIT)*UNIT);
        fitArchToWall(candidate);
      }
      const start=kind==='start'?original.length-candidate.length:0;
      setCenter(candidate,...toPlan(f,start+wallPlanLength(candidate)/2,candidate.thickness/2));
      if(!keepInside(candidate)||archConflict(candidate))return;
      const joined=snapWall(candidate);
      if(joined){
        Object.assign(wall,joined);
      }else if(kind==='thickness'){
        const obstacles=structuralItems().filter(item=>item!==wall).map(wallRect);
        if(clearWallPlacement(candidate,obstacles))Object.assign(wall,candidate);
      }else if(clearsWallObstacles(candidate)){
        Object.assign(wall,candidate);
      }
    }
    function moveWall(dx,dy,precise){
      const {original,wall,attachment}=drag;
      const position={...original,x:original.x+dx,y:original.y+dy};
      if(attachment){
        const aligned=alignToSide(position,attachment);
        if(aligned&&aligned.gap<=snapDistance()){
          const dock=!aligned.fullWidth&&layout.columns.length?snapWall(position,true):null;
          if(dock&&Math.hypot(dock.x-position.x,dock.y-position.y)<aligned.distance){
            Object.assign(wall,dock);
            drag.attachment=null;
            return;
          }
          const candidate=slideWall(position,attachment);
          if(candidate)Object.assign(wall,candidate);
          return;
        }
        drag.attachment=null;
        drag.detached=true;
      }
      const joined=snapWall(position);
      if(joined){
        Object.assign(wall,joined);
        drag.attachment=attachedSide(wall);
        if(drag.attachment)$('planDragHint').textContent='端面贴合 · 沿墙每步 62 mm · 向外拖动可脱离';
        return;
      }
      const round=precise||drag.detached?Math.round:snap;
      const candidate={...original,x:original.x+round(dx),y:original.y+round(dy)};
      if(keepInside(candidate)&&!archConflict(candidate)&&clearsWallObstacles(candidate))Object.assign(wall,candidate);
    }
    function moveDrag(event) {
      if(!measure)return;
      if(!drag){
        const {wall,kind,cursor}=planTarget(...pointer(event));
        event.currentTarget.style.cursor=cursor||(wall?kind.endsWith('move')?'grab':'pointer':'crosshair');
        return;
      }
      const [x,y]=pointer(event),{wall,original,kind}=drag;
      if(kind==='pan'){
        planView.x=drag.screenX+x-drag.x;planView.y=drag.screenY+y-drag.y;
        draw();return;
      }
      const dx=(x-drag.x)/measure.ratio,dy=(y-drag.y)/measure.ratio;
      if(!drag.record&&Math.hypot(x-drag.x,y-drag.y)>1){
         trail.push({layout:drag.before,picked,pickedArch});if(trail.length>40)trail.shift();
         drag.record=true;markChanged();
      }
      if(!drag.record)return;
      const f=frame(original),along=dx*f.c+dy*f.s,across=-dx*f.s+dy*f.c;
      if(kind.startsWith('arch-')){
        resizeOrMoveArch(wall,original,kind,along,across);
      }else if(kind==='rotate'){
        dragRotation(wall,original,x,y,x-drag.x,y-drag.y);
      }else if(kind==='move'){
        if(isWall(wall))moveWall(dx,dy,event.shiftKey);
        else{
          const candidate={...wall,x:original.x+Math.round(dx),y:original.y+Math.round(dy)};
          if(keepInside(candidate)){
            const placed=isColumn(wall)?columnPlacement(candidate):candidate;
            if(placed)Object.assign(wall,placed);
          }
        }
      }else{
        dragWallSize(wall,original,kind,along,across);
      }
      verifiedJoints=[];
      jointSource='';
      draw();
    }
    function endDrag(event){
      if(!drag)return;
      drag=null;
      event.currentTarget.style.cursor='';
      refresh();
    }
    function moveKeys(event){
      const wall=selected();
      if(!wall)return;
      const keys={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if(event.key==='Delete'){
        event.preventDefault();
        if(pickedArch)removeArch();
        else remove();
      }else if(event.key in keys){
        event.preventDefault();
        const [x,y]=keys[event.key];
        const step=event.shiftKey?1:isColumn(wall)?HOLE_PITCH:UNIT;
        if(pickedArch){
          const arch=activeArch(wall),f=frame(wall),[min,max]=archOffsetRange(wall,arch);
          const direction=f.c*x+f.s*y;
          if(min>max||Math.abs(direction)<1e-5)return;
          const offset=clamp((Math.round(arch.offset/HOLE_PITCH)+Math.sign(direction))*HOLE_PITCH,min,max);
          if(offset===arch.offset)return;
          const candidate={...wall,arches:wall.arches.map(a=>a.id===arch.id?{...a,offset}:a)};
          if(archConflict(candidate))return error('拱形彼此不能重叠。');
          remember();wall.arches=candidate.arches;
        }else{
          const attachment=isWall(wall)?attachedSide(wall):null;
          let candidate;
          if(attachment){
            const [a,b]=alignToSide(wall,attachment).tangent;
            const direction=a*x+b*y;
            if(Math.abs(direction)<1e-5)return;
            const distance=Math.sign(direction)*HOLE_PITCH;
            candidate=slideWall({...wall,x:wall.x+a*distance,y:wall.y+b*distance},attachment);
          }else{
            const position={...wall,x:wall.x+x*step,y:wall.y+y*step};
            if(!keepInside(position)||archConflict(position))return;
            candidate=position;
            if(isColumn(wall)){
              const snapped=snapColumn(position);
              candidate=snapped&&Math.hypot(snapped.x-wall.x,snapped.y-wall.y)>1e-5?
                snapped:(clearColumnPlacement(position)?position:null);
            }
            if(isWall(wall))candidate=snapWall(position)||(clearsWallObstacles(position)?position:null);
          }
          if(!candidate||Math.hypot(candidate.x-wall.x,candidate.y-wall.y)<1e-5)return;
          remember();Object.assign(wall,candidate);
        }
        refresh();
      }
    }
    function changeField(element) {
      if(element.id==='archHost'||element.id==='planObject'){
        picked=element.value||null;
        pickedArch=null;
        refresh();return;
      }
      const key={layoutW:'width',layoutD:'depth',layoutH:'height'}[element.id];
      if(key){
        const min=key==='height'?511:992;
        const max=key==='height'?6000:24000;
        const value=Number(element.value);
        if(!Number.isInteger(value)||value<min||value>max){
          element.value=layout[key];error('尺寸请填写 '+min+' 到 '+max+' mm 的整数。');return;
        }
        if(value!==layout[key]){
          if(key==='height'&&layout.walls.some(w=>value<DECK+(w.baseZ||0)+UNIT)){
            element.value=layout.height;
            return error('限高需要容纳抬高侧框，或先调整框底离地台面的高度。');
          }
          if(key==='height'&&layout.walls.some(w=>w.doorSku&&value<w.height+DECK)){
            element.value=layout.height;
            return error('请先更换或移除超过新限高的成品门。');
          }
          if(key==='height'&&layout.columns.some(p=>p.height&&value<p.height+DECK)){
            element.value=layout.height;
            return error('请先调整立柱的含封盖高度。');
          }
          if(key==='height'&&layout.fixtures.some(item=>(fixtureModel(item)?.height||0)+DECK>value)){
            element.value=layout.height;
            return error('请先更换或移除超过新限高的展具。');
          }
          remember();
          layout[key]=value;
          const oob=[...structuralItems(),...layout.fixtures].filter(w=>!inside(w));
          error(oob.length?'有 '+oob.length+' 个对象超出地台，请调整位置、角度或尺寸。':'');
          refresh();
        }
        return;
      }
      const wall=selected();
      if(!wall)return;
      if(element.id==='archObject'){
        pickedArch=element.value;refresh();return;
      }
      const arch=activeArch(wall),archField={archReach:'reach',archSpan:'span',archOffset:'offset',archSide:'side'}[element.id];
      if(archField&&arch){
        if(!element.value||!element.checkValidity()){
          element.value=arch[archField];return error('请填写 '+element.min+' 至 '+element.max+' mm 范围内的整数。');
        }
        const candidate=clone(wall);
        const value=Number(element.value);
        Object.assign(candidate.arches.find(a=>a.id===arch.id),{
          [archField]:archField==='offset'?Math.round(value/HOLE_PITCH)*HOLE_PITCH:value
        });
        fitArchToWall(candidate);
        if(!inside(candidate)||archConflict(candidate)){
          refresh();return error('拱形须在地台内，且彼此不能重叠。');
        }
        remember();wall.arches=candidate.arches;pickedArch=arch.id;error('');refresh();return;
      }
      if(isColumn(wall)){
        if(element.id==='columnAngle')return updateAngle(wall,Number(element.value));
        if(element.id==='columnName')return updateGeometry(wall,{...wall,name:element.value.trim()||'62 立柱'});
        if(element.id==='columnHeight'){
          const height=element.value===''?null:Number(element.value);
          if(height!==null&&(!Number.isInteger(height)||!element.checkValidity())){
            element.value=wall.height??'';
            return error('立柱含封盖高度应在 '+UNIT+' 至 '+(layout.height-DECK)+' mm 之间。');
          }
          return updateGeometry(wall,{...wall,height});
        }
        return;
      }
      if(!isWall(wall)){
        if(element.id==='fixtureAngle'){
          const angle=Number(element.value);
          if(!element.value||!Number.isFinite(angle)){
            element.value=wall.angle;return error('请输入有效的角度。');
          }
          return updateAngle(wall,normalizeAngle(angle));
        }
        const key={fixtureW:'width',fixtureD:'depth',fixtureName:'name'}[element.id];
        if(!key)return;
        if(key!=='name'&&(!element.value||!element.checkValidity())){
          element.value=wall[key];return error('展具尺寸应为地台范围内的正整数。');
        }
        const value=key==='name'?(element.value.trim()||fixtureModel(wall)?.name||modules[wall.kind].name):Number(element.value);
        return updateGeometry(wall,{...wall,[key]:value});
      }
      if(element.id==='wallAngle')return updateAngle(wall,Number(element.value));
      if(element.id==='wallCornerMode'){
        const candidate={...wall,cornerMode:element.value};
        if(candidate.cornerMode===wall.cornerMode)return;
        if(!inside(candidate)||!clearsWallObstacles(candidate)||archConflict(candidate)){
          refresh();return error('四角立柱需要在墙长两端各留 62 mm，请先调整墙体位置或尺寸。');
        }
        return updateGeometry(wall,candidate);
      }
      if(element.id==='wallBase'){
        const baseZ=Number(element.value);
        if(!element.value||!element.checkValidity()||!Number.isInteger(baseZ)||(baseZ&&wall.arches.length)){
          element.value=wall.baseZ||0;
          return error('请核对框底高度。带顶部拱形的主框从地台面起装。');
        }
        return updateGeometry(wall,{...wall,baseZ});
      }
      if(element.id==='wallHeight'){
        return updateGeometry(wall,{...wall,height:Number(element.value)||null});
      }
      const fields={wallLength:'length',wallThickness:'thickness',wallFinish:'finish',wallTitle:'name'};
      const field=fields[element.id];
      if(!field)return;
      const candidate=clone(wall);
      candidate[field]=(field==='length'||field==='thickness')?Number(element.value):element.value.trim();
      if(field==='thickness'&&candidate.thickness===COLUMN_SIZE)candidate.cornerMode='connectors';
      if(field==='name'&&!candidate.name)candidate.name='墙体';
      fitArchToWall(candidate);
      if(field==='thickness'){
        const obstacles=structuralItems().filter(item=>item!==wall).map(wallRect);
        if(!keepInside(candidate)||!clearWallPlacement(candidate,obstacles)){
          refresh();return error('改厚后会超出地台或与墙体、立柱重叠，请先调整位置。');
        }
      }
      updateGeometry(wall,candidate);
    }
    function updateAngle(item,angle){
      updateGeometry(item,rotateTo(item,angle,center(item)));
    }
    function updateFixtureModel(item,id){
      const model=fixtureModels.find(asset=>asset.id===id&&asset.kind===item.kind);
      if(id&&!model){refresh();return error('展具型号暂不可用，请重新选择。');}
      if(model&&model.height+DECK>layout.height){
        refresh();return error(model.name+'超过展台限高，请选择其他型号。');
      }
      const candidate={...item,modelId:id};
      const category=modules[item.kind].name;
      if(item.name===category||item.name===fixtureModel(item)?.name)candidate.name=model?.name||category;
      if(model){
        candidate.width=model.width;
        candidate.depth=model.depth;
        setCenter(candidate,...center(item));
      }
      updateGeometry(item,candidate);
    }
    function updateGeometry(item,candidate){
      if(!candidate||!keepInside(candidate)||archConflict(candidate)||(isWall(item)&&!clearsWallObstacles(candidate))||
        (isColumn(item)&&!clearColumnPlacement(candidate))){
        refresh();return error('修改后会超出地台或造成重叠，请先调整对象。');
      }
      remember();
      Object.assign(item,candidate);
      error('');
      refresh();
    }
    function freePlacement(item){
      const obstacles=structuralItems().map(wallRect);
      const fractions=[.5,.25,.75,.1,.9];
      const places=[item,...fractions.flatMap(y=>fractions.map(x=>({
        ...item,x:Math.round(layout.width*x),y:Math.round(layout.depth*y)
      })))];
      return places.find(place=>keepInside(place)&&clearWallPlacement(place,obstacles));
    }
    function wallOnColumn(wall,column){
      const [cx,cy]=center(column),obstacles=structuralItems().map(wallRect);
      const angles=[column.angle,...WALL_ANGLES.filter(a=>a!==column.angle&&Math.abs(a-column.angle)%90===0)];
      for(const angle of angles){
        const item={...wall,angle};
        for(const [ex,ey] of columnEnds(item)){
          const candidate={...item,x:item.x+cx-ex,y:item.y+cy-ey};
          if(clearWallPlacement(candidate,obstacles))return candidate;
        }
      }
      return null;
    }
    function addWall(index,doorHeight=0) {
      if(layout.walls.length>=28)return toast('已达到 28 道墙的演示上限');
      const [name,thickness,finish]=types[index];
      const length=Math.min(2*UNIT,Math.floor(layout.width/UNIT)*UNIT);
      const wall={id:'w'+nextId,name:name+' '+nextId,x:snap((layout.width-length)/2),y:snap(layout.depth/2),length,thickness,finish,angle:0,arches:[]};
      if(doorHeight){
        if(!DOOR_HEIGHTS.includes(doorHeight)||doorHeight+DECK>layout.height)
          return error('所选成品门超过展台限高，请选较低规格。');
        Object.assign(wall,{name:'成品门 '+nextId,kind:'door',doorSku:'FS62-992x'+doorHeight+'M',
          height:doorHeight,thickness:COLUMN_SIZE,finish:'bare'});
      }
      const target=selected();
      const placed=(isColumn(target)?wallOnColumn(wall,target):null)||freePlacement(wall);
      if(!placed)return error('这块地台没有可放下新墙体的位置。');
      remember();
      nextId++;
      layout.walls.push(placed);
      picked=wall.id;
      pickedArch=null;
      error('');refresh();
    }
    function addColumn(){
      if(layout.columns.length>=28)return toast('当前最多可放置 28 根立柱');
      const wall=selected(),atWall=isWall(wall);
      const column={id:'p'+nextColumn,name:'62 立柱 '+nextColumn,angle:atWall?wall.angle:0,
        x:Math.round((layout.width-COLUMN_SIZE)/2),y:Math.round((layout.depth-COLUMN_SIZE)/2)};
      const obstacles=structuralItems().map(wallRect);
      const attached=atWall?columnEnds(wall).map(([x,y])=>{
        const item={...column};
        setCenter(item,x,y);
        return item;
      }).find(item=>clearWallPlacement(item,obstacles)):null;
      const placed=attached||freePlacement(column);
      if(!placed)return error('这块地台没有可放下新立柱的位置。');
      remember();nextColumn++;
      layout.columns.push(placed);
      picked=placed.id;pickedArch=null;
      error('');refresh();
      revealSettings('columnHeight');
    }
    function addFixture(kind){
      if(layout.fixtures.length>=35)return toast('当前最多可放置 35 件展具');
      const spec=modules[kind],width=Math.min(spec.width,layout.width),depth=Math.min(spec.depth,layout.depth);
      remember();
      const item={id:'f'+nextFixture++,kind,name:spec.name,width,depth,angle:0,
        x:Math.round((layout.width-width)/2),y:Math.round((layout.depth-depth)/2)};
      layout.fixtures.push(item);picked=item.id;pickedArch=null;error('');refresh();revealSettings('fixtureModelTrigger');
    }
    function addArch(){
      const wall=layout.walls.find(w=>w.id===$('archHost').value);
      if(!wall||wall.baseZ||wall.doorSku)return;
      if(fittedHeight(wall)<2*UNIT)return error('门架需要至少 992 mm 的墙高，请调整限高或选用更高的墙。');
      if(allArches().length>=40)return error('当前最多可摆放 40 件顶部造型。');
      const arch=findArchSpace(wall);
      if(!arch)return error('这道墙上没有足够的空位，请调整已有拱形或选择另一道墙。');
      remember();wall.arches.push(arch);nextArch++;
      picked=wall.id;pickedArch=arch.id;error('');refresh();revealSettings('archReach');
    }
    function findArchSpace(wall){
      for(const span of [ARCH_MAX_SPAN,UNIT].filter(w=>w<=wall.length)){
        const last=wall.length-span, preferred=Math.abs(wall.angle)===90?last:Math.floor(last/2);
        const positions=new Set([preferred,0,last]);
        for(const a of wall.arches){
          positions.add(a.offset+a.span);positions.add(a.offset-span);
        }
        for(let offset=0;offset<=last;offset+=HOLE_PITCH)positions.add(offset);
        const offsets=[...positions].filter(o=>o>=0&&o<=last&&o%HOLE_PITCH===0).sort((a,b)=>Math.abs(a-preferred)-Math.abs(b-preferred));
        for(const offset of offsets){
          const candidates=[1,-1].map(side=>({id:'a'+nextArch,side,offset,span}));
          for(const arch of candidates)arch.reach=Math.min(5*UNIT,maxArchReach(wall,arch));
          for(const arch of candidates.sort((a,b)=>b.reach-a.reach)){
            for(;arch.reach>=ARCH_MIN_REACH;arch.reach-=UNIT){
              if(!archConflict({...wall,arches:[...wall.arches,arch]}))return arch;
            }
          }
        }
      }
      return null;
    }
    function removeArch(){
      const wall=selected();
      const arch=activeArch(wall);
      if(arch){
        remember();forgetFaceOptions([arch.id]);wall.arches=wall.arches.filter(a=>a.id!==arch.id);
        pickedArch=null;error('');refresh();
      }
    }
    function forgetFaceOptions(ids){
      const options=layout.surfaceOptions;
      if(!options)return;
      for(const key of Object.keys(options)){
        if(ids.some(id=>key.startsWith(id+'-')))delete options[key];
      }
      if(!Object.keys(options).length)delete layout.surfaceOptions;
    }
    function remove(){
      const item=selected();
      if(!item)return;
      remember();
      forgetFaceOptions([item.id,...(item.arches||[]).map(arch=>arch.id)]);
      layout.walls=layout.walls.filter(w=>w.id!==picked);
      layout.columns=layout.columns.filter(p=>p.id!==picked);
      layout.fixtures=layout.fixtures.filter(f=>f.id!==picked);
      picked=null;
      pickedArch=null;
      refresh();
    }
    function save(notify=true){
      try{
        localStorage.setItem(storage,JSON.stringify(snapshot()));
        if(notify)toast('平面草稿已保存');
      }catch{if(notify)toast('当前浏览器没有足够的空间保存图片和草稿');}
    }
    function snapshot(){
      const metadata=report?{imageCount:report.imageCount,method:report.method,mode:report.mode,model:report.model,scale:report.scale,note:report.note,checks:report.checks,geometryIssues:report.geometryIssues,overhead:report.overhead,reference:report.reference,photoReview:report.photoReview,wallSpans:report.wallSpans,topStructures:report.topStructures}:null;
      const index=artworkReference?images.findIndex(image=>image.url===artworkReference.url):-1;
      return {layout,images,report:metadata,preview:workbench.snapshot(),
        conceptRef:index>=0?index:artworkReference};
    }
    function restore(data=savedDraft()){
      if(!data)return;
      images=clone(data.images||[]);
      const reference=Number.isInteger(data.conceptRef)?images[data.conceptRef]:data.conceptRef;
      beginWorkspace(data.preview,reference?.url?.startsWith('data:image/jpeg;base64,')?reference:null);
      layout=clone(data.layout);
      report=data.report;
      loadSelection();
      if(data.preview?.images&&layout.artwork&&layout.walls.length)showArtwork();
      else openEditor();
      if(data.preview?.images)workbench.select(data.preview.model?'orbit':'visual');
    }

    async function render(selection=null) {
      if(renderBusy||!canRender())return;
      if([...structuralItems(),...layout.fixtures].some(item=>!inside(item)))return error('请调整超出地台的墙体、立柱、拱形或展具，再生成三维效果。');
      if(layout.walls.some(w=>w.arches.length&&fittedHeight(w)<2*UNIT))return error('门架需要至少 992 mm 墙高，请调整展台限高或移除顶部拱形。');
      if(layout.walls.some(archConflict))return error('拱形彼此不能重叠，请调整摆放位置。');
      const marker=++renderTicket,submittedRevision=revision;
      renderBusy=true;error('');
      const bodySnapshot=JSON.stringify({layout:{...layout,artwork:undefined},...(selection?{artwork:selection}:{})});
      workbench.setStatus(selection?'正在渲染 '+selection.name+'…':'正在生成三维布局…','running');
      if(workbench.view()!=='orbit')workbench.select('visual');
      updateRenderActions();
      try{
        const response=await fetch('/api/render',{method:'POST',headers:{'Content-Type':'application/json'},body:bodySnapshot});
        const data=await response.json();
        if(!response.ok)throw new Error(data.error||'渲染任务提交失败。');
        for(;;){
          await new Promise(done=>setTimeout(done,1200));
          if(marker!==renderTicket)return;
          const answer=await fetch('/api/render/'+encodeURIComponent(data.id),{cache:'no-store'});
          if(!answer.ok)throw new Error('渲染任务连接中断，请重试。');
          const status=await answer.json();
          if(status.state==='error')throw new Error(status.error||'渲染失败。');
          if(status.state==='done'){
            if(!['front','left','right'].every(key=>typeof status.images?.[key]==='string'))
              throw new Error('返回的效果图不完整，请重新渲染。');
            workbench.complete(status,selection,revision!==submittedRevision);
            save(false);
            break;
          }
        }
      }catch(e){
        if(marker===renderTicket){
          workbench.setStatus(e.message,'error');
        }
      }finally{
        if(marker===renderTicket){
          renderBusy=false;
          updateRenderActions();
        }
      }
    }
    function updateRenderActions(){
      if($('planRender'))$('planRender').disabled=!canRender()||renderBusy;
      artworkEditor.updateRenderButton();
    }

    document.addEventListener('change',event=>{
      if(event.target.id==='layoutFiles')addImages(event.target.files);
      else if($('layoutCanvas')&&event.target.closest('#layoutWorkspace'))changeField(event.target);
    });
    document.addEventListener('input',event=>{
      const key={planTheme:'theme',planDecor:'decor'}[event.target.id];
      if(key&&$('layoutCanvas')){
        layout.brief[key]=event.target.value;
        markChanged();
      }
    });
    document.addEventListener('keydown',event=>{
      const picker=event.target.closest('.fixture-picker[open]');
      if(event.key==='Escape'&&picker){
        event.preventDefault();
        picker.open=false;
        revealSettings('fixtureModelTrigger');
      }
    });
    modal.addEventListener('close',()=>{
      if(busy){
        requestId++;
        busy=false;
      }
    });
    document.addEventListener('click',event=>{
      const target=event.target.closest('[data-plan]');
      if(!target||target.disabled)return;
      const value=target.dataset.value;
      switch(target.dataset.plan){
        case 'artwork-home': artworkHome();break;
        case 'sample-art': sampleArtwork();break;
        case 'artwork': showArtwork(true);break;
        case 'workspace-view':
          if(value==='plan')openEditor();
          else if(value==='art')showArtwork(true);
          else workbench.select(value);
          break;
        case 'workspace-panel':
          if(value==='plan')openEditor();
          else if($('artPreview')&&workbench.view()!=='orbit')workbench.select(workbench.hasPreview()?'visual':'art');
          else showArtwork();
          break;
        case 'workspace-enlarge': workbench.enlarge();break;
        case 'reset-plan-zoom': resetPlanZoom();break;
        case 'front-from-top': {
          const turned=entranceRotation(layout,'top');
          if(!turned)break;
          remember();
          if(report?.overhead?.outline||report?.topStructures?.length){
            trail.at(-1).report=report;
            const overhead=report.overhead?.outline?
              {...report.overhead,outline:report.overhead.outline.map(p=>turned.point(...p))}:report.overhead;
            report={...report,overhead,topStructures:turnTopStructures(report.topStructures,turned.point)};
          }
          layout=turned.layout;
          error('');refresh();
          toast('已将上边设为主入口');
          break;
        }
        case 'blank': blank();break;
        case 'brief': {
          $('planTheme').focus({preventScroll:true});
          $('planTheme').closest('.plan-brief').scrollIntoView({block:'end'});
          break;
        }
        case 'upload': upload();break;
        case 'use-sample': useSample();break;
        case 'chat-config': configureChat();break;
        case 'clear-images': if(!busy){images=[];concept=null;updateUpload();error('');}break;
        case 'infer': infer();break;
        case 'restore': restore();break;
        case 'undo': {
          const item=trail.pop();
          if(item){
            layout={...item.layout,brief:layout.brief};picked=item.picked;pickedArch=item.pickedArch;
            if(item.report)report=item.report;
            markChanged();
            $('layoutW').value=layout.width;$('layoutD').value=layout.depth;$('layoutH').value=layout.height;
            error('');refresh();
          }
          break;
        }
        case 'add-wall': addWall(Number(value));break;
        case 'add-door': addWall(0,Number($('newDoorHeight').value));break;
        case 'add-column': addColumn();break;
        case 'add-fixture': addFixture(value);break;
        case 'fixture-model': {
          const item=selected();
          if(!item||isWall(item)||isColumn(item))break;
          if((item.modelId||'')!==value)updateFixtureModel(item,value);
          const picker=$('fixtureModel');
          if((item.modelId||'')===value){
            picker.open=false;
            revealSettings('fixtureModelTrigger');
          }else{
            [...picker.querySelectorAll('[data-plan="fixture-model"]')].find(option=>option.dataset.value===value)?.focus({preventScroll:true});
          }
          break;
        }
        case 'add-arch': addArch();break;
        case 'remove-arch': removeArch();break;
        case 'remove': remove();break;
        case 'save': save();break;
        case 'render':
          if(layout.walls.length&&workbench.hasArtwork()){
            if(observer)observer.disconnect();
            artworkEditor.show(false);
            artworkEditor.renderCurrent();
          }else render();
          break;
        case 'edit': modal.close();openEditor();break;
        case 'camera': workbench.setCamera(value);break;
        case 'reference-image': {
          const image=images[Number(value)];
          if(!image)break;
          const fromEditor=Boolean($('layoutCanvas'));
          dialog('layout-reference',image.name,'<div class="plan-result-image"><img src="'+esc(image.url)+'" alt="'+esc(image.name)+'"></div>'+
            '<div class="modal-actions">'+button(fromEditor?'edit':'upload',fromEditor?'返回编辑平面':'返回参考图列表')+'</div>',true);
          break;
        }
      }
    });
    return {upload,blank,restore,snapshot,openDemo,openArtworkSample,fromIdea,deactivate:()=>{
      renderTicket++;renderBusy=false;
      inspection.clear();
      if(observer)observer.disconnect();
      workbench.deactivate();
      showResume();
    }};
  }
  window.FSLayout = Object.freeze({install,prepareReference});
})();

