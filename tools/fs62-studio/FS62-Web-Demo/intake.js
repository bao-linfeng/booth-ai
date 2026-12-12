(() => {
  'use strict';

  const layoutNames = {none:'只设后墙', left:'后墙和左侧墙', right:'后墙和右侧墙', both:'后墙和两侧墙', irregular:'弧形、斜墙或其他形状'};

  function install({dialog,esc,icon,toast,getConfig,layoutEditor}){
    const $ = id => document.getElementById(id);
    const source = $('intakeSource');
    let draft={area:'18',description:'',width:'',depth:'',height:'',reference:null};
    let batches=[],current=0,mode='sample',generation=null,choosing=false,reading=false;

    function measurement(id,label,value,min,max,placeholder){
      return '<label class="intake-field" for="'+id+'"><span>'+label+'</span><input class="input" id="'+id+
        '" type="number" min="'+min+'" max="'+max+'" step="any" value="'+esc(value)+'" placeholder="'+esc(placeholder)+'"></label>';
    }
    const primary = (act,text) => '<button class="primary" type="button" data-act="'+act+'">'+text+icon('arrow')+'</button>';
    const secondary = (act,text) => '<button class="secondary" type="button" data-act="'+act+'">'+text+'</button>';
    const actions = (...buttons) => '<div class="modal-actions">'+buttons.join('')+'</div>';
    function error(message){
      if($('intakeError'))$('intakeError').textContent=message;
    }
    function keepForm(){
      if(!$('ideaArea'))return;
      for(const key of ['area','description','width','depth','height']){
        draft[key]=$('idea'+key[0].toUpperCase()+key.slice(1)).value.trim();
      }
    }
    function updateMode(){
      if(!$('ideaMode'))return;
      $('ideaMode').textContent=mode==='company'?'公司生图已启用。每轮生成三套，所选参考图会提交给公司网关。':
        mode==='runway'?'即时生成已启用。上传的参考图会提交给 Runway。':
          '当前可浏览两轮样图。启用公司生图后可按你的需求即时生成。';
      $('ideaSubmit').textContent=mode==='sample'?'查看三套样例':'生成三套方案';
    }
    function updateReference(){
      if(!$('ideaReferencePreview'))return;
      const photo=draft.reference;
      $('ideaReferencePreview').hidden=!photo;
      if(photo){
        $('ideaReferencePreview').querySelector('img').src=photo.url;
        $('ideaReferencePreview').querySelector('span').textContent=photo.name;
      }
    }

    function ideaForm(){
      if(generation){showProgress();return;}
      dialog('intake-ideas','用 AI 找展台方案',
        '<p class="modal-bodytext">填展台面积，再写需求或上传一张参考图。每轮可对比三套展馆展台效果。</p>'+
        '<div class="intake-fields">'+measurement('ideaArea','展台面积（m²）',draft.area,1,576,'例如 18')+
        measurement('ideaHeight','限高（m，可选）',draft.height,.511,6,'默认 2.5')+'</div>'+
        '<label class="intake-field idea-brief" for="ideaDescription"><span>你想要什么样的展台？</span>'+
        '<textarea class="input" id="ideaDescription" maxlength="300" rows="4" placeholder="例如 耳机新品发布，喜欢深海蓝，想要两张试听台和一个小接待区。">'+
        esc(draft.description)+'</textarea></label>'+
        '<label class="intake-field idea-brief" for="ideaReference"><span>参考图（可选，1 张）</span>'+
        '<input id="ideaReference" type="file" accept="image/jpeg,image/png,image/webp"><small>只有参考图也能开始。</small></label>'+
        '<div id="ideaReferencePreview" class="idea-reference-preview" hidden><img alt=""><span></span>'+
        '<button class="text-btn" type="button" data-act="idea-remove-reference">移除</button></div>'+
        '<details class="plan-setup"><summary>填写已知长宽（可选）</summary><div class="intake-fields">'+
        measurement('ideaWidth','正面宽（m）',draft.width,.992,24,'例如 6')+
        measurement('ideaDepth','进深（m）',draft.depth,.992,24,'例如 3')+'</div></details>'+
        '<details class="plan-setup" id="ideaRunwaySetup"><summary>Runway 工作站配置</summary>'+
        '<div class="plan-credentials"><input class="input" id="ideaKey" type="password" autocomplete="off" aria-label="Runway API 密钥" placeholder="Runway Developer API 密钥">'+
        secondary('idea-config','启用即时生成')+'</div></details>'+
        '<p class="idea-mode" id="ideaMode"></p><div id="intakeError" class="plan-error" role="status"></div>'+
        actions(secondary('company-api','配置公司 API'),batches.length?secondary('idea-results','返回本轮方案'):'',
          primary('make-ideas','<span id="ideaSubmit">生成三套方案</span>')));
      updateMode();updateReference();
      const form=$('ideaArea');
      fetch('/api/status',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(status=>{
        if($('ideaArea')===form&&status){mode=status.ideasMode||'sample';updateMode();}
      }).catch(()=>{});
    }

    async function saveRunway(button){
      const field=$('ideaKey');
      if(!field.value.trim()){field.focus();return;}
      button.disabled=true;
      try{
        const response=await fetch('/api/runway-config',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({apiKey:field.value.trim()})});
        field.value='';
        const result=await response.json();
        if(!response.ok)throw new Error(result.error);
        mode=result.ideasMode;
        if($('ideaKey')===field){field.closest('details').open=false;error('');updateMode();}
      }catch(problem){field.value='';if($('ideaKey')===field)error(problem.message);}
      finally{button.disabled=false;}
    }
    function showProgress(){
      dialog('idea-progress','正在准备三套展台方案',
        '<div class="idea-progress" id="ideaPending" role="status"><span class="idea-spinner" aria-hidden="true"></span>'+
        '<p>'+(mode==='company'?'公司生图服务正在生成本轮效果图。':
          mode==='runway'?'Runway 正在生成本轮效果图。':'正在加载本轮样图。')+'</p></div>');
    }
    async function makeIdeas(fresh){
      if(generation||reading)return;
      if(fresh)keepForm();
      if(!draft.area||!Number.isFinite(Number(draft.area))||Number(draft.area)<1||Number(draft.area)>576)return error('请输入 1 至 576 m² 的展台面积。');
      if(!draft.description&&!draft.reference)return error('请写一段需求，或选择一张参考图。');
      const round=fresh?0:batches.length;
      const payload={area:Number(draft.area),description:draft.description,reference:draft.reference?.url||'',round};
      for(const field of ['width','depth','height'])if(draft[field])payload[field]=Number(draft[field]);
      generation={round};
      showProgress();
      try{
        let response=await fetch('/api/ideas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        let batch=await response.json();
        if(!response.ok)throw new Error(batch.error||'无法生成概念图。');
        while(batch.state==='running'){
          await new Promise(done=>setTimeout(done,2000));
          response=await fetch('/api/ideas/'+encodeURIComponent(batch.id),{cache:'no-store'});
          batch=await response.json();
          if(!response.ok)throw new Error(batch.error||'生成任务已中断。');
        }
        if(batch.state!=='done'||batch.cards?.length!==3)throw new Error(batch.error||'本轮没有返回三张完整的效果图。');
        if(fresh)batches=[];
        batches.push(batch);
        current=batches.length-1;
        mode=batch.mode;
        if($('modal').open&&$('ideaPending'))showResults();
      }catch(problem){
        if($('modal').open&&$('ideaPending')){
          generation=null;
          if(fresh)ideaForm();else showResults();
          error(problem.message);
        }else toast(problem.message);
      }finally{generation=null;}
    }
    function showResults(){
      const batch=batches[current];
      if(!batch){ideaForm();return;}
      const {width,depth,height}=batch.footprint;
      const adjusted=batch.estimated?' · 长宽按面积估算':'';
      const sourceText=batch.mode==='sample'?'Runway 样图以 18 m² 音频展台为题。你填写的尺寸和需求会带入转化。':'选中后会带入参考图和尺寸，再生成可编辑的 FS62 平面。';
      const cards=batch.cards.map((card,index)=>
        '<article class="idea-card"><button class="idea-image" type="button" data-act="idea-zoom" data-value="'+index+'" aria-label="放大'+esc(card.title)+'">'+
        '<img src="'+esc(card.image)+'" alt="'+esc(card.title)+'"></button><div class="idea-body">'+
        '<h3>'+esc(card.title)+'</h3><p>'+esc(card.description)+'</p>'+
        '<button type="button" class="primary" data-act="apply-idea" data-value="'+index+'">选这套去转化 '+icon('arrow')+'</button></div></article>').join('');
      const choices=current<batches.length-1?secondary('idea-next','下一轮'):
        mode==='sample'&&batches.length>=2?secondary('company-api','启用即时生成'):
          secondary('redraw-ideas',mode==='sample'?'再看一轮样例':'再生成三套');
      dialog('intake-compare','选择展台概念方案',
        '<div class="idea-results-meta"><strong>第 '+(current+1)+' 轮</strong><span>'+esc(batch.area)+' m² · '+width/1000+' × '+depth/1000+' m · 限高 '+height/1000+' m'+adjusted+
        '</span></div><p class="modal-bodytext">'+sourceText+'</p>'+
        '<div class="idea-grid" id="ideaResults">'+cards+'</div><div id="intakeError" class="plan-error" role="status"></div>'+
        actions(secondary('intake-ideas','修改需求'),current>0?secondary('idea-prev','上一轮'):'',choices),true);
    }
    function enlarge(index){
      const card=batches[current]?.cards[index];
      if(!card)return;
      dialog('idea-image',card.title,'<div class="idea-enlarged" id="ideaResults"><img src="'+esc(card.image)+'" alt="'+esc(card.title)+'"></div>'+
        '<div id="intakeError" class="plan-error" role="status"></div>'+
        actions(secondary('idea-results','返回本轮方案'),'<button class="primary" type="button" data-act="apply-idea" data-value="'+index+'">选这套去转化 '+icon('arrow')+'</button>'),true);
    }
    async function selectIdea(index,button){
      const batch=batches[current],card=batch?.cards[index],view=$('ideaResults');
      if(!card||choosing)return;
      choosing=true;button.disabled=true;
      try{
        const response=await fetch(card.image);
        if(!response.ok)throw new Error();
        const blob=await response.blob();
        const file=new File([blob],card.title,{type:blob.type});
        const image=await window.FSLayout.prepareReference(file);
        if($('modal').open&&$('ideaResults')===view)layoutEditor.fromIdea(image,{id:batch.id,index},batch.footprint);
      }catch{if($('ideaResults')===view)error('概念图暂时无法转入，请重试。');}
      finally{choosing=false;button.disabled=false;}
    }

    function differenceRows(detail,config){
      const math = window.FSRules.calc(config);
      const rows = [
        ['占地',detail.width+' × '+detail.depth+' m',config.width+' × '+config.depth+' m',
          Number(detail.width)!==config.width || Number(detail.depth)!==config.depth],
        ['墙体围合',layoutNames[detail.layout],layoutNames[config.wings], detail.layout!==config.wings],
        ['后墙框总宽',detail.rear?Number(detail.rear)+' m':'未填写', (math.rearCount * .992).toFixed(3)+' m',
          !!detail.rear && Math.abs(Number(detail.rear)-math.rearCount * .992)>.0005],
        ['每面侧墙框长',detail.wing?Number(detail.wing)+' m':'未填写', math.wingCount?'0.992 m':'当前无侧墙',
          !!detail.wing && (!math.wingCount || Math.abs(Number(detail.wing)-.992)>.0005)],
        ['限高 / 搭建总高',(detail.height||'2.50')+' m',(math.heightMm/1000).toFixed(3)+' m',math.errors.length>0]
      ];
      return rows.map(([item,original,target,changed])=>'<tr class="'+(changed?'ref-changed':'')+'"><th scope="row">'+item+
        '</th><td>'+esc(original)+'</td><td>'+esc(target)+'</td></tr>').join('');
    }
    function compareReference(detail,config){
      const photo = detail.preview?'<img src="'+esc(detail.preview)+'" alt="客户原方案参考图">':'<div class="empty-ref">'+icon('image')+'<span>尚未添加参考图</span></div>';
      const irregular = detail.layout==='irregular'?'<p class="warn">弧形、斜墙和其他异形需要人工核对。当前平面可作为后续适配的起点。</p>':'';
      const math = window.FSRules.calc(config);
      dialog('intake-ref-review','原方案与当前 FS62 方案',
        '<div class="ref-compare"><figure><figcaption>客户原方案</figcaption><div>'+photo+'</div></figure>'+
          '<figure><figcaption>FS62 平面布局</figcaption><div><canvas id="refPlan" aria-label="FS62 适配后的平面布局"></canvas></div></figure></div>'+
          '<table class="ref-table"><thead><tr><th>比对项</th><th>原案或场馆条件</th><th>FS62 当前配置</th></tr></thead><tbody>'+differenceRows(detail,config)+'</tbody></table>'+
          irregular+(math.errors.length?'<p class="warn">'+esc(math.errors[0])+'</p>':'')+
          (detail.notes?'<p class="hint ref-note">待核对的细节　'+esc(detail.notes)+'</p>':'')+
          '<p class="hint ref-note">尺寸来自你填写的原案数据。画面、展具和特殊形状可带着参考图继续核对。</p>'+
          actions(primary('close','返回设计')),true);
      requestAnimationFrame(()=>{ const canvas=$('refPlan');if(canvas)window.FSPreview.plan(canvas,config); });
    }

    let currentSource = null;
    function showSource(info){
      currentSource = info;
      source.hidden=!info;
      if(!info){source.replaceChildren();return;}
      const ref = info.type==='reference';
      const title = ref?'从原方案适配':'从多案比选开始';
      const summary = ref?(info.details.file||'参考尺寸已保留'):(info.theme+' · '+info.label);
      source.innerHTML='<div class="source-bar">'+icon(ref?'image':'plan')+
        '<span><strong>'+title+'</strong><span>'+esc(summary)+'</span></span>'+
        '<button class="text-btn" data-act="'+(ref?'review-reference':'review-ideas')+'">'+
        (ref?'对照原方案':'重新生成三套')+icon('arrowUpRight')+'</button></div>';
    }

    document.addEventListener('change',async event=>{
      const input=event.target;
      if(input.id!=='ideaReference'||!input.files.length)return;
      reading=true;
      const submit=$('ideaSubmit').closest('button');
      submit.disabled=true;
      try{
        const photo=await window.FSLayout.prepareReference(input.files[0]);
        if($('ideaReference')!==input)return;
        draft.reference=photo;updateReference();error('');
      }catch{if($('ideaReference')===input)error('请选择 30 MB 以内的可读取 JPG、PNG 或 WebP 图片。');}
      finally{reading=false;submit.disabled=false;input.value='';}
    });
    document.addEventListener('click',ev=>{
      const button = ev.target.closest('[data-act]');
      if (!button || button.disabled) return;
      const {act,value} = button.dataset;
      switch(act){
        case 'intake-ideas': ideaForm();break;
        case 'idea-remove-reference': draft.reference=null;updateReference();break;
        case 'idea-config': saveRunway(button);break;
        case 'idea-enable':
          ideaForm();
          if($('ideaRunwaySetup')){$('ideaRunwaySetup').open=true;$('ideaKey').focus();}
          break;
        case 'make-ideas': makeIdeas(true);break;
        case 'redraw-ideas': makeIdeas(false);break;
        case 'idea-results': showResults();break;
        case 'idea-prev': if(current>0){current--;showResults();}break;
        case 'idea-next': if(current+1<batches.length){current++;showResults();}break;
        case 'idea-zoom': enlarge(Number(value));break;
        case 'apply-idea': selectIdea(Number(value),button);break;
        case 'intake-ref': layoutEditor.upload();break;
        case 'intake-blank': layoutEditor.blank();break;
        case 'review-reference': {
          if(currentSource?.type==='reference') compareReference(currentSource.details,getConfig());
          break;
        }
        case 'review-ideas':
          if(currentSource?.type==='ideas'){
            draft={...draft,description:currentSource.theme,area:currentSource.area||String(getConfig().width*getConfig().depth),height:currentSource.height||''};
            ideaForm();
          }
          break;
      }
    });
    return {showSource};
  }

  window.FSIntake = Object.freeze({install});
})();


