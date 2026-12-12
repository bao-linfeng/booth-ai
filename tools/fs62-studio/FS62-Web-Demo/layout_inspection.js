(() => {
  'use strict';
  function install({esc,getLayout,getReport,getView}){
    const $=id=>document.getElementById(id);
    const canvas=$('layoutFrameworkCanvas');
    const content=$('layoutBomContent');
    let state=null,viewer=null,model=null,refreshTimer;

    function frameworkStatus(message,retry=false){
      const text=$('layoutFrameworkStatus');
      text.textContent=message;
      text.parentElement.hidden=!message;
      canvas.hidden=Boolean(message);
      $('layoutFrameworkReset').hidden=Boolean(message);
      $('layoutFrameworkRetry').hidden=!retry;
    }
    function bomStatus(message,retry=false){
      const text=$('layoutBomStatus');
      text.textContent=message;
      text.hidden=!message;
      content.hidden=Boolean(message);
      $('layoutBomRetry').hidden=!retry;
    }
    function showPendingNote(){
      const note=$('layoutFrameworkNote');
      const overhead=getReport()?.overhead;
      note.hidden=!overhead;
      note.textContent=overhead?overhead.label+'为照片投影，连接与支撑方式待核。':'';
    }
    function bomNotes(bom){
      const overhead=getReport()?.overhead;
      return overhead?[...bom.notes,overhead.label+'为照片投影，连接与加固件用量待核。']:bom.notes;
    }
    function table(bom){
      const groups=new Map();
      for(const row of bom.rows){
        if(!groups.has(row.group))groups.set(row.group,[]);
        groups.get(row.group).push(row);
      }
      const bodies=Array.from(groups,([group,rows])=>'<tbody><tr class="group-row"><th scope="rowgroup" colspan="4">'+
        esc(group)+'</th></tr>'+rows.map(row=>'<tr><td>'+esc(row.name)+'</td><td>'+esc(row.code||'—')+'</td><td>'+
          esc(row.spec)+'</td><td>'+esc(row.qty)+' '+esc(row.unit)+'</td></tr>').join('')+'</tbody>').join('');
      const notes=bomNotes(bom);
      const columns=bom.columns?'<strong>'+esc(bom.columns)+'</strong> 根立柱 <span>·</span> ':'';
      content.innerHTML='<div class="layout-bom-toolbar"><p class="layout-bom-summary"><strong>'+esc(bom.frames)+'</strong> 片实体框 <span>·</span> '+columns+'<strong>'+
        esc(bom.fixtures)+'</strong> 件展具 <span>·</span> <strong>'+esc(bom.area)+'</strong> m² 地毯净面积</p>'+
        '<button id="layoutBomExcel" class="secondary" type="button">下载 Excel</button></div>'+
        '<div class="bom-wrap layout-bom-table" tabindex="0"><table aria-label="方案物料与规格"><thead><tr>'+
        '<th scope="col">物料</th><th scope="col">料号</th><th scope="col">规格</th><th scope="col">数量</th>'+
        '</tr></thead>'+bodies+'</table></div>'+
        '<details class="layout-bom-notes"><summary>待核对项目</summary><ul>'+notes.map(note=>'<li>'+esc(note)+'</li>').join('')+'</ul></details>';
      bomStatus('');
    }
    async function frame(source){
      if(model?.source===source){
        frameworkStatus(model.message);
        return;
      }
      const attempt={source,message:'正在打开框架模型…'};
      model=attempt;
      frameworkStatus(attempt.message);
      try{
        const {createOrbit}=await import('./layout_orbit.js');
        if(model!==attempt)return;
        viewer??=createOrbit(canvas);
        if(!await viewer.load(source)||model!==attempt)return;
        attempt.message='';
      }catch{
        attempt.message='无法显示框架模型。仍可在「方案清单」中查看部件。';
      }
      if(model===attempt&&state?.result?.model===source)frameworkStatus(attempt.message);
    }
    function paint(){
      const view=getView();
      if(view!=='framework'&&view!=='bom')return;
      const framework=view==='framework';
      const status=framework?frameworkStatus:bomStatus;
      if(framework){
        showPendingNote();
        if(!getLayout().walls.length&&!getLayout().columns?.length){status('添加墙体或立柱后即可查看框架图。');return;}
      }
      if(!state){status('添加墙体、立柱或展具后即可生成方案清单。');return;}
      if(state.error){status(state.error,true);return;}
      if(!state.result){status(framework?'正在生成框架图…':'正在统计当前方案…');return;}
      if(framework)frame(state.result.model);
      else table(state.result.bom);
    }
    async function request(job){
      const options={signal:job.controller.signal};
      try{
        const submitted=await fetch('/api/structure',{...options,method:'POST',
          headers:{'Content-Type':'application/json'},body:job.key});
        const data=await submitted.json();
        if(!submitted.ok)throw new Error(data.error||'无法生成框架图和方案清单。');
        while(!options.signal.aborted){
          await new Promise(resolve=>setTimeout(resolve,900));
          if(options.signal.aborted)return;
          const response=await fetch('/api/render/'+encodeURIComponent(data.id),{...options,cache:'no-store'});
          if(!response.ok)throw new Error('生成任务连接中断，请重试。');
          const result=await response.json();
          if(result.state==='error')throw new Error(result.error);
          if(result.state==='done'){
            job.result=result;
            if(state===job)paint();
            return;
          }
        }
      }catch(error){
        if(state!==job||options.signal.aborted)return;
        job.error=error.message;
        paint();
      }
    }
    function refresh(){
      const view=getView(),{width,depth,height,walls,columns=[],fixtures,cornerParts,surfaceOptions}=getLayout();
      if(view!=='framework'&&view!=='bom')return;
      const key=walls.length||columns.length||(view==='bom'&&fixtures.length)?
        JSON.stringify({layout:{width,depth,height,walls,columns,fixtures,cornerParts,surfaceOptions}}):null;
      if(key!== (state?.key||null)){
        state?.controller.abort();
        state=key?{key,controller:new AbortController()}:null;
        if(state)request(state);
      }
      paint();
    }
    function changed(){
      clearTimeout(refreshTimer);
      refreshTimer=setTimeout(refresh,180);
    }
    function clear(){
      clearTimeout(refreshTimer);
      state?.controller.abort();
      state=null;model=null;
      viewer?.clear();
      content.replaceChildren();
    }
    function retry(){
      state=null;
      refresh();
    }
    content.addEventListener('click',event=>{
      if(!event.target.closest('#layoutBomExcel'))return;
      refresh();
      const bom=state?.result?.bom;
      if(bom)window.FSRules.exportLayoutXlsx(getLayout(),bom,bomNotes(bom));
    });
    $('layoutFrameworkReset').addEventListener('click',()=>viewer?.reset());
    for(const id of ['layoutFrameworkRetry','layoutBomRetry'])$(id).addEventListener('click',retry);
    return {refresh,changed,clear};
  }
  window.FSLayoutInspection={install};
})();
