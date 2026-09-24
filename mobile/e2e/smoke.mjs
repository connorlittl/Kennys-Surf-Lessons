import puppeteer from 'puppeteer';
const OUT = process.argv[2];
const b = await puppeteer.launch({ executablePath:'/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args:['--no-sandbox','--disable-dev-shm-usage'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
p.on('console',m=>{ if(m.type()==='error' && !m.text().includes('404')) errs.push('console: '+m.text()); });

const txt = async (n=400) => (await p.evaluate(()=>document.body.innerText)).slice(0,n);
const shot = (n) => p.screenshot({ path:`${OUT}/${n}.png` });
const tap = async (label) => {
  const ok = await p.evaluate((l) => {
    const els=[...document.querySelectorAll('[role="button"],button,div[tabindex]')];
    const el=els.find(e=>(e.innerText||'').trim().toLowerCase().includes(l.toLowerCase()));
    if(!el) return false; el.click(); return true;
  }, label);
  await new Promise(r=>setTimeout(r,900));
  return ok;
};
// Expo Router renders tabs as <a role="tab" href="/friends">, so target the
// href rather than the label (the night strip also contains "Tonight").
const goTab = async (href) => {
  const ok = await p.evaluate((h) => {
    const el=[...document.querySelectorAll('a[role="tab"]')].find(a=>a.getAttribute('href')===h);
    if(!el) return false; el.click(); return true;
  }, href);
  await new Promise(r=>setTimeout(r,1600));
  return ok;
};
const type = async (label, value) => {
  const ok = await p.evaluate((l,v)=>{
    const el=[...document.querySelectorAll('input,textarea')].find(i=>(i.getAttribute('aria-label')||i.placeholder||'').toLowerCase().includes(l.toLowerCase()));
    if(!el) return false;
    const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')?.set
      || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;
    setter.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  }, label, value);
  await new Promise(r=>setTimeout(r,400));
  return ok;
};

await p.goto('http://localhost:4400/', { waitUntil:'networkidle2', timeout:30000 });
await new Promise(r=>setTimeout(r,2000));
console.log('=== SIGN-IN ===\n'+await txt(200));
await shot('01-signin');

console.log('\nemail field:', await type('Email','connor@example.com'));
console.log('password field:', await type('Password','tonight-demo-1'));
console.log('log in tapped:', await tap('Log in'));
await new Promise(r=>setTimeout(r,2500));
console.log('\n=== TONIGHT ===\n'+await txt(420));
await shot('02-tonight');

console.log('\nfriends tab:', await goTab('/friends'));
console.log('\n=== FRIENDS ===\n'+await txt(400));
await shot('03-friends');

console.log('\nsearch:', await type('Search people','ma'));
await new Promise(r=>setTimeout(r,1500));
console.log('\n=== SEARCH ===\n'+await txt(400));
await shot('04-search');

console.log('\nchat tab:', await goTab('/chats'));
console.log('\n=== CHATS ===\n'+await txt(350));
await shot('05-chats');

console.log('\nprofile tab:', await goTab('/profile'));
console.log('\n=== PROFILE ===\n'+await txt(350));
await shot('06-profile');

console.log('\n=== ERRORS ===\n'+(errs.length?errs.slice(0,6).join('\n'):'none'));
await b.close();
