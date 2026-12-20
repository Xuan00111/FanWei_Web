// Preview runs the archived prototype on its own page, without a session or API writes.
import '../../reference/css/app.css'

const modules = import.meta.glob('../../reference/js/*.js')

export async function preview(mobile) {
  document.title += ' · 原型预览'
  const scripts = mobile ? ['logo', 'data', 'core', 'views-mobile'] : [
    'logo', 'data', 'data-compare', 'data-history', 'data-talent', 'core',
    'views-workbench', 'views-employee', 'views-relation', 'views-hr', 'views-report',
    'views-compare', 'views-history', 'xlsx-write', 'views-admin', 'views-import', 'views-ninebox', 'app'
  ]
  for (const script of scripts) await modules['../../reference/js/' + script + '.js']()
}
