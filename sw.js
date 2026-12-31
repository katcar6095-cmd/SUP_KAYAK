/* Mise à jour automatique : toujours la dernière version en ligne, la copie gardée ne sert que sans réseau */
const CACHE='kayak';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(clients.claim()));
self.addEventListener('fetch',e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=='GET'||!(u.origin===location.origin||u.hostname==='cdnjs.cloudflare.com'))return;
 const key=u.origin+u.pathname;
 e.respondWith((async()=>{
  const c=await caches.open(CACHE);
  try{
   const rep=await fetch(r.url,{cache:'no-store',signal:AbortSignal.timeout(6000)});
   if(rep.ok)await c.put(key,rep.clone());
   return rep;
  }catch(err){const old=await c.match(key);if(old)return old;throw err}
 })());
});
