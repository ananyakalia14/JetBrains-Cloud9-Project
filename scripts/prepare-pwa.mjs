import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'

const root = resolve('dist')
const files = []

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) await collect(path)
    else if (entry.isFile() && relative(root, path) !== 'sw.js') files.push(path)
  }
}

await collect(root)
files.sort()
const hash = createHash('sha256')
for (const path of files) {
  hash.update(relative(root, path).split(sep).join('/'))
  hash.update(await readFile(path))
}

const cacheVersion = hash.digest('hex').slice(0, 16)
const urls = files.map((path) => `/${relative(root, path).split(sep).join('/')}`)
const serviceWorkerPath = join(root, 'sw.js')
const serviceWorker = (await readFile(serviceWorkerPath, 'utf8'))
  .replace('__CACHE_VERSION__', cacheVersion)
  .replace('__PRECACHE_URLS__', JSON.stringify(urls))

if (serviceWorker.includes('__CACHE_VERSION__') || serviceWorker.includes('__PRECACHE_URLS__')) {
  throw new Error('Could not generate the service worker cache manifest.')
}
await writeFile(serviceWorkerPath, serviceWorker)
console.log(`Prepared offline cache ${cacheVersion} with ${urls.length} local files.`)