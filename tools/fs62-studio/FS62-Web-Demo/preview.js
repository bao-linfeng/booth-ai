/* FS62 showroom preview. All dimensions below are in metres. */
(function () {
  'use strict';
  const styles = {
    sound: {wall:'#354c70', edge:'#1b304c', accent:'#a5d7d5', case:'#273e54', text:'#f3f6f6', minor:'#cadbdc'},
    warm: {wall:'#9e5345', edge:'#4f312c', accent:'#f4c297', case:'#765247', text:'#fff6df', minor:'#e9d6c3'},
    mono: {wall:'#34373b', edge:'#181b1f', accent:'#d8e3a8', case:'#35393b', text:'#fbfbf3', minor:'#bfc5bd'}
  };
  const carpets={gray:'#979895', charcoal:'#4c5052', sand:'#bcae94'};
  const rootFont='"Arial","Microsoft Yahei",sans-serif';
  const texCache=new Map();
  let activeModel=null;
  function config(raw={}) {
    const width=Math.min(6,Math.max(3,Number(raw.width)||6));
    const depth=Math.min(8,Math.max(2,Number(raw.depth)||3));
    const stations=Math.min(width===3?3:6,Math.max(1,Math.round(Number(raw.stations)||6)));
    const rearPanels=Math.min(width-1,Math.max(2,Number(raw.rearPanels)||width-1));
    return {width,depth,stations,rearPanels,wings:raw.wings||'both',outer:raw.outer!==false,
      carpet:carpets[raw.carpet]?raw.carpet:'gray', style:styles[raw.style]?raw.style:'sound',
      brand:String(raw.brand||'SOUND LAB.').trim().slice(0,48)||'SOUND LAB.',category:raw.category||'audio'};
  }
  function arrangement(c) {
    const back=c.depth/2-.075, run=c.rearPanels*.992;
    const desks=[{x:0,y:back-.34,w:1.2,d:.48,h:.96,sets:1,info:true}];
    const count=Math.ceil(c.stations/3), w=1.556;
    const span=Math.min(c.width-.55,count===2?4.496:c.width-.55);
    for(let i=0;i<count;i++) {
      const x=count===1?0:(i/(count-1)-.5)*(span-w);
      desks.push({x,y:-c.depth/2+Math.min(1.53,c.depth*.51),w,d:.56,h:.938,sets:Math.min(3,c.stations-3*i),info:false,idx:i});
    }
    return {run,back,desks,left:c.wings==='both'||c.wings==='left',right:c.wings==='both'||c.wings==='right'};
  }
  function texture(key,w,h,draw) {
    if(texCache.has(key))return texCache.get(key);
    const can=document.createElement('canvas');can.width=w;can.height=h;
    draw(can.getContext('2d'),w,h);
    if(texCache.size>65)texCache.clear();
    texCache.set(key,can);return can;
  }
  function ink(g,color,x,y,size,content,weight='bold',limit) {
    g.fillStyle=color;g.font=weight+' '+size+'px '+rootFont;
    if(limit)g.fillText(content,x,y,limit);else g.fillText(content,x,y);
  }
  function poster(c,side,label) {
    const p=styles[c.style];
    return texture(['art',c.style,c.brand,side,label].join('/'),side?512:1024,side?1024:512,(g,w,h)=>{
      const tone=g.createLinearGradient(0,0,w,h);tone.addColorStop(0,p.wall);tone.addColorStop(1,p.edge);
      g.fillStyle=tone;g.fillRect(0,0,w,h);
      g.strokeStyle=p.minor;g.globalAlpha=.13;g.lineWidth=1;
      for(let x=0;x<w;x+=side?52:47){g.beginPath();g.moveTo(x,0);g.lineTo(x,h);g.stroke()}
      for(let y=0;y<h;y+=side?58:44){g.beginPath();g.moveTo(0,y);g.lineTo(w,y);g.stroke()}
      g.globalAlpha=1;
      if(side) {
        ink(g,p.accent,38,76,24,c.brand,700,430);
        g.fillStyle=p.accent;g.fillRect(38,111,w-76,2);
        ink(g,p.text,38,200,60,label,700,440);
        g.strokeStyle=p.accent;g.lineWidth=7;g.lineCap='round';
        for(let j=0;j<26;j++){const a=135*Math.exp(-Math.pow((j-12)/7,2))*(.65+.35*Math.cos(j*.46));
          g.beginPath();g.moveTo(46+j*16,490-a-8);g.lineTo(46+j*16,490+a+8);g.stroke();}
        return;
      }
      ink(g,p.accent,44,55,18,'PERSONAL AUDIO   /   LISTENING STUDIO',700);
      g.fillStyle=p.accent;g.fillRect(45,70,23,5);
      const words=c.brand.split(/\s+/);
      if(words.length>1) {
        const br=Math.max(1,Math.floor(words.length/2));
        ink(g,p.text,38,181,104,words.slice(0,br).join(' '),750,475);
        ink(g,p.text,38,283,104,words.slice(br).join(' '),750,470);
      } else ink(g,p.text,38,222,100,c.brand,750,475);
      ink(g,p.minor,44,333,16,'Give sound your full attention.',500,410);
      g.strokeStyle=p.accent;g.globalAlpha=.8;g.lineWidth=1.25;
      for(let n=1;n<=8;n++){g.beginPath();g.arc(810,254,21*n,0,2*Math.PI);g.stroke();}
      g.globalAlpha=1;g.lineWidth=3;g.beginPath();
      for(let i=518;i<=1024;i+=2){const a=47*Math.exp(-Math.pow((i-805)/106,2)); const y=254+Math.sin(i/9.5)*a;
        if(i===518)g.moveTo(i,y);else g.lineTo(i,y);}
      g.stroke();
    });
  }
  function holes(n) {
    return texture('holes/'+n,1024,32,(g,w,h)=>{
      const bg=g.createLinearGradient(0,0,0,h);bg.addColorStop(0,'#dfe4e6');bg.addColorStop(.4,'#c5cdd1');bg.addColorStop(1,'#a5b2b9');g.fillStyle=bg;g.fillRect(0,0,w,h);
      for(let i=0;i<n;i++){g.fillStyle='#819099';g.beginPath();g.ellipse((i+.5)*w/n,16,w/n*.20,7,0,0,Math.PI*2);g.fill();
        g.fillStyle='#46555c';g.beginPath();g.ellipse((i+.5)*w/n,15,w/n*.16,5.2,0,0,Math.PI*2);g.fill();}
    });
  }
  function carpetTex(c,l) {
    return texture(['floor',c.width,c.depth,c.carpet,c.stations,c.wings].join('/'),1024,512,(g,w,h)=>{
      const rgb=hex(carpets[c.carpet]).map(v=>v*255), im=g.createImageData(w,h);
      let seed=937;
      for(let i=0;i<im.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const noise=(seed/4294967296-.5)*25;
        for(let k=0;k<3;k++)im.data[i+k]=rgb[k]+noise;
        im.data[i+3]=255;}
      g.putImageData(im,0,0);
      function dist(x,y,sx,sy,alpha) {
        g.save();g.translate((x/c.width+.5)*w,(.5-y/c.depth)*h);g.scale(w*sx/c.width,h*sy/c.depth);
        const grad=g.createRadialGradient(0,0,0,0,0,1);grad.addColorStop(0,'rgba(21,29,30,'+alpha+')');
        grad.addColorStop(.55,'rgba(23,28,29,'+alpha*.57+')');grad.addColorStop(1,'rgba(23,28,29,0)');
        g.fillStyle=grad;g.fillRect(-1,-1,2,2);g.restore();
      }
      for(const d of l.desks){dist(d.x+.06,d.y+.03,d.w*.79,d.d*1.12,.49);dist(d.x,d.y,d.w*.59,d.d*.72,.52);}
      dist(0,l.back-.045,l.run*.75,.28,.46);
      if(l.left)dist(-l.run/2,l.back-.48,.20,.83,.38);
      if(l.right)dist(l.run/2,l.back-.48,.20,.83,.38);
    });
  }
  const hex=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255);
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const unit=v=>{const length=Math.hypot(...v)||1;return v.map(n=>n/length)};
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  function build(c) {
    const l=arrangement(c), p=styles[c.style], groups=new Map(), polygons=[];
    function face(pts,col,tex=null,fixedLight=null) {
      const n=unit(cross(sub(pts[1],pts[0]),sub(pts[2],pts[0])));
      const light=fixedLight??(.76+.23*Math.max(0,dot(n,[-.45,-.47,.76]))+.085*Math.max(0,n[2]));
      const color=hex(col).map(v=>Math.min(1,v*light));
      const key=tex||null;
      if(!groups.has(key))groups.set(key,[]);
      const out=groups.get(key), uv=pts.length===4?[[0,0],[1,0],[1,1],[0,1]]:pts.map(()=>[0,0]);
      for(let i=1;i<pts.length-1;i++)for(const n of [0,i,i+1])out.push(...pts[n],...color,...uv[n]);
      polygons.push({pts,color,tex});
    }
    function box(x,y,z,w,d,h,color,materials={}) {
      const x1=x-w/2,x2=x+w/2,y1=y-d/2,y2=y+d/2,z2=z+h;
      const A=[x1,y1,z2],B=[x2,y1,z2],C=[x2,y2,z2],D=[x1,y2,z2],a=[x1,y1,z],b=[x2,y1,z],e=[x2,y2,z],f=[x1,y2,z];
      // Texture orientation is defined by upper left, upper right, lower right, lower left.
      const side=(vertices,texture,lighting)=>face(vertices,texture?'#ffffff':color,texture,lighting);
      side([A,B,b,a],materials.front,.98);side([C,D,f,e],materials.back,.79);
      side([D,A,a,f],materials.left,.81);side([B,C,e,b],materials.right,.89);side([D,C,B,A],materials.top,1.0);
    }
    function rounded(x,y,profile,w,d,r,color) {
      const rings=profile.map(([z,shrink])=>{
        const ring=[];
        const ww=w/2-shrink,dd=d/2-shrink,rr=Math.max(.002,r-shrink);
        for(let corner=0;corner<4;corner++){
          const cx=[ww-rr,-ww+rr,-ww+rr,ww-rr][corner],cy=[dd-rr,dd-rr,-dd+rr,-dd+rr][corner];
          for(let k=0;k<=4;k++){const a=(corner+k/4)*Math.PI/2;
            ring.push([x+cx+rr*Math.cos(a),y+cy+rr*Math.sin(a),z]);}
        }return ring;
      });
      for(let j=1;j<rings.length;j++)for(let i=0;i<rings[j].length;i++){const k=(i+1)%rings[j].length;
        face([rings[j-1][i],rings[j-1][k],rings[j][k],rings[j][i]],color);}
      face(rings[rings.length-1],color,null,1.015);
    }
    const floor=.015, h=2.48, half=l.run/2, back=l.back;
    box(0,0,0,c.width,c.depth,floor,'#767d7f',{top:carpetTex(c,l)});
    const backArt=poster(c,false,'');
    box(0,back,floor,l.run,.062,h,'#b5bfc3',{front:backArt,top:holes(Math.round(l.run/.062))});
    const backing=texture('backing',128,512,(g,w,h)=>{
      const f=g.createLinearGradient(0,0,w,h);f.addColorStop(0,'#bac4c9');f.addColorStop(1,'#929fa4');
      g.fillStyle=f;g.fillRect(0,0,w,h);g.strokeStyle='#d8e0e2';g.lineWidth=8;g.strokeRect(2,2,w-4,h-4);
    });
    for(const side of [-1,1]) {
      if(side===-1?!l.left:!l.right)continue;
      box(side*(half+.031),back,floor,.062,.062,h,'#c1cbce');
      const wingArt=poster(c,true,side===-1?'LISTEN':'COMPARE');
      const x=side*(half+.031),y=back-.527, outer=c.outer?wingArt:backing;
      box(x,y,floor,.062,.992,h,'#afb9be',{
        left:side===-1?outer:wingArt,right:side===1?outer:wingArt,top:null
      });
      const topZ=floor+h+.0006;
      face([[x-.031,y-.496,topZ],[x-.031,y+.496,topZ],[x+.031,y+.496,topZ],[x+.031,y-.496,topZ]],'#ffffff',holes(16),1);
      box(x,y-.498,floor,.063,.007,h,'#d4dbdc');
    }
    function phones(x,y,z,i) {
      rounded(x,y,[[z,.002],[z+.007,0],[z+.023,.001]],.30,.29,.021,'#d5dedd');
      box(x,y,z+.023,.135,.105,.013,'#53626a');
      box(x,y+.007,z+.036,.015,.022,.188,'#606e75');
      rounded(x,y+.006,[[z+.207,0],[z+.219,.002]],.079,.035,.012,'#87969a');
      const plastic=['#49575e','#a9b7ba','#52626e'][i%3];
      const ring=[], arc=28, density=8;
      for(let j=0;j<=arc;j++){
        const t=(-.34+j/arc*(Math.PI+.68)), pos=[x+.086*Math.cos(t),y,z+.150+.102*Math.sin(t)];
        const band=[];
        for(let k=0;k<density;k++){const a=k/density*Math.PI*2;
          band.push([pos[0]+.008*Math.cos(a)*Math.cos(t),pos[1]+.018*Math.sin(a),pos[2]+.008*Math.cos(a)*Math.sin(t)]);}
        ring.push(band);
      }
      for(let j=1;j<ring.length;j++)for(let k=0;k<density;k++){const i2=(k+1)%density;
        face([ring[j-1][k],ring[j][k],ring[j][i2],ring[j-1][i2]],plastic);}
      for(const sign of [-1,1]){
        const center=x+.078*sign;let prev=null;
        for(let j=0;j<=7;j++){
          const a=-Math.PI/2+j*Math.PI/7, loop=[];
          for(let k=0;k<14;k++){const b=k*Math.PI/7;
            loop.push([center+Math.sin(a)*.024,y+Math.cos(a)*Math.cos(b)*.037,z+.129+Math.cos(a)*Math.sin(b)*.051]);}
          if(prev)for(let k=0;k<14;k++){const k2=(k+1)%14;face([prev[k],prev[k2],loop[k2],loop[k]],(j<=3)===(sign===1)?'#323d44':plastic);}
          prev=loop;
        }
      }
    }
    for(const d of l.desks) {
      const z=floor+d.h, w=d.w-.08, dep=d.d-.06;
      rounded(d.x,d.y,[[floor,.009],[floor+.014,0],[z-.048,0],[z-.042,.003]],w,dep,.038,p.case);
      rounded(d.x,d.y,[[z-.041,.009],[z-.034,0],[z-.009,0],[z,.009]],d.w,d.d,.048,'#f0f1e9');
      const badge=texture(['badge',c.style,d.info?'info':d.idx].join('/'),512,128,(g,w,h)=>{
        g.fillStyle=p.case;g.fillRect(0,0,w,h);g.fillStyle=p.accent;
        g.fillRect(10,10,w-20,2.5);
        ink(g,'#f6f5eb',12,48,15,d.info?'INFO  /  DEMO':('0'+(d.idx+1)+'     '+['L I S T E N','C O M P A R E','D I S C O V E R'][d.idx]),700);
      });
      const fx=d.x-w*.45,fx2=d.x+w*.45, fy=d.y-dep/2-.0015;
      face([[fx,fy,z-.14],[fx2,fy,z-.14],[fx2,fy,z-.14-w*.225],[fx,fy,z-.14-w*.225]],'#ffffff',badge,.884);
      for(let i=0;i<d.sets;i++)phones(d.x+(i-(d.sets-1)/2)*.424,d.y,z,i+(d.idx||0));
    }
    return {groups,polygons,layout:l,config:c};
  }
  function camera(model,w,h,view) {
    const c=model.config, poses={hero:[24,22],front:[0,4.4],left:[-45,8],right:[41,43]};
    const [angle,elevation]=typeof view==='number'?[view,25]:poses[view]||poses.hero;
    const a=angle*Math.PI/180,e=elevation*Math.PI/180;const dir=[Math.sin(a)*Math.cos(e),-Math.cos(a)*Math.cos(e),Math.sin(e)];
    const right=[Math.cos(a),Math.sin(a),0],up=unit(cross(dir,right));
    const target=[0,.07,1.18], cx=dot(target,right),cy=dot(target,up),df=dot(target,dir);
    const pts=[];
    for(const x of [-c.width/2,c.width/2])for(const y of [-c.depth/2,c.depth/2])pts.push([x,y,0]);
    const half=model.layout.run/2+.065, back=model.layout.back;
    for(const x of [-half,half]){
      pts.push([x,back,2.51]);
      if(x<0?model.layout.left:model.layout.right)pts.push([x,back-1.03,2.51]);
    }
    const tx=.30,ty=tx*h/w;
    let dist=3.5;
    for(const pt of pts){const d=dot(pt,dir)-df;
      dist=Math.max(dist,Math.abs(dot(pt,right)-cx)/(tx*.88)+d,Math.abs(dot(pt,up)-cy)/(ty*.79)+d);}
    const coords=pts.map(pt=>{const z=dist+df-dot(pt,dir);return [(dot(pt,right)-cx)/z/tx,(dot(pt,up)-cy)/z/ty]});
    const ex=coords.map(p=>p[0]),ey=coords.map(p=>p[1]);
    const dx=-(Math.min(...ex)+Math.max(...ex))/2,dy=-(Math.min(...ey)+Math.max(...ey))/2;
    const project=p=>{const z=dist+df-dot(p,dir);return [(1+dx+(dot(p,right)-cx)/z/tx)*w/2,(1-dy-(dot(p,up)-cy)/z/ty)*h/2,z]};
    return {right,up,dir,target,cx,cy,df,dist,tx,ty,dx,dy,project};
  }
  function canvasInfo(canvas) {
    const rect=canvas.getBoundingClientRect();
    const w=Math.max(1,Math.round(rect.width||canvas.clientWidth||canvas.width||640));
    const h=Math.max(1,Math.round(rect.height||canvas.clientHeight||canvas.height||430));
    const dpr=Math.min(2,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr);
    if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr);
    const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);return {w,h,dpr,g};
  }
  // GPU rendering is optional. A perspective painter renders the same mesh when WebGL is unavailable.
  let gpu;
  function getGPU() {
    if(gpu!==undefined)return gpu;
    const surface=document.createElement('canvas');
    const gl=surface.getContext('webgl',{antialias:true,alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
    if(!gl){gpu=null;return gpu}
    function shader(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
    const vs=shader(gl.VERTEX_SHADER,`
      attribute vec3 pos; attribute vec3 col; attribute vec2 uv;
      varying vec3 rgb; varying vec2 texuv;
      uniform vec3 rightv,upv,dirv,center; uniform vec4 lens;uniform vec2 shift;
      void main(){vec3 p=pos-center; float z=lens.x-dot(p,dirv);
        gl_Position=vec4(dot(p,rightv)/lens.y+shift.x*z,dot(p,upv)/lens.z+shift.y*z,z-.20,z);
        rgb=col;texuv=uv;}`);
    const fs=shader(gl.FRAGMENT_SHADER,`
      precision mediump float; varying vec3 rgb;varying vec2 texuv;uniform sampler2D image;
      void main(){gl_FragColor=vec4(rgb*texture2D(image,texuv).rgb,1.);}`);
    const prog=gl.createProgram();gl.attachShader(prog,vs);gl.attachShader(prog,fs);gl.linkProgram(prog);
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));
    const locations={};
    for(const name of ['rightv','upv','dirv','center','lens','shift','image'])locations[name]=gl.getUniformLocation(prog,name);
    for(const name of ['pos','col','uv'])locations[name]=gl.getAttribLocation(prog,name);
    gpu={gl,prog,locations,surface,model:null,meshes:[]};return gpu;
  }
  function drawGPU(model,cam,gpu,w,h) {
    const {gl,surface,prog,locations:u}=gpu;
    if(gl.isContextLost())return false;
    if(surface.width!==w)surface.width=w;if(surface.height!==h)surface.height=h;
    gl.useProgram(prog);gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
    if(gpu.model!==model) {
      for(const m of gpu.meshes){gl.deleteBuffer(m.buf);gl.deleteTexture(m.tex);}
      gpu.meshes=[];
      for(const [image,arr] of model.groups){
        const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(arr),gl.STATIC_DRAW);
        const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
        if(image)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
        else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
        gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gpu.meshes.push({buf,tex,n:arr.length/8});
      }
      gpu.model=model;
    }
    gl.uniform3fv(u.rightv,cam.right);gl.uniform3fv(u.upv,cam.up);gl.uniform3fv(u.dirv,cam.dir);gl.uniform3fv(u.center,cam.target);
    gl.uniform4f(u.lens,cam.dist,cam.tx,cam.ty,0);gl.uniform2f(u.shift,cam.dx,cam.dy);gl.uniform1i(u.image,0);
    gl.activeTexture(gl.TEXTURE0);for(const m of gpu.meshes){
      gl.bindBuffer(gl.ARRAY_BUFFER,m.buf);gl.bindTexture(gl.TEXTURE_2D,m.tex);
      for(const [name,size,offset] of [['pos',3,0],['col',3,12],['uv',2,24]]){
        gl.enableVertexAttribArray(u[name]);gl.vertexAttribPointer(u[name],size,gl.FLOAT,false,32,offset);}
      gl.drawArrays(gl.TRIANGLES,0,m.n);
    }
    return true;
  }
  function path2(g,pts) {g.beginPath();pts.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.closePath()}
  function painter(g,model,cam) {
    const polys=model.polygons.map(f=>{
      const pts=f.pts.map(cam.project);return {f,pts,depth:pts.reduce((sum,p)=>sum+p[2],0)/pts.length};
    }).sort((a,b)=>b.depth-a.depth);
    // Large floor & wall panels form the stage before fine details.
    const deskDepth=poly=>poly.f.tex&&poly.f.pts.every(p=>p[2]<.02)?0:
      poly.f.pts.every(p=>p[2]<.02)?0:
      poly.f.pts.some(p=>p[2]>2.48)&&Math.max(...poly.f.pts.map(p=>p[1]))-Math.min(...poly.f.pts.map(p=>p[1]))<.07?1:2;
    polys.sort((a,b)=>deskDepth(a)-deskDepth(b)||b.depth-a.depth);
    for(const {f,pts} of polys){
      if(f.tex&&pts.length===4) {
        const [a,b,c,d]=pts;
        for(const [p0,p1,p2,second] of [[a,b,c,false],[a,c,d,true]]){
          g.save();path2(g,[p0,p1,p2]);g.clip();const ux=second?c[0]-d[0]:b[0]-a[0],uy=second?c[1]-d[1]:b[1]-a[1];
          const vx=second?d[0]-a[0]:c[0]-b[0],vy=second?d[1]-a[1]:c[1]-b[1];
          g.transform(ux/f.tex.width,uy/f.tex.width,vx/f.tex.height,vy/f.tex.height,a[0],a[1]);g.drawImage(f.tex,0,0);g.restore();}
      } else {path2(g,pts);g.fillStyle='rgb('+f.color.map(v=>Math.round(v*255)).join(',')+')';g.fill();
        g.strokeStyle=g.fillStyle;g.lineWidth=.28;g.stroke();}
    }
  }
  function render(canvas,raw={},view='hero') {
    const c=config(raw),key=JSON.stringify(c);
    if(!activeModel||activeModel.key!==key)activeModel={...build(c),key};
    const {w,h,g}=canvasInfo(canvas);const cam=camera(activeModel,w,h,view);
    const background=g.createLinearGradient(0,0,w*.25,h);background.addColorStop(0,'#edf0ed');background.addColorStop(1,'#d9ddda');
    g.fillStyle=background;g.fillRect(0,0,w,h);
    const xy=[[-c.width/2,-c.depth/2,0],[c.width/2,-c.depth/2,0],[c.width/2,c.depth/2,0],[-c.width/2,c.depth/2,0]].map(cam.project);
    g.save();g.shadowColor='rgba(49,59,55,.37)';g.shadowBlur=Math.max(7,w*.019);g.shadowOffsetY=h*.012;
    path2(g,xy);g.fillStyle='#afb4b0';g.fill();g.restore();
    let rendered=false;
    try{const engine=getGPU();if(engine&&drawGPU(activeModel,cam,engine,canvas.width,canvas.height)){
      g.drawImage(engine.surface,0,0,w,h);rendered=true;}}
    catch {gpu=null;}
    if(!rendered)painter(g,activeModel,cam);
    return canvas;
  }
  function plan(canvas,raw={}) {
    const c=config(raw), l=arrangement(c),{g,w,h}=canvasInfo(canvas);
    const scale=Math.max(.1,Math.min((w-100)/c.width,(h-100)/c.depth));
    const cx=w/2,cy=h/2,X=x=>cx+x*scale,Y=y=>cy-y*scale;
    g.fillStyle='#f4f5ef';g.fillRect(0,0,w,h);
    g.save();
    const spacing=Math.max(14,scale*.25);g.fillStyle='#dce1d9';
    for(let x=cx%spacing;x<w;x+=spacing)for(let y=cy%spacing;y<h;y+=spacing){g.fillRect(x,y,1.1,1.1);}
    function line(x1,y1,x2,y2,col,weight=1){g.strokeStyle=col;g.lineWidth=weight;g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke();}
    function label(s,x,y,size=12,col='#465d50',bold=false){g.font=(bold?'600 ':'500 ')+size+'px '+rootFont;g.fillStyle=col;g.textAlign='center';g.textBaseline='middle';g.fillText(s,x,y);}
    const left=X(-c.width/2),top=Y(c.depth/2),ww=c.width*scale,hh=c.depth*scale;
    g.fillStyle=({gray:'#e5e6df',charcoal:'#d7d9d5',sand:'#e8dfca'})[c.carpet];g.fillRect(left,top,ww,hh);
    g.strokeStyle='#8f9f92';g.lineWidth=1;g.setLineDash([4,4]);g.strokeRect(left,top,ww,hh);g.setLineDash([]);
    for(let x=.5;x<c.width;x+=.5)line(left+x*scale,top,left+x*scale,top+hh,'rgba(255,255,255,.45)');
    for(let y=.5;y<c.depth;y+=.5)line(left,top+y*scale,left+ww,top+y*scale,'rgba(255,255,255,.45)');
    const L=-l.run/2,R=l.run/2, lw=Math.max(4,.062*scale);
    line(X(L),Y(l.back),X(R),Y(l.back),'#345042',lw);
    for(const s of [-1,1]){if(s===-1?!l.left:!l.right)continue; const x=X(s*(R+.031)),end=Y(l.back-1.023);
      line(x,Y(l.back+.031),x,end,'#345042',lw);
      line(x-lw/2,end,x+lw/2,end,'#c6ab73',3);
      if(c.outer)line(x+s*(lw*.58),Y(l.back),x+s*(lw*.58),end,'#79a69a',1.4);}
    for(const d of l.desks) {
      const x=X(d.x-d.w/2),y=Y(d.y+d.d/2),dw=d.w*scale,dh=d.d*scale;
      g.fillStyle=d.info?'#b4c3b0':'#698376';
      g.beginPath();if(g.roundRect)g.roundRect(x,y,dw,dh,Math.min(5,dh*.14));else g.rect(x,y,dw,dh);g.fill();
      if(dw>53&&dh>19)label(d.info?'主推样品台':'试听台 '+String.fromCharCode(65+d.idx),x+dw/2,d.info?y+dh/2:y+dh*.33,Math.max(9,Math.min(12,scale*.12)),d.info?'#2b483a':'#fff',true);
      if(!d.info)for(let i=0;i<d.sets;i++){g.beginPath();g.arc(X(d.x+(i-(d.sets-1)/2)*.424),y+dh*.73,Math.max(2,Math.min(4,scale*.036)),0,Math.PI*2);g.fillStyle='#dce6d2';g.fill();}
    }
    const counters=l.desks.filter(d=>!d.info);
    if(counters.length===2&&w>=445&&h>=235) {
      const a=counters[0].x+counters[0].w/2,b=counters[1].x-counters[1].w/2;
      const y=Y(counters[0].y-counters[0].d/2)-8;
      const col=b-a<.9?'#a45b42':'#486451';
      line(X(a),y,X(b),y,col);
      line(X(a),y-3,X(a),y+3,col);line(X(b),y-3,X(b),y+3,col);
      label('两台间距 '+(b-a).toFixed(2)+' m',X((a+b)/2),y+14,Math.min(12,h*.037),col,true);
    }
    const axis='#829487',ty=top-15,tx=left-16;
    line(left,ty,left+ww,ty,axis);line(left,ty-4,left,ty+4,axis);line(left+ww,ty-4,left+ww,ty+4,axis);
    g.fillStyle='#f4f5ef';g.fillRect(cx-24,ty-10,48,20);label(c.width+' m',cx,ty,12,axis,true);
    line(tx,top,tx,top+hh,axis);line(tx-4,top,tx+4,top,axis);line(tx-4,top+hh,tx+4,top+hh,axis);
    g.save();g.translate(tx,cy);g.rotate(-Math.PI/2);g.fillStyle='#f4f5ef';g.fillRect(-21,-10,42,20);label(c.depth+' m',0,0,12,axis,true);g.restore();
    label('↑   观众入口',cx,top+hh+21,12,'#48644f',true);g.restore();return canvas;
  }
  window.FSPreview=Object.freeze({render,plan});
})();
