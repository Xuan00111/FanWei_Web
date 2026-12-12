<script setup lang="ts">
import { computed, ref } from 'vue'
import { request } from '../api'
import type { Bank, Question } from '../api'

const props=defineProps<{source?:Bank}>()
const emit=defineEmits<{saved:[bank:Bank];cancel:[]}>()
const levels=[1,2,3,4,5]
const anchors=['很少符合','较少符合','基本符合','多数符合','持续符合']
function newItem(id:string,dimension=''):Question{
  return {id,dimension,prompt:'',kind:'scale',required:true,role_prompts:{},options:Object.fromEntries(levels.map((n,i)=>[n,anchors[i]]))}
}
const name=ref(props.source?.name??''), error=ref(''), notice=ref(''), busy=ref(false)
const items=ref<Question[]>(props.source?.items.map(q=>({...q,required:true,role_prompts:{},options:{...newItem('').options,...q.options}}))??[newItem('q1')])
const dimensions=computed(()=>[...new Set(items.value.map(q=>q.dimension.trim()).filter(Boolean))])
const dimension=ref(''), newDimension=ref('')
const preview=ref(false)
const visible=computed(()=>items.value.map((item,index)=>({item,index})).filter(({item})=>!dimension.value||item.dimension===dimension.value))
function add(){
  let index=items.value.length+1
  while(items.value.some(q=>q.id==='q'+index)) index++
  items.value.push(newItem('q'+index,dimension.value))
}
function renameDimension(){
  const label=newDimension.value.trim()
  if(!dimension.value||!label||dimensions.value.includes(label)) return
  for(const q of items.value) if(q.dimension===dimension.value) q.dimension=label
  dimension.value=label;newDimension.value=''
}
function csvRows(text:string){
  const rows:string[][]=[]
  let row:string[]=[], value='', quotes=false
  const input=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
  for(let i=0;i<input.length;i++){
    const ch=input[i]
    if(ch==='"'){
      if(quotes&&input[i+1]==='"'){value+='"';i++}
      else if(quotes||!value) quotes=!quotes
      else throw new Error(`CSV 第 ${rows.length+1} 行引号不正确。`)
    }else if(!quotes&&(ch===','||ch==='\n')){
      row.push(value.trim());value=''
      if(ch==='\n'){rows.push(row);row=[]}
    }else value+=ch
  }
  if(quotes) throw new Error('CSV 存在未闭合的引号。')
  row.push(value.trim())
  if(row.some(Boolean)) rows.push(row)
  return rows
}
async function loadFile(event:Event){
  const input=event.target as HTMLInputElement
  const file=input.files?.[0];if(!file)return
  error.value='';notice.value=''
  try{
    if(file.size>1024*1024) throw new Error('请选择 1 MB 以内的题本。')
    const content=await file.text()
    let raw:unknown
    if(file.name.toLowerCase().endsWith('.csv')){
      const [header,...rows]=csvRows(content)
      if(!header||!['id','dimension','prompt'].every(key=>header.includes(key))) throw new Error('CSV 应包含 id、dimension、prompt 列。')
      raw=rows.filter(row=>row.some(Boolean)).map(row=>{
        const output=Object.fromEntries(header.map((key,i)=>[key,row[i]??'']))
        return {...output,kind:output.kind||'scale',options:Object.fromEntries(levels.map(n=>[n,output['option'+n]||anchors[n-1]]))}
      })
    }else{
      const parsed=JSON.parse(content)
      raw=Array.isArray(parsed)?parsed:parsed?.items
    }
    if(!Array.isArray(raw)||raw.length<1||raw.length>200) throw new Error('题本需包含 1–200 道题。')
    const next=raw.map((q,index)=>{
      if(!q||typeof q!=='object'||typeof q.id!=='string'||typeof q.dimension!=='string'||typeof q.prompt!=='string'||
        (q.kind!=null&&!['scale','text'].includes(q.kind))) throw new Error(`第 ${index+1} 道题的编号、维度、题干或题型无效。`)
      const defaults=newItem(q.id,q.dimension)
      return {...defaults,prompt:q.prompt,kind:q.kind??'scale',
        options:Object.fromEntries(levels.map(n=>[n,typeof q.options?.[n]==='string'?q.options[n]:defaults.options[n]]))}
    })
    items.value=next;dimension.value='';notice.value=`已载入 ${next.length} 道题，可先预览再保存。`
  }catch(failure){error.value=(failure as Error).message}
  finally{input.value=''}
}
async function save(){
  if(busy.value) return
  error.value='';notice.value=''
  const candidate=items.value.map(q=>({...q,id:q.id.trim(),dimension:q.dimension.trim(),prompt:q.prompt.trim()}))
  const invalid=candidate.findIndex(q=>!/^[a-zA-Z0-9_-]{1,64}$/.test(q.id)||!q.dimension||!q.prompt||
    (q.kind==='scale'&&levels.some(level=>!q.options[level]?.trim())))
  if(invalid>=0){error.value=`第 ${invalid+1} 题的编号、维度、题干或评分锚点需要补齐。`;return}
  if(new Set(candidate.map(q=>q.id)).size!==candidate.length){error.value='题目编号不能重复。';return}
  busy.value=true
  try {emit('saved',await request<Bank>('/banks','POST',{name:name.value,items:candidate,unified:true}))}
  catch(failure){error.value=(failure as Error).message}
  finally{busy.value=false}
}
</script>

