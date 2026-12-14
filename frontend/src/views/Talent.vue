<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { request, type Project } from '../api'
import PerformanceImport from './PerformanceImport.vue'
import NineBox from './NineBox.vue'

const props = defineProps<{page:string;detail:string}>()
const projects=ref<Project[]>([]), project=ref(''), fault=ref(''), loading=ref(true)
onMounted(async()=>{
  try{
    projects.value=await request<Project[]>('/projects')
    project.value=projects.value.find(p=>p.id===props.detail)?.id || projects.value[0]?.id || ''
  }catch(e){fault.value=(e as Error).message}
  finally{loading.value=false}
})
</script>
<template>
  <header class="page-head"><h1>{{page==='import'?'数据导入':page==='team-grid'?'团队九宫格':'九宫格配置'}}</h1>
    <a v-if="project && page!=='team-grid'" class="btn" :href="'#'+(page==='import'?'ninebox':'import')+'/'+project">{{page==='import'?'查看九宫格':'导入数据'}}</a>
  </header>
  <p v-if="fault" class="alert err" role="alert">{{fault}}</p>
  <p v-else-if="loading">正在载入项目…</p>
  <p v-else-if="!project" class="alert info">暂无可查看的测评项目。</p>
  <template v-else>
    <div class="toolbar"><label>测评项目 <select v-model="project"><option v-for="p in projects" :key="p.id" :value="p.id">{{p.name}}</option></select></label></div>
    <PerformanceImport v-if="page==='import'" :key="project" :project="project"/>
    <NineBox v-else :key="project" :project="project" :projects="projects" :staff="page==='ninebox'"/>
  </template>
</template>
