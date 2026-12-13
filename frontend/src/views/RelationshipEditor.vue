<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { relationName, request, stateName } from '../api'
import { groups } from './assessmentTypes'
import type { Assignment, Group, RelationshipDetail } from './assessmentTypes'

const props=defineProps<{project:string;subject:string;name:string; staff?:boolean; draftProject?:boolean; closed?:boolean}>()
const emit=defineEmits<{updated:[]}>()
const detail=ref<RelationshipDetail|null>(null), tasks=ref<Assignment[]>([]), query=ref(''), reason=ref(''), fault=ref(''), notice=ref('')
const busy=ref(false), loading=ref(true)
let sequence=0
const path=computed(()=>`/projects/${props.project}/relations/${encodeURIComponent(props.subject)}`)
const locked=computed(()=>props.closed||detail.value?.review==='approved'||detail.value?.review==='review')
const rows=computed(()=>groups.map(group=>{
  const count=tasks.value.filter(item=>item.relation===group && item.rater_id).length
  const required=detail.value?.rule.groups[group].required??0
  return {group,count,required,shortage:Math.max(0,required-count)}
}))
const minOther=computed(()=>detail.value?.rule.min_other??0)
const incomplete=computed(()=>rows.value.some(r=>r.shortage>0)||rows.value.filter(r=>r.group!=='self').reduce((acc,r)=>acc+r.count,0)<minOther.value)
const needsSenior=computed(()=>rows.value.some(r=>r.group==='up'&&r.shortage>0))
const empty=computed(()=>tasks.value.some(task=>!task.rater_id))
function candidates(current:string){
  const needle=query.value.trim().toLocaleLowerCase()
  return detail.value?.candidates.filter(person=>person.id===current||(
    !tasks.value.some(item=>item.rater_id===person.id) && person.id!==props.subject &&
    (!needle||[person.id,person.name,person.department].some(value=>value.toLocaleLowerCase().includes(needle)))
  ))??[]
}
function groupItems(group:Group){return tasks.value.map((item,index)=>({item,index})).filter(x=>x.item.relation===group)}
async function load(preserveNotice=false){
  const requestId=++sequence
  loading.value=true;fault.value=''
  if(!preserveNotice){notice.value=''; detail.value=null;query.value=''}
  try{
    const row=await request<RelationshipDetail>(path.value)
    if(requestId!==sequence) return
    detail.value=row;tasks.value=row.assignments;reason.value=row.exemption?.reason??''
  }catch(error){if(requestId===sequence) fault.value=(error as Error).message}
  finally{if(requestId===sequence) loading.value=false}
}
async function change(action:'draft'|'submit'|'approve'|'reject'){
  if(busy.value) return
  busy.value=true;fault.value='';notice.value=''
  try{
    if(action==='draft'||action==='submit'){
      const result=await request<{review:string}>(path.value+`?submit=${action==='submit'}`,'PUT',{
        assignments:tasks.value,exemption_reason:action==='submit'&&incomplete.value?reason.value.trim():'',
      })
      notice.value=action==='draft'?'评价关系草稿已保存。':result.review==='approved'?'评价关系已生效，作答邀请已进入队列。':'已提交，等待 HR 审核。'
    }else{
      await request(path.value+'/'+action,'POST')
      notice.value=action==='approve'?'HR 已批准，作答邀请已进入队列。':'已退回，可修改后重新提交。'
    }
    await load(true)
    emit('updated')
  }catch(error){fault.value=(error as Error).message}
  finally{busy.value=false}
}
watch(path,()=>void load(),{immediate:true})
</script>

<template>
  <section class="card relationship-editor">
    <h3>{{name}} · 评价人指定 <span v-if="detail" class="tag blue">{{detail.exemption?.state==='pending'?'豁免待审核':stateName[detail.review]||detail.review}}</span></h3>
    <p v-if="fault" class="alert warn" role="alert">{{fault}}</p><p v-if="notice" class="alert ok" role="status">{{notice}}</p>
    <p v-if="loading&&!detail" class="dim">正在加载评价关系…</p>
    <template v-if="detail">
      <p class="dim">直属上级 {{detail.manager||'待 HR 指定'}}。自评固定为本人。</p>
      <p v-if="detail.exemption" class="alert warn">豁免原因：{{detail.exemption.reason}}</p>
      <fieldset class="assignment" :disabled="locked||busy||loading">
        <label v-if="!locked" class="relation-search">搜索评价人 <input v-model="query" placeholder="姓名、工号或部门"></label>
        <div v-for="row in rows" :key="row.group" class="relation-group">
          <div class="relation-heading"><strong>{{relationName[row.group]}}</strong><span :class="['tag',row.shortage?'warn':'blue']">{{row.count}} / {{row.required}}{{row.shortage?`（还差 ${row.shortage} 人）`:''}}</span></div>
          <span v-if="row.group==='self'">{{name}}（本人）</span>
          <template v-else>
            <div v-for="{item,index} in groupItems(row.group)" :key="index" class="relation-person">
              <select v-model="item.rater_id" :aria-label="relationName[row.group]+'人选'">
                <option value="">请选择评价人</option>
                <option v-for="person in candidates(item.rater_id)" :key="person.id" :value="person.id">{{person.name}} · {{person.department}}</option>
              </select>
              <button v-if="!locked" class="btn sm" @click="tasks.splice(index,1)">移除</button>
            </div>
            <button v-if="!locked" class="btn sm" :disabled="tasks.length>=25" @click="tasks.push({rater_id:'',relation:row.group})">添加{{relationName[row.group]}}人</button>
          </template>
        </div>
      </fieldset>
      <div v-if="!locked">
        <label v-if="incomplete&&!needsSenior">豁免理由 <textarea v-model="reason" rows="2" maxlength="1000" placeholder="说明为什么无法满足人数要求"></textarea></label>
        <p v-if="needsSenior" class="hint">请先补齐上级评价人。</p>
        <p v-if="draftProject" class="hint">项目发布后可以提交分配结果或申请豁免。</p>
        <div class="toolbar"><button class="btn" :disabled="busy||empty" @click="change('draft')">保存关系草稿</button>
          <button class="btn primary" :disabled="busy||empty||draftProject||needsSenior||(incomplete&&!reason.trim())" @click="change('submit')">{{incomplete?'提交豁免申请':'提交评价关系'}}</button></div>
      </div>
      <div v-if="staff&&detail.review==='review'&&!closed" class="toolbar">
        <button class="btn primary" :disabled="busy" @click="change('approve')">{{detail.exemption?'批准豁免并发放':'审核通过并发放'}}</button>
        <button class="btn" :disabled="busy" @click="change('reject')">退回修改</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.relation-search {display:flex;align-items:center;gap:8px;margin-bottom:12px}
.assignment > .relation-group {display:grid;grid-template-columns:1fr;gap:7px;padding:8px 0;border-top:1px solid var(--line)}
.relation-heading,.relation-person {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.relation-group > button {justify-self:start}
.relationship-editor .toolbar{margin-top:12px}
</style>
