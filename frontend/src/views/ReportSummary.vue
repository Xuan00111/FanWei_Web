<script setup lang="ts">
import { computed } from 'vue'
import type { Report } from '../api'
import { difference, textLabels } from '../reports/reportLogic'
import Radar from './ScoreRadar.vue'
const props = defineProps<{ report: Report; editing?: boolean }>()
const fmt = (value: number | null | undefined) => value == null ? '样本不足' : value.toFixed(2)
const gap = (self: number | null, other: number | null) => {
  const value = difference(self, other)
  return value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}`
}
const sections = [
  { title: '三、优势与待发展', keys: ['strengths','development'] },
  { title: '四、开放题反馈', keys: ['feedback'] },
  { title: '五、发展建议', keys: ['actions'] },
] as const
const compact = (text = '') => text.length < 400 && text.split('\n').length <= 8
const series = computed(() => [
  { label: '他评', scores: props.report.score.dimensions },
  { label: '自评', scores: Object.fromEntries(Object.entries(props.report.score.dimensions)
    .map(([name, value]) => [name, { ...value, other: value.self }])) },
])
</script>
<template>
  <h2>一、总体结果</h2>
  <p>{{ report.score.weights ? '加权综合分' : '他评综合分' }} <strong>{{ fmt(report.score.overall) }}</strong></p>
  <p v-if="!editing" class="report-text">{{ report.content.summary }}</p>
  <h2>二、能力项明细</h2>
  <p class="dim">◆ 自评与他评相差至少 0.50 分</p>
  <div class="comparison" :class="{'many-dimensions':Object.keys(report.score.dimensions).length>12}">
    <Radar :series="series"/>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>能力维度</th><th>自评</th><th>他评</th><th>自评 − 他评</th><th v-if="report.score.weights">加权分</th></tr></thead>
      <tbody><tr v-for="(value, name) in report.score.dimensions" :key="name">
        <td>{{ name }}</td><td>{{ fmt(value.self) }}</td><td>{{ fmt(value.other) }}</td><td><span v-if="Math.abs(difference(value.self,value.other) ?? 0) >= 0.5" class="gap" aria-label="分差至少 0.50 分">◆ </span>{{ gap(value.self, value.other) }}</td>
        <td v-if="report.score.weights">{{ fmt(value.weighted) }}</td>
      </tr></tbody>
    </table></div>
  </div>
  <template v-if="!editing">
    <section v-for="section in sections" :key="section.title">
      <h2>{{ section.title }}</h2>
      <div v-for="key in section.keys" :key="key" class="report-section" :class="{'compact-section':compact(report.content[key])}">
        <strong v-if="section.keys.length > 1">{{ textLabels[key] }}</strong>
        <p class="report-text">{{ report.content[key] || '暂无已审核的反馈摘要' }}</p>
      </div>
    </section>
  </template>
</template>
<style scoped>
h2{font-size:17px;margin:22px 0 8px;color:#193e60;border-left:3px solid #147b77;padding-left:9px}
.report-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;margin:6px 0 12px}
.gap{color:#98500b}
@media print{
  h2{break-after:avoid-page}
  .dim{margin:4px 0}
}
</style>
