import { BrowserWindow } from 'electron'
import type { NxEvent } from '@shared/types'

export function emitEvent(event: NxEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send('nx:event', event)
      } catch {
        // window may be closing
      }
    }
  }
}
