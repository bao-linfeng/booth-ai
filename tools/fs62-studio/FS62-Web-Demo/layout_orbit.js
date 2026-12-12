import {
  Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, Raycaster,
  Scene, Vector2, Vector3, WebGLRenderer
} from 'three';
import { GLTFLoader } from './vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from './vendor/three/examples/jsm/controls/OrbitControls.js';

function disposeModel(model){
  const geometries=new Set(),materials=new Set(),textures=new Set(),images=new Set();
  model.traverse(obj=>{
    if(!obj.isMesh)return;
    geometries.add(obj.geometry);
    for(const material of [obj.material].flat()){
      materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
    }
  });
  for(const geometry of geometries)geometry.dispose();
  for(const material of materials)material.dispose();
  for(const texture of textures){
    texture.dispose();
    if(texture.source.data?.close)images.add(texture.source.data);
  }
  for(const image of images)image.close();
}

export function createOrbit(canvas,onPick){
  const renderer=new WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6));
  const scene=new Scene(),camera=new PerspectiveCamera(38,1,.05,150);
  scene.add(new HemisphereLight(0xffffff,0xa8b9b2,2.1));
  for(const [x,y,z,brightness] of [[-3,7,4,1.8],[4,5,-4,1.05]]){
    const light=new DirectionalLight(0xffffff,brightness);
    light.position.set(x,y,z);
    scene.add(light);
  }
  const controls=new OrbitControls(camera,canvas);
  controls.enablePan=false;
  controls.minPolarAngle=.12;
  controls.maxPolarAngle=Math.PI/2-.035;
  controls.rotateSpeed=.78;
  const loader=new GLTFLoader(),raycaster=new Raycaster();
  const angle=new Vector2(),bounds=new Box3();
  const defaultDirection=new Vector3(.72,.62,1).normalize();
  const faceMeshes=new Map(),highlightMaterials=new Map();
  const meshes=[];
  let model=null,stamp=0,selected='',pointer=null;

  function draw(){
    if(canvas.clientWidth&&canvas.clientHeight&&model)renderer.render(scene,camera);
  }
  controls.addEventListener('change',draw);
  new ResizeObserver(resize).observe(canvas);

  function resize(){
    const {clientWidth:width,clientHeight:height}=canvas.parentElement;
    if(!width||!height)return;
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
    renderer.setSize(width,height,false);
    draw();
  }

  function reset(){
    if(!model)return;
    const target=bounds.getCenter(new Vector3());
    const size=bounds.getSize(new Vector3());
    // Fit the visible bounds in the starting perspective for both wide and narrow windows.
    const right=new Vector3().crossVectors(camera.up,defaultDirection).normalize();
    const up=new Vector3().crossVectors(defaultDirection,right);
    const v=Math.tan(camera.fov*Math.PI/360)*.83,h=v*camera.aspect;
    let distance=0;
    for(const x of [bounds.min.x,bounds.max.x])
      for(const y of [bounds.min.y,bounds.max.y])
        for(const z of [bounds.min.z,bounds.max.z]){
          const point=new Vector3(x,y,z).sub(target);
          distance=Math.max(distance,point.dot(defaultDirection)+
            Math.max(Math.abs(point.dot(right))/h,Math.abs(point.dot(up))/v));
        }
    controls.minDistance=Math.max(.15,size.length()*.12);
    controls.maxDistance=Math.max(distance*2.7,size.length()*2.7);
    camera.far=controls.maxDistance+size.length()*2;
    camera.updateProjectionMatrix();
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(defaultDirection,distance);
    controls.update();
    draw();
  }

  function highlight(id){
    for(const [mesh,original] of highlightMaterials){
      for(const mat of [mesh.material].flat())mat.dispose();
      mesh.material=original;
    }
    highlightMaterials.clear();
    selected=id;
    for(const mesh of faceMeshes.get(id)||[]){
      const tinted=material=>{
        const copy=material.clone();
        copy.emissive?.setHex(0x32b998);
        copy.emissiveMap=null;
        copy.emissiveIntensity=.55;
        return copy;
      };
      highlightMaterials.set(mesh,mesh.material);
      mesh.material=Array.isArray(mesh.material)?mesh.material.map(tinted):tinted(mesh.material);
    }
    draw();
  }

  function clear(){
    stamp++;
    if(!model)return;
    scene.remove(model);
    for(const [mesh,original] of highlightMaterials){
      for(const material of [mesh.material].flat())material.dispose();
      mesh.material=original;
    }
    highlightMaterials.clear();
    disposeModel(model);
    model=null;
    meshes.length=0;
    faceMeshes.clear();
    renderer.clear();
  }

  async function load(source){
    const direction=model?camera.position.clone().sub(controls.target):null;
    const oldSize=model?bounds.getSize(new Vector3()).length():1;
    clear();
    const request=stamp;
    const {scene:result}=await loader.loadAsync(source);
    if(request!==stamp){disposeModel(result);return false;}
    model=result;
    scene.add(model);
    model.updateMatrixWorld(true);
    bounds.setFromObject(model);
    model.traverse(obj=>{
      if(!obj.isMesh)return;
      meshes.push(obj);
      if(!obj.geometry.boundingBox)obj.geometry.computeBoundingBox();
      if(obj.isInstancedMesh)obj.computeBoundingSphere();
      let target=obj;
      while(target&&!target.userData.fs62_face)target=target.parent;
      const id=target?.userData.fs62_face;
      if(id){
        obj.userData.artworkId=id;
        if(!faceMeshes.has(id))faceMeshes.set(id,[]);
        faceMeshes.get(id).push(obj);
      }
    });
    resize();
    reset();
    if(direction){
      camera.position.copy(controls.target).addScaledVector(direction,bounds.getSize(new Vector3()).length()/oldSize);
      controls.update();
    }
    highlight(selected);
    return true;
  }

  canvas.addEventListener('pointerdown',event=>{
    if(pointer){pointer=null;return;}
    if(event.isPrimary&&event.button===0)pointer={id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  canvas.addEventListener('pointermove',event=>{
    if(event.pointerId===pointer?.id&&Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)>5)pointer=null;
  });
  canvas.addEventListener('pointercancel',()=>{pointer=null;});
  canvas.addEventListener('pointerup',event=>{
    const click=pointer?.id===event.pointerId;
    pointer=null;
    if(!click||!model)return;
    const rect=canvas.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>=rect.right||event.clientY<rect.top||event.clientY>=rect.bottom)return;
    angle.set((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2);
    raycaster.setFromCamera(angle,camera);
    const hit=raycaster.intersectObjects(meshes,false)[0];
    if(hit?.object.userData.artworkId)onPick?.(hit.object.userData.artworkId);
  });
  canvas.addEventListener('keydown',event=>{
    if(!model)return;
    const delta={ArrowLeft:[-.16,0],ArrowRight:[.16,0],ArrowUp:[0,-.12],ArrowDown:[0,.12]}[event.key];
    if(!delta)return;
    event.preventDefault();
    const offset=camera.position.clone().sub(controls.target);
    const radius=offset.length(),theta=Math.atan2(offset.x,offset.z)+delta[0];
    const phi=Math.acos(offset.y/radius)+delta[1];
    offset.setFromSphericalCoords(radius,phi,theta);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  });
  return {load,clear,highlight,reset};
}
