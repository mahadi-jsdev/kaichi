import type { Project } from '@/core/types'

/** Projects and their files, kept in the browser's own database on this computer. */
let opening: Promise<IDBDatabase> | undefined
const db = () =>
  (opening ??= new Promise((ok, no) => {
    const r = indexedDB.open('kaichi', 1)
    r.onupgradeneeded = () => ['projects', 'files', 'peaks', 'fonts'].forEach((n) => r.result.createObjectStore(n))
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  }))
type Table = 'projects' | 'files' | 'peaks' | 'fonts'

async function run<T>(table: Table, mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await db()).transaction(table, mode), r = job(t.objectStore(table))
  return new Promise((ok, no) => {
    t.oncomplete = () => ok(r.result)
    t.onerror = t.onabort = () => no(t.error ?? r.error)
  })
}
export const save = (table: Table, id: string, value: unknown) => run(table, 'readwrite', (s) => s.put(value, id))
export const load = <T>(table: Table, id: string) => run<T | undefined>(table, 'readonly', (s) => s.get(id))
export const erase = (table: Table, id: string) => run(table, 'readwrite', (s) => s.delete(id))
export const names = (table: Table) => run(table, 'readonly', (s) => s.getAllKeys() as IDBRequest<string[]>)

export interface Saved {
  project: Project
  at: number
  cover?: Blob
}
export const saved = async () => (await run<Saved[]>('projects', 'readonly', (s) => s.getAll())).sort((a, b) => b.at - a.at)

/** Removes a project, and any file no other project uses. */
/** Files that another project uses, or the one that is `open`, are kept. */
export async function eraseProject(id: string, open: Project) {
  await erase('projects', id)
  const used = new Set([...Object.keys(open.media), ...(await saved()).flatMap((s) => Object.keys(s.project.media))])
  for (const f of await names('files')) if (!used.has(f)) await Promise.all([erase('files', f), erase('peaks', f)])
}

/** A project and all its files in one file: a short label, the length of the plan, the plan, then each file in turn. */
export async function pack(project: Project): Promise<Blob> {
  const ids = Object.keys(project.media), files = await Promise.all(ids.map((id) => load<Blob>('files', id)))
  const plan = new TextEncoder().encode(JSON.stringify({ project, files: ids.map((id, i) => ({ id, size: files[i]?.size ?? 0, type: files[i]?.type ?? '' })) }))
  return new Blob(['KAICHI01', new Uint32Array([plan.length]), plan, ...files.filter((f) => !!f)], { type: 'application/octet-stream' })
}
export async function unpack(file: Blob): Promise<Project> {
  if ((await file.slice(0, 8).text()) !== 'KAICHI01') throw new Error("That isn't a Kaichi project file.")
  const length = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true)
  const plan = JSON.parse(await file.slice(12, 12 + length).text()) as { project: Project; files: { id: string; size: number; type: string }[] }
  let at = 12 + length
  for (const f of plan.files) {
    if (f.size) await save('files', f.id, file.slice(at, at + f.size, f.type))
    at += f.size
  }
  return plan.project
}
