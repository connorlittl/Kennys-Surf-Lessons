import puppeteer from 'puppeteer';
const OUT = process.argv[2];
const b = await puppeteer.launch({ executablePath:'/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args:['--no-sandbox','--disable-dev-shm-usage'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs=[]; p.on('pageerror',e=>errs.push(e.message));

const setVal = (sel, v) => p.evaluate((s,val)=>{
  const el=document.querySelector(s); if(!el) return false;
  const proto = el.tagName==='TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype,'value').set.call(el,val);
  el.dispatchEvent(new Event('input',{bubbles:true})); return true;
}, sel, v);

await p.goto('http://localhost:4400/', { waitUntil:'networkidle2' });
await new Promise(r=>setTimeout(r,1600));
await p.evaluate(()=>{
  const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
  const i=[...document.querySelectorAll('input')];
  set.call(i[0],'connor@example.com'); i[0].dispatchEvent(new Event('input',{bubbles:true}));
  set.call(i[1],'tonight-demo-1'); i[1].dispatchEvent(new Event('input',{bubbles:true}));
});
await new Promise(r=>setTimeout(r,300));
await p.evaluate(()=>[...document.querySelectorAll('[role="button"]')].find(e=>e.innerText.includes('Log in')).click());
await new Promise(r=>setTimeout(r,2500));

// Chat tab -> open the first room
await p.evaluate(()=>[...document.querySelectorAll('a[role="tab"]')].find(a=>a.getAttribute('href')==='/chats').click());
await new Promise(r=>setTimeout(r,1600));
const opened = await p.evaluate(()=>{
  const row=[...document.querySelectorAll('[role="button"]')].find(e=>/Mavericks/.test(e.innerText||''));
  if(!row) return false; row.click(); return true;
});
await new Promise(r=>setTimeout(r,2200));
console.log('opened room:', opened, '| url:', p.url());
console.log('--- ROOM ---\n' + (await p.evaluate(()=>document.body.innerText)).slice(0,300));
await p.screenshot({ path:`${OUT}/07-chatroom.png` });

// Send a message
const stamp = `hello from the mobile app ${Date.now() % 10000}`;
const typed = await p.evaluate((msg)=>{
  const el=[...document.querySelectorAll('textarea,input')].find(i=>(i.getAttribute('aria-label')||'')==='Message');
  if(!el) return false;
  const proto = el.tagName==='TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype,'value').set.call(el,msg);
  el.dispatchEvent(new Event('input',{bubbles:true})); return true;
}, stamp);
console.log('typed:', typed);
await new Promise(r=>setTimeout(r,400));
const sent = await p.evaluate(()=>{
  const el=[...document.querySelectorAll('[role="button"]')].find(e=>(e.innerText||'').trim()==='Send');
  if(!el) return false; el.click(); return true;
});
console.log('sent tapped:', sent);
await new Promise(r=>setTimeout(r,2200));
const body = await p.evaluate(()=>document.body.innerText);
console.log('message appears in room:', body.includes(stamp));
await p.screenshot({ path:`${OUT}/08-chatsent.png` });
console.log('errors:', errs.length?errs.slice(0,4):'none');
await b.close();
