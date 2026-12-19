import { test as base, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { KEY } from '../../mock-1217/mocks/store'

export const test = base.extend({
  context: async ({ context },use) => {
    const errors: string[] = []
    context.on('weberror',e=>errors.push(e.error().message))
    context.on('request',r=>{ if (/^https?:/.test(r.url())) errors.push(r.url()) })
    context.on('page',p=>p.on('console',msg=>{ if (msg.type()==='error') errors.push(msg.text()) }))
    await context.route(/^https?:/,route=>route.abort())
    await use(context)
    expect(errors,'应完全离线且无脚本错误').toEqual([])
  }
})
const root=resolve(import.meta.dirname,'../../mock-1217/dist')
export const url=(mobile=false)=>pathToFileURL(resolve(root,mobile?'mobile.html':'index.html')).href
export const pc=(p:Page,route='workbench',user='u13')=>p.goto(url()+'?account='+user+'&page='+route)
export const mobile=(p:Page)=>p.goto(url(true))
export const button=(p:Page,key:string,arg?:string)=>p.locator('[data-act="'+key+'"]'+(arg===undefined?'':'[data-arg="'+arg+'"]')).first()
export const click=(p:Page,key:string,arg?:string)=>button(p,key,arg).click()
export const data=(p:Page)=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)||'null'),KEY)
export const state=(p:Page)=>p.evaluate(()=>window.App.S)
export const toast=(p:Page)=>p.locator('#toast-root')
export const latest=(p:Page)=>p.locator('[data-list] article').first()
