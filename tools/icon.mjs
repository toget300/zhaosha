// 產生 App 圖示 1024×1024：node tools/icon.mjs
import { pathToFileURL } from 'url';
const { chromium } = await import(pathToFileURL('C:/Projects/wordfridge/node_modules/playwright/index.mjs').href);
const tri = ['☵','☶','☳','☴','☲','☷','☱','☰'];
const html = `<html><body style="margin:0;width:1024px;height:1024px;background:radial-gradient(circle at 50% 45%,#2b1a0d 0%,#0c0907 70%);position:relative;overflow:hidden;font-family:'Microsoft JhengHei','PMingLiU',serif">
<svg width="1024" height="1024" style="position:absolute;inset:0">
 <defs><radialGradient id="g" cx="50%" cy="50%"><stop offset="0" stop-color="#5fa38a" stop-opacity=".0"/><stop offset="1" stop-color="#5fa38a" stop-opacity=".35"/></radialGradient>
 <radialGradient id="r" cx="50%" cy="50%"><stop offset="0" stop-color="#ff4a36" stop-opacity=".55"/><stop offset="1" stop-color="#c0392b" stop-opacity="0"/></radialGradient></defs>
 <circle cx="512" cy="512" r="400" fill="#101710" stroke="#d9b25f" stroke-width="18"/>
 ${[100,200,300].map(r=>`<circle cx="512" cy="512" r="${r}" fill="none" stroke="#d9b25f" stroke-opacity=".35" stroke-width="5"/>`).join('')}
 ${[0,1,2,3].map(i=>`<line x1="${512+Math.sin(i*Math.PI/4)*400}" y1="${512-Math.cos(i*Math.PI/4)*400}" x2="${512-Math.sin(i*Math.PI/4)*400}" y2="${512+Math.cos(i*Math.PI/4)*400}" stroke="#d9b25f" stroke-opacity=".25" stroke-width="4"/>`).join('')}
 <path d="M512 512 L512 112 A400 400 0 0 1 795 229 Z" fill="url(#g)"/>
 <line x1="512" y1="512" x2="795" y2="229" stroke="#9fe0c6" stroke-width="10"/>
 <circle cx="512" cy="512" r="260" fill="url(#r)"/>
</svg>
${tri.map((t,i)=>{const a=i*Math.PI/4;return `<div style="position:absolute;left:${512+Math.sin(a)*455-35}px;top:${512-Math.cos(a)*455-40}px;width:70px;text-align:center;font-size:64px;color:#f3d98f">${t}</div>`}).join('')}
<div style="position:absolute;left:337px;top:337px;width:350px;height:350px;border:22px double #d63a2a;border-radius:36px;box-sizing:border-box;display:grid;place-items:center;transform:rotate(-6deg);background:#0c0907cc">
 <span style="font-size:250px;font-weight:900;color:#e8432f;line-height:1;text-shadow:0 0 40px #ff4a3688">煞</span></div>
</body></html>`;
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
await p.setContent(html); await p.waitForTimeout(300);
await p.screenshot({ path: 'C:/Projects/zhaosha/resources/icon.png' });
await b.close();
