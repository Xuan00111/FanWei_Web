// Mobile management links use compact forms and tables, without the desktop sidebar.
import { settings, users, notify } from './admin.js'
import { organization } from './organization.js'
import { archives, changes } from '../workbench/development.js'
import { compare, templates, jobs, listing } from '../reports/actions.js'
import { catalog, progress, reviewRelations, rules, scores, inventory } from './projects.js'
import { talent } from '../talent/configuration.js'

const views = {
  relations: reviewRelations, progress, scores, reports: listing,
  model: catalog, qbank: catalog, people: organization,
  deliveries: organization, audit: organization, users, notify, settings,
  rules, changes, talent, templates, archives, jobs, import: inventory, export: compare,
}

export function render(ctx) {
  return views[ctx.page](ctx)
}
