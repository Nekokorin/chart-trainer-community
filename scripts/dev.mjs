import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import electron from 'electron'

const server = await createServer()
await server.listen()
const child = spawn(electron,['.'],{
  stdio:'inherit',
  env:{...process.env, VITE_DEV_SERVER_URL:'http://127.0.0.1:5188'}
})
child.once('exit',async code=>{
  await server.close()
  process.exitCode=code??1
})
