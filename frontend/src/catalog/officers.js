import * as dom from '../shared/dom.js'
import { request } from '../shared/api.ts'

export function officerPanel(main, action) {
  const { esc, btn, toast } = dom
  let data
  const current = () => data.projects.find(p => p.id === main.querySelector('#officeProject').value)
  function show() {
    const project = current()
    const box = main.querySelector('#officePeople')
    box.innerHTML = data.people.map(person => `<label><input type="checkbox" value="${esc(person.id)}"
      ${project.people.includes(person.id) ? 'checked' : ''}>
      ${esc(person.name)}（${esc(person.department)}，${esc(person.id)}）</label>`).join('') ||
      '暂无在职测评管理员，请先配置人员角色。'
    const previous = project.people.map(uid => data.people.find(p => p.id === uid)?.name || uid)
    main.querySelector('#officeCurrent').textContent = '原经办人　' + (previous.join('、') || '尚未分配')
  }
  action('loadOfficers', async () => {
    data = await request('/project-officers')
    const panel = main.querySelector('#officeForm')
    if (!data.projects.length) {
      panel.textContent = '目前没有可交接的项目。'
      return
    }
    panel.innerHTML = `<label>选择项目 <select id="officeProject">${data.projects.map(p =>
      `<option value="${esc(p.id)}">${esc(p.name)}（${esc(p.id)}）</option>`).join('')}</select></label>
      <p id="officeCurrent"></p><div id="officePeople" class="b-roster"></div>
      <p>仅勾选本次交接后仍需经办的人员。取消勾选会收回该项目的管理权限。</p>
      ${btn('确认经办名单','saveOfficers',null,'primary')}`
    panel.querySelector('select').onchange = show
    show()
  })
  action('saveOfficers', async () => {
    const project = current()
    const people = [...main.querySelectorAll('#officePeople :checked')].map(el => el.value)
    if (!people.length) throw new Error('请至少选择一位在职测评管理员')
    const names = data.people.filter(p => people.includes(p.id)).map(p => p.name + '（' + p.id + '）')
    if (!confirm('将「' + project.name + '」的经办名单更新为 ' + names.join('、') + '？')) return
    const result = await request('/project-officers/' + encodeURIComponent(project.id), 'PUT',
      { previous: project.people, people })
    project.people = result.people
    show()
    toast('经办权限已更新')
  })
  return `<details class="card b-panel"><summary>项目经办权限</summary>
    <p>已有项目需分配在职测评管理员。交接不会改变作答人或个人报告的读者名单。</p>
    ${btn('读取项目和经办人','loadOfficers')}<div id="officeForm"></div></details>`
}
