import puppeteer from 'puppeteer';
const [,, outDir] = process.argv;
const browser = await puppeteer.launch({ executablePath:'/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args:['--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
const base = 'http://localhost:3111';
async function login(id, pw) {
  await page.goto(base + '/', { waitUntil: 'networkidle2' });
  await page.evaluate((id, pw) => fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:id,password:pw})}), id, pw);
}
async function shot(name, hash) {
  await page.goto(base + '/' + hash, { waitUntil: 'networkidle2' });
  await new Promise(r=>setTimeout(r,900));
  await page.screenshot({ path: `${outDir}/${name}.png` });
  console.log(`--- ${name} ---\n` + (await page.evaluate(()=>document.body.innerText.slice(0,300))) + '\n');
}
const night = new Date().toISOString().slice(0,10);
await login('connor@example.com','tonight-demo-1');
await shot('04-chat', '#/chat/1/' + night);
await shot('07-profile', '#/profile');
await shot('08-privacy', '#/settings/privacy');
await login('owner@mavericks.example','venue-password-1');
await shot('09-dashboard', '#/dashboard/1');
await login('admin@tonight.app','admin-password-1');
await shot('10-admin', '#/admin');
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
