'use strict';
const configPath='./firebase-config.json';
const makePid=name=>'p_'+btoa(unescape(encodeURIComponent(name.trim().toLowerCase()))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
function identify(a){
 a.pid ||= makePid(a.name);
 for(const r of a.rows){r.id ||= 's_'+a.pid+'_'+r.start;r.device ||= 'Earlier session'}
 a.edits ||= [];
 const delta=(a.adjustment||0)-a.edits.reduce((v,e)=>v+e.count,0);
 if(delta)a.edits.push({id:a.tracked?'e_'+crypto.randomUUID():'e_'+a.pid+'_'+delta,count:delta,start:Date.now(),device:deviceName()});
 a.tracked=true;
}
function chooseProfile(){
 identify(active());
 state.selection={pid:active().pid,start:Date.now()};save();
 if(typeof sync==='function')sync();
}
function applyRemovals(){
 const gone=state.removed||{};
 for(const a of state.profiles){
  const s=current.get(a);
  if(s&&gone[s.row.id])current.delete(a);
  a.rows=a.rows.filter(r=>!gone[r.id]);
  a.edits=(a.edits||[]).filter(e=>{if(!gone[e.id])return true;a.adjustment-=e.count;return false});
  if(current.has(a))s.prior=a.rows.reduce((v,r)=>v+(r===s.row?0:r.count),0);
 }
 session();
}
function mergeEvents(events){
 state.profiles.forEach(identify);
 const byId=new Map(state.profiles.map(a=>[a.pid,a]));
 for(const [id,e] of Object.entries(events)){
  if(e.kind==='settings'||e.kind==='selection')continue;
  if(e.kind==='removed'){state.removed ||= {};state.removed[id]=e.pid;continue}
  let a=byId.get(e.pid);
  if(!a){
   a={pid:e.pid,name:e.name,rows:[],edits:[],adjustment:0,tracked:true};
   state.profiles.push(a);byId.set(e.pid,a);
  }
  if(e.kind==='profile'&&!a.renamed)a.name=e.name;
  if(e.kind==='edit'&&!a.edits.some(x=>x.id===id)){
   a.edits.push({id,count:e.count,start:e.start,device:e.device});a.adjustment=(a.adjustment||0)+e.count;
  }
  if(e.kind==='session'){
   const r=a.rows.find(x=>x.id===id);
   if(!r)a.rows.push({id,start:e.start,end:e.end,count:e.count,device:e.device});
   else {r.count=Math.max(r.count,e.count);r.end=Math.max(r.end,e.end)}
  }
 }
 applyRemovals();
 const pick=events.selected;
 if(pick&&pick.kind==='selection'&&(!state.selection||pick.start>=state.selection.start)){
  const index=state.profiles.findIndex(a=>a.pid===pick.pid);
  if(index>=0){
   delete state.selection;
   if(index!==state.index){tick();state.index=index;session();refreshProfiles();render()}
  }
 }
 for(const a of state.profiles){
  a.rows.sort((x,y)=>y.start-x.start);
  const s=current.get(a);if(s)s.prior=a.rows.reduce((v,r)=>v+(r===s.row?0:r.count),0);
 }
}
function changes(remote){
 const out={};
 const special=(kind,pid,start=0)=>({kind,pid,start,end:start,count:0,name:'',device:'',updated:{'.sv':'timestamp'}});
 if(state.selection&&(!remote.selected||remote.selected.start<state.selection.start))out.selected=special('selection',state.selection.pid,state.selection.start);
 for(const [id,pid] of Object.entries(state.removed||{}))if(remote[id]?.kind!=='removed')out[id]=special('removed',pid);
 for(const a of state.profiles){
  identify(a);
  function put(id,kind,r){
   const e=remote[id];if(e?.kind==="removed"||state.removed?.[id])return;
   if(e&&(kind==='profile'?e.name===a.name:kind==='edit'||(e.count>=r.count&&e.end>=r.end)))return;
   out[id]={kind,pid:a.pid,name:a.name,device:r.device||deviceName(),start:r.start||0,end:r.end||r.start||0,count:r.count||0,updated:{'.sv':'timestamp'}};
  }
  put(a.pid,'profile',{});
  for(const r of a.rows)put(r.id,'session',r);
  for(const e of a.edits)put(e.id,'edit',e);
 }
 return out;
}
let auth,provider,config,busy=false,cursor=0,remote={},signed=null;
function cloudStatus(label,msg){el('badge').textContent=label;el('badge').setAttribute('data-state',label);el('cloudState').textContent=msg}
function snapshot(){
 const {rate,speed,bg,ink,volume=65,sound=false,vibe=false,ms=40,mode='auto',hover=true}=state;
 return {rate,speed,bg,ink,volume,sound,vibe,ms,mode,hover,photo:scene().id,gallery,revision:crypto.randomUUID()};
}
async function applySettings(v){
 if(!v||!v.gallery?.length||v.gallery.length>13||v.gallery.some(s=>s.image&&!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.image)))throw Error('Invalid wallpaper collection');
 await galleryDB(v.gallery);gallery=v.gallery;
 for(const k of ['rate','speed','bg','ink','sound','vibe','ms','mode','hover','photo','revision'])state[k]=v[k];
 state.volume=v.volume||65;el('volume').value=state.volume;state.speed=Math.round(state.speed/10)*10;
 if(playing||holding)state.mode='auto';
 el('sound').checked=state.sound;el('vibe').checked=!!navigator.vibrate&&state.vibe;
 el('ms').value=state.ms;el('length').textContent=state.ms+' ms';el('mode').value=state.mode;
 showGallery();setup();
}
async function sync(){
 if(!signed||busy)return;
 busy=true;
 const user=signed;
 try{
  await galleryReady;
  if(state.owner&&state.owner!==user.uid)throw Error('This counter belongs to another account. Sign in with the original Google account.');
  const token=await user.getIdToken();
  async function db(path,body){
   const url=config.databaseURL.replace(/\/$/,'')+'/counter/'+user.uid+(path.startsWith('.')?'':'/')+path+(path.includes('?')?'&':'?')+'auth='+encodeURIComponent(token);
   const res=await fetch(url,{method:body?'PATCH':'GET',body:body?JSON.stringify(body):undefined,keepalive:!!body&&JSON.stringify(body).length<18000,cache:'no-store',referrerPolicy:'no-referrer'});
   if(!res.ok)throw Error('Database response '+res.status);
   return body?null:res.json();
  }
  const diff=await db('events.json'+(cursor?'?orderBy=%22updated%22&startAt='+cursor:''))||{};
  if(user!==signed)return;
  state.owner=user.uid;
  for(const [id,e] of Object.entries(diff)){remote[id]=e;cursor=Math.max(cursor,e.updated)}
  mergeEvents(remote);save();
  const delta=changes(remote),patch={};
  for(const [id,e] of Object.entries(delta))patch['events/'+id]=e;
  const push=state.sendSettings;
  if(push){
   const v=snapshot();patch.settings=v;
   patch['events/settings']={kind:'settings',pid:v.revision,name:'',device:deviceName(),start:0,end:0,count:0,updated:{'.sv':'timestamp'}};
  }
  if(Object.keys(patch).length){
   await db('.json?print=silent',patch);
   Object.assign(remote,delta);
   if(delta.selected&&state.selection?.start===delta.selected.start)delete state.selection;
   if(push){state.revision=patch.settings.revision;if(state.sendSettings===push)delete state.sendSettings}
  }
  for(const a of state.profiles)if(remote[a.pid]?.name===a.name)a.renamed=false;
  if(!push&&!state.sendSettings&&remote.settings&&remote.settings.pid!==state.revision)await applySettings(await db('settings.json'));
  if(typeof refreshProfiles==="function")refreshProfiles();else {el("profile").replaceChildren(...state.profiles.map((a,i)=>new Option(a.name,i)));el("profile").value=state.index;}
  save();render();cloudStatus('Synced',user.email+' · '+deviceName()+' · '+new Date().toLocaleTimeString('en-US'));
 }catch(e){cloudStatus('Pending',e.message+' · Saved locally. Retrying automatically.')}
 finally{busy=false}
}
async function connect(){
 try{
  config=await (await fetch(configPath)).json();
  const base='https://www.gstatic.com/firebasejs/11.10.0/';
  const [{initializeApp},sdk]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js')]);
  auth=sdk.getAuth(initializeApp(config));provider=new sdk.GoogleAuthProvider();
  sdk.onAuthStateChanged(auth,u=>{
   signed=u;remote={};cursor=0;
   el('syncNow').hidden=el('sendSettings').hidden=!u;
   el('signin').textContent=u?'Sign out':'Sign in with Google';
   if(u)sync();else cloudStatus('Local','Sign in to merge local history with this Google account. Sign out leaves a local copy.');
  });
  el('signin').onclick=async()=>{
   try{if(signed){delete state.sendSettings;save();await sdk.signOut(auth);}else await sdk.signInWithPopup(auth,provider)}
   catch(e){cloudStatus('Sign-in failed',e.code+' · Allow pop-ups and try again.')}
  };
 }catch{cloudStatus('Offline','Connect to the internet and retry Google sign-in.')}
}
function startCloud(){
 state.profiles.forEach(identify);
 el('syncNow').onclick=()=>{if(!busy){cursor=0;sync()}};
 el('sendSettings').onclick=()=>{if(confirm('Replace settings and saved wallpapers on your other devices?')){state.sendSettings=Date.now();save();cloudStatus('Queued','Settings will upload when connected.');sync()}};
 el('signin').onclick=connect;connect();
 setInterval(()=>{if(!document.hidden)sync()},15000);
 window.addEventListener('online',()=>auth?sync():connect());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();else if(signed)sync()});
}
if(typeof window.addEventListener==='function')startCloud();
