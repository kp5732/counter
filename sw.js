const cacheName='kp-counter-v10';
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(['./','./index.html','./app.webmanifest','./icon192.png','./icon512.png','./pip.js?v=10','./sync.js?v=10','./gallery.js?v=10'])).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return;
 e.respondWith((async()=>{
  const c=await caches.open(cacheName);
  try{
   const response=await fetch(e.request);
   if(response.ok)await c.put(e.request,response.clone());
   return response;
  }catch{
   return (await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==='navigate'?c.match('./index.html'):Response.error());
  }
 })());
});
