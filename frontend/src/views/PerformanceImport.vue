<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { request, type Person } from '../api'
import { readSheets, type Sheet } from './workbook.js'
type Row={row:number;id:string|null;name:string;no:string;error:string;value:number|null;capped:boolean}
type Log={id:string;time:string;who:string;external:string;file:string;ok:number;fail:number;capped:number;target:string}
type Data={sources:{key:string;name:string}[];logs:Log[];values:Record<string,Record<string,number>>}
const props=defineProps<{project:string}>()
const data=ref<Data>({sources:[],logs:[],values:{}}), people=ref<Person[]>([])
const busy=ref(false), fault=ref(''), notice=ref(''), sheets=ref<Sheet[]>([]), sheet=ref(0)
const filename=ref(''), external=ref(''), target=ref('perfCur'), input=ref<HTMLInputElement>()
const extra=ref({key:'',name:'',max:100,unit:'分'})
const no=ref(-1), name=ref(-1), fields=ref<number[]>([]), preview=ref<Row[]>([])
const rows=computed(()=>sheets.value[sheet.value]?.rows||[])
const headers=computed(()=>rows.value[0]||[])
const valid=computed(()=>preview.value.filter(r=>!r.error).length)
const withScores=computed(()=>people.value.filter(p=>p.active&&Object.hasOwn(data.value.values,p.id)))
async function run(work:()=>Promise<void>){
  if(busy.value)return
  busy.value=true; fault.value=''; notice.value=''
  try{await work()}catch(e){fault.value=(e as Error).message}finally{busy.value=false}
}
async function load(){
  const [catalog,roster]=await Promise.all([request<Data>('/talent/sources?project='+props.project),request<Person[]>('/people')])
  data.value=catalog
  people.value=roster
}
onMounted(()=>run(load))
function guess(){
  no.value=headers.value.findIndex(h=>/工号|员工号|编号|empno|^no$|^id$/i.test(String(h)))
  name.value=headers.value.findIndex(h=>/姓名|name/i.test(String(h)))
  fields.value=headers.value.map((_,i)=>i).filter(i=>i!==no.value&&i!==name.value&&/分|得分|绩效|成绩|score/i.test(String(headers.value[i])))
}
watch(sheet,guess)
watch([sheet,no,name,fields,target,extra,external],()=>preview.value=[],{deep:true})
function read(){
  const file=input.value?.files?.[0]
  if(!file)return
  run(async()=>{
    preview.value=[];sheets.value=[];sheet.value=0
    const parsed=await readSheets(file)
    if(!parsed?.some(s=>s.rows.length>1))throw new Error('未找到表头和数据行')
    sheets.value=parsed;sheet.value=parsed.findIndex(s=>s.rows.length>1);filename.value=file.name
    external.value=file.name.replace(/\.[^.]+$/,'')
    guess()
  })
}
function submit(){
  run(async()=>{
    if(no.value<0&&name.value<0)throw new Error('请选择工号列或姓名列')
    if(!fields.value.length||fields.value.includes(no.value)||fields.value.includes(name.value))
      throw new Error('请勾选指标列，并排除姓名和工号')
    if(rows.value.length<2||rows.value.length>5001)throw new Error('工作表需包含 1 至 5000 条数据')
    const body={project:props.project,file:filename.value,external:external.value,
      target:target.value==='new:'?extra.value.key:target.value,create:target.value==='new:'?extra.value:null,
      rows:rows.value.slice(1).map(r=>({no:String(r[no.value]??''),name:String(r[name.value]??''),values:fields.value.map(i=>String(r[i]??''))}))}
    if(!preview.value.length){
      preview.value=(await request<{rows:Row[]}>('/talent/import','POST',body)).rows
      return
    }
    const result=await request<Log>('/talent/import','POST',{...body,preview_ids:preview.value.map(r=>r.error?null:r.id)})
    notice.value='已写入 '+result.target+'，成功 '+result.ok+' 条，跳过 '+result.fail+' 条，按满分写入 '+result.capped+' 条。'
    sheets.value=[];preview.value=[];target.value='perfCur'
    if(input.value)input.value.value=''
    await load()
  })
}
function download(bad=false){
  const values=bad?[['行号','工号','姓名','失败原因'],...preview.value.filter(r=>r.error).map(r=>[r.row,r.no,r.name,r.error])]:
    [['工号','姓名','综合绩效'],...people.value.filter(p=>p.active).map(p=>[p.employee_no||'',p.name,''])]
  const csv=values.map(row=>row.map(v=>'"'+String(v).replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"').join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv'}))
  a.download=bad?'导入失败明细.csv':'绩效导入模板.csv';a.click();URL.revokeObjectURL(a.href)
}
function remove(log:Log){
  if(confirm('仅删除这条导入记录，保留已导入的分数？'))run(async()=>{
    await request('/talent/imports/'+log.id,'DELETE');await load()
  })
}
</script>
<template>
  <p v-if="fault" class="alert err" role="alert">{{fault}}</p><p v-if="notice" class="alert ok" role="status">{{notice}}</p>
  <p v-if="busy&&!data.sources.length">正在加载数据源…</p>
  <form v-if="data.sources.length" class="card" @submit.prevent="submit">
    <h3>导入数据结果</h3>
    <fieldset :disabled="busy">
      <div class="toolbar"><input ref="input" aria-label="选择绩效文件" type="file" accept=".xlsx,.xls,.csv" @change="read">
        <button type="button" class="btn" @click="download()">下载导入模板</button></div>
      <p class="dim">支持 Excel 和 CSV。首行填写列名，工号请保留前导零。仅提供姓名时须唯一匹配。</p>
      <template v-if="sheets.length">
        <div class="field-grid">
          <label>工作表<select v-model="sheet"><option v-for="(s,i) in sheets" :key="i" :value="i">{{s.name}}</option></select></label>
          <label>外部测评项目名称<input v-model.trim="external" required></label>
          <label>写入数据源<select v-model="target"><option v-for="s in data.sources" :key="s.key" :value="s.key">{{s.name}}</option><option value="new:">新增数据源</option></select></label>
          <template v-if="target==='new:'">
            <label>标识<input v-model.trim="extra.key" required placeholder="英文字母开头"></label><label>名称<input v-model.trim="extra.name" required></label>
            <label>单位<input v-model.trim="extra.unit" required></label><label>满分<input v-model.number="extra.max" type="number" min="0.01" step="any" required></label>
          </template>
          <label>工号列<select v-model="no"><option :value="-1">不指定</option><option v-for="(h,i) in headers" :key="i" :value="i">{{h}}</option></select></label>
          <label>姓名列<select v-model="name"><option :value="-1">不指定</option><option v-for="(h,i) in headers" :key="i" :value="i">{{h}}</option></select></label>
        </div>
        <div class="toolbar">指标列（多列取平均）<label v-for="(h,i) in headers" :key="i"><input type="checkbox" v-model="fields" :value="i">{{h}}</label></div>
        <template v-if="preview.length">
          <p>共 {{preview.length}} 条，匹配成功 {{valid}} 条，失败 {{preview.length-valid}} 条。同一人的原分数将被更新。</p>
          <div class="table-wrap"><table class="tbl"><thead><tr><th>行号</th><th>工号</th><th>姓名</th><th>写入值</th><th>校验</th></tr></thead>
            <tbody><tr v-for="r in preview" :key="r.row"><td>{{r.row}}</td><td>{{r.no}}</td><td>{{r.name}}</td><td>{{r.value??'—'}}</td><td>{{r.error||(r.capped?'按满分写入':'通过')}}</td></tr></tbody></table></div>
        </template>
        <div class="toolbar"><button class="btn primary" :disabled="!!preview.length&&!valid">{{preview.length?'确认导入有效行':'预览并校验'}}</button>
          <button v-if="preview.length>valid" class="btn" type="button" @click="download(true)">下载失败明细</button>
          <button v-if="preview.length" class="btn" type="button" @click="preview=[]">重新匹配</button></div>
      </template>
    </fieldset>
  </form>
  <section class="card"><h3>人才数据</h3><p v-if="!withScores.length" class="dim">暂无导入成绩。</p>
    <div v-else class="table-wrap"><table class="tbl"><thead><tr><th>姓名</th><th v-for="s in data.sources" :key="s.key">{{s.name}}</th></tr></thead>
      <tbody><tr v-for="p in withScores" :key="p.id"><td>{{p.name}}</td><td v-for="s in data.sources" :key="s.key">{{data.values[p.id][s.key]??'—'}}</td></tr></tbody></table></div>
  </section>
  <section class="card"><h3>导入记录</h3><p v-if="!data.logs.length" class="dim">暂无导入记录。</p>
    <div v-else class="table-wrap"><table class="tbl"><thead><tr><th>时间</th><th>操作人</th><th>项目 / 文件</th><th>数据源</th><th>成功 / 失败 / 封顶</th><th>操作</th></tr></thead>
      <tbody><tr v-for="l in data.logs" :key="l.id"><td>{{new Date(l.time).toLocaleString()}}</td><td>{{l.who}}</td><td>{{l.external}}<br>{{l.file}}</td><td>{{l.target}}</td><td>{{l.ok}} / {{l.fail}} / {{l.capped}}</td><td><button class="btn sm" :disabled="busy" @click="remove(l)">删除记录</button></td></tr></tbody></table></div>
  </section>
</template>
<style scoped>
fieldset{min-width:0;border:0;padding:0;margin:0}.table-wrap{max-height:340px;overflow:auto} .toolbar{margin:14px 0}
</style>
