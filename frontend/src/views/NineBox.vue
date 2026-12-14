<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { request, type Project, type Person, type Bank } from '../api'
type Axis={src:'360'|'ext';key:string;pid:string;follow:boolean;scope:string}
type Cuts={x:number[]; y:number[]}
type Box={id?:string;revision?:number;name:string;owner?:string;created?:string;on:boolean;granted:boolean;showNames:boolean;
  x:Axis;y:Axis;cuts:Cuts;cutsByLevel:Record<string,Cuts>;cells:string[]}
type Row={id:string;name:string;department:string;level:string|null;cell:number|null;x:number|null;y:number|null;cuts:Cuts}
type Grid={x:string;y:string;rows:Row[]}
type Source={key:string;name:string;max:number;unit:string}
const props=defineProps<{project:string;projects:Project[];staff:boolean}>()
const boxes=ref<Box[]>([]),sources=ref<Source[]>([]),banks=ref<Bank[]>([])
const levels=ref(['组长','主管','经理','总监','VP','高管']),level=ref('')
const editing=ref<Box>(),selected=ref<Box>(),grid=ref<Grid>(),person=ref<Row>()
const busy=ref(false), fault=ref(''), department=ref(''), search=ref(''), teamLevel=ref('')
const axes=['x','y'] as const, order=[6,7,8,3,4,5,0,1,2]
const colors=['#fdecea','#fdf4e3','#eaf6ef','#fdf4e3','#eef3f9','#eaf6ef','#eef3f9','#eaf6ef','#d8efdf']
const rows=computed(()=>(grid.value?.rows||[]).filter(r=>
  (!department.value||r.department===department.value)&&(!teamLevel.value||r.level===teamLevel.value)&&r.name.includes(search.value)))
const missing=computed(()=>rows.value.filter(r=>r.cell===null))
const url='/talent/boxes'
function clone<T>(x:T):T{return JSON.parse(JSON.stringify(x))}
function blank():Box{
  const base:Axis={src:'360',pid:props.project,follow:true,key:'',scope:'all'}
  return {name:'',on:true,granted:false,showNames:false,x:base,y:{...base,src:'ext',key:'perfCur'},
    cuts:{x:[3.5,4.1],y:[70,85]},cutsByLevel:{},cells:'待改进 合格员工 专业能手 潜力待提升 中坚力量 高绩效骨干 待观察 业务骨干 明星员工'.split(' ')}
}
function edit(box:Box){
  editing.value=clone(box);level.value='';grid.value=undefined;fault.value='';person.value=undefined
}
function changeAxis(key:'x'|'y',event:Event){
  const box=editing.value!
  const source=(event.target as HTMLSelectElement).value
  const max=sources.value.find(s=>s.key===source)?.max||100
  box[key]={...blank().x,src:source?'ext':'360',key:source}
  box.cuts[key]=source?[Number((max*.7).toFixed(3)),Number((max*.85).toFixed(3))]:[3.5,4.1]
  for(const c of Object.values(box.cutsByLevel))c[key]=[...box.cuts[key]]
}
function questions(axis:Axis){
  const pid=axis.follow?props.project:axis.pid
  const bid=props.projects.find(p=>p.id===pid)?.bank_id
  return banks.value.find(b=>b.id===bid)?.items.filter(q=>q.kind==='scale')||[]
}
function label(axis:Axis){
  return axis.src==='360'?'360 评估结果':sources.value.find(s=>s.key===axis.key)?.name||axis.key
}
async function run(work:()=>Promise<void>){
  if(busy.value)return
  busy.value=true;fault.value=''
  try{await work()}catch(e){fault.value=(e as Error).message}finally{busy.value=false}
}
async function show(box:Box,preview=false){
  person.value=undefined;grid.value=undefined
  const path=(preview?'/preview':'/'+box.id+'/grid')+'?project='+props.project
  const result=await request<Grid>(url+path,preview?'POST':'GET',preview?box:undefined)
  selected.value=clone(box);grid.value=result
}
async function load(id?:string){
  boxes.value=await request<Box[]>(url)
  const next=boxes.value.find(b=>b.id===id)||boxes.value[0]
  if(next)await show(next)
  else{grid.value=undefined;selected.value=undefined}
}
onMounted(()=>run(async()=>{
  if(props.staff){
    const [data,b,p]=await Promise.all([request<{sources:Source[]}>('/talent/sources?project='+props.project),request<Bank[]>('/banks'),request<Person[]>('/people')])
    sources.value=data.sources;banks.value=b
    levels.value=[...new Set([...levels.value,...p.flatMap(u=>u.level?[u.level]:[])])]
  }
  await load()
}))
function save(box:Box){
  run(async()=>{
    const result=await request<Box>(box.id?url+'/'+box.id+'?revision='+box.revision:url,box.id?'PUT':'POST',box)
    editing.value=undefined
    await load(result.id)
  })
}
function remove(box:Box){
  if(confirm('删除「'+box.name+'」？已导入的成绩会保留。'))run(async()=>{
    await request(url+'/'+box.id+'?revision='+box.revision,'DELETE')
    await load()
  })
}
function addLevel(){
  if(!editing.value||!level.value)return
  grid.value=undefined
  editing.value.cutsByLevel={...editing.value.cutsByLevel,[level.value]:clone(editing.value.cuts)}
  level.value=''
}
</script>

