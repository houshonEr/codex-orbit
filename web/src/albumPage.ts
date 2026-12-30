// The export receives pixels and numbers only. Never pass the board, titles,
// file paths or a serialized application state into this offline document.
export type AlbumPage = { data: string; width: number; height: number; version: number; turn: number }
export const maxPages = 12
export const maxPngBytes = 24 * 1024 * 1024
const natural = (n: number) => Number.isSafeInteger(n) && n > 0
const pageNo = (n: number) => String(n).padStart(2, '0')
const style = `
:root{color-scheme:light dark;--paper:#f3efdf;--panel:#fffdf5;--ink:#1f3833;--teal:#145c50;--muted:#586c65;--line:#d6d1be;--copper:#9b4822;--glass:#faf8ef;--soft:#e1eee4;--back:#ede8d8;scroll-padding-top:104px}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.6 "Segoe UI","Microsoft YaHei",system-ui,sans-serif}
input{accent-color:var(--teal)}
header{position:sticky;top:0;background:var(--glass);border-bottom:1px solid var(--line);z-index:2}
.bar,main,footer{margin:auto;width:min(1120px,94%)}
.bar,.identity,nav,figcaption,figcaption span,footer,label{display:flex;align-items:center}
.bar,footer,figcaption{justify-content:space-between;gap:10px}
.identity{gap:14px}
h1{font-weight:650;font-size:18px;margin:0;letter-spacing:.04em}
.logo{font-weight:700;font-size:14px;color:var(--teal);padding-right:14px;border-right:1px solid var(--line)}
.logo i{display:inline-block;vertical-align:middle;width:19px;height:19px;border:2px solid currentColor;border-radius:50%;position:relative;margin:0 10px 2px 2px}
.logo i:after{content:"";position:absolute;inset:4px -6px;border:1px solid var(--copper);border-radius:50%;transform:rotate(-32deg)}
nav{gap:5px;flex-wrap:wrap;padding:10px 0}
nav b,figcaption strong{font:600 13px/1.6 ui-monospace,Consolas,monospace;color:var(--copper)}
nav b{margin-right:8px}
a,label{display:inline-flex;gap:6px;align-items:center;min-height:44px;padding:0 12px;color:var(--teal);font-weight:600;text-decoration:none;border-radius:9px;cursor:pointer;font-size:14px}
label{background:var(--soft)}
input{height:17px;width:17px;margin:0}
a:hover{background:var(--soft)}
a:focus-visible,label:has(:focus-visible){outline:2px solid var(--copper);outline-offset:2px}
main{display:grid;gap:24px;padding:24px 0;grid-template-columns:minmax(0,1fr)}
figure{border:1px solid var(--line);background:var(--panel);border-radius:16px;overflow:hidden;margin:0;box-shadow:0 4px 20px #49371309}
figure:target{outline:2px solid var(--teal);outline-offset:2px}
.frame{display:grid;place-items:center;background:var(--back);padding:clamp(6px,1.5vw,20px)}
img{max-height:72vh;max-width:100%;height:auto;object-fit:contain;display:block}
figcaption{padding:9px 14px;flex-wrap:wrap;gap:5px}
figcaption span{gap:10px;flex-wrap:wrap;min-height:38px}
small,footer{font-size:13px;color:var(--muted)}
figcaption small{font:13px ui-monospace,Consolas,monospace}
figcaption a{padding:0 6px}
footer{padding:0 4px 20px}
body:has(#grid:checked) main{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
body:has(#grid:checked) .frame{height:clamp(130px,38vw,430px);padding:6px;grid-template-rows:minmax(0,1fr);grid-template-columns:minmax(0,1fr)}
body:has(#grid:checked) img{max-height:100%;max-width:100%}
body:has(#grid:checked) figcaption>span:last-child{display:none}
@media(max-width:660px){
 .bar{flex-wrap:wrap;gap:0;padding-top:10px}
 .bar,.identity,nav{width:100%}
 .bar{width:94%}
 .identity{gap:9px;justify-content:center}
 nav{padding:4px 0;justify-content:space-between;gap:3px}
 nav b{margin:0;font-size:12px}
 h1{font-size:16px}
 a,label{padding:0 8px;font-size:13px}
 main{padding:14px 0;gap:14px}
 figure{border-radius:12px}
 figcaption{padding:6px 10px}
 figcaption span{gap:6px;font-size:13px}
 figcaption small{font-size:12px}
 body:has(#grid:checked) main{gap:8px}
 body:has(#grid:checked) figcaption span{font-size:12px;gap:3px 6px}
}
@media screen and (max-height:430px){header{position:static}:root{scroll-padding-top:6px}}
@media screen and (prefers-color-scheme:dark){
 :root{--paper:#0e1c1a;--panel:#1b302c;--glass:#162824;--ink:#f4f0e3;--muted:#c2d1c6;--teal:#a4dfc8;--line:#40534b;--copper:#f5b48b;--soft:#284a42;--back:#0b1715}
}
@media print{
 :root{color-scheme:light}
 header,footer,figcaption a{display:none}
 body,figure,.frame{background:white;border:0;box-shadow:none}
 main,body:has(#grid:checked) main{display:block;padding:0;width:100%}
 figure{break-inside:avoid;border-radius:0}
 figure+figure{break-before:page}
 figure:target{outline:0}
 .frame,body:has(#grid:checked) .frame{display:block;height:auto;padding:0}
 img,body:has(#grid:checked) img{max-height:80vh;margin:auto}
}`
export function albumFile(pages: AlbumPage[], labels: boolean) {
  if (!pages.length || pages.length > maxPages) throw Error('请先核对图册数量。')
  const header = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>星轨 · 离线图册</title>
<style>${style}</style>
</head>
<body id="start">
<header><div class="bar">
<div class="identity"><span class="logo"><i aria-hidden="true"></i>星轨</span><h1>离线图册</h1></div>
<nav aria-label="图册导航"><b>${pageNo(pages.length)} 张</b>
${pages.length > 1 ? '<label><input type="checkbox" id="grid">双列</label><a href="#p1">首张</a><a href="#p' + pages.length + '">末张</a>' : ''}</nav>
</div></header>
<main>`
  const parts: BlobPart[] = [header]
  let total = 0
  pages.forEach((p, i) => {
    if (
      ![p.width, p.height, p.version, p.turn].every(natural) ||
      !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(p.data)
    )
      throw Error('快照不可用，请重新核对。')
    const n = p.data.length - 'data:image/png;base64,'.length
    total += (n / 4) * 3 - (p.data.endsWith('==') ? 2 : p.data.endsWith('=') ? 1 : 0)
    if (n % 4 !== 0 || total > maxPngBytes) throw Error('请减少所选图片后重试。')
    const no = pageNo(i + 1)
    const note = labels ? '<b>V' + p.version + ' · 第 ' + p.turn + ' 轮</b>' : ''
    parts.push(
      '<figure id="p' +
        (i + 1) +
        '"><div class="frame"><img width="' +
        p.width +
        '" height="' +
        p.height +
        '" loading="lazy" decoding="async" alt="图 ' +
        no +
        '" src="',
      p.data,
      '"></div>',
      '<figcaption><span><strong>' +
        no +
        '</strong>' +
        note +
        '<small>' +
        p.width +
        ' × ' +
        p.height +
        '</small></span><span>',
      i ? '<a href="#p' + i + '">上一张</a>' : '',
      i + 1 < pages.length ? '<a href="#p' + (i + 2) + '">下一张</a>' : '',
      '</span></figcaption></figure>',
    )
  })
  parts.push('</main><footer>星轨 · 离线图册<a href="#start">回到顶部 ↑</a></footer></body></html>')
  return new Blob(parts, { type: 'text/html;charset=utf-8' })
}
