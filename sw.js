const C='liftlog6';
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(["./", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable.png"])))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>/^liftlog\d+$/.test(x)&&x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
const FONT=/(^|\.)(fonts\.googleapis\.com|fonts\.gstatic\.com)$/;
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET')return;
  if(FONT.test(u.hostname)){e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{const copy=res.clone();caches.open(C).then(c=>c.put(r,copy));return res})));return}
  if(u.origin!==location.origin)return;
  e.respondWith(fetch(r).then(res=>{if(res.ok){const copy=res.clone();caches.open(C).then(c=>c.put(r,copy))}return res}).catch(()=>caches.match(r,{ignoreSearch:true}).then(m=>m||caches.match('./'))))});
self.addEventListener('push',e=>{let m={};try{m=e.data.json()}catch(x){}
  e.waitUntil(self.registration.showNotification(m.title||'Lift Log',{body:m.body||'',tag:'liftlog',renotify:true,icon:'icon-192.png'}))});
self.addEventListener('notificationclick',e=>{e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(w=>w[0]?w[0].focus():clients.openWindow('./')))});
