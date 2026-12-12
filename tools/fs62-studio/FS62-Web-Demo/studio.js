(() => {
  'use strict';
  const defaults={width:6,depth:3,height:2.5,wings:'both',outer:true,stations:6,carpet:'gray',style:'sound',brand:'SOUND LAB.',category:'audio',entry:'front'};
  const views={hero:'整体视角',front:'正面平视',left:'左前低机位',right:'右侧鸟瞰'};
  const styles={sound:['深海蓝','#203d60','#88b7c0'],warm:['暖陶色','#a65038','#e6c3a1'],mono:['石墨灰','#333e45','#bbc3bd']};
  const carpets={gray:'灰色短绒',charcoal:'炭灰短绒',sand:'沙色短绒'};
  const wings={both:'左右都有',left:'仅左侧',right:'仅右侧',none:'仅后墙'};
  const storageKey='fs62.studio.projects.v1';
  let c={...defaults},step=0,view='hero',mode='visual',result,activeProject=null,modalType='',draftBrief=null,sourceInfo=null;
  let server=false, job=null, toastTimer,drawTicket, serial=0;
  const renderCache=new Map();
  const $=id=>document.getElementById(id);
  const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const shapes={
    help:'<circle cx="12" cy="12" r="8.7"/><path d="M9.9 9.2a2.4 2.4 0 0 1 4.6.7c0 1.9-2.5 2-2.5 4m0 2v.1"/>',
    save:'<path d="M4 4h13l3 3v13H4z"/><path d="M8 4v6h8V4M8 20v-6h8v6"/>',
    cube:'<path d="m12 2.5 8.4 4.7v9.6L12 21.5l-8.4-4.7V7.2zM3.8 7.3l8.2 4.8 8.2-4.8M12 12v9"/>',
    plan:'<path d="M3.5 20V4h17v16h-6m-5 0h-6M4 10h5m6-6v7h5"/>',
    sliders:'<path d="M3 6h7m5 0h6M3 12h12m4 0h2M3 18h2m5 0h11"/><circle cx="12.5" cy="6" r="2"/><circle cx="17" cy="12" r="2"/><circle cx="7.5" cy="18" r="2"/>',
    message:'<path d="M4 4.5h16v12H9l-5 4z"/><path d="M8 9h8m-8 3.5h5"/>',
    expand:'<path d="M8 4H4v4m12-4h4v4m0 8v4h-4M4 16v4h4"/>',
    overview:'<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 9h17m-11 0v11"/>',
    arrowUpRight:'<path d="M6 18 18 6M8 6h10v10"/>',
    arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
    back:'<path d="M19 12H5m6-6-6 6 6 6"/>',
    floor:'<path d="m3 12 9-5.5 9 5.5-9 5.5zM3.5 15.2l8.5 5.1 8.5-5.1"/>',
    height:'<path d="M6 3h12M6 21h12M12 6v12m-3-9 3-3 3 3m-6 6 3 3 3-3"/>',
    frame:'<rect x="4.5" y="3" width="15" height="18" rx="1"/><path d="M7.5 6h9v12h-9z"/>',
    image:'<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="9" cy="9" r="1.4"/><path d="m5 18 5-5 3 2 4-5 4 5"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    download:'<path d="M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"/>',
    list:'<path d="M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1"/>',
    camera:'<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.5"/>',
    check:'<path d="m5 12 4.5 4.5L19 7"/>',folder:'<path d="M3 6h6l2 2h10v11H3z"/>',rotate:'<path d="M4 11a8 8 0 1 1 2 6m-3-5 1-5 4 3"/>'
  };
  const svg=(name)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(shapes[name]||'')+'</svg>';
  const icon=name=>'<i data-icon="'+name+'">'+svg(name)+'</i>';
  document.querySelectorAll('i[data-icon]').forEach(el=>el.innerHTML=svg(el.dataset.icon));
  function toast(msg){clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').classList.add('visible');toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),2900)}
  function renderKey(){return JSON.stringify([c.width,c.depth,c.wings,c.wings!=='none'&&c.outer,c.stations,c.brand,c.style,c.carpet,c.rearPanels??c.width-1])}
  const demoKey=renderKey();
  function photo(v){
    if(renderKey()===demoKey)return 'assets/'+v+'.webp';
    return renderCache.get(renderKey())?.[v]||null;
  }
  const pill=(key,k,label)=>'<button type="button" class="pill-option '+(c[key]===k?'selected':'')+'" data-act="field" data-key="'+key+'" data-value="'+esc(k)+'" aria-pressed="'+(c[key]===k)+'">'+esc(label)+'</button>';
  const field=(title,body,help='')=>'<div class="field"><div class="field-head"><span class="field-title">'+title+'</span>'+(help?'<small>'+help+'</small>':'')+'</div>'+body+'</div>';
  function selectField(key,label,options){
    const selected=String(c[key]??'auto');
    return '<div class="field"><div class="field-head"><label for="field-'+key+'">'+label+'</label></div><select class="selectbox" id="field-'+key+'" data-field="'+key+'">'+Object.entries(options).map(([v,s])=>'<option value="'+esc(v)+'" '+(selected===v?'selected':'')+'>'+esc(s)+'</option>').join('')+'</select></div>';
  }
  function footprint(w){
    const x=4+(6-w)*2.5,end=40-x;
    return '<svg viewBox="0 0 40 22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M'+x+' 18V4h'+(end-x)+'v14"/><path d="M'+(x+3)+' 17V7h'+(end-x-6)+'v10" opacity=".45"/><path d="M'+x+' 20H'+end+'" stroke-dasharray="2 2" opacity=".55"/></svg>';
  }
  function msgErrors(){return result.errors.map(s=>'<div class="warn" role="alert">'+esc(s)+'</div>').join('')}
  function actionLine(action,ic,title,sub){
    return '<button class="action-line" data-act="'+action+'">'+icon(ic)+'<span><strong>'+esc(title)+'</strong><small>'+esc(sub)+'</small></span>'+icon('arrow')+'</button>';
  }
  function drawForm(){
    const steps=['展位空间','陈列风格','方案交付'];
    $('steps').innerHTML=steps.map((s,i)=>(i?'<span class="step-line"></span>':'')+'<button class="step '+(step===i?'active':step>i?'done':'')+'" data-act="step" data-value="'+i+'" '+(step===i?'aria-current="step"':'')+'><i>'+(step>i?'✓':i+1)+'</i>'+s+'</button>').join('');
    let body='';
    if(step===0){
      const sizes=[6,5,4,3].map(w=>'<button class="size-option '+(c.width===w?'selected':'')+'" data-act="field" data-key="width" data-value="'+w+'" aria-pressed="'+(c.width===w)+'">'+footprint(w)+'<strong>'+w+' × '+c.depth+' m</strong><small>'+(w*c.depth)+' m²</small></button>').join('');
      body='<h3>你的展位有多大？</h3><p class="tip">面向主通道的一边是正面，选择与现场相符的尺寸。</p>'+
        field('展位尺寸','<div class="dimension-options">'+sizes+'</div>','正面宽 × 进深')+
        '<div class="two-fields">'+selectField('depth','展位进深',{'3':'3 米','4':'4 米'})+selectField('height','场馆限高',{'2.45':'2.45 米','2.5':'2.50 米','3':'3.00 米',...(![2.45,2.5,3].includes(c.height)?{[c.height]:c.height+' 米'}:{})})+'</div>'+
        field('侧墙怎么围？','<div class="option-row">'+Object.entries(wings).map(([k,n])=>pill('wings',k,n)).join('')+'</div>','从入口看向后墙')+
        (sourceInfo?.type==='reference'?selectField('rearPanels','后墙长度',{'auto':'按展位宽度选配',...Object.fromEntries(Array.from({length:c.width-2},(_,i)=>[i+2,((i+2)*.992).toFixed(3)+' m（'+(i+2)+' 片框）']))}):'')+msgErrors();
    }else if(step===1){
      body='<h3>你想怎样展示耳机？</h3><p class="tip">挑选画面和地毯，系统会按试听人数安排展示台。</p>'+
        '<div class="two-fields"><div class="field"><div class="field-head"><label for="brand">背墙品牌文字</label></div><input class="input" id="brand" data-field="brand" maxlength="32" value="'+esc(c.brand)+'" autocomplete="off"></div>'+selectField('stations','同时试听的人数',Object.fromEntries([1,2,3,4,5,6].filter(i=>c.width!==3||i<=3||i===c.stations).map(i=>[i,i+' 人'])))+'</div>'+
        field('展台配色','<div class="palette">'+Object.entries(styles).map(([k,[n,a,b]])=>'<button class="palette-option '+(c.style===k?'selected':'')+'" data-act="field" data-key="style" data-value="'+k+'" aria-pressed="'+(c.style===k)+'"><span class="colors"><s style="background:'+a+'"></s><s style="background:'+b+'"></s></span>'+n+'</button>').join('')+'</div>')+
        selectField('carpet','地毯颜色',carpets)+
        (c.wings==='none'?'<p class="tip" style="margin-top:13px">当前仅有后墙，可在上一步添加侧墙画面。</p>':'<div class="switch-line"><span id="outerLabel">过道一侧也印上画面</span><button class="switch" data-act="outer" role="switch" aria-labelledby="outerLabel" aria-checked="'+c.outer+'"></button></div>')+msgErrors();
    }else{
      const ok=renderKey()===demoKey||renderCache.has(renderKey());
      const busy=job?.key===renderKey()&&job?.active;
      body='<h3>检查并导出方案</h3><p class="tip">'+(result.errors.length?'先处理下面的尺寸冲突，即可导出。':'先核对效果和清单，再保存这个版本。')+'</p>'+msgErrors()+
        '<div class="action-list">'+actionLine('gallery','camera',ok?'查看与下载三张效果图':busy?'查看渲染进度':server?'生成三张 Blender 效果图':'查看与下载三张方案示意图',ok?'正面平视、左前低机位、右侧鸟瞰':busy?'可以继续浏览此页':server?'使用当前配置与带孔实体模型':'本地快捷预览，可在工作站入口生成精渲图')+
        actionLine('bom','list','核对与导出配装清单',result.rows.length+' 项物料，包含按规则计算的辅件')+'</div>';
      if(!ok&&!server)body+='<p class="tip" style="margin-top:10px">需要 Blender 实体效果图时，请用项目内的「启动设计工作台」打开。</p>';
    }
    $('formPanel').innerHTML=body;
    $('wizardFooter').innerHTML=(step?'<button class="secondary" data-act="previous">'+icon('back')+'上一步</button>':'')+
      (step===2?'<button class="primary" data-act="save">'+icon('save')+'保存此方案</button>':'<button class="primary" data-act="next" '+(result.errors.length?'disabled':'')+'>'+(step===0?'下一步 · 布置陈列':'下一步 · 确认交付')+icon('arrow')+'</button>');
  }
  function drawMetrics(){
    const metrics=[['floor','展位面积',result.area,'m²'],['height','搭建总高',(result.heightMm/1000).toFixed(3),'m'],['frame','模块直框',result.frameCount,'片'],['image','布画面',result.prints,'张']];
    $('metrics').innerHTML=metrics.map(([ic,label,n,u])=>'<div class="metric">'+icon(ic)+'<div><small>'+label+'</small><strong class="'+(ic==='height'&&result.errors.length?'invalid':'')+'">'+n+'</strong><em>'+u+'</em></div></div>').join('');
  }
  function drawPictures(){
    const visual=mode==='visual',source=visual&&photo(view),stageEl=$('stage'),canvas=$('renderCanvas'),img=$('renderImage');
    stageEl.className='stage '+(visual&&source?'photographic ':'')+(visual?view:'planning');
    img.hidden=!source; canvas.hidden=!!source;
    if(source){img.src=source;img.alt=c.brand+' 耳机展台 · '+views[view];stageEl.style.setProperty('--angle-image','url("'+source+'")')}
    else if(visual)window.FSPreview.render(canvas,c,view);else window.FSPreview.plan(canvas,c);
    const demo=renderKey()===demoKey;
    $('stageLabel').textContent=visual?(source?(demo?'样板效果图':'Blender 效果图'):'实时空间示意'):'平面布局';
    $('stageLabel').parentElement.classList.toggle('drawing',!source);
    $('stageTitle').textContent=c.brand||'耳机展台';
    $('stageDesc').textContent=visual?'耳机试听展台':'入口在图中下方';
    document.querySelectorAll('[data-act="mode"]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.value===mode));
    $('angles').innerHTML=Object.entries(views).map(([k,n])=>{
      const url=photo(k);
      return '<button class="angle '+(visual&&view===k?'sel':'')+'" data-act="view" data-value="'+k+'" aria-pressed="'+(visual&&view===k)+'"><span class="angle-thumb">'+(url?'<img alt="" src="'+esc(url)+'">':'<canvas data-thumb="'+k+'"></canvas>')+'</span><span>'+n+'</span></button>';
    }).join('');
    $('angles').querySelectorAll('canvas').forEach(el=>window.FSPreview.render(el,c,el.dataset.thumb));
  }
  function queueDraw(){cancelAnimationFrame(drawTicket);drawTicket=requestAnimationFrame(drawPictures)}
  function sync(){result=window.FSRules.calc(c);drawForm();drawMetrics();queueDraw();intake.showSource(sourceInfo)}
  function patch(changes){
    const next={...c,...changes};
    for(const key of ['width','depth','height','stations'])next[key]=Number(next[key]);
    if('rearPanels' in changes) next.rearPanels=changes.rearPanels==='auto'?null:Number(changes.rearPanels);
    if(next.rearPanels>=next.width) next.rearPanels=next.width-1;
    if(next.width===3&&next.stations>3&&'width' in changes&&!('stations' in changes)){
      next.stations=3;
      toast('已按 3 米正面调整为 3 个试听位，可在陈列设置中修改');
    }
    c=next; sync();
  }
  function goto(n){step=Math.max(0,Math.min(2,Number(n)));sync();if(matchMedia('(max-width:710px)').matches)document.querySelector('.wizard').scrollIntoView({block:'start',behavior:'smooth'})}
  function dialog(type,title,body,wide=false){
    const dlg=$('modal'),wasOpen=dlg.open;
    modalType=type;dlg.className=wide?'wide':'';
    $('modalBody').innerHTML='<div class="dialog-title"><h2 id="dialogTitle">'+esc(title)+'</h2><button class="icon-btn" data-act="close" aria-label="关闭">'+icon('close')+'</button></div>'+body;
    dlg.setAttribute('aria-labelledby','dialogTitle');if(!wasOpen)dlg.showModal();
  }
  function closeDialog(){if($('modal').open)$('modal').close()}
  function showHelp(){dialog('help','第一次设计展台？','<ol class="help-list"><li><strong>选一个设计起点。</strong> 有现成方案就上传参考图。想先找灵感时，可以填面积、写需求或加参考图，从三套 AI 概念里选择。</li><li><strong>调整到你满意。</strong> 选中概念后可转成 FS62 平面，核对入口、墙体尺寸、展具和墙面画面。</li><li><strong>保存并交付。</strong> 已保存的版本可从本浏览器的「我的方案」重新打开。</li></ol><div class="modal-actions"><button class="primary" data-act="close">开始设计 '+icon('arrow')+'</button></div>')}
  function showBom(){
    let group='';
    const rows=result.rows.map(row=>{let header='';if(group!==row.group){group=row.group;header='<tr class="group-row"><td colspan="4">'+esc(group)+'</td></tr>'}return header+'<tr><td>'+esc(row.name)+'</td><td>'+esc(row.sku||'—')+'</td><td>'+esc(row.qty)+' '+esc(row.unit)+'</td><td>'+esc(row.spec)+'</td></tr>'}).join('');
    dialog('bom','配装物料清单','<p class="tip">'+esc(c.brand)+' · '+c.width+' × '+c.depth+' m · '+result.rows.length+' 项物料 · 画面净面积 '+result.printArea.toFixed(2)+' m²</p>'+msgErrors()+'<div class="bom-wrap"><table><thead><tr><th>物料</th><th>料号</th><th>数量</th><th>规格与使用位置</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="modal-actions"><button class="primary" data-act="excel" '+(result.errors.length?'disabled':'')+'>'+icon('download')+'下载 Excel 清单</button></div>',true)
  }
  function readProjects(){try{const values=JSON.parse(localStorage.getItem(storageKey)||'[]');return Array.isArray(values)?values:[]}catch{return []}}
  function saveDialog(){
    const current=readProjects().find(p=>p.id===activeProject);
    const draft=layoutWorkbench.active()?layoutEditor.snapshot().layout:null;
    const fallback=draft?(draft.artwork?.brand||draft.brief?.theme||'展台')+' · '+draft.width/1000+' × '+draft.depth/1000+' m':
      (c.brand||'耳机')+' · '+c.width+' × '+c.depth+' m 展台';
    dialog('save','保存方案','<p class="tip">方案保存在此浏览器，可在「我的方案」中重新打开。</p><label class="name-label" for="projectName">方案名称</label><input class="input" id="projectName" maxlength="55" value="'+esc((current?.name||fallback).slice(0,55))+'"><div class="modal-actions"><button class="secondary" data-act="close">取消</button><button class="primary" data-act="confirmSave">'+icon('save')+(current?'保存新版本':'保存方案')+'</button></div>');
    $('projectName').focus();$('projectName').select();
  }
  function saveProject(){
    const name=$('projectName').value.trim();if(!name){$('projectName').focus();return toast('先给方案起一个名字')}
    const all=readProjects(),old=all.find(x=>x.id===activeProject),id=old?.id||('p'+Date.now()+'_'+Math.random().toString(36).slice(2,6));
    const version={time:new Date().toISOString(),...(layoutWorkbench.active()?
      {layoutDraft:layoutEditor.snapshot()}:{config:{...c},sourceInfo})};
    const item={id,name,last:new Date().toISOString(),versions:[...(old?.versions||[]),version]};
    try{localStorage.setItem(storageKey,JSON.stringify([item,...all.filter(x=>x.id!==id)]));activeProject=id;closeDialog();toast('已保存「'+name+'」第 '+item.versions.length+' 版')}catch{toast('浏览器无法保存，请检查可用空间或浏览器权限')}
  }
  function projects(){
    const all=readProjects();
    const list=all.map(p=>'<div class="project-row"><div><strong>'+esc(p.name)+'</strong><small>'+esc(new Date(p.last).toLocaleString('zh-CN',{hour12:false}))+'</small></div><select class="selectbox" style="width:auto;margin-left:auto" aria-label="选择历史版本" id="v-'+esc(p.id)+'">'+p.versions.map((v,i)=>'<option value="'+i+'" '+(i===p.versions.length-1?'selected':'')+'>第 '+(i+1)+' 版</option>').join('')+'</select><button class="light-btn" style="margin-left:0" data-act="load" data-value="'+esc(p.id)+'">打开</button></div>').join('');
    dialog('projects','我的方案',all.length?list+'<div class="modal-actions"><button class="secondary" data-act="new">从样板新建方案</button></div>':'<p class="modal-bodytext">这里会列出你在此浏览器保存的方案。可以先试改当前样板，再点「保存方案」。</p><div class="modal-actions"><button class="primary" data-act="close">继续设计</button></div>');
  }
  function showBrief(){
    draftBrief=null;
    dialog('brief','说说你的展台需求','<p class="modal-bodytext">可以说尺寸、试听人数、侧墙或颜色。识别出的设置会先给你确认。</p><textarea class="request-input" id="requestText" maxlength="480" placeholder="例如：5 × 3 米，4 人试听，左侧有墙，沙色地毯。"></textarea><div class="examples">'+['5 × 3 米，4 人试听，沙色地毯','取消侧墙外侧画面','限高 2.45 米'].map(s=>'<button data-act="phrase" data-value="'+esc(s)+'">'+s+'</button>').join('')+'</div><div id="briefResult" aria-live="polite"></div><div class="modal-actions"><button class="secondary" data-act="close">取消</button><button class="primary" id="briefButton" data-act="parse">识别设置 '+icon('arrow')+'</button></div>');$('requestText').focus();
  }
  function parseBrief(){
    const text=$('requestText').value.trim();if(!text){$('requestText').focus();return}
    draftBrief=window.FSBrief.parse(text,c);
    const {changes,matched,unhandled}=draftBrief;
    $('briefResult').innerHTML=(matched.length?'<div class="notice"><strong>已识别</strong><br>'+matched.map(esc).join(' · ')+'</div>':'')+(unhandled.length?'<div class="warn">需要手动确认：'+unhandled.map(esc).join('，')+'</div>':'')+(!matched.length&&!unhandled.length?'<div class="warn">可以试着说“4 人试听”或“沙色地毯”。</div>':'');
    if(Object.keys(changes).length){$('briefButton').dataset.act='applyBrief';$('briefButton').innerHTML='应用已识别设置 '+icon('check')}
  }
  function imageRows(){
    return ['front','left','right'].map(v=>{const src=photo(v);return '<div class="export-row"><span>'+(src?'<img src="'+esc(src)+'" alt="">':'<canvas data-gal="'+v+'"></canvas>')+views[v]+'</span><button class="light-btn" data-act="downloadView" data-value="'+v+'" '+(result.errors.length?'disabled':'')+'>'+icon('download')+'下载</button></div>'}).join('');
  }
  function gallery(){
    const ready=!!photo('front'),busy=job?.active&&job.key===renderKey(),failure=!busy&&job?.key===renderKey()?job.error:'';
    const note=result.errors.length?'当前方案存在尺寸冲突，请调整后再导出。':ready?'这三张图来自同一套 Blender 带孔实体场景。':busy?'后台正在用当前配置渲染，完成后此处会自动显示三张效果图。':'以下三张为当前配置的快速示意。'+(server?'可以启动 Blender 生成真实效果图。':'使用项目内「启动设计工作台」即可在本机生成 Blender 实体效果图。');
    dialog('gallery',ready?'三视角效果图':'三视角与渲染','<p class="tip">'+note+'</p>'+msgErrors()+(failure?'<div class="warn">'+esc(failure)+'</div>':'')+imageRows()+'<div class="modal-actions">'+(!ready&&server?'<button class="primary" data-act="renderJob" '+(job?.active||result.errors.length?'disabled':'')+'>'+icon('camera')+(busy?'渲染中…':'生成三张 Blender 效果图')+'</button>':'')+'<button class="secondary" data-act="close">返回工作台</button></div>');
    $('modalBody').querySelectorAll('[data-gal]').forEach(el=>window.FSPreview.render(el,c,el.dataset.gal));
  }
  function full(){
    const src=mode==='visual'&&photo(view);
    dialog('full',mode==='plan'?'展台平面布局':'展台空间预览','<div class="large-stage">'+(src?'<img src="'+esc(src)+'" alt="'+esc(views[view])+'">':'<canvas id="largeCanvas"></canvas>')+'</div><div class="gallery-nav">'+Object.entries({...views,plan:'平面布局'}).map(([k,n])=>'<button class="'+((mode==='plan'?k==='plan':k===view)?'selected':'')+'" data-act="fullView" data-value="'+k+'">'+n+'</button>').join('')+'</div>',true);
    const el=$('largeCanvas');if(el){if(mode==='visual')window.FSPreview.render(el,c,view);else window.FSPreview.plan(el,c)}
  }
  function filename(s){return (s||'耳机展台').replace(/[\\/:*?"<>|]/g,'_')}
  function deliver(url,name){const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove()}
  function downloadView(v){
    if(result.errors.length)return toast('请先解决尺寸冲突');
    const src=photo(v),prefix=filename(c.brand)+'_'+c.width+'x'+c.depth+'_'+views[v];
    if(src){return deliver(src,prefix+(src.includes('.webp')?'.webp':'.png'))}
    const el=document.createElement('canvas');el.style.cssText='position:fixed;left:-9999px;top:0;width:1200px;height:760px';document.body.append(el);
    window.FSPreview.render(el,c,v);el.toBlob(b=>{el.remove();if(!b)return toast('图片导出失败');const u=URL.createObjectURL(b);deliver(u,prefix+'_空间示意.png');setTimeout(()=>URL.revokeObjectURL(u),30000)},'image/png');
  }
  async function startRender(){
    if(!server||job?.active||result.errors.length)return;
    const key=renderKey(),config={...c},number=++serial;
    job={key,active:true,error:''};gallery();drawForm();
    try{
      const post=await fetch('/api/render',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)});
      const data=await post.json();if(!post.ok||!data.id)throw new Error(data.error||'未能启动 Blender，请检查本机工作站。');
      for(;;){
        await new Promise(done=>setTimeout(done,1400));if(number!==serial)return;
        const resp=await fetch('/api/render/'+encodeURIComponent(data.id),{cache:'no-store'});
        if(!resp.ok)throw new Error('未能读取渲染任务，请检查工作站后重试。');
        const state=await resp.json();
        if(state.state==='error')throw new Error(state.error||'后台未能完成渲染，请重试。');
        if(state.state==='done'){
          if(!['front','left','right'].every(v=>typeof state.images?.[v]==='string'))throw new Error('三张效果图不完整，请重试。');
          renderCache.set(key,state.images);job.active=false;if(key===renderKey()&&view==='hero'){view='front';mode='visual'}sync();
          if(modalType==='gallery'&&$('modal').open)gallery();toast('三张 Blender 效果图已完成');break;
        }
      }
    }catch(e){job.active=false;job.error=String(e.message);drawForm();if(modalType==='gallery'&&$('modal').open)gallery();else toast(job.error)}
  }

  const companyRoles=['Layout','Image'];
  function updateCompanyApply(){
    const apply=$('companyApply');
    if(!apply)return;
    const controls=companyRoles.map(role=>({key:$('company'+role+'Key'),model:$('company'+role+'Model')}));
    apply.disabled=!controls.some(({model})=>model.value)||controls.some(({key,model})=>
      (key.value.trim()||key.dataset.saved==='true')&&!model.value);
  }
  function companyOptions(config,{refreshed=false}={}){
    const roles=[
      ['Layout',config.layoutModels,config.model,config.targetLayoutModel,config.layoutHasKey],
      ['Image',config.imageModels,config.imageModel,config.targetImageModel,config.imageHasKey],
    ];
    for(const [role,models,active,preferred,hasKey] of roles){
      const model=$('company'+role+'Model'),key=$('company'+role+'Key');
      const current=model.value;
      const choices=models||[];
      model.replaceChildren(new Option(choices.length?'选择模型':'先刷新模型列表',''),
        ...choices.map(id=>new Option(id,id)));
      model.value=[current,active,preferred].find(id=>choices.includes(id))||(choices.length===1?choices[0]:'');
      model.disabled=!choices.length;
      key.dataset.saved=String(hasKey);
      key.placeholder=hasKey?'已配置，留空沿用':'输入公司 API 密钥';
    }
    $('companyDisconnect').hidden=!(config.layoutHasKey||config.imageHasKey);
    const running=[
      config.model?'当前识图 · '+config.model:'识图待启用',
      config.imageModel?'当前生图 · '+config.imageModel:'生图待启用',
    ].join('。')+'。';
    $('companyStatus').textContent=refreshed?'已读取令牌当前的模型列表。'+running:running;
    updateCompanyApply();
  }
  function showCompanyApi(){
    dialog('company-api','配置公司 AI 接口',
      '<p class="modal-bodytext">使用 <strong>cliapi.ai</strong> 网关。密钥只保留在本次本地服务中。</p>'+
      '<div class="company-role"><label class="intake-field" for="companyLayoutKey"><span>参考图推导密钥</span>'+
      '<input class="input" id="companyLayoutKey" type="password" autocomplete="off" spellcheck="false" maxlength="500"></label>'+
      '<label class="intake-field" for="companyLayoutModel"><span>识图模型（需支持图片输入）</span>'+
      '<select class="input" id="companyLayoutModel" disabled><option value="">先刷新模型列表</option></select></label></div>'+
      '<div class="company-role"><label class="intake-field" for="companyImageKey"><span>概念方案和墙面生图密钥</span>'+
      '<input class="input" id="companyImageKey" type="password" autocomplete="off" spellcheck="false" maxlength="500"></label>'+
      '<label class="intake-field" for="companyImageModel"><span>生图模型（需支持图片生成）</span>'+
      '<select class="input" id="companyImageModel" disabled><option value="">先刷新模型列表</option></select></label></div>'+
      '<p id="companyStatus" class="tip" role="status">正在检查配置…</p>'+
      '<div class="modal-actions"><button class="secondary" id="companyDisconnect" type="button" data-act="company-disconnect" hidden>断开公司 API</button>'+
      '<button class="secondary" type="button" data-act="company-refresh-models" id="companyRefresh" disabled>刷新模型</button>'+
      '<button class="primary" id="companyApply" type="button" data-act="company-configure" disabled>验证并启用</button></div>');
    const status=$('companyStatus');
    fetch('/api/company-api',{cache:'no-store'}).then(async response=>{
      if(!response.ok)throw new Error('工作台服务需要更新后重新启动。');
      const data=await response.json();
      if(!Array.isArray(data.imageModels))throw new Error('请重启工作台以载入模型选择。');
      if(status===$('companyStatus')){
        $('companyRefresh').disabled=false;
        companyOptions(data);
      }
    }).catch(error=>{status.textContent=error.message;});
  }
  async function companyAction(action){
    const status=$('companyStatus'),layoutKey=$('companyLayoutKey'),imageKey=$('companyImageKey');
    if(!status)return;
    const data={action};
    if(action!=='disconnect'){
      data.layoutKey=layoutKey.value.trim();
      data.imageKey=imageKey.value.trim();
    }
    if(action==='configure'){
      data.layoutModel=$('companyLayoutModel').value;
      data.imageModel=$('companyImageModel').value;
    }
    const dialogElement=status.closest('dialog');
    const controls=Array.from(dialogElement.querySelectorAll('[data-act^="company-"], .company-role input, .company-role select'));
    const previous=controls.map(control=>control.disabled);
    controls.forEach(control=>{control.disabled=true;});
    try{
      status.textContent={configure:'正在核对所选模型的访问权限…','refresh-models':'正在读取两个角色可用的模型…',
        disconnect:'正在断开…'}[action];
      const response=await fetch('/api/company-api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||'公司 API 配置失败。');
      controls.forEach((control,index)=>{control.disabled=previous[index];});
      if(status===$('companyStatus')){
        if(action!=='refresh-models'){layoutKey.value='';imageKey.value='';}
        if(action==='disconnect')companyRoles.forEach(role=>{$('company'+role+'Model').value='';});
        companyOptions(result,{refreshed:action==='refresh-models'});
      }
      if(action!=='refresh-models')document.dispatchEvent(new Event('fs62-api-changed'));
      if(action==='configure')toast('已启用所选公司模型。');
    }catch(error){
      controls.forEach((control,index)=>{control.disabled=previous[index];});
      status.textContent=error.message;
    }
  }
  $('modal').addEventListener('input',event=>{
    if(!['companyLayoutKey','companyImageKey'].includes(event.target.id))return;
    const select=$('company'+(event.target.id==='companyLayoutKey'?'Layout':'Image')+'Model');
    select.replaceChildren(new Option('先刷新模型列表',''));
    select.disabled=true;
    updateCompanyApply();
  });
  $('modal').addEventListener('change',event=>{
    if(['companyLayoutModel','companyImageModel'].includes(event.target.id))updateCompanyApply();
  });
  document.addEventListener('click',ev=>{
    const btn=ev.target.closest('[data-act]');if(!btn||btn.disabled)return;
    const {act,value,key}=btn.dataset;
    switch(act){
      case 'company-api':showCompanyApi();break;
      case 'company-refresh-models':case 'company-configure':case 'company-disconnect':companyAction(act.slice(8));break;
      case 'design':closeDialog();window.scrollTo({top:0,behavior:'smooth'});break;
      case 'help':showHelp();break;case 'save':saveDialog();break;case 'close':closeDialog();break;case 'projects':projects();break;
      case 'confirmSave':saveProject();break;
      case 'new':openConfiguration(defaults,null);toast('已从标准样板新建');break;
      case 'load':{
        const p=readProjects().find(it=>it.id===value),ver=Number($('v-'+value)?.value),saved=p?.versions[ver];
        if(saved){
          if(saved.layoutDraft){layoutEditor.restore(saved.layoutDraft);activeProject=p.id;}
          else openConfiguration(saved.config,saved.sourceInfo,p.id);
          toast('已打开第 '+(ver+1)+' 版');
        }
        break;
      }
      case 'mode':mode=value;queueDraw();break;case 'view':mode='visual';view=value;queueDraw();break;
      case 'fullscreen':full();break;case 'fullView':mode=value==='plan'?'plan':'visual';if(value!=='plan')view=value;full();queueDraw();break;
      case 'field':patch({[key]:value});break;case 'outer':patch({outer:!c.outer});break;case 'step':goto(value);break;case 'previous':goto(step-1);break;case 'next':if(!result.errors.length)goto(step+1);break;
      case 'bom':showBom();break;case 'excel':if(!result.errors.length)window.FSRules.exportXlsx(c,result,filename(c.brand)+'_'+c.width+'x'+c.depth+'_物料清单');break;
      case 'request':showBrief();break;case 'phrase':$('requestText').value=value;$('briefButton').dataset.act='parse';parseBrief();break;case 'parse':parseBrief();break;
      case 'applyBrief':if(draftBrief){patch(draftBrief.changes);closeDialog();toast('已更新设计设置')}break;
      case 'gallery':gallery();break;case 'renderJob':startRender();break;case 'downloadView':downloadView(value);break;
    }
  });
  document.addEventListener('change',ev=>{const k=ev.target.dataset.field;if(k&&k!=='brand')patch({[k]:ev.target.value})});
  document.addEventListener('input',ev=>{
    if(ev.target.id==='brand'){c={...c,brand:ev.target.value};result=window.FSRules.calc(c);queueDraw()}
    if(ev.target.id==='requestText'){draftBrief=null;$('briefResult').innerHTML='';$('briefButton').dataset.act='parse';$('briefButton').innerHTML='识别设置 '+icon('arrow')}
  });
  $('modal').addEventListener('click',ev=>{if(ev.target!==$('modal'))return;const b=$('modal').getBoundingClientRect();if(ev.clientX<b.left||ev.clientX>b.right||ev.clientY<b.top||ev.clientY>b.bottom)closeDialog()});
  $('modal').addEventListener('close',()=>{modalType=''});
  document.addEventListener('keydown',ev=>{if(ev.target.id==='projectName'&&ev.key==='Enter'){ev.preventDefault();saveProject()}});
  function openConfiguration(config,details,projectId=null){
    if(layoutWorkbench.active())layoutEditor.deactivate();
    c={...defaults,...config};
    sourceInfo=details||null;
    activeProject=projectId;
    view='hero';
    mode='visual';
    closeDialog();
    goto(0);
  }
  const layoutWorkbench=window.FSLayoutWorkbench.install({esc,dialog,close:closeDialog});
  const layoutEditor=window.FSLayout.install({dialog,esc,icon,toast,workbench:layoutWorkbench,onStart:()=>{activeProject=null;}});
  const intake=window.FSIntake.install({dialog,esc,icon,toast,getConfig:()=>c,layoutEditor});
  async function importPlatformConcept(ticket,apiBase){
    try{
      const response=await fetch('/api/platform-handoff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ticket,apiBase})});
      const handoff=await response.json();
      if(!response.ok)throw new Error(handoff.error||'无法读取所选概念图。');
      const bytes=Uint8Array.from(atob(handoff.image),char=>char.charCodeAt(0));
      const file=new File([bytes],'FS62-概念方案.png',{type:handoff.mimeType});
      const image=await window.FSLayout.prepareReference(file);
      const dimensions={width:Math.round(handoff.width*1000),depth:Math.round(handoff.depth*1000),height:Math.round(handoff.height*1000)};
      layoutEditor.fromIdea(image,{id:'platform',index:0},dimensions);
      history.replaceState(null,'',location.pathname);
    }catch(problem){
      history.replaceState(null,'',location.pathname);
      toast(problem.message||'无法读取所选概念图。');
    }
  }
  new ResizeObserver(queueDraw).observe($('stage'));
  sync();
  const query=new URLSearchParams(location.search);
  const reference=query.get('reference');
  const handoff=new URLSearchParams(location.hash.slice(1));
  if(handoff.has('ticket'))void importPlatformConcept(handoff.get('ticket'),handoff.get('apiBase')||'');
  if(query.get('api')==='setup')showCompanyApi();
  else if(query.get('artwork')==='chatgpt')layoutEditor.openArtworkSample();
  else if(['getein','cetaphil','cetaphil-037','derucci','pharmacy'].includes(reference))layoutEditor.openDemo(reference,{fresh:query.get('fresh')==='1'});
  if(['http:','https:'].includes(location.protocol))fetch('/api/status',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(s=>{server=Boolean(s)&&(s.available!==false&&s.blender!==false);if(step===2)drawForm()}).catch(()=>{});
})();