<template>
  <form class="card bank-editor" @submit.prevent="save">
    <h3>{{source?'复制为新版本':'新建统一题本'}}</h3>
    <p class="dim">自评与他评共用题干，全部必答。同名保存为下一版本，已有项目继续使用原版本。</p>
    <p v-if="error" class="alert warn" role="alert">{{error}}</p><p v-if="notice" class="alert ok" role="status">{{notice}}</p>
    <div class="field-grid"><label>题本名称<input v-model.trim="name" maxlength="100" required></label>
      <label>导入题目（JSON 或 CSV）<input type="file" accept=".json,.csv,application/json,text/csv" @change="loadFile"></label></div>
    <details><summary>查看 CSV 字段</summary><p class="mono">id,dimension,prompt,kind,option1,option2,option3,option4,option5</p>
      <p>用 UTF-8 CSV 导出 Excel 表格。题型填 scale（等级题）或 text（开放题）。</p></details>
    <div class="toolbar"><label>能力维度 <select v-model="dimension"><option value="">全部</option><option v-for="dim in dimensions" :key="dim">{{dim}}</option></select></label>
      <template v-if="dimension&&!preview"><input v-model="newDimension" placeholder="新的能力维度名称" aria-label="新的能力维度名称"><button type="button" class="btn sm" @click="renameDimension">重命名维度</button></template>
      <button type="button" class="btn" @click="preview=!preview">{{preview?'继续编辑':'预览作答'}}</button>
      <button v-if="!preview" type="button" class="btn" :disabled="items.length>=200" @click="add">添加题目</button></div>
    <p v-if="!visible.length" class="dim">当前维度暂无题目。</p>
    <template v-for="{item,index} in visible" :key="index">
      <section v-if="preview" class="bank-question"><h4>{{index+1}}. {{item.prompt||'未填写题干'}} <span class="tag blue">必答</span></h4>
        <p class="dim">{{item.dimension}}</p>
        <div v-if="item.kind==='scale'" class="answer-options"><span v-for="level in levels" :key="level">{{level}} {{item.options[level]}}</span></div>
        <textarea v-else rows="2" aria-label="开放题预览" placeholder="请输入回答"></textarea>
      </section>
      <section v-else class="bank-question"><h4>第 {{index+1}} 题 <button v-if="items.length>1" type="button" class="btn sm" @click="items.splice(index,1)">移除</button></h4>
        <div class="field-grid">
          <label>题目编号<input v-model="item.id" maxlength="64"></label>
          <label>能力维度<input v-model="item.dimension" maxlength="100"></label>
          <label>通用题干<textarea v-model="item.prompt" rows="2" maxlength="600"></textarea></label>
          <label>题型<select v-model="item.kind"><option value="scale">等级题</option><option value="text">开放题</option></select></label>
        </div>
        <details v-if="item.kind==='scale'"><summary>编辑 1–5 分评分锚点</summary><div class="field-grid">
          <label v-for="level in levels" :key="level">{{level}} 分<input v-model="item.options[level]"></label></div></details>
      </section>
    </template>
    <div class="toolbar"><button type="button" class="btn" @click="emit('cancel')">取消</button><button class="btn primary" :disabled="busy">保存新版本</button></div>
  </form>
</template>

<style scoped>
.bank-question{border-top:1px solid var(--line);padding:8px 0}
.bank-question h4{margin:4px 0 8px;display:flex;align-items:center;gap:8px}
.bank-editor .toolbar{margin-top:10px}
</style>
