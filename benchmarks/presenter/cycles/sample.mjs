// Transport only. The Riffglass SDK owns all project loading, controls, shot
// evaluation, object hierarchy, joint and shape sampling, and GLB packing.
import { takeDigest } from './take.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [repo, project, name, w, h, steps, frame] = process.argv.slice(2)
const { openProject } = await import(pathToFileURL(resolve(repo, 'src/api.mjs')).href)
const take = takeDigest(project)
const film = openProject(resolve(project)).film(name)
const width = Number(w), height = Number(h), subdivisions = Number(steps)
const glb = frame === undefined
  ? film.animationGlb({ width, height, subdivisions, motionKeys: true })
  : film.frameGlb(Number(frame), width, height)
const { frames, fps, seconds } = film
// Guard against pairing an export with a different performance or strand guides.
if (take !== takeDigest(project)) throw Error('The project changed during sampling.')
const header = JSON.stringify({ name, frames, fps, seconds, width, height, subdivisions, take })
process.stdout.write(header + '\n')
process.stdout.write(glb)
