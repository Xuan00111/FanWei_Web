// Segment each pair of adjacent values. A missing value is a gap, never a zero.
export function reportRadar(labels, series, esc) {
  const angle = i => 2 * Math.PI * i / labels.length - Math.PI / 2
  const project = (i,r) => [150 + Math.cos(angle(i))*r, 150 + Math.sin(angle(i))*r]
  const line = (a,b,color,width=1) =>
    `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="${width}"/>`
  let svg = '<svg role="img" aria-label="自评与他评对照，未展示的分数留空，数值见明细表" width="300" height="300" viewBox="0 0 300 300">'
  for (let level=5; level>0; level--) {
    const points = labels.map((_,i) => project(i,18*level).join(',')).join(' ')
    svg += `<polygon points="${points}" fill="${level % 2 ? '#f4f8fb' : '#fff'}" stroke="#cbd8e1"/>`
  }
  labels.forEach((label,i) => {
    const [x,y] = project(i,109)
    const title = label.length > 4 ? label.slice(0,3) + '…' : label
    svg += line([150,150],project(i,90),'#cbd8e1')
    svg += `<text x="${x}" y="${y+5}" fill="#334d66" font-size="16" text-anchor="middle"><title>${esc(label)}</title>${esc(title)}</text>`
  })
  for (const s of series) {
    const points = s.data.map((v,i) => Number.isFinite(v) ? project(i,18*v) : null)
    points.forEach((pt,i) => {
      if (!pt) return
      const next = points[(i+1)%points.length]
      if (next) svg += line(pt,next,s.color,2.5)
      svg += `<circle cx="${pt[0]}" cy="${pt[1]}" r="3.5" fill="${s.color}"><title>${esc(labels[i])} ${esc(s.name)} ${s.data[i].toFixed(2)}</title></circle>`
    })
  }
  return svg + '</svg>'
}