<template>
  <p v-if="fault" class="alert err" role="alert">{{fault}}</p>
  <p v-if="busy" role="status">正在更新九宫格…</p>
  <section v-if="!editing&&staff" class="card">
    <div class="toolbar"><h3>九宫格列表</h3><button class="btn primary" :disabled="busy" @click="edit(blank())">新建九宫格</button></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>名称 / 启用状态</th><th>横轴 × 纵轴</th><th>管理者授权</th><th>操作</th></tr></thead>
      <tbody><tr v-for="b in boxes" :key="b.id">
        <td>{{b.name}} <button class="btn sm" :disabled="busy" @click="save({...b,on:!b.on})">{{b.on?'已启用':'已停用'}}</button></td>
        <td>{{label(b.x)}} × {{label(b.y)}}</td>
        <td><button class="btn sm" :disabled="busy" @click="save({...b,granted:!b.granted})">{{b.granted?'已授权':'未授权'}}</button></td>
        <td><div class="actions"><button class="btn sm" :disabled="busy" @click="run(()=>show(b))">预览</button>
          <button class="btn sm" :disabled="busy" @click="edit(b)">编辑</button><button class="btn sm" :disabled="busy" @click="remove(b)">删除</button></div></td>
      </tr></tbody></table></div>
    <p class="dim">管理者只能查看已启用且已授权的九宫格，范围为各级下属。</p>
  </section>
  <div v-if="!staff" class="toolbar">
    <button v-for="b in boxes" :key="b.id" class="btn" :class="{primary:b.id===selected?.id}" :disabled="busy" @click="run(()=>show(b))">{{b.name}}</button>
    <p v-if="!boxes.length&&!busy">暂无已授权的九宫格。</p>
  </div>
  <form v-if="editing&&staff" class="card" @submit.prevent="save(editing)" @input="grid=undefined">
    <h3>{{editing.id?'编辑':'新建'}}九宫格</h3>
    <div class="toolbar">
      <label>名称<input v-model.trim="editing.name" required maxlength="150"></label>
      <label><input type="checkbox" v-model="editing.on">启用</label>
      <label><input type="checkbox" v-model="editing.granted">授权管理者</label>
    </div>
    <section v-for="key in axes" :key="key" class="axis">
      <h4>{{key==='x'?'横轴':'纵轴'}}</h4>
      <div class="field-grid">
        <label>数据源<select :value="editing[key].key" @change="changeAxis(key,$event)">
          <option value="">360 评估结果</option><option v-for="s in sources" :key="s.key" :value="s.key">{{s.name}}（0–{{s.max}}{{s.unit}}）</option>
        </select></label>
        <template v-if="editing[key].src==='360'">
          <label>测评项目<select :value="editing[key].follow?'':editing[key].pid" @change="editing[key].pid=($event.target as HTMLSelectElement).value;editing[key].follow=!editing[key].pid;editing[key].scope='all'">
            <option value="">跟随所选测评项目</option><option v-for="p in projects" :key="p.id" :value="p.id">{{p.name}}</option>
          </select></label>
          <label>总分（加权）<select v-model="editing[key].scope"><option value="all">全部能力项均分</option>
            <option v-for="d in [...new Set(questions(editing[key]).map(q=>q.dimension))]" :key="d" :value="'dim:'+d">{{d}}维度均分</option>
            <option v-for="q in questions(editing[key])" :key="q.id" :value="'code:'+q.id">{{q.id}} · {{q.prompt}}</option>
          </select></label>
        </template>
      </div>
    </section>
    <h4>分界线</h4>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>适用职级</th><th>横轴低 / 中</th><th>横轴中 / 高</th><th>纵轴低 / 中</th><th>纵轴中 / 高</th><th></th></tr></thead>
      <tbody><tr v-for="[lv,c] in [['',editing.cuts],...Object.entries(editing.cutsByLevel)] as [string,Cuts][]" :key="lv">
        <td>{{lv||'默认'}}</td><template v-for="k in axes" :key="k"><td v-for="i in [0,1]" :key="i"><input class="cut" type="number" step="any" required v-model.number="c[k][i]" :aria-label="(lv||'默认')+k+(i?'中高':'低中')"></td></template>
        <td><button v-if="lv" type="button" class="btn sm" @click="delete editing.cutsByLevel[lv];grid=undefined">移除</button></td>
      </tr></tbody></table></div>
    <div class="toolbar"><select v-model="level" aria-label="职级"><option value="">选择职级</option><option v-for="l in levels.filter(l=>!Object.hasOwn(editing!.cutsByLevel,l))" :key="l">{{l}}</option></select>
      <button type="button" class="btn sm" :disabled="!level" @click="addLevel">添加职级分界</button></div>
    <h4>格子名称</h4>
    <div class="matrix"><input v-for="i in order" :key="i" v-model.trim="editing.cells[i]" :aria-label="'格子 '+(i+1)" required :style="{background:colors[i]}"></div>
    <div class="toolbar"><label><input type="checkbox" v-model="editing.showNames">显示格子名称</label>
      <button class="btn primary" :disabled="busy">保存配置</button>
      <button class="btn" type="button" :disabled="busy" @click="run(()=>show(editing!,true))">预览分布</button>
      <button class="btn" type="button" :disabled="busy" @click="editing=undefined;run(()=>load())">取消</button></div>
  </form>
  <section v-if="grid&&selected" class="card">
    <h3>{{selected.name}} · {{rows.length-missing.length}} 人已落位</h3>
    <div class="toolbar">
      <label>部门<select v-model="department"><option value="">全部</option><option v-for="d in [...new Set(grid.rows.map(r=>r.department))]" :key="d">{{d}}</option></select></label>
      <label>职级<select v-model="teamLevel"><option value="">全部</option><option v-for="l in [...new Set(grid.rows.map(r=>r.level).filter(Boolean))]" :key="l!">{{l}}</option></select></label>
      <input v-model.trim="search" aria-label="按姓名查找" placeholder="按姓名查找">
    </div>
    <p>纵轴 ↑ {{grid.y}}（{{selected.cuts.y.join(' / ')}}）</p>
    <div class="matrix">
      <div v-for="i in order" :key="i" class="cell" :style="{background:colors[i]}">
        <div><strong v-if="selected.showNames">{{selected.cells[i]}}</strong> {{rows.filter(r=>r.cell===i).length}} 人</div>
        <button v-for="r in rows.filter(r=>r.cell===i)" :key="r.id" class="chip" @click="person=r">{{r.name}}</button>
      </div>
    </div>
    <p class="x">横轴 → {{grid.x}}（{{selected.cuts.x.join(' / ')}}）</p>
    <p v-if="person&&rows.includes(person)" class="alert info">{{person.name}} · {{person.department}} · {{person.level||'未设置职级'}}　
      横轴 {{person.x??'缺失'}}（分界 {{person.cuts.x.join(' / ')}}）　纵轴 {{person.y??'缺失'}}（分界 {{person.cuts.y.join(' / ')}}）　
      {{person.cell===null?'未落位':selected.cells[person.cell]}}</p>
    <p class="dim">达到分界值归入较高档，优先使用职级分界。点击姓名查看实际分数和分界。</p>
    <details v-if="missing.length"><summary>缺少数据，未落位 {{missing.length}} 人</summary>
      <button class="chip" v-for="r in missing" :key="r.id" @click="person=r">{{r.name}}</button>
    </details>
  </section>
</template>
<style scoped>
.matrix{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.matrix input{min-width:0;text-align:center}
.cell{min-height:105px;border-radius:6px;padding:12px;color:#34485b;overflow-wrap:anywhere}
.chip{margin:6px 4px 0 0;border:1px solid #bbcad9;color:#194f85;background:white;padding:4px 9px;border-radius:5px;cursor:pointer}
.chip:hover,.chip:focus-visible{border-color:#205ca8;background:#edf6ff}
.x{text-align:right}.toolbar{margin:14px 0}.toolbar h3{margin:0 auto 0 0}
.cut{width:88px}.axis{border-top:1px solid var(--line-2);margin:16px 0}.actions{display:flex;gap:6px}
@media(max-width:640px){.cell{min-height:83px;padding:5px;font-size:12px}.chip{padding:4px}}
</style>
