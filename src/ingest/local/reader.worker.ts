import { readLocal, type Input } from './read'

self.onmessage = async ({data}:{data:{input:Input; exclusions:string; id:number}}) => {
  const {id,input,exclusions} = data
  try {
    const selection = await readLocal(input,exclusions,(message,done,total)=>
      self.postMessage({id,message,done,total}))
    self.postMessage({id,selection})
  } catch (error) {
    self.postMessage({id,error:error instanceof Error && error.constructor===Error ? error.message :
      'Unable to read these files. Check ZIP format and folder access, then retry.'})
  }
}
