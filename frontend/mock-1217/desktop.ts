// Import the frozen 12/17 page renderers in their original registration order.
import './mocks/desktop'
import '../prototype-1217/js/core.js'
import '../prototype-1217/js/views-workbench.js'
import '../prototype-1217/js/views-employee.js'
import '../prototype-1217/js/views-relation.js'
import '../prototype-1217/js/views-hr.js'
import '../prototype-1217/js/views-report.js'
import '../prototype-1217/js/views-compare.js'
import '../prototype-1217/js/views-history.js'
import '../prototype-1217/js/xlsx-write.js'
import '../prototype-1217/js/views-admin.js'
import '../prototype-1217/js/views-import.js'
import '../prototype-1217/js/views-ninebox.js'
import '../prototype-1217/js/app.js'
import { mount } from './mount.ts'

mount('pc')
