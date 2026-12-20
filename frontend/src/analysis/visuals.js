import {spread} from '../reports/reportLogic.ts'
import {e,fmt,empty} from '../shared/ui.js'

const colors=['#01479d','#94b414','#dc8b35','#6396d1','#92579e','#2e8f89']
const clamp=n=>Math.min(5,Math.max(0,n))
export function delta(n,plain=false){
  if(!Number.isFinite(n))return '—'
  const value=(n>0?'+':'')+fmt(n)
  return plain?value:`<span class="${n>0?'s-up':n<0?'s-down':''}">${value}</span>`
}
function legend(series){
  return '<div class="s-legend">'+series.map((s,i)=>`<span><i style="background:${colors[i%colors.length]}"></i>${e(s.label)}</span>`).join('')+'</div>'
}
export function bars(labels,series){
  if(!labels.length||!series.length)return empty('没有可展示的分数')
  const width=labels.length*Math.max(105,series.length*42)
  return legend(series)+`<div class="s-scroll"><div class="s-bars" style="min-width:${width}px">
    ${labels.map((label,i)=>`<div><div class="s-bunch">${series.map(({label,values},j)=>{
      const v=values[i]
      return `<div style="background:${colors[j%colors.length]};height:${Number.isFinite(v)?clamp(v)*20:0}%" title="${e(label)} · ${fmt(v)}"><b>${fmt(v)}</b></div>`
    }).join('')}</div><small>${e(label)}</small></div>`).join('')}</div></div>`
}
export function trend(values){
  const span=spread(values)
  if(span===null)return '—'
  const base=Math.min(...values.filter(Number.isFinite))
  const x=i=>4+54*i/(values.length-1),y=v=>span?20-(v-base)/span*16:12
  return `<svg class="s-spark" viewBox="0 0 62 24" aria-hidden="true">${values.map((v,i)=>Number.isFinite(v)?
    (i&&Number.isFinite(values[i-1])?`<line x1="${x(i-1)}" y1="${y(values[i-1])}" x2="${x(i)}" y2="${y(v)}"/>`:'')+
    `<circle cx="${x(i)}" cy="${y(v)}" r="2"/>`:'').join('')}</svg>`
}
export function radar(labels,series){
  if(labels.length<3||labels.length>18)return bars(labels,series)
  const angle=i=>Math.PI*2*i/labels.length-Math.PI/2
  const point=(i,r)=>[240+Math.cos(angle(i))*r,170+Math.sin(angle(i))*r]
  const ring=level=>labels.map((_,i)=>point(i,level*26).join(',')).join(' ')
  const line=([x,y],[u,v])=>`<line x1="${x}" y1="${y}" x2="${u}" y2="${v}"/>`
  const axes=labels.map((n,i)=>{
    const [x,y]=point(i,148)
    return line([240,170],point(i,130))+`<text x="${x}" y="${y+4}" text-anchor="${x>255?'start':x<225?'end':'middle'}" fill="#435269" stroke="none" font-size="13"><title>${e(n)}</title>${e(n.length>6?n.slice(0,5)+'…':n)}</text>`
  }).join('')
  const shapes=series.map(({label,values},idx)=>{
    const pts=labels.map((_,i)=>Number.isFinite(values[i])?point(i,clamp(values[i])*26):null)
    const fill=pts.every(Boolean)?`<polygon points="${pts.map(p=>p.join(',')).join(' ')}" fill="${colors[idx]}" fill-opacity=".09"/>`:''
    return `<g stroke="${colors[idx]}" stroke-width="1.7" fill="white">${fill}${pts.map((p,i)=>{
      if(!p)return ''
      const next=pts[(i+1)%pts.length]
      return (next?line(p,next):'')+`<circle cx="${p[0]}" cy="${p[1]}" r="3"><title>${e(label)} · ${e(labels[i])} ${fmt(values[i])}</title></circle>`
    }).join('')}</g>`
  }).join('')
  return `<svg class="s-radar" role="img" aria-label="能力雷达图，满分 5 分" viewBox="0 0 480 340"><g stroke="#d3deea" fill="none">${[5,4,3,2,1].map(v=>`<polygon points="${ring(v)}"/>`).join('')}${axes}</g>${shapes}</svg>`+legend(series)
}
