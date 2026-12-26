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
  if(e.kind==='device'){
   state.deviceNames ||= {};
   if(e.start>(state.deviceNames[e.device]?.start||0))state.deviceNames[e.device]={name:e.name,start:e.start};
   continue;
  }
  if(['run','look','daily','visibility'].includes(e.kind))continue;
  if(e.kind==='settings'||e.kind==='selection')continue;
  if(e.kind==='removed'){state.removed ||= {};state.removed[id]=e.pid;continue}
  let a=byId.get(e.pid);
  if(!a){
   a={pid:e.pid,name:e.name,rows:[],edits:[],adjustment:0,tracked:true};
   state.profiles.push(a);byId.set(e.pid,a);
  }
  if(e.kind==='profile'&&!a.renamed)a.name=e.name;
  if(e.kind==='edit'&&!a.edits.some(x=>x.id===id)){
   a.edits.push({id,day:e.day,today:e.today,count:e.count,start:e.start,device:e.device});a.adjustment=(a.adjustment||0)+e.count;
  }
  if(e.kind==='session'){
   const r=a.rows.find(x=>x.id===id);
   if(!r)a.rows.push({id,day:e.day,today:e.today,start:e.start,end:e.end,count:e.count,device:e.device});
   else {if(e.count>=r.count&&e.day){r.day=e.day;r.today=e.today}r.count=Math.max(r.count,e.count);r.end=Math.max(r.end,e.end)}
  }
 }
 for(const a of state.profiles)for(const kind of ['daily','visibility']){
  const e=events[kind+'_'+a.pid];if(e&&e.start>(a[kind]?.start||0))a[kind]=e;
 }
 applyRemovals();
 const pick=events.selected;
 if(pick&&pick.kind==='selection'&&(!state.selection||pick.start>=state.selection.start)){
  const index=state.profiles.findIndex(a=>a.pid===pick.pid&&!a.visibility?.count);
  if(index>=0){
   delete state.selection;
   if(index!==state.index){switchProfile(index)}
  }
 }
 for(const a of state.profiles){
  if(a.visibility?.count&&a===active()){const i=state.profiles.findIndex(p=>!p.visibility?.count);if(i>=0)switchProfile(i)}
  a.rows.sort((x,y)=>y.start-x.start);
  const s=current.get(a);if(s)s.prior=a.rows.reduce((v,r)=>v+(r===s.row?0:r.count),0);
 }
}
function changes(remote){
 const out={};
 const special=(kind,pid,start=0)=>({kind,pid,start,end:start,count:0,name:'',device:'',updated:{'.sv':'timestamp'}});
 for(const [id,d] of Object.entries(state.deviceNames||{})){
  const key='device_'+makePid(id);
  if(d.start>(remote[key]?.start||0))out[key]={...special('device',active().pid,d.start),name:d.name,device:id};
 }
 if(state.selection&&(!remote.selected||remote.selected.start<state.selection.start))out.selected=special('selection',state.selection.pid,state.selection.start);
 for(const [id,pid] of Object.entries(state.removed||{}))if(remote[id]?.kind!=='removed')out[id]=special('removed',pid);
 for(const a of state.profiles){
  identify(a);
  for(const kind of ['daily','visibility']){
   const v=a[kind],key=kind+'_'+a.pid;
   if(v&&v.start>(remote[key]?.start||0))out[key]={...special(kind,a.pid,v.start),count:v.count,name:v.name||''};
  }
  function put(id,kind,r){
   const e=remote[id];if(e?.kind==="removed"||state.removed?.[id])return;
   if(e&&(kind==='profile'?e.name===a.name:kind==='edit'||(e.count>=r.count&&e.end>=r.end)))return;
   out[id]={day:r.day,today:r.today,kind,pid:a.pid,name:a.name,device:r.device||deviceName(),start:r.start||0,end:r.end||r.start||0,count:r.count||0,updated:{'.sv':'timestamp'}};
  }
  put(a.pid,'profile',{});
  for(const r of a.rows)put(r.id,'session',r);
  for(const e of a.edits)put(e.id,'edit',e);
 }
 return out;
}
let auth,provider,config,busy=false,cursor=0,remote={},signed=null;
function cloudStatus(label,msg){el('badge').textContent=label;el('badge').setAttribute('data-state',label);el('cloudState').textContent=msg}
let loaded,signature='',lastUse=Date.now(),noticeTimer,firstSync=true;
function notifyUser(msg){
 el('notice').textContent=msg;
 if(typeof setTimeout==='function'){clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>el('notice').textContent='',3200)}
}
function snapshot(){
 const {rate,speed,bg,ink,volume=65,sound=false,vibe=false,ms=40,mode='auto',hover=false,toneId=0,palettes=[]}=state;
 return {toneId,palettes,rate,speed,bg,ink,volume,sound,vibe,ms,mode,hover,photo:scene().id,gallery,revision:crypto.randomUUID()};
}
function captureLook(force=false){
 if(loaded!==active()||typeof gallery==='undefined')return;
 const a=active(),v=snapshot(),{gallery:photos,revision,...prefs}=v;
 const sig=JSON.stringify([prefs,photos.map(({image,...s})=>s)]);
 if(!force&&sig===signature)return;
 if(signature||force){a.lookTime=Date.now();a.dirty=true}
 signature=sig;a.prefs={...prefs,revision};
 galleryDB(photos,a.pid).catch(()=>notifyUser('Wallpaper save failed'));
}
function colors(){
 const pairs=state.palettes||[];
 el('pal').replaceChildren(new Option('Colors · '+pairs.length+'/10',''),...pairs.map((v,i)=>new Option((i+1)+' · '+v.bg+' / '+v.ink,i)));
 el('pal').value='';
}
el('keepColors').onclick=()=>{
 const pairs=state.palettes ||= [];
 if(pairs.length>=10)return alert('Remove a pair before saving another.');
 pairs.push({bg:state.bg,ink:state.ink});colors();save()
};
el('pal').onchange=e=>{const v=state.palettes?.[e.target.value];if(v){state.bg=v.bg;state.ink=v.ink;setup()}};
el('dropColors').onclick=()=>{if(el('pal').value!==''){state.palettes.splice(+el('pal').value,1);colors();save()}};
async function loadProfile(initial=false){
 if(typeof galleryDB!=='function')return;
 const a=active();identify(a);loaded=null;
 const v=a.prefs;
 if(initial&&!v){loaded=a;captureLook();colors();save();return}
 const defaults={bg:'#161b24',ink:'#ffffff',rate:60,speed:100,mode:'auto',ms:40,volume:65,photo:'plain',hover:false,sound:false,vibe:false,toneId:0,palettes:[]};
 const items=v?await galleryDB(null,a.pid).catch(()=>{notifyUser('Wallpaper unavailable');return null}):null;
 if(a!==active())return;
 await applySettings({...defaults,...v,gallery:items||[freshScene()]},true);
}
async function applySettings(v,local=false){
 if(!v||!v.gallery?.length||v.gallery.length>13||v.gallery.some(s=>s.image&&!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.image)))throw Error('Invalid wallpaper collection');
 const a=active();identify(a);loaded=null;
 gallery=v.gallery;
 state.palettes=v.palettes||[];state.toneId=v.toneId||0;
 for(const k of ['rate','speed','bg','ink','sound','vibe','ms','mode','hover','photo','revision'])state[k]=v[k];
 state.volume=v.volume||65;el('volume').value=state.volume;state.speed=Math.round(state.speed/10)*10;
 if(state.mode!=='auto')playing=false;
 if(state.mode!=='hold')holding=false;
 if(!playing&&!holding&&state.mode!=='tap')stopWatching();
 el('sound').checked=state.sound;el('vibe').checked=!!navigator.vibrate&&state.vibe;
 el('ms').value=state.ms;el('length').textContent=state.ms+' ms';el('mode').value=state.mode;
 checkFeedback();colors();showGallery();loaded=a;signature='';captureLook();a.prefs.revision=v.revision||a.prefs.revision;setup();
 if(!local)await galleryDB(gallery,a.pid);
}
// A single running profile watches its owner. Idle clients have no open stream.
let run=null;
function stopWatching(){
 const old=run;run=null;
 if(old){old.stream?.close();old.cancel?.abort();if(old.timer)clearTimeout(old.timer)}
}
function checkOwner(e){
 if(!run||!run.stamp||e?.kind!=='run'||e.pid!==run.pid||e.device===run.id||e.start<run.stamp)return;
 stopWatching();playing=holding=false;holds.clear();save();render();notifyUser('Paused · another device started');
}
function takeRun(tap=false){
 if(!signed||state.owner&&state.owner!==signed.uid)return;
 identify(active());
 if(run&&run.pid!==active().pid)stopWatching();
 if(!run)run={pid:active().pid,id:crypto.randomUUID(),stamp:0};
 if(tap){
  clearTimeout(run.timer);run.timer=setTimeout(stopWatching,15000)
 }
 if(!run.stream&&!run.pending)watchRun(run);
}
async function watchRun(r){
 r.pending=true;
 try{
  const user=signed,token=await user.getIdToken();
  if(run!==r||signed!==user)return;
  const url=config.databaseURL.replace(/\/$/,'')+'/counter/'+user.uid+'/events/run_'+r.pid+'.json?auth='+encodeURIComponent(token);
  if(!r.stamp){
   r.cancel=new AbortController();
   const res=await fetch(url,{method:'PUT',signal:r.cancel.signal,referrerPolicy:'no-referrer',
    body:JSON.stringify({kind:'run',pid:r.pid,name:deviceName(),device:r.id,start:{'.sv':'timestamp'},end:0,count:0,updated:{'.sv':'timestamp'}})});
   if(!res.ok)throw Error('Handoff failed');
   r.stamp=(await res.json()).start;
  }
  if(run!==r||signed!==user||typeof EventSource==='undefined')return;
  const stream=r.stream=new EventSource(url);
  stream.addEventListener('put',event=>{if(run===r)checkOwner(JSON.parse(event.data).data)});
  stream.onerror=()=>{stream.close();r.stream=null};
 }catch{if(run===r)notifyUser('Offline · handoff pending')}
 finally{r.pending=false}
}
async function sync(){
 if(!signed||busy)return;
 busy=true;
 if(firstSync)notifyUser('Syncing…');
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
  if(run)checkOwner(remote['run_'+run.pid]);
  mergeEvents(remote);save();
  if(playing||holding)takeRun();
  const delta=changes(remote),patch={};
  for(const [id,e] of Object.entries(delta))patch['events/'+id]=e;
  if(Object.keys(patch).length){
   await db('.json?print=silent',patch);
   Object.assign(remote,delta);
   if(delta.selected&&state.selection?.start===delta.selected.start)delete state.selection;
  }
  if(state.sendSettings){captureLook(true);delete state.sendSettings}
  for(const a of state.profiles){
   const key='look_'+a.pid,meta=remote[key];
   if(!meta&&a.prefs&&!a.dirty){a.lookTime=1;a.dirty=true}
   if(a.dirty&&(!meta||meta.start<a.lookTime)){
    const prefs=a.prefs,photos=a===loaded?gallery:await galleryDB(null,a.pid);
    if(!photos)throw Error('Missing local wallpaper');
    const marker={kind:'look',pid:a.pid,name:prefs.revision,device:deviceName(),start:a.lookTime,end:0,count:0,updated:{'.sv':'timestamp'}};
    await db('.json?print=silent',{['looks/'+a.pid]:{...prefs,gallery:photos},['events/'+key]:marker});
    remote[key]=marker;if(a.prefs===prefs)a.dirty=false;
   }else if(meta&&meta.name!==a.prefs?.revision&&meta.start>=(a.lookTime||0)){
    const v=await db('looks/'+a.pid+'.json');
    if(!v||!v.gallery?.length||v.revision!==meta.name||meta.start<(a.lookTime||0)||user!==signed)continue;
    const {gallery:photos,...prefs}=v;
    if(a===active())await applySettings(v);
    else {await galleryDB(photos,a.pid);a.prefs=prefs}
    if(a.prefs?.revision===v.revision){a.lookTime=meta.start;a.dirty=false}
   }else if(meta?.name===a.prefs?.revision)a.dirty=false;
  }

  for(const a of state.profiles)if(remote[a.pid]?.name===a.name)a.renamed=false;

  if(typeof refreshProfiles==="function")refreshProfiles();else {el("profile").replaceChildren(...state.profiles.map((a,i)=>new Option(a.name,i)));el("profile").value=state.index;}
  save();render();if(firstSync)notifyUser('Sync complete');firstSync=false;cloudStatus('Synced',user.email+' · '+deviceTitle(deviceName())+' · '+new Date().toLocaleTimeString('en-US'));
  }catch(e){notifyUser('Sync failed · saved locally');cloudStatus('Pending',e.message+' · Saved locally. Retrying automatically.')}
 finally{busy=false}
}
async function connect(){
 try{
  config=await (await fetch(configPath)).json();
  const base='https://www.gstatic.com/firebasejs/11.10.0/';
  const [{initializeApp},sdk]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js')]);
  auth=sdk.getAuth(initializeApp(config));provider=new sdk.GoogleAuthProvider();
  sdk.onAuthStateChanged(auth,u=>{
   stopWatching();signed=u;remote={};cursor=0;
   el('syncNow').hidden=el('sendSettings').hidden=!u;
   el('signin').textContent=u?'Sign out':'Sign in with Google';
   if(u){firstSync=true;sync()}else cloudStatus('Local','Sign in to merge local history with this Google account. Sign out leaves a local copy.');
  });
  el('signin').onclick=async()=>{
   try{if(signed){delete state.sendSettings;save();await sdk.signOut(auth);}else await sdk.signInWithPopup(auth,provider)}
   catch(e){cloudStatus('Sign-in failed',e.code+' · Allow pop-ups and try again.')}
  };
 }catch{if(state.owner)notifyUser('Sync unavailable · saved locally');cloudStatus('Offline','Connect to the internet and retry Google sign-in.')}
}
function startCloud(){
 state.profiles.forEach(identify);
 galleryReady.then(()=>{if(!loaded)return loadProfile(true)}).catch(()=>notifyUser('Profile storage unavailable'));
 el('syncNow').onclick=()=>{if(!busy){cursor=0;sync()}};
 el('sendSettings').onclick=()=>{if(confirm('Replace this profile’s settings and saved wallpapers on your other devices?')){captureLook(true);save();cloudStatus('Queued','Settings will upload when connected.');sync()}};
 el('signin').onclick=connect;connect();
 for(const event of ['pointerdown','keydown','change','scroll'])document.addEventListener(event,()=>{lastUse=Date.now();if(event==='pointerdown')unlock()},{passive:true});
 setInterval(()=>{if((!document.hidden||pipActive)&&(playing||holding||Date.now()-lastUse<60000))sync()},15000);
 window.addEventListener('online',()=>auth?sync():connect());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){lastUse=Date.now();firstSync=true;sync()}else if(signed)sync()});
}
if(typeof window.addEventListener==='function')startCloud();
