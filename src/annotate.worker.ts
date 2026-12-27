import { appendAnnotations } from './pdfNotes.ts'
import type { Annotation } from './annotate.ts'
self.onmessage = async ({ data }: MessageEvent<{ bytes: Uint8Array; marks: Annotation[] }>) => {
  try {
    const output = await appendAnnotations(data.bytes, data.marks)
    self.postMessage(output, { transfer: [output.buffer] })
  } catch {
    self.postMessage(null)
  }
}
