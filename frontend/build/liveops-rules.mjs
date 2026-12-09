// Send only field names to the browser. Trigger expressions and response instructions stay in YAML.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const root = fileURLToPath(new URL('../../definitions/rules/', import.meta.url))
const moduleId = 'virtual:liveops-rule-fields'

export function liveOpsRules() {
  return {
    name: 'utmstack-liveops-rule-fields',
    configureServer(server) {
      server.watcher.add(root)
    },
    hotUpdate({ file, server }) {
      if (file.startsWith(root) && /\.ya?ml$/.test(file)) {
        const mod = this.environment.moduleGraph.getModuleById('\0' + moduleId)
        if (mod) {
          this.environment.moduleGraph.invalidateModule(mod)
          server.ws.send({ type: 'full-reload' })
        }
      }
    },
    resolveId(id) {
      if (id === moduleId) return '\0' + id
    },
    load(id) {
      if (id !== '\0' + moduleId) return
      const fields = {}
      const reversed = new Set()
      const visit = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const file = path.join(dir, entry.name)
          if (entry.isDirectory()) {
            visit(file)
            continue
          }
          if (!/\.ya?ml$/.test(file)) continue
          for (const doc of yaml.loadAll(fs.readFileSync(file, 'utf8')).flat()) {
            if (!doc?.name) continue
            const paths = Array.from(
              String(doc.where ?? '').matchAll(
                /["']((?:log|origin|target)\.[\w.]+|actionResult|action|protocol|severity|dataType|dataSource|deviceTime)(?=["']|\.#)/g,
              ),
              (m) => m[1].replace(/\.$/, ''),
            )
            for (const history of [...(doc.afterEvents ?? []), ...(doc.correlation ?? [])]) {
              for (const filter of history.with ?? []) {
                if (typeof filter.field === 'string' && /^(log|origin|target)\./.test(filter.field))
                  paths.push(filter.field)
              }
            }
            for (const type of doc.dataTypes ?? []) {
              const key = type + '/' + doc.name
              if (doc.adversary?.toLowerCase() === 'target') reversed.add(key)
              fields[key] = [...new Set([...(fields[key] ?? []), ...paths])]
            }
          }
        }
      }
      visit(root)
      return (
        'export const targetIsAdversary = new Set(' +
        JSON.stringify([...reversed]) +
        '); export default ' +
        JSON.stringify(fields)
      )
    },
  }
}
