'use strict';
const freshScene=(id='plain',image='')=>({id,image,zoom:100,x:50,y:50,nx:50,ny:50});
let gallery=[freshScene()];
function scene(){return gallery.find(s=>s.id===state.photo)||gallery[0]}
function galleryDB(value,id="items"){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('kp-counter-gallery',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('pictures');
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction('pictures',value?'readwrite':'readonly'),store=tx.objectStore('pictures');
   const q=value?store.put(value,id):store.get(id);
   tx.oncomplete=()=>{resolve(q.result);db.close()};tx.onabort=()=>reject(tx.error);
  };
 });
}
function showGallery(){
 const s=scene();
 el('gallery').replaceChildren();
 for(const item of gallery){
  const b=document.createElement('button');b.className=item===s?'chosen':'';
  if(item.image)b.style.backgroundImage='url("'+item.image+'")';else b.textContent='Plain';
  b.setAttribute('aria-label',item.image?'Wallpaper '+gallery.indexOf(item):'Plain background');
  b.onclick=()=>{state.photo=item.id;showGallery();save()};
  el('gallery').append(b);
 }
 for(const k of ['x','y','nx','ny','zoom'])el(k).value=s[k];
 layout();
}
function layout(){
 const s=scene(),style=document.body.style;
 style.setProperty('--photo',s.image?'url("'+s.image+'")':'none');
 style.setProperty('--zoom',s.zoom/100);
 style.setProperty('--anchor',s.x+'% '+s.y+'%');
 style.setProperty('--nx',s.nx+'%');style.setProperty('--ny',s.ny+'%');
 style.setProperty('--shift','translate(-'+s.nx+'%,-'+s.ny+'%)');
 el('preview').style.backgroundColor=state.bg;el('preview').style.color=state.ink;
}
async function storeGallery(){
 try{save();await galleryDB(gallery,active().pid||"items")}catch{el('error').textContent='Wallpaper storage unavailable. Free space and try again.';throw Error('Wallpaper storage unavailable')}
}
const galleryReady=(async()=>{
 const previous=localStorage.getItem(key+'-photo');
 try{
  const items=await galleryDB();
  if(items?.length)gallery=items;
  else if(previous){state.photo=crypto.randomUUID();gallery.push(freshScene(state.photo,previous));await storeGallery();localStorage.removeItem(key+'-photo')}
 }catch{el('error').textContent='Wallpaper storage unavailable'}
 showGallery();
 if(typeof loadProfile==='function')await loadProfile(true);
})();
for(const k of ['x','y','nx','ny','zoom']){
 el(k).oninput=e=>{scene()[k]=+e.target.value;layout()};
 el(k).onchange=storeGallery;
}
el('center').onclick=()=>{const s=scene();Object.assign(s,freshScene(s.id,s.image));showGallery();storeGallery()};
el('photo').onclick=()=>el('image').click();
el('clear').onclick=()=>{
 const s=scene();if(!s.image||!confirm('Delete this photo from the gallery? This change syncs to your other devices.'))return;
 gallery=gallery.filter(v=>v!==s);state.photo='plain';showGallery();storeGallery();
};
el('image').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;e.target.value='';
 if(gallery.length>=13)return alert('Remove a wallpaper to add another. The gallery stores 12 photos.');
 const url=URL.createObjectURL(f);
 try{
  const img=new Image();img.src=url;await img.decode();
  const c=document.createElement('canvas');let scale=Math.min(1,1500/Math.max(img.width,img.height)),data;
  do{c.width=img.width*scale;c.height=img.height*scale;c.getContext('2d').drawImage(img,0,0,c.width,c.height);data=c.toDataURL('image/jpeg',.78);scale*=.8}while(data.length>850000);
  state.photo=crypto.randomUUID();gallery.push(freshScene(state.photo,data));showGallery();await storeGallery();
 }catch{alert('Unable to save this wallpaper. Try a smaller JPEG.')}finally{URL.revokeObjectURL(url)}
};
