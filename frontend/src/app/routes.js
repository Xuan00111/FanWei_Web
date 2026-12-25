// Each URL resolves to one renderer. A manager and HR can share a URL with different views.
const aliases = {
  workbench: 'inbox', msg: 'inbox', task: 'tasks', project: 'projects', anomaly: 'scores',
  'report-list': 'reports', 'team-result': 'team', 'my-history': 'history',
  'score-adjust': 'changes', org: 'people', ninebox: 'talent',
}

export function pageFor(query, role, mobile) {
  const name = query.get('page') || (!mobile && role === 'admin' ? 'users' : 'inbox')
  if (name === 'score-adjust' && role === 'admin') return 'corrections'
  const page = Object.hasOwn(aliases, name) ? aliases[name] : name
  if (!query.get('id')) {
    if (page === 'todo') return 'tasks'
    if (page === 'my-report') return 'reports'
    if (page === 'rel-hr') return 'relations'
  }
  return page
}

const staffPages = {
  relations: 'management', progress: 'management', scores: 'management', reports: 'management',
  people: 'catalog', model: 'catalog', qbank: 'catalog',
  notify: 'operations', deliveries: 'operations', audit: 'operations', import: 'operations', export: 'operations',
  users: 'administration', settings: 'administration', changes: 'administration', rules: 'administration', jobs: 'administration',
  templates: 'details', archives: 'details', talent: 'details', 'rel-hr': 'details',
}

export function sectionFor(page, role, mobile) {
  if (page === 'corrections') return role === 'admin' ? 'corrections' : null
  const staff = role === 'admin' || role === 'hr'
  if (['inbox', 'tasks', 'idp', 'history'].includes(page)) return 'shared'
  if (['my-report', 'survey', 'todo', 'me'].includes(page)) return mobile ? 'mobile' : 'details'
  if (!staff && page === 'reports') return 'shared'
  if (role === 'manager' && page === 'talent') return 'shared'
  if ((staff || role === 'manager') && ['team', 'compare'].includes(page)) return 'shared'
  if (!staff) return null
  if (page === 'projects') return 'shared'
  if (page === 'export') return 'operations'
  if (!Object.hasOwn(staffPages, page)) return null
  return mobile ? 'mobile' : staffPages[page]
}
