(() => {
  'use strict';
  function install({esc,icon,layout,conceptReference,workbench,render,markChanged,renderBusy}){
    const $=id=>document.getElementById(id);
    let draft,version='coast',surfaceKey='',result=null;
    let loading=false,changed=false,generation=0,previewTimer,pendingFace='';
    let source='official',artworkMode='',samplePrompt='',backgroundRequest=null,referenceSupported=false;
    const canUseReference=()=>referenceSupported&&(artworkMode==='openai'||artworkMode==='company');
    const selectedReference=()=>canUseReference()&&draft.useConceptReference!==false?conceptReference():null;
    const chosen=()=>result?.variants.find(v=>v.id===version);
    const surface=()=>result?.surfaces.find(s=>s.key===surfaceKey);
    const overrideKey=()=>version+':'+surface().edit;

    document.addEventListener('fs62-api-changed',()=>{if($('artPreview'))refreshProvider();});

    function button(action,text,css='secondary',extra=''){
      return '<button type="button" class="'+css+'" data-art="'+action+'" '+extra+'>'+text+'</button>';
    }
    function field(id,label,placeholder,max,value){
      return '<label class="intake-field" for="'+id+'"><span>'+label+'</span><input class="input" id="'+id+
        '" maxlength="'+max+'" placeholder="'+placeholder+'" value="'+esc(value||'')+'"></label>';
    }
    function upload(key,label,current){
      return '<label class="art-file" for="'+key+'"><span>'+label+(current?' · 已添加':'')+
        '</span><input id="'+key+'" type="file" accept="image/png,image/jpeg,image/webp"></label>';
    }
    function show(generateOnOpen=true){
      clearTimeout(previewTimer);
      generation++;
      loading=false;changed=false;
      result=null;
      draft=layout().artwork??={overrides:{}};
      draft.overrides??={};
      version=draft.version||'coast';
      source=version==='ai'?'ai':'official';
      surfaceKey='';pendingFace='';
      draw();
      if(generateOnOpen)generate();
      return refreshProvider();
    }
    function refreshProvider(){
      return fetch('/api/status',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(config=>{
        if(!config?.artworkMode)return;
        artworkMode=config.artworkMode;
        referenceSupported=config.conceptArtworkReference===true;
        samplePrompt=config.artworkSamplePrompt||'';
        updateSource();
      }).catch(()=>{});
    }
    function draw(){
      const reference=conceptReference();
      const referenceCard=reference?
        '<div class="art-concept-reference">'+
        '<img src="'+esc(reference.url)+'" alt="选中的展台概念图">'+
        '<div><label class="art-concept-toggle"><input type="checkbox" id="artUseConcept"'+
        (draft.useConceptReference===false?'':' checked')+'><span>参考选中的方案</span></label>'+
        '<small class="art-concept-name">'+esc(reference.name||'展台概念图')+'</small></div>'+
        '<p class="hint" id="artConceptHint"></p></div>':'';
      const board='<section class="art-board" aria-label="画面预览"><section id="artPreview" class="art-preview"></section></section>';
      const sidebar='<aside class="art-sidebar"><section class="plan-add"><h3>画面设计</h3>'+
        '<div class="art-source" role="group" aria-label="选择画面来源">'+
        button('source','官方模板','pill-option','data-source="official" aria-controls="artTemplatePanel"')+
        button('source','AI 自定义画面','pill-option','data-source="ai" aria-controls="artPromptPanel"')+'</div>'+
        '<div id="artTemplatePanel"><div class="art-variants" id="artVariants"></div>'+
        '<div class="art-accent"><label for="artAccent">强调色</label><input id="artAccent" type="color" value="'+esc(draft.accent||'#72C6AF')+'">'+
        button('reset-color','恢复风格原色','text-btn')+'</div>'+
        '<p class="hint">调整重点色块、线条和光晕，选色后自动刷新画面稿。</p></div>'+
        '<div id="artPromptPanel" hidden><label class="intake-field" for="artPrompt"><span>画面生成提示词</span>'+
        '<textarea class="input art-prompt" id="artPrompt" rows="3" maxlength="360" aria-describedby="artPromptHint" '+
        'placeholder="例如：医药展，蓝白配色，细胞显微纹理，干净且有留白">'+esc(draft.prompt||'')+'</textarea></label>'+
        referenceCard+
        '<p class="hint" id="artPromptHint">描述颜色、图案和氛围。每次生成都会换一套构图，主墙、侧墙等分别设计。</p>'+
        '<div class="art-background-actions">'+button('background','生成整套画面','secondary','id="artBackground"')+
        button('background-sample','试用蓝白医药展样例','text-btn','id="artSample" hidden')+
        '<span class="hint" id="artProvider"></span></div>'+
        '<p class="art-background-status hint" id="artBackgroundStatus" role="status"></p></div>'+
        '<div class="art-shortcuts">'+button('edit-face','逐面修改','text-btn','id="artFaceJump" hidden')+
        (!draft.sample&&!layout().brief.theme?'<button type="button" class="text-btn" data-plan="sample-art">打开泳装示例</button>':'')+'</div></section>'+
        '<section class="plan-add"><h3>品牌与商品</h3>'+
        '<p class="hint">更新画面稿后，品牌、标题和商品素材会自动排版到画面上。</p>'+
        field('artBrand','品牌名称','输入品牌名',64,draft.brand)+
        field('artTitle','主标题','例如 品牌口号或新品名称',64,draft.title)+
        field('artSubtitle','副标题','例如 新品发布 / 系列介绍',96,draft.subtitle)+
        upload('artLogo','上传 Logo',draft.logo)+upload('artProduct','上传商品图',draft.product)+
        (draft.logo||draft.product?button('reset-assets','清除已上传品牌素材','text-btn'):'')+'</section>'+
        '<section id="artFaceControls" class="plan-add"></section></aside>'+
        '<div id="artError" class="plan-error" role="status"></div>';
      const actions=button('generate','更新画面稿','secondary','id="artGenerate"')+
        button('render','更新效果图 '+icon('arrow'),'primary','id="artRender"');
      workbench.attach('art',board,sidebar,actions);
      update();
    }
    function status(message){
      if($('artError'))$('artError').textContent=message;
    }
    function showSelectedFace(){
      const current=surface();
      workbench.highlight(current&&!current.deleted?{id:current.edit,name:current.name}:null);
    }
    function focusFace(edit){
      if(!result){pendingFace=edit;if(!loading)generate();return;}
      const target=result.surfaces.find(s=>s.edit===edit)||
        result.surfaces.find(s=>s.section==='bend'&&s.legacyEdit===edit);
      if(!target){
        status('此画面已不在当前平面中，请更新效果图。');
        return;
      }
      surfaceKey=target.key;
      update();
      showSelectedFace();
      const field=$('artFaceControls');
      const sidebar=field.closest('.art-sidebar');
      sidebar.scrollTop+=field.getBoundingClientRect().top-sidebar.getBoundingClientRect().top-8;
      if(matchMedia('(max-width:710px)').matches)field.scrollIntoView({block:'nearest'});
      $('artFace')?.focus({preventScroll:true});
    }
    function showProofUnlessOrbit(){
      if(workbench.view()!=='orbit')workbench.select('art');
    }
    function updateSource(){
      if(!$('artPromptPanel'))return;
      $('artTemplatePanel').hidden=source!=='official';
      $('artPromptPanel').hidden=source!=='ai';
      for(const control of $('artTemplatePanel').parentElement.querySelectorAll('[data-source]')){
        const selected=control.dataset.source===source;
        control.classList.toggle('selected',selected);
        control.setAttribute('aria-pressed',selected);
      }
      const busy=backgroundRequest?.draft===draft;
      const testing=artworkMode==='openai-sample';
      const applyingSample=busy&&backgroundRequest.useSample;
      const reference=selectedReference();
      const referenceControl=$('artUseConcept');
      if(referenceControl){
        referenceControl.disabled=busy||!canUseReference();
        referenceControl.checked=draft.useConceptReference!==false;
        $('artConceptHint').textContent=canUseReference()?
          '提取参考图的配色和图案，按主墙、侧墙分别生成平面贴图。可直接用图，也可补充提示词。':
          !referenceSupported&&artworkMode?'请打开支持方案参考的新版工作台。':
            '启用实时生图后可使用这张参考图。';
      }
      const sample=$('artSample');
      sample.hidden=!samplePrompt;
      sample.disabled=busy;
      $('artBackground').disabled=busy||!(draft.prompt?.trim()||reference);
      $('artBackground').textContent=busy?(applyingSample?'正在应用样例…':'正在生成整套画面…'):
        testing?(draft.generated?.mode==='openai-sample'?'切换整套样例':'应用整套样例'):
          draft.generated?'重新生成整套画面':'生成整套画面';
      $('artProvider').textContent=testing?'ChatGPT 生成样例':artworkMode==='company'?'公司生图':artworkMode==='openai'?'ChatGPT 生图':'';
      $('artPromptHint').textContent=testing?'可用两套 ChatGPT 生成的蓝白医药展样例测试布局、逐面画面和渲染。':
        '写下主题、配色和图案。每次生成都会按布局设计一套新的画面。';
      const faces=result?.surfaces.filter(item=>!item.deleted).length;
      const generated=draft.generated;
      const round=generated?.sampleCount?generated.round%generated.sampleCount:generated?.round;
      const referenceStatus=generated?.referenceMode==='image'?' · 已参考选中方案':
        generated?.referenceMode==='palette'?' · 已参考配色，当前通道仅支持文生图':'';
      const needsUpdate=generated&&(generated.prompt!==(draft.prompt?.trim()||'')||
        (!generated.sampleCount&&Boolean(generated.referenceMode)!==Boolean(reference)));
      const name=Number.isInteger(round)?'第 '+(round+1)+(generated.sampleCount?' 套 ChatGPT 样例':' 套画面'):'整套画面';
      $('artBackgroundStatus').textContent=busy?(applyingSample?'正在按展台布局应用样例。':'正在按展台布局设计各面画面。'):draft.generated?
        (!['company','openai','openai-sample'].includes(draft.generated.mode)?'当前为历史画面。可重新生成整套画面。':
          needsUpdate?'参考设置或提示词已修改，请重新生成画面。':
            name+(faces?'已应用到 '+faces+' 个表面，可逐面查看':'已应用，可逐面查看')+referenceStatus+'。'):
        (testing?'点击试用即可把样例应用到当前展台。':'当前预览使用官方模板。生成后可逐面换图。');
    }
    function update(){
      if(!$('artPreview'))return;
      updateSource();
      $('artGenerate').disabled=loading;
      $('artGenerate').textContent=loading?'正在排版…':'更新画面稿';
      updateRenderButton();
      $('artVariants').innerHTML=(result?.variants||[]).filter(v=>v.id!=='ai').map(v=>button('variant',
        (v.cover?'<img src="'+esc(v.cover)+'" alt="">':'')+
        '<span><strong>'+esc(v.name)+'</strong><small>'+esc(v.description)+'</small></span>',
        'art-variant '+(v.id===version?'selected':''),'data-version="'+esc(v.id)+'" aria-pressed="'+(v.id===version)+'"')).join('');
      const current=surface(),variant=chosen();
      if(variant)$('artAccent').value=draft.accent||variant.defaultAccent;
      $('artFaceJump').hidden=!current||!variant;
      if(!current||!variant){
        $('artPreview').innerHTML='<p>'+ (loading?'正在排版画面…':'生成后可逐面检查与换图。')+'</p>';
        $('artFaceControls').hidden=true;
        return;
      }
      $('artFaceControls').hidden=false;
      const own=draft.overrides[overrideKey()];
      const settings=own??(current.legacyEdit?draft.overrides[version+':'+current.legacyEdit]:null)??{};
      const hint=settings.image?(own?'上传的整面画面保留原图配色。':'此面使用原画稿的对应区段。'):
        current.section==='bend'?'此面按实际弧长独立展开。':'';
      const coverage='<label class="art-column-cover" for="artCoverColumn"><span>画面覆盖立柱</span>'+
        '<input id="artCoverColumn" type="checkbox"'+(current.columnExtension&&!current.deleted?' checked':'')+
        (!current.columnCoverage||current.deleted||loading?' disabled':'')+' aria-describedby="artColumnCoverageHint"></label>'+
        '<p class="hint" id="artColumnCoverageHint">'+(current.deleted?'恢复此画面后可调整覆盖。':
          !current.columnCoverage?'此面没有可覆盖的柱面。':
            current.columnExtension?'已计入立柱外延 '+current.columnExtension+' mm。':'按原框尺寸出图。')+'</p>';
      $('artFaceControls').innerHTML='<h3>单面画面</h3><label class="intake-field" for="artFace"><span>选择展台表面</span>'+
        '<select class="selectbox" id="artFace">'+result.surfaces.map(s=>'<option value="'+esc(s.key)+'"'+
          (s.key===surfaceKey?' selected':'')+'>'+esc(s.name+(s.deleted?'（已删除）':''))+'</option>').join('')+'</select></label>'+
        (current.deleted?'':'<label class="intake-field" for="artFaceStyle"><span>此面风格</span><select class="selectbox" id="artFaceStyle"'+
        (settings.image?' disabled':'')+'><option value="">跟随当前方案</option>'+result.variants.map(v=>
          '<option value="'+esc(v.id)+'"'+(settings.style===v.id?' selected':'')+'>'+esc(v.name)+'</option>').join('')+'</select></label>'+
        field('artFaceTitle','此面标题','使用方案默认标题',64,settings.title)+
        upload('artFaceImage','替换此面整张画面',settings.image)+
        (settings.image?button('reset-face','恢复默认排版','text-btn'):'')+
        (hint?'<p class="hint">'+hint+'</p>':''))+
        coverage+'<div class="art-face-actions">'+button('toggle-face',current.deleted?'恢复此画面':'删除此画面',
          current.deleted?'text-btn':'text-btn plan-delete',loading?'disabled':'')+'</div>';
      $('artPreview').innerHTML='<div class="art-preview-head"><strong>'+esc(current.name)+'</strong><span>'+
        (current.deleted?'已删除':esc(current.code)+' · '+current.w+' × '+Number(current.h.toFixed(1))+' mm')+'</span></div>'+
        (current.deleted?'<p>此画面已删除。可在右侧恢复。</p>':
          '<img src="'+esc(variant.faces[current.key])+'" alt="'+esc(current.name)+'画面预览">'+
          '<a class="text-btn" href="'+esc(variant.faces[current.key])+'" download="'+esc(current.code+'-'+current.key)+'.png">下载本面预览稿</a>');
    }
    async function setFaceOptions(patch){
      const current=surface();
      if(!current||loading)return;
      const options=layout().surfaceOptions??={};
      const setting={...options[current.edit],...patch};
      if(setting.coverColumn!==false)delete setting.coverColumn;
      if(!setting.deleted)delete setting.deleted;
      if(Object.keys(setting).length)options[current.edit]=setting;
      else delete options[current.edit];
      if(!Object.keys(options).length)delete layout().surfaceOptions;
      markChanged();
      if(await generate())showSelectedFace();
    }
    function dirty(){
      generation++;loading=false;changed=true;
      markChanged();
      $('artGenerate').disabled=false;
      $('artGenerate').textContent='更新画面稿';
      updateRenderButton();
      status('画面有修改，可直接更新效果图。');
    }
    function updateRenderButton(){
      const button=$('artRender');
      if(button){
        button.disabled=loading||renderBusy()||(source==='ai'&&backgroundRequest?.draft===draft);
        button.textContent=renderBusy()?'正在渲染…':workbench.hasPreview()?'更新效果图':'生成效果图';
      }
    }
    async function generate(showProof=false){
      clearTimeout(previewTimer);
      const stamp=++generation;
      loading=true;status('');update();
      try{
        const response=await fetch('/api/artwork',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({layout:{...layout(),artwork:undefined},settings:draft})});
        const body=await response.json();
        if(stamp!==generation||!$('artPreview'))return false;
        if(!response.ok)throw new Error(body.error||'画面无法生成。');
        const previous=surface()?.edit;
        result=body;
        const variant=chosen();
        if(!variant)version=result.variants[0].id;
        surfaceKey=(result.surfaces.find(s=>s.edit===previous)||result.surfaces.find(s=>s.role==='hero'&&!s.deleted)||
          result.surfaces.find(s=>!s.deleted)||result.surfaces[0]).key;
        loading=false;changed=false;update();
        if(pendingFace){
          const edit=pendingFace;
          pendingFace='';
          focusFace(edit);
        }else if(showProof)workbench.select('art');
        return true;
      }catch(error){
        if(stamp===generation&&$('artPreview')){
          result=null;loading=false;update();status(error.message);
        }
        return false;
      }
    }
    function previewSoon(delay){
      clearTimeout(previewTimer);
      previewTimer=setTimeout(()=>{if($('artPreview'))generate(true);},delay);
    }
    async function generateBackground(useSample=artworkMode==='openai-sample'){
      const prompt=draft.prompt?.trim()||'';
      const reference=useSample?null:selectedReference();
      if(!(prompt||reference)||backgroundRequest?.draft===draft)return;
      const mode=useSample?'openai-sample':artworkMode;
      const same=draft.generated?.prompt===prompt&&draft.generated?.mode===mode&&
        Boolean(draft.generated?.referenceMode)===Boolean(reference);
      const round=same?(draft.generated.round??0)+1:0;
      const request={draft,useSample};
      backgroundRequest=request;
      status('');
      updateSource();
      updateRenderButton();
      try{
        const response=await fetch('/api/artwork-background',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({prompt,round,sample:useSample,layout:{...layout(),artwork:undefined},
            ...(reference?{conceptReference:reference.url.split(',',2)[1]}:{})})});
        const background=await response.json();
        if(request.draft!==layout().artwork)return;
        if(!response.ok)throw new Error(background.error||'画面生成失败，请重试。');
        draft.generated=background;
        if(!useSample)artworkMode=background.mode;
        if(source==='ai')draft.version=version='ai';
        markChanged();
        if($('artPreview'))await generate(source==='ai');
      }catch(error){
        if(request.draft===layout().artwork)status(error.message);
      }finally{
        if(backgroundRequest===request)backgroundRequest=null;
        updateSource();
        updateRenderButton();
      }
    }
    function applySample(){
      if(!samplePrompt||!$('artPrompt'))return;
      source='ai';
      draft.prompt=$('artPrompt').value=samplePrompt;
      return generateBackground(true);
    }
    async function showSample(){
      const ready=show(false);
      const currentDraft=draft;
      source='ai';
      update();
      await ready;
      if(currentDraft!==layout().artwork||!$('artPrompt'))return;
      if(samplePrompt)await applySample();
      else status('暂时无法读取 ChatGPT 画面样例。');
    }
    function chooseVersion(next){
      if(version!==next){
        version=draft.version=next;
        if(next!=='ai')draft.template=next;
        markChanged();
      }
      update();
    }
    async function renderCurrent(){
      if((changed||!result)&&!await generate())return;
      if(result&&chosen())render({id:result.id,variant:version,name:chosen().name});
    }
    async function uploadImage(file){
      if(!file||!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>25*1024*1024)
        throw new Error('请选择 25 MB 以内的 PNG、JPG 或 WebP 图片。');
      const url=URL.createObjectURL(file);
      try{
        const img=new Image();
        img.src=url;
        await img.decode();
        const factor=Math.min(1,1440/Math.max(img.naturalWidth,img.naturalHeight));
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(img.naturalWidth*factor));
        canvas.height=Math.max(1,Math.round(img.naturalHeight*factor));
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        return canvas.toDataURL('image/webp',.89).split(',',2)[1];
      }finally{URL.revokeObjectURL(url);}
    }
    $('layoutWorkspace').addEventListener('input',event=>{
      if(!$('artPreview'))return;
      const entry=event.target;
      if(entry.id==='artPrompt'){
        draft.prompt=entry.value;
        markChanged();updateSource();return;
      }
      if(entry.id==='artAccent'){
        draft.accent=entry.value;dirty();previewSoon(180);return;
      }
      const key={artBrand:'brand',artTitle:'title',artSubtitle:'subtitle'}[entry.id];
      if(key){
        draft[key]=entry.value;dirty();
        if(version==='ai')previewSoon(700);
      }
      if(entry.id==='artFaceTitle'&&surface()){
        (draft.overrides[overrideKey()]??={}).title=entry.value;
        dirty();
      }
    });
    $('layoutWorkspace').addEventListener('change',async event=>{
      if(!$('artPreview'))return;
      const entry=event.target;
      if(entry.id==='artUseConcept'){
        draft.useConceptReference=entry.checked;markChanged();updateSource();return;
      }
      if(entry.id==='artFace'){surfaceKey=entry.value;update();showSelectedFace();$('artFace')?.focus({preventScroll:true});return;}
      if(entry.id==='artCoverColumn'){
        if(!entry.disabled&&surface()?.columnCoverage)await setFaceOptions({coverColumn:entry.checked});
        return;
      }
      if(entry.id==='artAccent'&&draft.accent!==entry.value){
        draft.accent=entry.value;
        dirty();previewSoon(180);
        return;
      }
      if(entry.id==='artFaceStyle'){
        (draft.overrides[overrideKey()]??={}).style=entry.value;
        markChanged();
        if(await generate())showProofUnlessOrbit();
        return;
      }
      const key={artLogo:'logo',artProduct:'product',artFaceImage:'image'}[entry.id];
      if(!key||!entry.files?.length)return;
      const target=key==='image'?(draft.overrides[overrideKey()]??={}):draft;
      entry.disabled=true;
      try{
        const data=await uploadImage(entry.files[0]);
        if(entry!==$(entry.id))return;
        target[key]=data;
        markChanged();
        if(await generate()){
          if(key==='image')showProofUnlessOrbit();
          else workbench.select('art');
        }
        if(key==='logo'||key==='product')entry.closest('label').querySelector('span').textContent=
          (key==='logo'?'上传 Logo':'上传商品图')+' · 已添加';
      }catch(error){status(error.message);}
      finally{entry.disabled=false;entry.value='';}
    });
    document.addEventListener('click',event=>{
      const target=event.target.closest('[data-art]');
      if(!target||target.disabled||!$('artPreview'))return;
      switch(target.dataset.art){
        case 'generate': generate(true);break;
        case 'source':
          source=target.dataset.source;
          if(source==='official')chooseVersion(version==='ai'?(draft.template||'coast'):version);
          else if(draft.generated)chooseVersion('ai');
          else {updateSource();updateRenderButton();}
          break;
        case 'background': generateBackground();break;
        case 'background-sample': applySample();break;
        case 'variant': chooseVersion(target.dataset.version);break;
        case 'render': renderCurrent();break;
        case 'edit-face':
          workbench.select('art');
          $('artFaceControls').scrollIntoView({block:'nearest'});
          $('artFace')?.focus({preventScroll:true});
          break;
        case 'reset-color':
          delete draft.accent;
          $('artAccent').value=chosen()?.defaultAccent||'#72C6AF';
          markChanged();generate(true);break;
        case 'reset-assets': delete draft.logo;delete draft.product;markChanged();draw();generate(true);break;
        case 'reset-face':
          delete (draft.overrides[overrideKey()]??={}).image;markChanged();
          generate().then(success=>{if(success)showProofUnlessOrbit();});break;
        case 'toggle-face':
          if(surface())setFaceOptions({deleted:!surface().deleted});
          break;
      }
    });
    return {show,showSample,updateRenderButton,renderCurrent,focusFace};
  }
  window.FSArtwork={install};
})();
