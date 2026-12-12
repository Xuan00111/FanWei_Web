<script setup lang="ts">
import { computed } from 'vue'
import type { Report } from '../api'
import { difference } from '../reports/reportLogic'
import Radar from './ScoreRadar.vue'
const props = defineProps<{ report: Report }>()
const fmt = (value: number | null | undefined) => value == null ? '样本不足' : value.toFixed(2)
const gap = (self: number | null, other: number | null) => {
  const value = difference(self, other)
  return value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}`
}
const series = computed(() => [
  { label: '他评', scores: props.report.score.dimensions },
  { label: '自评', scores: Object.fromEntries(Object.entries(props.report.score.dimensions)
    .map(([name, value]) => [name, { ...value, other: value.self }])) },
])
</script>
<template>
  <p>他评综合分 <strong>{{ fmt(report.score.overall) }}</strong></p>
  <div class="comparison" :class="{'many-dimensions':Object.keys(report.score.dimensions).length>12}">
    <Radar :series="series"/>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>能力维度</th><th>自评</th><th>他评</th><th>自评 − 他评</th></tr></thead>
      <tbody><tr v-for="(value, name) in report.score.dimensions" :key="name">
        <td>{{ name }}</td><td>{{ fmt(value.self) }}</td><td>{{ fmt(value.other) }}</td><td>{{ gap(value.self, value.other) }}</td>
      </tr></tbody>
    </table></div>
  </div>
  <p class="dim">自评单独呈现，不计入他评综合分。样本不足的分数不按零分展示或计算差异。</p>
</template>
