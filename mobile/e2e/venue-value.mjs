// Drives the three vision features: DJ board, signature nights, manager feedback.
import puppeteer from 'puppeteer';
const OUT = process.argv[2];
const b = await puppeteer.launch({ executablePath:'/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args:['--no-sandbox','--disable-dev-shm-usage'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs=[]; p.on('pageerror',e=>errs.push(e.message));

const login = async (email, pw) => {
  // The token persists in localStorage, so a second login has to sign out
  // first or the app simply redirects past the form.
  await p.goto('http://localhost:4400/', { waitUntil:'networkidle2' });
  await p.evaluate(()=>{ try { window.localStorage.clear(); } catch {} });
  await p.goto('http://localhost:4400/', { waitUntil:'networkidle2' });
  await new Promise(r=>setTimeout(r,1800));
  await p.evaluate((e,w)=>{
    const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
    const i=[...document.querySelectorAll('input')];
    s.call(i[0],e); i[0].dispatchEvent(new Event('input',{bubbles:true}));
    s.call(i[1],w); i[1].dispatchEvent(new Event('input',{bubbles:true}));
  }, email, pw);
  await new Promise(r=>setTimeout(r,300));
  await p.evaluate(()=>[...document.querySelectorAll('[role="button"]')].find(e=>e.innerText.includes('Log in')).click());
  await new Promise(r=>setTimeout(r,2600));
};
const tab = async (href) => {
  await p.evaluate((h)=>document.querySelector(`a[role="tab"][href="${h}"]`)?.click(), href);
  await new Promise(r=>setTimeout(r,1800));
};
const txt = async (n=420) => (await p.evaluate(()=>document.body.innerText)).slice(-n);

await login('connor@example.com','tonight-demo-1');

console.log('=== TONIGHT: signature night on the card ===');
const feed = await p.evaluate(()=>document.body.innerText);
console.log('  Fish Races visible:', feed.includes('Fish Races'));

await tab('/djs');
console.log('\n=== DJ BOARD ===\n' + (await txt(320)));
await p.screenshot({ path:`${OUT}/10-djs.png` });

const before = await p.evaluate(()=>document.body.innerText.match(/Nova Reyes[\s\S]{0,80}?(\d+)/)?.[1]);
await p.evaluate(()=>{
  const btns=[...document.querySelectorAll('[role="button"]')].filter(e=>/Vote for|Remove your vote/.test(e.getAttribute('aria-label')||''));
  btns[0]?.click();
});
await new Promise(r=>setTimeout(r,1500));
const after = await p.evaluate(()=>document.body.innerText.match(/Nova Reyes[\s\S]{0,80}?(\d+)/)?.[1]);
console.log(`\nvote: ${before} -> ${after}`);
await p.screenshot({ path:`${OUT}/11-voted.png` });

// Manager view
await login('owner@mavericks.example','venue-password-1');
await tab('/profile');
await new Promise(r=>setTimeout(r,1200));
const opened = await p.evaluate(()=>{
  const el=[...document.querySelectorAll('[role="button"]')].find(e=>/dashboard/i.test(e.getAttribute('aria-label')||''));
  if(!el) return false; el.click(); return true;
});
await new Promise(r=>setTimeout(r,2500));
console.log('\n=== MANAGER DASHBOARD === opened:', opened);
console.log((await p.evaluate(()=>document.body.innerText)).slice(0,700));
await p.screenshot({ path:`${OUT}/12-dashboard.png`, fullPage:true });

console.log('\nerrors:', errs.length?errs.slice(0,4):'none');
await b.close();
