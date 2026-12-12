<script setup lang="ts">
import { computed } from 'vue'
import type { Report } from '../api'
const props=defineProps<{reports:Report[]; dimension:string}>()
const series=computed(()=>props.reports.map((report, index)=>({
  id:report.id, label:report.project, value:props.dimension ? report.score.dimensions[props.dimension]?.other : report.score.overall,
  x:52+index*520/Math.max(props.reports.length-1,1),
})))
const y=(value:number)=>158-(value-1)*32
</script>
<template>
  <svg v-if="series.length" class="trend-chart" viewBox="0 0 620 185" role="img" aria-label="历史他评得分趋势">
    <template v-for="number in 5" :key="number">
      <line x1="44" x2="586" :y1="y(number)" :y2="y(number)" stroke="#dce4eb"/>
      <text x="32" :y="y(number)+4" fill="#506478" text-anchor="end" font-size="12">{{number}}</text>
    </template>
    <template v-for="(point,index) in series" :key="point.id">
      <line v-if="index>0 && point.value!=null && series[index-1].value!=null"
        :x1="series[index-1].x" :x2="point.x" :y1="y(series[index-1].value!)" :y2="y(point.value)"
        stroke="#2e6da4" stroke-width="2"/>
      <circle v-if="point.value!=null" :cx="point.x" :cy="y(point.value)" r="4" fill="#2e6da4"><title>{{point.label}} {{point.value}}</title></circle>
      <text :x="point.x" y="178" text-anchor="middle" font-size="12" fill="#506478">{{index+1}}</text>
    </template>
  </svg>
</template>
