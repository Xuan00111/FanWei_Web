<script setup lang="ts">
import { computed } from 'vue'
import type { Dimension } from '../api'
const props=defineProps<{series:Array<{label:string;scores:Record<string,Dimension>}>}>()
const names=computed(()=>[...new Set(props.series.flatMap(s=>Object.keys(s.scores)))])
const incomplete=computed(()=>props.series.some(s=>names.value.some(name=>s.scores[name]?.other==null)))
const colors=['#2e6da4','#499182','#b57544']
function point(i:number,r:number){const a=i*(2*Math.PI/Math.max(names.value.length,3))-Math.PI/2;return [145+Math.cos(a)*r,114+Math.sin(a)*r]}
function polygon(r:number){return names.value.map((_,i)=>point(i,r).join(',')).join(' ')}
</script>
<template>
  <div class="radar">
    <svg viewBox="0 0 290 228" role="img" aria-label="能力维度得分雷达图" v-if="names.length>=3&&names.length<=12">
      <polygon v-for="n in 5" :key="n" :points="polygon(15*n)" fill="none" stroke="#dbe3eb"/>
      <template v-for="(name,i) in names" :key="name">
        <line x1="145" y1="114" :x2="point(i,75)[0]" :y2="point(i,75)[1]" stroke="#dbe3eb"/>
        <text :x="point(i,96)[0]" :y="point(i,96)[1]+4" text-anchor="middle" font-size="10" fill="#4a5868"><title>{{name}}</title>{{name.length>8?name.slice(0,8)+'…':name}}</text>
      </template>
      <template v-for="(data,k) in series" :key="data.label">
        <polygon v-if="names.every(n=>data.scores[n]?.other!=null)" :points="names.map((n,i)=>point(i,15*(data.scores[n]?.other??0)).join(',')).join(' ')" :stroke="colors[k%3]" :fill="colors[k%3]" fill-opacity=".18" stroke-width="2"/>
        <template v-for="(n,i) in names" :key="n"><circle v-if="data.scores[n]?.other!=null" :cx="point(i,15*(data.scores[n]?.other??0))[0]" :cy="point(i,15*(data.scores[n]?.other??0))[1]" r="3" :fill="colors[k%3]"/></template>
      </template>
    </svg>
    <div class="radar-legend" v-if="names.length>=3&&names.length<=12"><span v-for="(data,k) in series" :key="data.label" :style="{color:colors[k%3]}">● {{data.label}}</span></div>
    <p v-if="names.length<3" class="dim">少于三个能力维度，请查看分数表。</p>
    <p v-else-if="names.length>12" class="dim">能力维度较多，请查看完整分数表。</p>
    <p v-else-if="incomplete" class="dim">部分维度样本不足，仅绘制可用得分点。</p>
  </div>
</template>
