<script setup lang="ts">
import { computed } from 'vue'
import { defaultWeights, relationName, type Weights } from '../api'
const weights = defineModel<Weights>({required:true})
const keys = Object.keys(defaultWeights) as (keyof Weights)[]
const total = computed(()=>keys.reduce((sum,k)=>sum+Number(weights.value[k]),0))
</script>
<template>
  <h3>计分规则 · 综合分权重</h3>
  <div class="toolbar">
    <label v-for="k in keys" :key="k">{{relationName[k]}}（%）
      <input type="number" v-model.number="weights[k]" min="0" max="100" step="any" required>
    </label>
    <strong :class="{invalid:Math.abs(total-100)>1e-8}">合计 {{Number(total.toFixed(6))}}%</strong>
    <button class="btn sm" type="button" @click="weights={...defaultWeights}">恢复默认</button>
  </div>
  <p class="dim">四项合计须为 100%。各能力项按有效组重新分配权重，再取平均。缺评或样本不足的组不参与计算。</p>
</template>
<style scoped>
input{width:78px}.invalid{color:#a62b2c}
</style>
