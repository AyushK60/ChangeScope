import { MAX_HISTORY_BYTES, type HistoryBundle } from '../exchange/history'
import { HistoryError, validateHistory } from '../exchange/validateHistory'
export { HistoryError } from '../exchange/validateHistory'

export async function readHistory(file: File): Promise<HistoryBundle> {
  if (!/\.history\.json$/i.test(file.name) || file.size > MAX_HISTORY_BYTES)
    throw new HistoryError('Choose a .history.json file up to 32 MiB.')
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  } catch {
    throw new HistoryError('Could not read UTF-8 JSON. Check the file and try again.')
  }
  validateHistory(value)
  return value
}
