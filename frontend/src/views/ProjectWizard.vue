<script setup lang="ts">
import { computed, ref } from 'vue'
import { relationName, request } from '../api'
import type { Bank, Person } from '../api'
import type { AssessmentProject } from './assessmentTypes'

const props=defineProps<{people:Person[];banks:Bank[]}>()
const emit=defineEmits<{created:[project:AssessmentProject];cancel:[]}>()
const steps=['基本信息','人员与评价规则','通知与确认']
const dataGroups=['up','peer','down'] as const
const step=ref(0), query=ref(''), error=ref(''), busy=ref(false)
const form=ref({name:'',purpose:'',bank_id:props.banks[0]?.id||'',participants:[] as string[],start:'',end:'',
  min_other_raters:3,relation_min:{up:1,peer:3,down:3},group_min:{up:3,peer:3,down:3},
  automatic:true,min_seconds:20,uniform_ratio:.9,missing_ratio:.5,weighted:false,weights:{up:40,peer:30,down:30},
  task:'请按时完成 360° 测评任务。',reminder:'你的 360° 测评答卷尚未完成，请在截止日前提交。'})
const available=computed(()=>props.people.filter(p=>p.active && [p.name,p.department,p.id].some(t=>t.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase()))))
const selected=computed(()=>props.people.filter(p=>form.value.participants.includes(p.id)))
const bank=computed(()=>props.banks.find(row=>row.id===form.value.bank_id))
const date=(s:string)=>s?new Date(s).toISOString():null
async function advance(){
  error.value=''
  const f=form.value
  if(step.value===0 && (!f.name||!f.bank_id||!bank.value)){
    error.value='请填写项目名称并选择题本。';return
  }
  if(step.value===0 && f.start&&f.end&&new Date(f.end)<=new Date(f.start)){
    error.value='截止时间必须晚于开始时间。';return
  }
  if(step.value===1&&!f.participants.length){
    error.value='请至少选中一名被评人。';return
  }
  if(step.value<2){step.value++;return}
  if(busy.value) return
  busy.value=true
  try{
    const result=await request<AssessmentProject>('/projects','POST',{
      name:f.name,purpose:f.purpose,bank_id:f.bank_id,participants:f.participants,start_at:date(f.start),end_at:date(f.end),
      automatic_relationships:f.automatic,templates:{task:f.task,reminder:f.reminder},
      rules:{min_other_raters:f.min_other_raters,min_seconds:f.min_seconds,uniform_ratio:f.uniform_ratio,
        missing_ratio:f.missing_ratio,group_min:f.group_min,relation_min:f.relation_min,weights:f.weighted?f.weights:{}},
    })
    emit('created',result)
  }catch(failure){error.value=(failure as Error).message}
  finally{busy.value=false}
}
</script>

<template>
  <form class="card" @submit.prevent="advance">
    <h3>新建测评项目</h3>
    <ol class="wizard-steps"><li v-for="(label,index) in steps" :key="label" :class="{current:index===step}" :aria-current="index===step?'step':undefined">{{index+1}}. {{label}}</li></ol>
    <p v-if="error" class="alert warn" role="alert">{{error}}</p>
    <div v-if="step===0" class="field-grid">
      <label>项目名称<input v-model.trim="form.name" required maxlength="150"></label>
      <label>题本版本<select v-model="form.bank_id" required><option value="">请选择</option><option v-for="item in banks" :key="item.id" :value="item.id">{{item.name}} V{{item.version}} · {{item.items.length}} 题</option></select></label>
      <label>开始时间<input type="datetime-local" v-model="form.start"></label>
      <label>截止时间<input type="datetime-local" v-model="form.end"></label>
      <label class="full">测评目的 <textarea v-model.trim="form.purpose" rows="3" maxlength="1500"></textarea></label>
    </div>
    <template v-else-if="step===1">
      <label>搜索被评人 <input v-model="query" placeholder="姓名、部门或工号"></label>
      <fieldset class="people-picker"><legend>被评人员（已选 {{form.participants.length}} 人）</legend>
        <label v-for="person in available" :key="person.id"><input type="checkbox" v-model="form.participants" :value="person.id">{{person.name}} · {{person.department}}</label>
      </fieldset>
      <div class="field-grid">
        <label>最低他评人数<input type="number" min="1" max="20" v-model.number="form.min_other_raters" required></label>
        <label>达标关系的处理<select v-model="form.automatic"><option :value="true">提交即生效，未达标走豁免审核</option><option :value="false">均由 HR 审核</option></select></label>
      </div>
      <table class="tbl"><thead><tr><th>评价关系</th><th>最低人数</th><th>匿名展示门槛</th><th v-if="form.weighted">组权重</th></tr></thead>
        <tbody><tr v-for="key in dataGroups" :key="key"><td>{{relationName[key]}}</td>
          <td><input type="number" min="0" max="20" v-model.number="form.relation_min[key]" :aria-label="relationName[key]+'最低人数'" required></td>
          <td><input type="number" min="1" max="20" v-model.number="form.group_min[key]" :aria-label="relationName[key]+'匿名展示门槛'" required></td>
          <td v-if="form.weighted"><input type="number" min="1" max="100" v-model.number="form.weights[key]" :aria-label="relationName[key]+'组权重'" required></td>
        </tr></tbody>
      </table>
      <details><summary>异常监测与权重</summary>
        <label><input type="checkbox" v-model="form.weighted"> 按自定义组权重计分</label>
        <div class="field-grid">
          <label>最短作答秒数<input type="number" min="0" max="600" v-model.number="form.min_seconds"></label>
          <label>重复分值异常比例<input type="number" min=".01" max="1" step=".01" v-model.number="form.uniform_ratio"></label>
          <label>无法评价异常比例<input type="number" min=".01" max="1" step=".01" v-model.number="form.missing_ratio"></label>
        </div>
      </details>
    </template>
    <template v-else>
      <dl><dt>项目与题本</dt><dd>{{form.name}} · {{bank?.name}} V{{bank?.version}}</dd>
        <dt>测评周期</dt><dd>{{form.start.replace('T',' ')||'发布后可开始'}} — {{form.end.replace('T',' ')||'由 HR 关闭'}}</dd>
        <dt>被评人</dt><dd>{{selected.map(p=>p.name).join('、')}}</dd></dl>
      <div class="field-grid"><label>作答邀请<textarea v-model="form.task" rows="3" maxlength="500"></textarea></label>
        <label>催办模板<textarea v-model="form.reminder" rows="3" maxlength="500"></textarea></label></div>
      <p class="dim">这里先保存草稿。发布后将为有权限的直属上级生成指定评价人待办。</p>
    </template>
    <div class="toolbar wizard-actions"><button type="button" class="btn" @click="step?step--:emit('cancel')">{{step?'上一步':'取消'}}</button>
      <button class="btn primary" :disabled="busy">{{step===2?'保存项目草稿':'下一步'}}</button></div>
  </form>
</template>

<style scoped>
.wizard-steps{display:flex;gap:6px;list-style:none;padding:0;margin:12px 0 18px;flex-wrap:wrap}
.wizard-steps li{padding:5px 10px;border-bottom:2px solid var(--line);color:var(--text-3)}
.wizard-steps .current{border-color:var(--brand);color:var(--brand);font-weight:700}
.full{grid-column:1/-1}
.wizard-actions{margin-top:14px}
dt{font-weight:700}dd{margin:0 0 8px}
</style>
